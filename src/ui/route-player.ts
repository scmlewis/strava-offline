import type { Activity, Units } from '../data/types';
import { icon } from '../icons';

const KM_PER_MI = 1.60934;

export interface RouteProjection {
  points: Array<[number, number]>;
  cumLengths: number[];
  totalLength: number;
}

/**
 * Projects lat/lon coordinates into a centered SVG box while preserving true
 * geographic aspect ratio (cosine-latitude correction).
 */
export function projectRoute(route: [number, number][], W: number, H: number, pad = 14): RouteProjection {
  const lats = route.map((r) => r[0]);
  const lons = route.map((r) => r[1]);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const midLatRad = (((minLat + maxLat) / 2) * Math.PI) / 180;
  const cosLat = Math.max(0.2, Math.cos(midLatRad));

  const spanY = maxLat - minLat || 1e-6;
  const spanX = (maxLon - minLon) * cosLat || 1e-6;
  const scale = Math.min((W - 2 * pad) / spanX, (H - 2 * pad) / spanY);
  const offsetX = (W - spanX * scale) / 2;
  const offsetY = (H - spanY * scale) / 2;

  const points: Array<[number, number]> = route.map(([lat, lon]) => [
    offsetX + (lon - minLon) * cosLat * scale,
    offsetY + (maxLat - lat) * scale,
  ]);

  const cumLengths: number[] = [0];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const dx = points[i][0] - points[i - 1][0];
    const dy = points[i][1] - points[i - 1][1];
    total += Math.hypot(dx, dy);
    cumLengths.push(total);
  }

  return { points, cumLengths, totalLength: total || 1 };
}

function pointAtFraction(proj: RouteProjection, frac: number): [number, number] {
  const clamped = Math.max(0, Math.min(1, frac));
  const target = clamped * proj.totalLength;
  const { points, cumLengths } = proj;
  if (points.length === 1) return points[0];
  for (let i = 1; i < cumLengths.length; i++) {
    if (cumLengths[i] >= target) {
      const seg = cumLengths[i] - cumLengths[i - 1] || 1;
      const t = (target - cumLengths[i - 1]) / seg;
      return [
        points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t,
        points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t,
      ];
    }
  }
  return points[points.length - 1];
}

