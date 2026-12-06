import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Activity } from '../data/types.ts';
import {
  boundsIntersect,
  computeClusterBounds,
  computeRouteBounds,
  DEFAULT_HEATMAP_PREFS,
  densityValue,
  HEATMAP_PREFS_KEY,
  heatColor,
  lonLatToWorld,
  MAX_HEAT_OPACITY,
  MIN_HEAT_OPACITY,
  normalisePrefs,
  sanitizeRoutes,
  shouldRefit,
  sportTypesFromRoutes,
  TILE_ATTRIBUTION,
  TILE_URL,
  type HeatBounds,
  type HeatmapPrefs,
  type MapView,
  type SanitizedRoute,
} from '../data/heatmap.ts';
import { t } from '../i18n.ts';
import { icon } from '../icons.ts';

/** Smallest usable normalised world span, guarding against a zero-width bounding box. */
const MIN_SPAN = 1e-9;
/** Tile errors before the "basemap unavailable" note is shown (single failed tiles are noise). */
const TILE_ERROR_THRESHOLD = 4;
/** Maximum Mercator latitude to keep viewport padding finite at extreme zoom-out. */
const MAX_MERCATOR_LAT = 85;
/** Viewport padding fraction so small pans stay covered until `moveend` redraws. */
const VIEW_PAD = 0.1;
/** Additive step per route pass (4 × 64 overlapping routes = 256 -> saturates at HEAT_MAX_COUNT). */
const OVERLAP_STEP = 4;
/** Maximum viewport raster long side for crisp Retina rendering. */
const MAX_VIEW_RASTER = 2048;

interface PreparedRoute {
  id: string;
  type: string;
  bounds: HeatBounds;
  /** Interleaved Web Mercator [wx0, wy0, wx1, wy1, ...] precomputed once per dataset. */
  world: Float64Array;
}

/** Live map state; Leaflet attaches once the tab container is laid out. */
let mapEl: HTMLElement | null = null;
let prefs: HeatmapPrefs = { ...DEFAULT_HEATMAP_PREFS };
let map: L.Map | null = null;
let tileLayer: L.TileLayer | null = null;
let overlay: L.ImageOverlay | null = null;
let blobUrl: string | null = null;
let noteEl: HTMLElement | null = null;
let renderingEl: HTMLElement | null = null;
let pendingFrame = 0;
let renderToken = 0;
let tileErrors = 0;
let activePrepared: PreparedRoute[] = [];

/** The cluster bounds "Fit routes" zooms to for the active sport filter. */
let currentFitBounds: L.LatLngBounds | null = null;

/** Deferred `requestAnimationFrame` handles for the in-flight heat render. */
let renderFrames: number[] = [];

function setRendering(show: boolean): void {
  if (renderingEl) renderingEl.hidden = !show;
}

function cancelRenderFrames(): void {
  for (const frame of renderFrames) cancelAnimationFrame(frame);
  renderFrames = [];
}

/**
 * Viewport the user last settled on, reused when the tab is re-opened. Written on
 * `moveend` and gated by `shouldRefit` on the next init; `destroyHeatmap` keeps it
 * so the viewport survives tab switches.
 */
let savedView: MapView | null = null;

function clampOpacity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_HEATMAP_PREFS.opacity;
  return Math.min(MAX_HEAT_OPACITY, Math.max(MIN_HEAT_OPACITY, value));
}

function loadPrefs(): HeatmapPrefs {
  try {
    const raw = localStorage.getItem(HEATMAP_PREFS_KEY);
    if (!raw) return { ...DEFAULT_HEATMAP_PREFS };
    return normalisePrefs(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_HEATMAP_PREFS };
  }
}

