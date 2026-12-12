import type { Activity, Units } from '../data/types';
import type { ZonesConfig } from '../data/zones';
import {
  computeAerobicEfficiency,
  computeEasy,
  computePRs,
  computeStreaks,
  computeSummary,
  computeVO2max,
} from '../data/analyze';
import { computeClusterBounds, lonLatToWorld, sanitizeRoutes } from '../data/heatmap';
import { icon } from '../icons';
import { esc } from '../utils';
import { showToast } from '../toast';

const KM_PER_MI = 1.60934;

export interface WrappedPersona {
  title: string;
  tagline: string;
  badge: string;
}

export interface WrappedStats {
  yearLabel: string;
  availableYears: number[];
  totalDistKm: number;
  totalRuns: number;
  totalHours: number;
  totalElevM: number;
  marathonsEq: number;
  everestsEq: number;
  routeCount: number;
  longestStreak: number;
  longestRun: { name: string; date: string; distanceKm: number } | null;
  biggestClimb: { name: string; date: string; elevationGainM: number } | null;
  best5kSec: number | null;
  best10kSec: number | null;
  bestHmSec: number | null;
  vdot: number | null;
  efficiencyGainPct: number | null;
  easyPct: number | null;
  persona: WrappedPersona;
  filteredActs: Activity[];
}

export function classifyPersona(stats: {
  totalDistKm: number;
  totalElevM: number;
  easyPct: number | null;
  longestStreak: number;
  vdot: number | null;
}): WrappedPersona {
  const elevPerKm = stats.totalDistKm > 0 ? stats.totalElevM / stats.totalDistKm : 0;
  if (elevPerKm >= 18 && stats.totalElevM >= 1500) {
    return {
      title: 'Summit Chaser',
      tagline: 'You seek steep gradients and turn elevation gain into pure grit.',
      badge: 'CLIMBER ARCHETYPE',
    };
  }
  if (stats.totalDistKm >= 1400) {
    return {
      title: 'Mileage Machine',
      tagline: 'High-volume consistency across seasons — built for the long haul.',
      badge: 'ENDURANCE ARCHETYPE',
    };
  }
  if (stats.easyPct != null && stats.easyPct >= 76) {
    return {
      title: 'Aerobic Architect',
      tagline: 'Disciplined easy-mile patience constructing an unstoppable engine.',
      badge: 'POLARIZED ARCHETYPE',
    };
  }
  if (stats.longestStreak >= 10) {
    return {
      title: 'Consistency Legend',
      tagline: 'Day after day, rain or shine — showing up is your edge.',
      badge: 'STREAK ARCHETYPE',
    };
  }
  if (stats.vdot != null && stats.vdot >= 48) {
    return {
      title: 'Tempo Tactician',
      tagline: 'Sharp pacing precision and formidable top-end speed.',
      badge: 'SPEED ARCHETYPE',
    };
  }
  return {
    title: 'City Trailblazer',
    tagline: 'Mapping your own miles offline, one stride at a time.',
    badge: 'EXPLORER ARCHETYPE',
  };
}

