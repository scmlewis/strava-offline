import type { Activity, Units } from '../data/types';
import type { ZonesConfig } from '../data/zones';
import { activityTSS, histogramSeconds, secondsInZone } from '../data/analyze';
import { projectRoute } from './route-player';

const KM_PER_MI = 1.60934;
const ZONE_COLORS = ['#7a8299', '#34d399', '#fbbf24', '#fb923c', '#f87171'];

function fmtDist(km: number | null, units: Units): string {
  if (km == null) return '—';
  const v = units.dist === 'mi' ? km / KM_PER_MI : km;
  return `${v.toFixed(2)} ${units.dist}`;
}

function fmtPace(a: Activity, units: Units): string {
  if (!a.distanceKm || !a.movingTimeMin) return '—';
  let sec = (a.movingTimeMin * 60) / a.distanceKm;
  if (units.pace === 'min/mi') sec *= KM_PER_MI;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s === 60 ? 0 : s).padStart(2, '0')} ${units.pace}`;
}

function fmtTime(min: number | null): string {
  if (min == null) return '—';
  const totalSec = Math.round(min * 60);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
}

export function formatCadence(a: Activity): string {
  if (a.cadence == null || a.cadence <= 0) return '—';
  const isRun = /run/i.test(a.type || '');
  if (isRun) {
    const spm = a.cadence < 120 ? Math.round(a.cadence * 2) : Math.round(a.cadence);
    return `${spm} spm`;
  }
  return `${Math.round(a.cadence)} rpm`;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Renders a 1080x1350 (4:5 portrait) athletic shareable PNG poster for a single
 * activity completely offline using HTML5 Canvas.
 */
export function buildRunCardCanvas(
  a: Activity,
  cfg: ZonesConfig,
  units: Units,
): HTMLCanvasElement {
  const W = 1080;
  const H = 1350;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  const accent =
    getComputedStyle(document.documentElement).getPropertyValue('--primary').trim() || '#34d399';

  // Background gradient
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#090d12');
  bg.addColorStop(1, '#101722');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Subtle ambient glow
  const glow = ctx.createRadialGradient(W * 0.78, H * 0.14, 20, W * 0.78, H * 0.14, 540);
  glow.addColorStop(0, accent + '30');
  glow.addColorStop(1, 'transparent');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Subtle stadium grid lines
  ctx.strokeStyle = 'rgba(226, 234, 248, 0.04)';
  ctx.lineWidth = 1;
  for (let x = 72; x < W; x += 72) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
  }
  for (let y = 72; y < H; y += 72) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }

  // Outer subtle border frame
  roundRect(ctx, 36, 36, W - 72, H - 72, 36);
  ctx.strokeStyle = 'rgba(226, 234, 248, 0.12)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Header brand + date
  ctx.fillStyle = accent;
  ctx.font = '700 22px "JetBrains Mono", monospace';
  ctx.fillText('STRAVA · OFFLINE ANALYZER', 80, 108);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 22px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`${a.date || ''} · ${(a.type || 'RUN').toUpperCase()}`, W - 80, 108);
  ctx.textAlign = 'left';

  // Activity title (truncate gracefully if long)
  const title = (a.name || a.type || 'Run').slice(0, 34);
  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 54px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(title, 80, 188);

  // Route panel
  const mapX = 80;
  const mapY = 232;
  const mapW = W - 160;
  const mapH = 490;
  roundRect(ctx, mapX, mapY, mapW, mapH, 28);
  ctx.fillStyle = 'rgba(7, 10, 15, 0.72)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(226, 234, 248, 0.1)';
  ctx.lineWidth = 2;
  ctx.stroke();

  if (a.route && a.route.length > 1) {
    const proj = projectRoute(a.route, mapW, mapH, 54);
    // Glow pass
    ctx.save();
    ctx.translate(mapX, mapY);
    ctx.beginPath();
    proj.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.strokeStyle = accent + '44';
    ctx.lineWidth = 18;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Crisp core stroke
    const routeGrad = ctx.createLinearGradient(0, 0, mapW, mapH);
    routeGrad.addColorStop(0, accent);
    routeGrad.addColorStop(1, '#fbbf24');
    ctx.strokeStyle = routeGrad;
    ctx.lineWidth = 7;
    ctx.stroke();

    // Start & finish markers
    const [sx, sy] = proj.points[0];
    const [ex, ey] = proj.points[proj.points.length - 1];
    ctx.fillStyle = '#34d399';
    ctx.beginPath();
    ctx.arc(sx, sy, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.arc(ex, ey, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else {
    // Minimalist stadium oval graphic for indoor/no-GPS runs
    ctx.save();
    ctx.strokeStyle = accent + '88';
    ctx.lineWidth = 6;
    roundRect(ctx, mapX + 180, mapY + 120, mapW - 360, mapH - 240, 120);
    ctx.stroke();
    ctx.fillStyle = '#64748b';
    ctx.font = '600 24px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('INDOOR / NO GPS TRACK', W / 2, mapY + mapH / 2 + 8);
    ctx.restore();
  }

  // Telemetry stats grid (2 rows x 3 cols)
  const tss = activityTSS(a, cfg);
  const cadStr = formatCadence(a);
  const stats: Array<[string, string]> = [
    ['DISTANCE', fmtDist(a.distanceKm, units)],
    ['AVG PACE', fmtPace(a, units)],
    ['MOVING TIME', fmtTime(a.movingTimeMin)],
    ['ELEVATION', a.elevationGainM != null ? `${Math.round(a.elevationGainM)} m` : '—'],
    ['AVG HR', a.avgHr != null ? `${Math.round(a.avgHr)} bpm` : '—'],
    cadStr !== '—'
      ? ['CADENCE', cadStr]
      : ['TSS LOAD', tss != null ? tss.toFixed(0) : '—'],
  ];

  const cardW = (mapW - 40) / 3;
  const cardH = 156;
  const gridY = 760;

  stats.forEach(([label, val], idx) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const cx = mapX + col * (cardW + 20);
    const cy = gridY + row * (cardH + 20);
    roundRect(ctx, cx, cy, cardW, cardH, 20);
    ctx.fillStyle = 'rgba(21, 28, 38, 0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(226, 234, 248, 0.1)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = '#8290a6';
    ctx.font = '700 20px "JetBrains Mono", monospace';
    ctx.fillText(label, cx + 26, cy + 48);

    ctx.fillStyle = idx < 2 ? accent : '#f8fafc';
    ctx.font = '700 40px "JetBrains Mono", monospace';
    ctx.fillText(val, cx + 26, cy + 112);
  });

  // HR Zone bar footer (if HR histogram exists)
  const barY = 1136;
  const histTotal = a.hrHistogram ? histogramSeconds(a.hrHistogram) : 0;
  if (histTotal > 0) {
    ctx.fillStyle = '#8290a6';
    ctx.font = '700 20px "JetBrains Mono", monospace';
    ctx.fillText('HEART RATE ZONES', mapX, barY);

    const trackY = barY + 24;
    const trackH = 30;
    ctx.save();
    roundRect(ctx, mapX, trackY, mapW, trackH, 15);
    ctx.clip();
    let offset = mapX;
    for (let z = 1; z <= 5; z++) {
      const sec = secondsInZone(a.hrHistogram, z, cfg);
      const w = (sec / histTotal) * mapW;
      if (w > 0) {
        ctx.fillStyle = ZONE_COLORS[z - 1];
        ctx.fillRect(offset, trackY, w + 1, trackH);
        offset += w;
      }
    }
    ctx.restore();
  }

  // Footer caption
  ctx.fillStyle = '#64748b';
  ctx.font = '500 20px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText('Generated locally on device · 100% offline', mapX, H - 72);

  return canvas;
}

export function downloadRunCardPng(a: Activity, cfg: ZonesConfig, units: Units): void {
  const canvas = buildRunCardCanvas(a, cfg, units);
  const url = canvas.toDataURL('image/png');
  const link = document.createElement('a');
  link.href = url;
  link.download = `strava-run-${a.date || 'activity'}.png`;
  link.click();
}