function savePrefs(): void {
  try {
    localStorage.setItem(HEATMAP_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* storage disabled or full — preferences are non-fatal */
  }
}

function applyPrefs(): void {
  if (!mapEl) return;
  mapEl.classList.toggle('no-basemap', !prefs.basemap);
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  testId?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (testId) node.dataset.testid = testId;
  return node;
}

/** Pre-project every sanitised route into Web Mercator world coords + tight bbox once. */
function prepareRoutes(routes: SanitizedRoute[]): PreparedRoute[] {
  const out: PreparedRoute[] = [];
  for (const r of routes) {
    if (r.points.length < 2) continue;
    const world = new Float64Array(r.points.length * 2);
    for (let i = 0; i < r.points.length; i++) {
      const [lat, lon] = r.points[i];
      const w = lonLatToWorld(lat, lon);
      world[i * 2] = w.x;
      world[i * 2 + 1] = w.y;
    }
    out.push({
      id: r.id,
      type: r.type,
      bounds: computeRouteBounds(r.points),
      world,
    });
  }
  return out;
}

/** 256-entry colour lookup table mapping additive overlap intensity (0..255) to RGBA. */
const HEAT_RGBA_LUT: Uint8Array = (() => {
  const lut = new Uint8Array(256 * 4);
  for (let v = 1; v < 256; v++) {
    const count = v / OVERLAP_STEP;
    const heat = densityValue(count);
    const [r, g, b] = heatColor(heat);
    // Smooth anti-aliased edge ramp for v < OVERLAP_STEP; crisp opaque filament for full strokes
    const alpha =
      v < OVERLAP_STEP
        ? Math.round((v / OVERLAP_STEP) * 228)
        : Math.min(255, Math.round(230 + heat * 25));
    lut[v * 4] = r;
    lut[v * 4 + 1] = g;
    lut[v * 4 + 2] = b;
    lut[v * 4 + 3] = alpha;
  }
  return lut;
})();

/** Crisp CSS line width in screen pixels adapted to zoom level so streets stay razor-sharp. */
function strokeWidthForZoom(zoom: number): number {
  if (zoom <= 10) return 1.35;
  if (zoom <= 12) return 1.75;
  if (zoom <= 14) return 2.15;
  if (zoom <= 16) return 2.6;
  return 3.0;
}

/** Compute slightly padded viewport bounds clamped to valid Mercator latitude. */
function viewportBounds(m: L.Map): HeatBounds {
  const b = m.getBounds();
  const s = b.getSouth();
  const n = b.getNorth();
  const w = b.getWest();
  const e = b.getEast();
  const dLat = (n - s) * VIEW_PAD;
  const dLon = (e - w) * VIEW_PAD;
  return {
    south: Math.max(-MAX_MERCATOR_LAT, s - dLat),
    north: Math.min(MAX_MERCATOR_LAT, n + dLat),
    west: w - dLon,
    east: e + dLon,
  };
}

/**
 * Renders razor-sharp overlapping route polylines directly at the current map
 * viewport resolution using GPU-accelerated additive overlap counting (`lighter`),
 * then maps exact per-pixel overlap counts through the Strava-style fire ramp.
 *
 * Unlike a static world-bbox bitmap with box blur, every street and trail stays
 * 1-2 screen pixels sharp at every zoom level — even when a runner has routes
 * scattered across multiple countries.
 */
function drawViewportHeat(
  routes: PreparedRoute[],
  view: HeatBounds,
  cssW: number,
  cssH: number,
  zoom: number,
): HTMLCanvasElement {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const maxLong = routes.length >= 800 ? 1536 : MAX_VIEW_RASTER;
  const targetW = Math.max(1, Math.round(cssW * (1 + VIEW_PAD * 2) * dpr));
  const targetH = Math.max(1, Math.round(cssH * (1 + VIEW_PAD * 2) * dpr));
  const scaleDown = Math.min(1, maxLong / Math.max(targetW, targetH));
  const width = Math.max(64, Math.round(targetW * scaleDown));
  const height = Math.max(64, Math.round(targetH * scaleDown));

  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) return out;

  const nw = lonLatToWorld(view.north, view.west);
  const se = lonLatToWorld(view.south, view.east);
  const spanX = Math.max(MIN_SPAN, se.x - nw.x);
  const spanY = Math.max(MIN_SPAN, se.y - nw.y);
  const scaleX = width / spanX;
  const scaleY = height / spanY;

  // Pixel-space stroke width matching crisp screen pixels
  const pxScale = (width / Math.max(1, cssW * (1 + VIEW_PAD * 2)));
  const lineWidth = Math.max(1.2, strokeWidthForZoom(zoom) * pxScale);

  // Start opaque black so Canvas premultiplied alpha never amplifies anti-aliased edges
  // during getImageData() un-premultiplication. Zero-count pixels become transparent below.
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);

  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = `rgb(${OVERLAP_STEP}, ${OVERLAP_STEP}, ${OVERLAP_STEP})`;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Screen-space decimation threshold (skip sub-pixel micro-segments when zoomed out)
  const minStepSq = 0.65 * 0.65;
  let drawn = 0;

  for (let r = 0; r < routes.length; r++) {
    const route = routes[r];
    if (!boundsIntersect(route.bounds, view)) continue;

    const wCoords = route.world;
    const nPts = wCoords.length >> 1;
    if (nPts < 2) continue;

    ctx.beginPath();
    let prevX = (wCoords[0] - nw.x) * scaleX;
    let prevY = (wCoords[1] - nw.y) * scaleY;
    ctx.moveTo(prevX, prevY);

    for (let i = 1; i < nPts; i++) {
      const x = (wCoords[i * 2] - nw.x) * scaleX;
      const y = (wCoords[i * 2 + 1] - nw.y) * scaleY;
      const dx = x - prevX;
      const dy = y - prevY;
      if (i < nPts - 1 && dx * dx + dy * dy < minStepSq) continue;
      ctx.lineTo(x, y);
      prevX = x;
      prevY = y;
    }
    ctx.stroke();
    drawn++;
  }

  if (drawn === 0) {
    ctx.clearRect(0, 0, width, height);
    return out;
  }

  // Colorize exact per-pixel overlap counts via LUT in one tight pass
  const img = ctx.getImageData(0, 0, width, height);
  const data = img.data;
  const len = data.length;
  for (let i = 0; i < len; i += 4) {
    const v = data[i];
    if (v === 0) {
      data[i + 3] = 0;
      continue;
    }
    const lutAt = v * 4;
    data[i] = HEAT_RGBA_LUT[lutAt];
    data[i + 1] = HEAT_RGBA_LUT[lutAt + 1];
    data[i + 2] = HEAT_RGBA_LUT[lutAt + 2];
    data[i + 3] = HEAT_RGBA_LUT[lutAt + 3];
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.putImageData(img, 0, 0);

  return out;
}