export function computeWrappedStats(
  allActs: Activity[],
  cfg: ZonesConfig,
  year: number | 'all' = 'all',
): WrappedStats {
  const yearSet = new Set<number>();
  for (const a of allActs) {
    if (!a.date) continue;
    const y = Number(a.date.slice(0, 4));
    if (Number.isFinite(y) && y >= 1970) yearSet.add(y);
  }
  const availableYears = [...yearSet].sort((a, b) => b - a);
  const chosenYear = year === 'all' ? 'all' : availableYears.includes(year) ? year : (availableYears[0] ?? 'all');

  const filteredActs =
    chosenYear === 'all'
      ? allActs
      : allActs.filter((a) => a.date && Number(a.date.slice(0, 4)) === chosenYear);

  const summary = computeSummary(filteredActs);
  const streaks = computeStreaks(filteredActs);
  const prs = computePRs(filteredActs);
  const vo2 = computeVO2max(filteredActs);
  const eff = computeAerobicEfficiency(filteredActs);
  const easy = computeEasy(filteredActs, cfg, 2);

  let longestRun: WrappedStats['longestRun'] = null;
  let biggestClimb: WrappedStats['biggestClimb'] = null;
  let routeCount = 0;

  for (const a of filteredActs) {
    if (a.route && a.route.length > 1) routeCount++;
    if (a.distanceKm != null && (!longestRun || a.distanceKm > longestRun.distanceKm)) {
      longestRun = {
        name: a.name || a.type || 'Run',
        date: a.date,
        distanceKm: a.distanceKm,
      };
    }
    if (
      a.elevationGainM != null &&
      a.elevationGainM > 0 &&
      (!biggestClimb || a.elevationGainM > biggestClimb.elevationGainM)
    ) {
      biggestClimb = {
        name: a.name || a.type || 'Climb',
        date: a.date,
        elevationGainM: a.elevationGainM,
      };
    }
  }

  const prOf = (label: string) => prs.find((p) => p.label === label)?.bestSec ?? null;
  const totalDistKm = +summary.totalDistanceKm.toFixed(1);
  const totalElevM = Math.round(summary.totalElevM);

  const persona = classifyPersona({
    totalDistKm,
    totalElevM,
    easyPct: easy.pct,
    longestStreak: streaks.longest,
    vdot: vo2.vdot,
  });

  return {
    yearLabel: chosenYear === 'all' ? 'All-Time' : String(chosenYear),
    availableYears,
    totalDistKm,
    totalRuns: summary.count,
    totalHours: +summary.totalMovingHours.toFixed(1),
    totalElevM,
    marathonsEq: +(totalDistKm / 42.195).toFixed(1),
    everestsEq: +(totalElevM / 8848.86).toFixed(2),
    routeCount,
    longestStreak: streaks.longest,
    longestRun,
    biggestClimb,
    best5kSec: prOf('5K'),
    best10kSec: prOf('10K'),
    bestHmSec: prOf('Half Marathon'),
    vdot: vo2.vdot,
    efficiencyGainPct: eff.deltaPct,
    easyPct: easy.pct,
    persona,
    filteredActs,
  };
}

function fmtDist(km: number, units: Units): string {
  const v = units.dist === 'mi' ? km / KM_PER_MI : km;
  return `${v.toLocaleString('en', { maximumFractionDigits: 1 })} ${units.dist}`;
}

