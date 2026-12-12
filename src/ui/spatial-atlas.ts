import type { Activity, Units } from '../data/types';
import {
  computeClusterBounds,
  computeRouteBounds,
  densityValue,
  heatColor,
  lonLatToWorld,
  sanitizeRoutes,
  type HeatBounds,
} from '../data/heatmap';
import { esc } from '../utils';

interface ProjectedAtlasRoute {
  id: string;
  bounds: HeatBounds;
  world: Float64Array;
  worldBox: { minX: number; maxX: number; minY: number; maxY: number };
}

interface CameraRect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

const OVERLAP_STEP = 5;

const ATLAS_LUT: Uint8Array = (() => {
  const lut = new Uint8Array(256 * 4);
  for (let v = 1; v < 256; v++) {
    const count = v / OVERLAP_STEP;
    const heat = densityValue(count);
    const [r, g, b] = heatColor(heat);
    const alpha =
      v < OVERLAP_STEP
        ? Math.round((v / OVERLAP_STEP) * 215)
        : Math.min(255, Math.round(218 + heat * 37));
    lut[v * 4] = r;
    lut[v * 4 + 1] = g;
    lut[v * 4 + 2] = b;
    lut[v * 4 + 3] = alpha;
  }
  return lut;
})();

function boundsToWorldRect(b: HeatBounds, padRatio = 0.22): CameraRect {
  const nw = lonLatToWorld(b.north, b.west);
  const se = lonLatToWorld(b.south, b.east);
  const w = Math.max(1e-6, se.x - nw.x);
  const h = Math.max(1e-6, se.y - nw.y);
  const px = w * padRatio;
  const py = h * padRatio;
  return {
    minX: nw.x - px,
    maxX: se.x + px,
    minY: nw.y - py,
    maxY: se.y + py,
  };
}

/** Adjusts camera rect to match canvas aspect ratio without distorting routes. */
function fitAspect(rect: CameraRect, aspect: number): CameraRect {
  const cx = (rect.minX + rect.maxX) / 2;
  const cy = (rect.minY + rect.maxY) / 2;
  let w = Math.max(1e-6, rect.maxX - rect.minX);
  let h = Math.max(1e-6, rect.maxY - rect.minY);
  if (w / h > aspect) {
    h = w / aspect;
  } else {
    w = h * aspect;
  }
  return {
    minX: cx - w / 2,
    maxX: cx + w / 2,
    minY: cy - h / 2,
    maxY: cy + h / 2,
  };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function isLightTheme(): boolean {
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'light') return true;
  if (attr === 'dark') return false;
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ?? false;
}

function accentColor(): string {
  return getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#34d399';
}

export class SpatialAtlas {
  private container: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private pillEl: HTMLElement;
  private routes: ProjectedAtlasRoute[] = [];
  private routeById = new Map<string, ProjectedAtlasRoute>();
  private homeRect: CameraRect | null = null;
  private cam: CameraRect | null = null;
  private camFrom: CameraRect | null = null;
  private camTo: CameraRect | null = null;
  private animStart = 0;
  private animDuration = 480;
  private focusedRoute: ProjectedAtlasRoute | null = null;
  private rafId = 0;
  private pulsePhase = 0;
  private lastTick = 0;
  private paused = false;
  private peekMode = false;
  private baseCache: HTMLCanvasElement | null = null;
  private baseCacheKey = '';
  private units: Units = { dist: 'km', pace: 'min/km' };
  private onResizeBound: () => void;