/** Rasterises the current viewport and swaps the crisp overlay in, ignoring stale renders. */
function updateHeat(routes: PreparedRoute[], fitBounds?: HeatBounds | null): void {
  if (fitBounds) {
    currentFitBounds = L.latLngBounds(
      [fitBounds.south, fitBounds.west],
      [fitBounds.north, fitBounds.east],
    );
  }
  activePrepared = routes;
  if (!map) return;

  const token = ++renderToken;
  setRendering(true);
  cancelRenderFrames();

  renderFrames.push(
    requestAnimationFrame(() => {
      renderFrames.push(
        requestAnimationFrame(() => {
          renderFrames = [];
          if (token !== renderToken || !map) return;

          const size = map.getSize();
          if (size.x <= 0 || size.y <= 0) {
            setRendering(false);
            return;
          }
          const view = viewportBounds(map);
          const overlayBounds = L.latLngBounds(
            [view.south, view.west],
            [view.north, view.east],
          );
          const canvas = drawViewportHeat(activePrepared, view, size.x, size.y, map.getZoom());

          canvas.toBlob((blob) => {
            if (token !== renderToken || !map) return;
            if (!blob) {
              setRendering(false);
              return;
            }
            const url = URL.createObjectURL(blob);
            if (overlay) {
              map.removeLayer(overlay);
              overlay = null;
            }
            if (blobUrl) URL.revokeObjectURL(blobUrl);
            blobUrl = url;
            overlay = L.imageOverlay(url, overlayBounds, {
              opacity: prefs.opacity,
              interactive: false,
              className: 'heatmap-overlay',
            });
            overlay.addTo(map);
            setRendering(false);
          });
        }),
      );
    }),
  );
}