function fmtClock(sec: number | null): string {
  if (sec == null || !Number.isFinite(sec)) return '—';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${m}:${String(r).padStart(2, '0')}`;
}

/** Paints a glowing GPS route constellation onto any 2D canvas context. */
function drawConstellation(
  ctx: CanvasRenderingContext2D,
  acts: Activity[],
  x0: number,
  y0: number,
  w: number,
  h: number,
  accent: string,
): void {
  const sanitized = sanitizeRoutes(acts);
  const bounds = computeClusterBounds(sanitized);
  if (!bounds || sanitized.length === 0) {
    // Graceful topographic rings when no GPS data exists
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1.5;
    for (let r = 40; r <= Math.min(w, h) * 0.44; r += 34) {
      ctx.beginPath();
      ctx.ellipse(x0 + w / 2, y0 + h / 2, r * 1.2, r * 0.8, -0.25, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  const nw = lonLatToWorld(bounds.north, bounds.west);
  const se = lonLatToWorld(bounds.south, bounds.east);
  const spanX = Math.max(1e-7, se.x - nw.x);
  const spanY = Math.max(1e-7, se.y - nw.y);
  const pad = Math.min(w, h) * 0.1;
  const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanY);
  const ox = x0 + (w - spanX * scale) / 2;
  const oy = y0 + (h - spanY * scale) / 2;

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Soft warm glow layer
  ctx.strokeStyle = 'rgba(251, 146, 60, 0.24)';
  ctx.lineWidth = Math.max(2.4, w / 160);
  for (const r of sanitized) {
    if (r.points.length < 2) continue;
    ctx.beginPath();
    for (let i = 0; i < r.points.length; i++) {
      const p = lonLatToWorld(r.points[i][0], r.points[i][1]);
      const px = ox + (p.x - nw.x) * scale;
      const py = oy + (p.y - nw.y) * scale;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  // Sharp luminous core
  ctx.strokeStyle = accent;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = Math.max(1.1, w / 340);
  for (const r of sanitized) {
    if (r.points.length < 2) continue;
    ctx.beginPath();
    for (let i = 0; i < r.points.length; i++) {
      const p = lonLatToWorld(r.points[i][0], r.points[i][1]);
      const px = ox + (p.x - nw.x) * scale;
      const py = oy + (p.y - nw.y) * scale;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** Exports a vertical 1080×1920 Season Wrapped Story PNG completely offline. */
export function downloadWrappedStoryPng(stats: WrappedStats, units: Units): void {
  const W = 1080;
  const H = 1920;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const accent =
    getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#34d399';

  // Deep cosmic obsidian background + radiant aura
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#070a10');
  bg.addColorStop(0.55, '#0e1622');
  bg.addColorStop(1, '#080c12');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(W * 0.78, H * 0.2, 40, W * 0.78, H * 0.2, 760);
  glow.addColorStop(0, 'rgba(52, 211, 153, 0.22)');
  glow.addColorStop(0.5, 'rgba(251, 146, 60, 0.08)');
  glow.addColorStop(1, 'transparent');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Route constellation hero backdrop
  drawConstellation(ctx, stats.filteredActs, 70, 340, W - 140, 760, accent);

  // Subtle card frame
  ctx.strokeStyle = 'rgba(255,255,255,0.1)';
  ctx.lineWidth = 2;
  ctx.strokeRect(48, 48, W - 96, H - 96);

  // Top kicker
  ctx.fillStyle = accent;
  ctx.font = '700 28px "Plus Jakarta Sans Variable", system-ui, sans-serif';
  ctx.fillText(`STRAVA OFFLINE · ${stats.yearLabel.toUpperCase()} WRAPPED`, 92, 134);

  // Persona title
  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 84px "Plus Jakarta Sans Variable", system-ui, sans-serif';
  ctx.fillText(stats.persona.title, 92, 240);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 32px "Plus Jakarta Sans Variable", system-ui, sans-serif';
  ctx.fillText(stats.persona.tagline, 92, 296);

  // Hero distance stat
  ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
  ctx.fillRect(92, 1140, W - 184, 240);
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.strokeRect(92, 1140, W - 184, 240);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '700 24px "Plus Jakarta Sans Variable", system-ui, sans-serif';
  ctx.fillText('TOTAL DISTANCE LOGGED', 132, 1200);

  ctx.fillStyle = accent;
  ctx.font = '800 104px "JetBrains Mono Variable", monospace';
  ctx.fillText(fmtDist(stats.totalDistKm, units), 132, 1316);

  // 2x2 metrics grid
  const cells: Array<[string, string]> = [
    ['ACTIVITIES', `${stats.totalRuns} sessions`],
    ['ELEVATION GAIN', `+${stats.totalElevM.toLocaleString('en')} m`],
    ['MOVING TIME', `${stats.totalHours.toFixed(0)} hrs`],
    [
      'PEAK 5K / STREAK',
      stats.best5kSec ? `${fmtClock(stats.best5kSec)} · ${stats.longestStreak}d` : `${stats.longestStreak} days`,
    ],
  ];

  cells.forEach(([k, v], i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const cx = 92 + col * ((W - 216) / 2 + 32);
    const cy = 1416 + row * 172;
    const cw = (W - 216) / 2;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.fillRect(cx, cy, cw, 146);
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.strokeRect(cx, cy, cw, 146);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '700 22px "Plus Jakarta Sans Variable", system-ui, sans-serif';
    ctx.fillText(k, cx + 30, cy + 50);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 44px "JetBrains Mono Variable", monospace';
    ctx.fillText(v, cx + 30, cy + 112);
  });

  // Footer
  ctx.fillStyle = '#64748b';
  ctx.font = '600 24px "JetBrains Mono Variable", monospace';
  ctx.fillText('100% local-first · strava-offline', 92, H - 94);

  const link = document.createElement('a');
  link.download = `strava-wrapped-${stats.yearLabel.toLowerCase()}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
  showToast(`Season Wrapped (${stats.yearLabel}) PNG saved`, 'success');
}