  constructor() {
    this.container = document.createElement('div');
    this.container.id = 'spatial-atlas';
    this.container.className = 'spatial-atlas';
    this.container.dataset.testid = 'spatial-atlas';
    this.container.setAttribute('aria-hidden', 'true');

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'spatial-atlas-canvas';
    this.container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });

    this.pillEl = document.createElement('div');
    this.pillEl.id = 'spatial-focus-pill';
    this.pillEl.className = 'spatial-focus-pill';
    this.pillEl.dataset.testid = 'spatial-focus-pill';
    this.pillEl.hidden = true;

    document.body.prepend(this.container);
    document.body.appendChild(this.pillEl);

    this.onResizeBound = () => {
      this.baseCacheKey = '';
      this.resizeCanvas();
      this.renderFrame(performance.now());
    };
    window.addEventListener('resize', this.onResizeBound, { passive: true });
    this.resizeCanvas();
  }

  private resizeCanvas(): void {
    const dpr = Math.min(1.75, window.devicePixelRatio || 1);
    const w = Math.max(320, window.innerWidth);
    const h = Math.max(320, window.innerHeight);
    const cw = Math.round(w * dpr);
    const ch = Math.round(h * dpr);
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
  }

  public setUnits(u: Units): void {
    this.units = u;
  }

  public setPaused(p: boolean): void {
    this.paused = p;
    this.container.dataset.paused = String(p);
    if (p) {
      this.stopLoop();
      this.pillEl.hidden = true;
    } else {
      this.renderFrame(performance.now());
      if (this.focusedRoute) this.startLoop();
    }
  }

  public setPeekMode(active: boolean): void {
    this.peekMode = active;
    document.documentElement.dataset.mapPeek = active ? 'true' : 'false';
    this.baseCacheKey = '';
    this.renderFrame(performance.now());
  }

  public isPeekMode(): boolean {
    return this.peekMode;
  }

  public updateActivities(acts: Activity[]): void {
    const sanitized = sanitizeRoutes(acts);
    const next: ProjectedAtlasRoute[] = [];
    const byId = new Map<string, ProjectedAtlasRoute>();

    for (const r of sanitized) {
      if (r.points.length < 2) continue;
      const world = new Float64Array(r.points.length * 2);
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < r.points.length; i++) {
        const [lat, lon] = r.points[i];
        const w = lonLatToWorld(lat, lon);
        world[i * 2] = w.x;
        world[i * 2 + 1] = w.y;
        if (w.x < minX) minX = w.x;
        if (w.x > maxX) maxX = w.x;
        if (w.y < minY) minY = w.y;
        if (w.y > maxY) maxY = w.y;
      }
      const proj: ProjectedAtlasRoute = {
        id: r.id,
        bounds: computeRouteBounds(r.points),
        world,
        worldBox: { minX, maxX, minY, maxY },
      };
      next.push(proj);
      byId.set(r.id, proj);
    }

    this.routes = next;
    this.routeById = byId;
    this.container.dataset.hasRoutes = String(next.length > 0);
    this.baseCacheKey = '';

    const cluster = computeClusterBounds(sanitized);
    this.homeRect = cluster ? boundsToWorldRect(cluster, 0.28) : null;
    this.focusedRoute = null;
    this.pillEl.hidden = true;
    this.cam = this.homeRect ? { ...this.homeRect } : null;
    this.camFrom = null;
    this.camTo = null;
    this.stopLoop();
    this.renderFrame(performance.now());
  }

  /** Smoothly flies the spatial backdrop camera to highlight a specific activity route. */
  public focusActivity(act: Activity | null): void {
    if (this.paused) return;
    if (!act) {
      if (!this.focusedRoute) return;
      this.focusedRoute = null;
      this.pillEl.hidden = true;
      if (this.homeRect && this.cam) {
        this.animateCameraTo(this.homeRect, 420);
      } else {
        this.stopLoop();
        this.renderFrame(performance.now());
      }
      return;
    }

    const proj = this.routeById.get(act.id);
    if (!proj) return;
    if (this.focusedRoute?.id === proj.id) return;

    this.focusedRoute = proj;
    this.updateFocusPill(act);

    const target = boundsToWorldRect(proj.bounds, 0.55);
    if (this.cam) {
      this.animateCameraTo(target, 480);
    } else {
      this.cam = target;
      this.startLoop();
    }
  }

  private updateFocusPill(act: Activity): void {
    const km = act.distanceKm;
    const dist =
      km != null
        ? this.units.dist === 'mi'
          ? `${(km / 1.60934).toFixed(1)} mi`
          : `${km.toFixed(1)} km`
        : '';
    const name = act.name || act.type || 'Route';
    this.pillEl.innerHTML = `
      <span class="spatial-pill-dot" aria-hidden="true"></span>
      <span class="spatial-pill-lbl">Route Lock</span>
      <strong class="spatial-pill-name">${esc(name)}</strong>
      ${dist ? `<span class="spatial-pill-meta">${esc(dist)} · ${esc(act.date)}</span>` : `<span class="spatial-pill-meta">${esc(act.date)}</span>`}
    `;
    this.pillEl.hidden = false;
  }

  private animateCameraTo(target: CameraRect, durationMs: number): void {
    if (!this.cam) {
      this.cam = { ...target };
      this.renderFrame(performance.now());
      return;
    }
    this.camFrom = { ...this.cam };
    this.camTo = { ...target };
    this.animStart = performance.now();
    this.animDuration = durationMs;
    this.startLoop();
  }

  private startLoop(): void {
    if (this.rafId) return;
    this.lastTick = performance.now();
    const tick = (now: number) => {
      this.rafId = 0;
      if (this.paused) return;

      const dt = Math.min(64, Math.max(0, now - this.lastTick));
      this.lastTick = now;

      let keepRunning = false;
      if (this.camFrom && this.camTo) {
        const elapsed = now - this.animStart;
        const rawT = Math.min(1, elapsed / this.animDuration);
        const ease = 1 - Math.pow(1 - rawT, 3);
        this.cam = {
          minX: lerp(this.camFrom.minX, this.camTo.minX, ease),
          maxX: lerp(this.camFrom.maxX, this.camTo.maxX, ease),
          minY: lerp(this.camFrom.minY, this.camTo.minY, ease),
          maxY: lerp(this.camFrom.maxY, this.camTo.maxY, ease),
        };
        if (rawT >= 1) {
          this.camFrom = null;
          this.camTo = null;
        } else {
          keepRunning = true;
        }
      }

      if (this.focusedRoute) {
        this.pulsePhase = (this.pulsePhase + dt * 0.00022) % 1;
        keepRunning = true;
      }

      this.renderFrame(now);
      if (keepRunning) {
        this.rafId = requestAnimationFrame(tick);
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  public redrawTheme(): void {
    this.baseCacheKey = '';
    this.renderFrame(performance.now());
  }

  private renderBaseHeatmap(rect: CameraRect, w: number, h: number, light: boolean): HTMLCanvasElement {
    const key = `${w}x${h}:${rect.minX.toFixed(6)}:${rect.maxX.toFixed(6)}:${rect.minY.toFixed(6)}:${rect.maxY.toFixed(6)}:${this.routes.length}:${light ? 'L' : 'D'}`;
    if (this.baseCache && this.baseCacheKey === key) return this.baseCache;

    const c = this.baseCache ?? document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return c;

    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);

    const spanX = Math.max(1e-9, rect.maxX - rect.minX);
    const spanY = Math.max(1e-9, rect.maxY - rect.minY);
    const sx = w / spanX;
    const sy = h / spanY;

    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = `rgb(${OVERLAP_STEP}, ${OVERLAP_STEP}, ${OVERLAP_STEP})`;
    ctx.lineWidth = Math.max(1.5, Math.min(3.2, w / 680));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const minStepSq = 1.2;
    for (let r = 0; r < this.routes.length; r++) {
      const route = this.routes[r];
      const wb = route.worldBox;
      if (wb.maxX < rect.minX || wb.minX > rect.maxX || wb.maxY < rect.minY || wb.minY > rect.maxY) {
        continue;
      }
      const pts = route.world;
      const n = pts.length >> 1;
      if (n < 2) continue;

      ctx.beginPath();
      let px = (pts[0] - rect.minX) * sx;
      let py = (pts[1] - rect.minY) * sy;
      ctx.moveTo(px, py);
      for (let i = 1; i < n; i++) {
        const x = (pts[i * 2] - rect.minX) * sx;
        const y = (pts[i * 2 + 1] - rect.minY) * sy;
        const dx = x - px;
        const dy = y - py;
        if (i < n - 1 && dx * dx + dy * dy < minStepSq) continue;
        ctx.lineTo(x, y);
        px = x;
        py = y;
      }
      ctx.stroke();
    }

    const img = ctx.getImageData(0, 0, w, h);
    const pxData = img.data;
    for (let i = 0; i < pxData.length; i += 4) {
      const v = pxData[i];
      if (v === 0) {
        pxData[i + 3] = 0;
        continue;
      }
      const off = v * 4;
      if (light) {
        // Slightly deeper amber/coral contrast on light parchment canvas
        pxData[i] = Math.round(ATLAS_LUT[off] * 0.85);
        pxData[i + 1] = Math.round(ATLAS_LUT[off + 1] * 0.56);
        pxData[i + 2] = Math.round(ATLAS_LUT[off + 2] * 0.25);
        pxData[i + 3] = Math.round(ATLAS_LUT[off + 3] * 0.72);
      } else {
        pxData[i] = ATLAS_LUT[off];
        pxData[i + 1] = ATLAS_LUT[off + 1];
        pxData[i + 2] = ATLAS_LUT[off + 2];
        pxData[i + 3] = ATLAS_LUT[off + 3];
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.putImageData(img, 0, 0);

    this.baseCache = c;
    this.baseCacheKey = key;
    return c;
  }

  private renderFrame(_now: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const light = isLightTheme();

    ctx.clearRect(0, 0, w, h);

    // 1. Subtle coordinate grid for Spatial OS map canvas feel
    const gridStep = Math.max(64, Math.round(Math.min(w, h) / 10));
    ctx.strokeStyle = light ? 'rgba(15, 23, 42, 0.045)' : 'rgba(148, 163, 184, 0.055)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = gridStep; x < w; x += gridStep) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, h);
    }
    for (let y = gridStep; y < h; y += gridStep) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(w, y + 0.5);
    }
    ctx.stroke();

    if (!this.cam || this.routes.length === 0) return;

    const view = fitAspect(this.cam, w / h);
    const isAnimating = Boolean(this.camFrom && this.camTo);

    // 2. Draw route network (cached when camera is stationary; fast direct draw during fly-to)
    ctx.save();
    const baseAlpha = this.peekMode
      ? light
        ? 0.92
        : 0.98
      : this.focusedRoute
        ? light
          ? 0.22
          : 0.3
        : light
          ? 0.42
          : 0.62;
    ctx.globalAlpha = baseAlpha;

    if (!isAnimating) {
      const cached = this.renderBaseHeatmap(view, w, h, light);
      ctx.drawImage(cached, 0, 0);
    } else {
      // Fast lightweight polyline pass during 60fps camera fly-to animation
      const sx = w / Math.max(1e-9, view.maxX - view.minX);
      const sy = h / Math.max(1e-9, view.maxY - view.minY);
      ctx.strokeStyle = light ? 'rgba(234, 88, 12, 0.48)' : 'rgba(251, 146, 60, 0.52)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      const maxFlyRoutes = Math.min(this.routes.length, 160);
      for (let r = 0; r < maxFlyRoutes; r++) {
        const pts = this.routes[r].world;
        const n = pts.length >> 1;
        if (n < 2) continue;
        ctx.moveTo((pts[0] - view.minX) * sx, (pts[1] - view.minY) * sy);
        const step = Math.max(1, Math.floor(n / 28));
        for (let i = step; i < n; i += step) {
          ctx.lineTo((pts[i * 2] - view.minX) * sx, (pts[i * 2 + 1] - view.minY) * sy);
        }
      }
      ctx.stroke();
    }
    ctx.restore();

    // 3. Draw neon highlighted route + animated moving runner pulse when focusing an activity
    if (this.focusedRoute) {
      const pts = this.focusedRoute.world;
      const n = pts.length >> 1;
      if (n >= 2) {
        const sx = w / Math.max(1e-9, view.maxX - view.minX);
        const sy = h / Math.max(1e-9, view.maxY - view.minY);
        const accent = accentColor();

        const tracePath = () => {
          ctx.beginPath();
          ctx.moveTo((pts[0] - view.minX) * sx, (pts[1] - view.minY) * sy);
          for (let i = 1; i < n; i++) {
            ctx.lineTo((pts[i * 2] - view.minX) * sx, (pts[i * 2 + 1] - view.minY) * sy);
          }
        };

        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        // Outer neon bloom
        ctx.strokeStyle = accent;
        ctx.globalAlpha = light ? 0.28 : 0.42;
        ctx.lineWidth = 11;
        tracePath();
        ctx.stroke();

        // Crisp luminous core
        ctx.globalAlpha = 0.98;
        ctx.strokeStyle = light ? accent : '#ffffff';
        ctx.lineWidth = 3.2;
        tracePath();
        ctx.stroke();

        // Animated moving pulse beacon along the route
        const fIdx = this.pulsePhase * (n - 1);
        const i0 = Math.floor(fIdx);
        const i1 = Math.min(n - 1, i0 + 1);
        const frac = fIdx - i0;
        const bx = (lerp(pts[i0 * 2], pts[i1 * 2], frac) - view.minX) * sx;
        const by = (lerp(pts[i0 * 2 + 1], pts[i1 * 2 + 1], frac) - view.minY) * sy;

        ctx.beginPath();
        ctx.arc(bx, by, 13, 0, Math.PI * 2);
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.28;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(bx, by, 5.2, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.globalAlpha = 1;
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = accent;
        ctx.stroke();

        ctx.restore();
      }
    }

    // 4. Soft radial readability vignette (eases out in Map Peek mode)
    if (!this.peekMode) {
      const grad = ctx.createRadialGradient(
        w * 0.5,
        h * 0.45,
        Math.min(w, h) * 0.16,
        w * 0.5,
        h * 0.5,
        Math.max(w, h) * 0.72,
      );
      if (light) {
        grad.addColorStop(0, 'rgba(244, 246, 249, 0.22)');
        grad.addColorStop(1, 'rgba(244, 246, 249, 0.76)');
      } else {
        grad.addColorStop(0, 'rgba(9, 12, 16, 0.16)');
        grad.addColorStop(1, 'rgba(9, 12, 16, 0.78)');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }
  }
}

let singleton: SpatialAtlas | null = null;

export function getSpatialAtlas(): SpatialAtlas {
  if (!singleton) singleton = new SpatialAtlas();
  return singleton;
}