/** Builds the Esri dark tile layer and reveals the offline note after repeated tile errors. */
function buildTiles(): L.TileLayer {
  const layer = L.tileLayer(TILE_URL, {
    maxNativeZoom: 16,
    maxZoom: 18,
    attribution: TILE_ATTRIBUTION,
  });
  tileErrors = 0;
  layer.on('tileerror', () => {
    tileErrors += 1;
    if (tileErrors >= TILE_ERROR_THRESHOLD && noteEl) {
      noteEl.hidden = false;
      noteEl.textContent = t('heatmap_offline');
    }
  });
  tileLayer = layer;
  return layer;
}

/** Creates the Leaflet map, controls, tiles, and binds crisp viewport redraws on pan/zoom. */
function initMap(host: HTMLElement, routes: PreparedRoute[], bounds: HeatBounds): void {
  map = L.map(host, {
    zoomControl: false,
    attributionControl: true,
    minZoom: 3,
    maxZoom: 18,
    worldCopyJump: true,
    preferCanvas: true,
  });

  const boundsLatLng = L.latLngBounds(
    [bounds.south, bounds.west],
    [bounds.north, bounds.east],
  );
  currentFitBounds = boundsLatLng;
  activePrepared = routes;

  const size = map.getSize();
  if (savedView && !shouldRefit(savedView, bounds, { width: size.x, height: size.y })) {
    map.setView(savedView.center, savedView.zoom);
  } else {
    map.fitBounds(boundsLatLng, { padding: [24, 24] });
  }

  // Re-render razor-sharp routes for the new viewport whenever the user finishes panning/zooming.
  map.on('moveend', () => {
    if (!map) return;
    const centre = map.getCenter();
    savedView = { center: [centre.lat, centre.lng], zoom: map.getZoom() };
    if (activePrepared.length > 0) updateHeat(activePrepared);
  });

  map.on('resize', () => {
    if (map && activePrepared.length > 0) updateHeat(activePrepared);
  });

  L.control.zoom({ position: 'bottomright' }).addTo(map);

  const fitControl = new L.Control({ position: 'bottomright' });
  fitControl.onAdd = () => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'heatmap-fit';
    button.dataset.testid = 'heatmap-fit';
    button.textContent = t('heatmap_fit');
    button.title = t('heatmap_fit');
    button.setAttribute('aria-label', t('heatmap_fit'));
    L.DomEvent.disableClickPropagation(button);
    button.addEventListener('click', () => {
      if (currentFitBounds) map?.fitBounds(currentFitBounds, { padding: [24, 24] });
    });
    return button;
  };
  fitControl.addTo(map);

  const tiles = buildTiles();
  if (prefs.basemap) tiles.addTo(map);

  updateHeat(routes, bounds);
}