export function openSeasonWrapped(allActs: Activity[], cfg: ZonesConfig, units: Units): void {
  if (allActs.length === 0) {
    showToast('Import or load sample data first to view Season Wrapped', 'info');
    return;
  }

  const initialStats = computeWrappedStats(allActs, cfg, 'all');
  let selectedYear: number | 'all' = initialStats.availableYears[0] ?? 'all';
  let stats = computeWrappedStats(allActs, cfg, selectedYear);
  let slideIdx = 0;
  let playing = true;
  let timerId: number | null = null;
  const SLIDE_COUNT = 5;
  const SLIDE_MS = 6200;

  const overlay = document.createElement('div');
  overlay.className = 'overlay wrapped-overlay';
  overlay.dataset.testid = 'wrapped-modal';

  const close = () => {
    if (timerId != null) clearInterval(timerId);
    document.removeEventListener('keydown', onKey);
    overlay.remove();
  };

  const resetTimer = () => {
    if (timerId != null) clearInterval(timerId);
    timerId = null;
    if (playing) {
      timerId = window.setInterval(() => {
        if (slideIdx < SLIDE_COUNT - 1) {
          slideIdx++;
          render();
        } else {
          playing = false;
          resetTimer();
          render();
        }
      }, SLIDE_MS);
    }
  };

  const renderSlideBody = (): string => {
    switch (slideIdx) {
      case 0:
        return `
          <div class="wr-slide wr-slide-0">
            <span class="wr-eyebrow">${icon('footprints', 15)} ${esc(stats.yearLabel)} IN MOTION</span>
            <div class="wr-mega-num">${esc(fmtDist(stats.totalDistKm, units))}</div>
            <p class="wr-subline">Across <strong>${stats.totalRuns}</strong> sessions and <strong>${stats.totalHours.toFixed(0)} hours</strong> on the move.</p>
            <div class="wr-fact-pill">${icon('sparkles', 14)} That's equal to <strong>${stats.marathonsEq}</strong> full marathons!</div>
          </div>`;
      case 1:
        return `
          <div class="wr-slide wr-slide-1">
            <span class="wr-eyebrow">${icon('compass', 15)} YOUR TERRITORY</span>
            <canvas class="wr-constellation" id="wr-constellation-canvas" width="520" height="270"></canvas>
            <div class="wr-dual-stats">
              <div class="wr-mini-stat">
                <span>GPS Tracks</span>
                <strong>${stats.routeCount}</strong>
              </div>
              <div class="wr-mini-stat">
                <span>Longest Effort</span>
                <strong>${stats.longestRun ? esc(fmtDist(stats.longestRun.distanceKm, units)) : '—'}</strong>
                <small>${stats.longestRun ? esc(stats.longestRun.name) : ''}</small>
              </div>
            </div>
          </div>`;
      case 2:
        return `
          <div class="wr-slide wr-slide-2">
            <span class="wr-eyebrow">${icon('mountain', 15)} ELEVATION &amp; GRIT</span>
            <div class="wr-mega-num">+${stats.totalElevM.toLocaleString('en')} m</div>
            <svg class="wr-summit-svg" viewBox="0 0 360 110" fill="none" aria-hidden="true">
              <path d="M10 102 L72 68 L128 84 L198 20 L256 62 L304 38 L350 102 Z" fill="var(--accent)" fill-opacity="0.16"/>
              <path d="M10 102 L72 68 L128 84 L198 20 L256 62 L304 38 L350 102" stroke="var(--accent)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
              <circle cx="198" cy="20" r="5" fill="#fbbf24"/>
            </svg>
            <div class="wr-dual-stats">
              <div class="wr-mini-stat">
                <span>Everest Ratio</span>
                <strong>${stats.everestsEq}×</strong>
              </div>
              <div class="wr-mini-stat">
                <span>Best Active Streak</span>
                <strong>${stats.longestStreak} days</strong>
              </div>
            </div>
          </div>`;
      case 3: {
        const efStr =
          stats.efficiencyGainPct != null
            ? `${stats.efficiencyGainPct >= 0 ? '+' : ''}${stats.efficiencyGainPct.toFixed(1)}%`
            : '—';
        return `
          <div class="wr-slide wr-slide-3">
            <span class="wr-eyebrow">${icon('zap', 15)} SPEED &amp; AEROBIC ENGINE</span>
            <div class="wr-pr-board">
              <div class="wr-pr-tile"><span>5K BEST</span><strong>${fmtClock(stats.best5kSec)}</strong></div>
              <div class="wr-pr-tile"><span>10K BEST</span><strong>${fmtClock(stats.best10kSec)}</strong></div>
              <div class="wr-pr-tile"><span>HALF MARATHON</span><strong>${fmtClock(stats.bestHmSec)}</strong></div>
              <div class="wr-pr-tile"><span>EST. VDOT</span><strong>${stats.vdot != null ? stats.vdot.toFixed(1) : '—'}</strong></div>
            </div>
            <div class="wr-fact-pill">${icon('trend-up', 14)} Aerobic Efficiency shift: <strong>${efStr}</strong> · Easy balance: <strong>${stats.easyPct != null ? `${stats.easyPct.toFixed(0)}%` : '—'}</strong></div>
          </div>`;
      }
      default:
        return `
          <div class="wr-slide wr-slide-4">
            <span class="wr-persona-badge">${esc(stats.persona.badge)}</span>
            <h2 class="wr-persona-title">${esc(stats.persona.title)}</h2>
            <p class="wr-subline">${esc(stats.persona.tagline)}</p>
            <div class="wr-summary-pills">
              <span>${esc(fmtDist(stats.totalDistKm, units))}</span>
              <span>${stats.totalRuns} runs</span>
              <span>+${stats.totalElevM.toLocaleString('en')} m</span>
              <span>${stats.longestStreak}d streak</span>
            </div>
            <button type="button" class="wr-download-btn" data-testid="wrapped-download-png">
              ${icon('download', 16)} Download 1080×1920 Story PNG
            </button>
          </div>`;
    }
  };

  const render = () => {
    const yearOptions: Array<{ value: number | 'all'; label: string }> = [
      ...stats.availableYears.slice(0, 3).map((y) => ({ value: y, label: String(y) })),
      { value: 'all', label: 'All-Time' },
    ];

    const bars = Array.from({ length: SLIDE_COUNT }, (_, i) => {
      const cls = i < slideIdx ? 'done' : i === slideIdx ? (playing ? 'active playing' : 'active') : '';
      return `<button type="button" class="wr-prog-seg ${cls}" data-wr-goto="${i}" aria-label="Slide ${i + 1}"></button>`;
    }).join('');

    overlay.innerHTML = `
      <div class="wrapped-deck" role="dialog" aria-modal="true" aria-label="Season Wrapped">
        <div class="wr-progress">${bars}</div>
        <div class="wr-top-row">
          <div class="wr-year-pills">
            ${yearOptions
              .map(
                (opt) =>
                  `<button type="button" class="wr-year-pill${selectedYear === opt.value ? ' active' : ''}" data-wr-year="${opt.value}">${esc(opt.label)}</button>`,
              )
              .join('')}
          </div>
          <div class="wr-top-actions">
            <button type="button" class="wr-icon-btn" data-wr-play aria-label="${playing ? 'Pause story' : 'Play story'}" title="${playing ? 'Pause' : 'Play'}">
              ${icon(playing ? 'pause' : 'play', 14)}
            </button>
            <button type="button" class="wr-icon-btn" data-wr-close aria-label="Close Season Wrapped" title="Close (Esc)">
              ${icon('x', 16)}
            </button>
          </div>
        </div>

        <div class="wr-stage" data-testid="wrapped-slide" data-slide-idx="${slideIdx}">
          ${renderSlideBody()}
        </div>

        <div class="wr-footer">
          <button type="button" class="wr-nav-btn" data-wr-prev ${slideIdx === 0 ? 'disabled' : ''}>
            ${icon('chevron-left', 15)} Prev
          </button>
          <span class="wr-counter">${slideIdx + 1} / ${SLIDE_COUNT}</span>
          <button type="button" class="wr-nav-btn wr-nav-next" data-wr-next>
            ${slideIdx === SLIDE_COUNT - 1 ? 'Done' : `Next ${icon('chevron-right', 15)}`}
          </button>
        </div>
      </div>`;

    if (slideIdx === 1) {
      const c = overlay.querySelector<HTMLCanvasElement>('#wr-constellation-canvas');
      if (c) {
        const ctx = c.getContext('2d');
        const accent =
          getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#34d399';
        if (ctx) {
          ctx.clearRect(0, 0, c.width, c.height);
          drawConstellation(ctx, stats.filteredActs, 8, 8, c.width - 16, c.height - 16, accent);
        }
      }
    }

    overlay.querySelector('[data-wr-close]')?.addEventListener('click', close);
    overlay.querySelector('[data-wr-play]')?.addEventListener('click', () => {
      playing = !playing;
      resetTimer();
      render();
    });
    overlay.querySelector('[data-wr-prev]')?.addEventListener('click', () => {
      if (slideIdx > 0) {
        slideIdx--;
        resetTimer();
        render();
      }
    });
    overlay.querySelector('[data-wr-next]')?.addEventListener('click', () => {
      if (slideIdx < SLIDE_COUNT - 1) {
        slideIdx++;
        resetTimer();
        render();
      } else {
        close();
      }
    });
    overlay.querySelectorAll<HTMLButtonElement>('[data-wr-goto]').forEach((b) => {
      b.addEventListener('click', () => {
        slideIdx = Number(b.dataset.wrGoto) || 0;
        resetTimer();
        render();
      });
    });
    overlay.querySelectorAll<HTMLButtonElement>('[data-wr-year]').forEach((b) => {
      b.addEventListener('click', () => {
        const raw = b.dataset.wrYear;
        selectedYear = raw === 'all' ? 'all' : Number(raw);
        stats = computeWrappedStats(allActs, cfg, selectedYear);
        slideIdx = 0;
        resetTimer();
        render();
      });
    });
    overlay.querySelector('[data-testid="wrapped-download-png"]')?.addEventListener('click', () => {
      downloadWrappedStoryPng(stats, units);
    });
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowRight' || e.key === ' ') {
      e.preventDefault();
      if (slideIdx < SLIDE_COUNT - 1) {
        slideIdx++;
        resetTimer();
        render();
      }
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (slideIdx > 0) {
        slideIdx--;
        resetTimer();
        render();
      }
    }
  };

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });

  document.addEventListener('keydown', onKey);
  document.body.appendChild(overlay);
  render();
  resetTimer();
}