function fmtElapsed(min: number): string {
  const totalSec = Math.max(0, Math.round(min * 60));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export interface RoutePlayerHandle {
  el: HTMLElement;
  seekTo: (frac: number) => void;
  destroy: () => void;
}

/**
 * Interactive GPS route replay widget with Play/Pause animation, scrubber slider,
 * progressive trail highlight, and live distance/time readout.
 */
export function createRoutePlayer(
  activity: Activity,
  units: Units,
  onProgress?: (frac: number) => void,
): RoutePlayerHandle {
  const route = activity.route!;
  const W = 380;
  const H = 210;
  const proj = projectRoute(route, W, H, 16);
  const ptsStr = proj.points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const start = proj.points[0];
  const end = proj.points[proj.points.length - 1];

  const el = document.createElement('div');
  el.className = 'det-route route-player';
  el.dataset.testid = 'route-player';

  el.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" class="route-svg route-player-svg" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <polyline points="${ptsStr}" fill="none" stroke="var(--outline-strong)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      <polyline class="rp-progress" points="${ptsStr}" fill="none" stroke="var(--accent)" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"
        stroke-dasharray="${proj.totalLength.toFixed(1)}" stroke-dashoffset="0" />
      <circle cx="${start[0].toFixed(1)}" cy="${start[1].toFixed(1)}" r="4" fill="#34d399" stroke="var(--surface-container-lowest)" stroke-width="1.5"/>
      <circle cx="${end[0].toFixed(1)}" cy="${end[1].toFixed(1)}" r="4" fill="#fbbf24" stroke="var(--surface-container-lowest)" stroke-width="1.5"/>
      <circle class="rp-glow" cx="${end[0].toFixed(1)}" cy="${end[1].toFixed(1)}" r="10" fill="var(--accent)" opacity="0.24"/>
      <circle class="rp-runner" cx="${end[0].toFixed(1)}" cy="${end[1].toFixed(1)}" r="5" fill="var(--fg)" stroke="var(--accent)" stroke-width="2.5"/>
    </svg>
    <div class="rp-controls">
      <button type="button" class="rp-play-btn" data-testid="route-play-btn" aria-label="Play route replay">
        ${icon('play', 14)}
      </button>
      <input type="range" class="rp-scrub" data-testid="route-scrub" min="0" max="1000" value="1000" aria-label="Scrub route progress" />
      <span class="rp-readout" data-testid="route-readout"></span>
    </div>
  `;

  const progressLine = el.querySelector<SVGPolylineElement>('.rp-progress')!;
  const runnerDot = el.querySelector<SVGCircleElement>('.rp-runner')!;
  const runnerGlow = el.querySelector<SVGCircleElement>('.rp-glow')!;
  const playBtn = el.querySelector<HTMLButtonElement>('.rp-play-btn')!;
  const scrub = el.querySelector<HTMLInputElement>('.rp-scrub')!;
  const readout = el.querySelector<HTMLSpanElement>('.rp-readout')!;

  let frac = 1;
  let playing = false;
  let rafId = 0;
  let lastTs = 0;
  const DURATION_MS = 6000;

  const renderAt = (f: number) => {
    frac = Math.max(0, Math.min(1, f));
    const [rx, ry] = pointAtFraction(proj, frac);
    progressLine.setAttribute('stroke-dashoffset', (proj.totalLength * (1 - frac)).toFixed(1));
    runnerDot.setAttribute('cx', rx.toFixed(1));
    runnerDot.setAttribute('cy', ry.toFixed(1));
    runnerGlow.setAttribute('cx', rx.toFixed(1));
    runnerGlow.setAttribute('cy', ry.toFixed(1));
    scrub.value = String(Math.round(frac * 1000));

    const distStr =
      activity.distanceKm != null
        ? `${((units.dist === 'mi' ? activity.distanceKm / KM_PER_MI : activity.distanceKm) * frac).toFixed(1)} ${units.dist}`
        : `${Math.round(frac * 100)}%`;
    const timeStr = activity.movingTimeMin != null ? ` · ${fmtElapsed(activity.movingTimeMin * frac)}` : '';
    readout.textContent = `${distStr}${timeStr}`;
    onProgress?.(frac);
  };

  const stop = () => {
    playing = false;
    cancelAnimationFrame(rafId);
    playBtn.innerHTML = icon('play', 14);
    playBtn.setAttribute('aria-label', 'Play route replay');
  };

  const step = (ts: number) => {
    if (!playing) return;
    if (!lastTs) lastTs = ts;
    const dt = ts - lastTs;
    lastTs = ts;
    const next = frac + dt / DURATION_MS;
    if (next >= 1) {
      renderAt(1);
      stop();
      return;
    }
    renderAt(next);
    rafId = requestAnimationFrame(step);
  };

  playBtn.addEventListener('click', () => {
    if (playing) {
      stop();
      return;
    }
    if (frac >= 0.995) renderAt(0);
    playing = true;
    lastTs = 0;
    playBtn.innerHTML = icon('pause', 14);
    playBtn.setAttribute('aria-label', 'Pause route replay');
    rafId = requestAnimationFrame(step);
  });

  scrub.addEventListener('input', () => {
    if (playing) stop();
    renderAt(Number(scrub.value) / 1000);
  });

  renderAt(1);

  return {
    el,
    seekTo: (f: number) => {
      if (playing) stop();
      renderAt(f);
    },
    destroy: () => {
      playing = false;
      cancelAnimationFrame(rafId);
    },
  };
}