export function renderHeatmapTab(acts: Activity[]): HTMLElement {
  destroyHeatmap();
  prefs = loadPrefs();
  const routes = sanitizeRoutes(acts);
  const preparedAll = prepareRoutes(routes);
  const types = sportTypesFromRoutes(routes);

  const known = new Set(types.map((sport) => sport.type));
  const pruned = prefs.sports.filter((sport) => known.has(sport));
  if (pruned.length !== prefs.sports.length) {
    prefs.sports = pruned;
    savePrefs();
  }

  const tab = el('div', 'heatmap-tab', 'heatmap-tab');

  const field = el('div', 'heatmap-map', 'heatmap-map');
  field.setAttribute('role', 'region');
  field.setAttribute('aria-label', t('heatmap_region'));

  const panel = el('div', 'heatmap-panel', 'heatmap-panel');

  const head = el('div', 'heatmap-panel-head');
  const title = el('h2', 'heatmap-title');
  title.textContent = t('heatmap_title');
  const count = el('span', 'heatmap-count', 'heatmap-count');
  count.id = 'heatmap-count';
  head.append(title, count);
  panel.appendChild(head);

  const rendering = el('p', 'heatmap-rendering', 'heatmap-rendering');
  rendering.hidden = true;
  rendering.setAttribute('role', 'status');
  rendering.setAttribute('aria-live', 'polite');
  rendering.textContent = t('heatmap_rendering');
  panel.appendChild(rendering);

  const chips = el('div', 'heatmap-chips');
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', t('heatmap_sports'));

  const allChip = el('button', 'heatmap-chip', 'heatmap-chip-all');
  allChip.type = 'button';
  allChip.textContent = t('heatmap_all');

  const typeChips = types.map((sport) => {
    const chip = el('button', 'heatmap-chip', `heatmap-chip-${sport.type}`);
    chip.type = 'button';
    chip.dataset.sport = sport.type;
    chip.textContent = t('heatmap_chip', { type: sport.type, n: sport.count });
    return chip;
  });

  chips.append(allChip, ...typeChips);
  panel.appendChild(chips);

  const controls = el('div', 'heatmap-controls');

  const opacityField = el('label', 'heatmap-field');
  const opacityLabel = el('span', 'heatmap-field-label');
  opacityLabel.textContent = t('heatmap_opacity');
  const opacity = el('input', 'heatmap-opacity', 'heatmap-opacity');
  opacity.type = 'range';
  opacity.min = String(MIN_HEAT_OPACITY);
  opacity.max = String(MAX_HEAT_OPACITY);
  opacity.step = '0.05';
  opacity.value = String(prefs.opacity);
  opacity.setAttribute('aria-label', t('heatmap_opacity'));
  opacityField.append(opacityLabel, opacity);

  const basemapField = el('label', 'heatmap-toggle');
  const basemap = el('input', 'heatmap-basemap', 'heatmap-basemap');
  basemap.type = 'checkbox';
  basemap.checked = prefs.basemap;
  basemap.setAttribute('aria-label', t('heatmap_basemap'));
  const basemapLabel = el('span', 'heatmap-toggle-label');
  basemapLabel.textContent = t('heatmap_basemap');
  basemapField.append(basemap, basemapLabel);

  controls.append(opacityField, basemapField);
  panel.appendChild(controls);

  const densityHint = el('p', 'heatmap-hint');
  densityHint.textContent = t('heatmap_density');
  panel.appendChild(densityHint);

  const hint = el('p', 'heatmap-hint');
  hint.textContent = t('heatmap_local');
  panel.appendChild(hint);

  const note = el('p', 'heatmap-note', 'heatmap-note');
  note.hidden = true;
  panel.appendChild(note);

  const legend = el('div', 'heatmap-legend');
  const less = el('span', 'heatmap-legend-label');
  less.textContent = t('heatmap_less');
  const ramp = el('span', 'heatmap-ramp');
  ramp.setAttribute('aria-hidden', 'true');
  const more = el('span', 'heatmap-legend-label');
  more.textContent = t('heatmap_more');
  legend.append(less, ramp, more);

  field.append(panel, legend);

  let emptyEl: HTMLElement | null = null;

  function showEmpty(): void {
    if (emptyEl) return;
    emptyEl = el('div', 'heatmap-empty', 'heatmap-empty');
    const emptyIcon = el('span', 'heatmap-empty-icon');
    emptyIcon.setAttribute('aria-hidden', 'true');
    emptyIcon.innerHTML = icon('map', 28);
    const emptyText = el('span', 'heatmap-empty-text');
    emptyText.textContent = t('routes_hint');
    emptyEl.append(emptyIcon, emptyText);
    field.appendChild(emptyEl);
  }

  function hideEmpty(): void {
    if (!emptyEl) return;
    emptyEl.remove();
    emptyEl = null;
  }

  function setCount(n: number): void {
    count.textContent = n === 1 ? t('heatmap_routes_one') : t('heatmap_routes_many', { n });
  }

  function visibleSanitized(): SanitizedRoute[] {
    return prefs.sports.length === 0
      ? routes
      : routes.filter((route) => prefs.sports.includes(route.type));
  }

  function visiblePrepared(): PreparedRoute[] {
    return prefs.sports.length === 0
      ? preparedAll
      : preparedAll.filter((route) => prefs.sports.includes(route.type));
  }

  function syncChips(): void {
    allChip.setAttribute('aria-pressed', String(prefs.sports.length === 0));
    for (const chip of typeChips) {
      chip.setAttribute('aria-pressed', String(prefs.sports.includes(chip.dataset.sport ?? '')));
    }
  }

  function applyFilter(): void {
    syncChips();
    const listSanitized = visibleSanitized();
    const listPrepared = visiblePrepared();
    setCount(listPrepared.length);
    if (listPrepared.length === 0) {
      showEmpty();
      cancelRenderFrames();
      renderToken += 1;
      setRendering(false);
      currentFitBounds = null;
      activePrepared = [];
      if (map && overlay) {
        map.removeLayer(overlay);
        overlay = null;
      }
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
        blobUrl = null;
      }
      return;
    }
    hideEmpty();
    if (!map) return;
    const filteredBounds = computeClusterBounds(listSanitized);
    updateHeat(listPrepared, filteredBounds);
  }

  allChip.addEventListener('click', () => {
    prefs.sports = [];
    savePrefs();
    applyFilter();
  });
  for (const chip of typeChips) {
    chip.addEventListener('click', () => {
      const sport = chip.dataset.sport ?? '';
      prefs.sports = prefs.sports.includes(sport)
        ? prefs.sports.filter((entry) => entry !== sport)
        : [...prefs.sports, sport];
      savePrefs();
      applyFilter();
    });
  }

  opacity.addEventListener('input', () => {
    prefs.opacity = clampOpacity(opacity.valueAsNumber);
    applyPrefs();
    overlay?.setOpacity(prefs.opacity);
    savePrefs();
  });
  basemap.addEventListener('change', () => {
    prefs.basemap = basemap.checked;
    applyPrefs();
    savePrefs();
    if (!map || !tileLayer) return;
    if (prefs.basemap) tileLayer.addTo(map);
    else map.removeLayer(tileLayer);
  });
  tab.appendChild(field);
  mapEl = field;
  noteEl = note;
  renderingEl = rendering;
  applyPrefs();

  const initialSanitized = visibleSanitized();
  const initialPrepared = visiblePrepared();
  syncChips();
  setCount(initialPrepared.length);

  if (initialPrepared.length === 0) {
    field.classList.add('is-empty');
    showEmpty();
  }

  if (initialPrepared.length > 0) {
    const bounds = computeClusterBounds(initialSanitized);
    if (bounds) {
      pendingFrame = requestAnimationFrame(() => {
        pendingFrame = 0;
        if (!field.isConnected) return;
        initMap(field, initialPrepared, bounds);
      });
    }
  }

  return tab;
}

export function destroyHeatmap(): void {
  if (pendingFrame) {
    cancelAnimationFrame(pendingFrame);
    pendingFrame = 0;
  }
  cancelRenderFrames();
  renderToken += 1;
  activePrepared = [];

  if (map) {
    map.remove();
    map = null;
  }
  overlay = null;
  tileLayer = null;
  tileErrors = 0;
  noteEl = null;
  renderingEl = null;
  currentFitBounds = null;

  if (blobUrl) {
    URL.revokeObjectURL(blobUrl);
    blobUrl = null;
  }

  mapEl = null;
}
