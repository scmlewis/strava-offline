import type { Units } from '../data/types';
import { icon } from '../icons';
import { esc } from '../utils';

const KM_PER_MI = 1.60934;

export interface FormZoneSpec {
  id: string;
  label: string;
  min: number;
  max: number;
  color: string;
  tip: string;
}

export const FORM_ZONES: FormZoneSpec[] = [
  {
    id: 'overreaching',
    label: 'Overreaching',
    min: -35,
    max: -20,
    color: '#f87171',
    tip: 'TSB below -20 · Heavy fatigue. Prioritize sleep and easy recovery days.',
  },
  {
    id: 'fatigued',
    label: 'Heavy Build',
    min: -20,
    max: -10,
    color: '#fb923c',
    tip: 'TSB -20 to -10 · Productive overload during peak training weeks.',
  },
  {
    id: 'optimal',
    label: 'Optimal',
    min: -10,
    max: 5,
    color: '#34d399',
    tip: 'TSB -10 to +5 · Sweet spot for building aerobic fitness steadily.',
  },
  {
    id: 'fresh',
    label: 'Race Ready',
    min: 5,
    max: 18,
    color: '#2dd4bf',
    tip: 'TSB +5 to +18 · Tapered & sharp — ideal window for a goal race or time trial.',
  },
  {
    id: 'detraining',
    label: 'Rested',
    min: 18,
    max: 30,
    color: '#94a3b8',
    tip: 'TSB above +18 · Very rested. Ready to ramp volume back up.',
  },
];

const GAUGE_MIN = -35;
const GAUGE_MAX = 30;

function polar(cx: number, cy: number, r: number, angleDeg: number): [number, number] {
  const rad = (angleDeg * Math.PI) / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

function arcPath(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const [x1, y1] = polar(cx, cy, r, startDeg);
  const [x2, y2] = polar(cx, cy, r, endDeg);
  const largeArc = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

function tsbToAngle(tsb: number): number {
  const clamped = Math.max(GAUGE_MIN, Math.min(GAUGE_MAX, tsb));
  const frac = (clamped - GAUGE_MIN) / (GAUGE_MAX - GAUGE_MIN);
  // Semicircle from 180deg (left) to 360deg (right)
  return 180 + frac * 180;
}

export function classifyFormZone(tsb: number): FormZoneSpec {
  for (const z of FORM_ZONES) {
    if (tsb < z.max) return z;
  }
  return FORM_ZONES[FORM_ZONES.length - 1];
}

/**
 * Semi-circular athletic readiness gauge showing current Form (TSB) across 5 real
 * training zones, with interactive hover tips and CTL/ATL context.
 */
export function renderFormGauge(tsb: number | null, ctl: number, atl: number): HTMLElement {
  const el = document.createElement('div');
  el.className = 'chart-wrap form-gauge-card';
  el.dataset.testid = 'form-gauge';

  const activeZone = tsb != null ? classifyFormZone(tsb) : null;
  const cx = 130;
  const cy = 114;
  const r = 92;

  const segmentsSvg = FORM_ZONES.map((z) => {
    const a1 = tsbToAngle(z.min) + 1.4;
    const a2 = tsbToAngle(z.max) - 1.4;
    const isActive = activeZone?.id === z.id;
    return `<path
      d="${arcPath(cx, cy, r, a1, a2)}"
      fill="none"
      stroke="${z.color}"
      stroke-width="${isActive ? 15 : 11}"
      stroke-linecap="round"
      opacity="${isActive ? 1 : 0.42}"
      class="gauge-seg"
      data-zone-tip="${esc(z.tip)}"
      data-zone-label="${esc(z.label)}"
    />`;
  }).join('');

  let markerSvg = '';
  if (tsb != null) {
    const angle = tsbToAngle(tsb);
    const [mx, my] = polar(cx, cy, r, angle);
    const [ix, iy] = polar(cx, cy, r - 18, angle);
    markerSvg = `
      <line x1="${ix.toFixed(1)}" y1="${iy.toFixed(1)}" x2="${mx.toFixed(1)}" y2="${my.toFixed(1)}"
        stroke="var(--fg)" stroke-width="2.5" stroke-linecap="round" opacity="0.85" />
      <circle cx="${mx.toFixed(1)}" cy="${my.toFixed(1)}" r="11" fill="${activeZone!.color}" opacity="0.28" />
      <circle cx="${mx.toFixed(1)}" cy="${my.toFixed(1)}" r="6.5" fill="var(--fg)" stroke="${activeZone!.color}" stroke-width="3" />
    `;
  }

  const tsbText = tsb == null ? '—' : tsb > 0 ? `+${tsb.toFixed(0)}` : tsb.toFixed(0);
  const defaultTip =
    activeZone?.tip ?? 'Import activities with heart rate or distance to compute Form (TSB).';

  el.innerHTML = `
    <div class="chart-head">
      <h3 class="has-ico"><span class="sec-ico">${icon('gauge', 15)}</span>Form Readiness</h3>
      ${activeZone ? `<span class="kpi-badge" style="background:color-mix(in srgb, ${activeZone.color} 18%, transparent);color:${activeZone.color}">${esc(activeZone.label)}</span>` : ''}
    </div>
    <div class="gauge-wrap">
      <svg viewBox="0 0 260 132" class="gauge-svg" role="img" aria-label="Form readiness gauge: TSB ${tsbText}">
        ${segmentsSvg}
        ${markerSvg}
        <text x="${cx}" y="${cy - 18}" text-anchor="middle" class="gauge-val">${tsbText}</text>
        <text x="${cx}" y="${cy + 2}" text-anchor="middle" class="gauge-sub">TSB FORM</text>
        <text x="26" y="128" text-anchor="start" class="gauge-bound">-35</text>
        <text x="234" y="128" text-anchor="end" class="gauge-bound">+30</text>
      </svg>
    </div>
    <p class="gauge-tip" data-testid="gauge-tip">${esc(defaultTip)}</p>
    <div class="gauge-stats">
      <div class="gauge-stat">
        <span class="gauge-stat-k">Fitness (CTL)</span>
        <span class="gauge-stat-v" style="color:var(--chart-ctl)">${tsb != null ? ctl.toFixed(1) : '—'}</span>
      </div>
      <div class="gauge-stat">
        <span class="gauge-stat-k">Fatigue (ATL)</span>
        <span class="gauge-stat-v" style="color:var(--chart-atl)">${tsb != null ? atl.toFixed(1) : '—'}</span>
      </div>
    </div>
  `;

  const tipEl = el.querySelector<HTMLParagraphElement>('.gauge-tip')!;
  el.querySelectorAll<SVGPathElement>('.gauge-seg').forEach((seg) => {
    seg.addEventListener('mouseenter', () => {
      if (seg.dataset.zoneTip) tipEl.textContent = seg.dataset.zoneTip;
    });
    seg.addEventListener('mouseleave', () => {
      tipEl.textContent = defaultTip;
    });
  });

  return el;
}

/**
 * 400m Stadium Running Track Oval widget showing weekly distance progress around
 * a lane-marked track perimeter with quarter-lap milestone ticks.
 */
export function renderTrackGoalCard(
  lastWeekKm: number,
  goalKm: number | null,
  units: Units,
): HTMLElement {
  const el = document.createElement('div');
  el.className = 'chart-wrap track-goal-card';
  el.dataset.testid = 'track-goal-card';

  const toDisp = (km: number) => (units.dist === 'mi' ? km / KM_PER_MI : km);
  const curDisp = toDisp(lastWeekKm);
  const goalDisp = goalKm != null ? toDisp(goalKm) : null;
  const pct = goalKm && goalKm > 0 ? Math.min(100, (lastWeekKm / goalKm) * 100) : 0;
  const remaining = goalDisp != null ? Math.max(0, goalDisp - curDisp) : null;

  // Stadium pill path: straightaway = 128, endcap radius = 44 -> perimeter = 2*128 + 2*pi*44 ≈ 532.46
  const W = 280;
  const H = 120;
  const rx = 44;
  const padX = 16;
  const padY = 16;
  const rectW = W - padX * 2;
  const rectH = H - padY * 2;
  const straight = rectW - rx * 2;
  const perimeter = 2 * straight + 2 * Math.PI * rx;
  const dashOffset = perimeter * (1 - pct / 100);

  const editBtn = `<button type="button" class="chart-action-btn" data-open-goals>${icon('target', 13)} ${goalKm != null ? 'Edit goal' : 'Set goal'}</button>`;

  el.innerHTML = `
    <div class="chart-head">
      <h3 class="has-ico"><span class="sec-ico">${icon('runner', 15)}</span>Weekly Track</h3>
      ${editBtn}
    </div>
    <div class="track-wrap">
      <svg viewBox="0 0 ${W} ${H}" class="track-svg" role="img" aria-label="Weekly distance track progress ${pct.toFixed(0)}%">
        <!-- Subtle inner stadium lanes -->
        <rect x="${padX + 10}" y="${padY + 10}" width="${rectW - 20}" height="${rectH - 20}" rx="${rx - 10}"
          fill="var(--surface-container)" stroke="var(--outline)" stroke-width="1" stroke-dasharray="4 4" />
        <!-- Base track surface -->
        <rect x="${padX}" y="${padY}" width="${rectW}" height="${rectH}" rx="${rx}"
          fill="none" stroke="var(--surface-container-highest)" stroke-width="11" />
        <!-- Active progress lane -->
        <rect x="${padX}" y="${padY}" width="${rectW}" height="${rectH}" rx="${rx}"
          fill="none" stroke="var(--accent)" stroke-width="11" stroke-linecap="round"
          stroke-dasharray="${perimeter.toFixed(1)}"
          stroke-dashoffset="${dashOffset.toFixed(1)}"
          class="track-progress-ring" />
        <!-- Start / Finish white line tick at top center -->
        <line x1="${W / 2}" y1="${padY - 7}" x2="${W / 2}" y2="${padY + 7}" stroke="var(--fg)" stroke-width="2" stroke-linecap="round" />
        <!-- Infield readout -->
        <text x="${W / 2}" y="${H / 2 - 4}" text-anchor="middle" class="track-main-val">
          ${goalDisp != null ? `${curDisp.toFixed(1)} / ${goalDisp.toFixed(0)} ${units.dist}` : `${curDisp.toFixed(1)} ${units.dist}`}
        </text>
        <text x="${W / 2}" y="${H / 2 + 16}" text-anchor="middle" class="track-sub-val">
          ${
            goalDisp != null
              ? pct >= 100
                ? 'GOAL CRUSHED · 100%'
                : `${pct.toFixed(0)}% · ${remaining!.toFixed(1)} ${units.dist} TO GO`
              : 'LAST 7 DAYS · SET A WEEKLY TARGET'
          }
        </text>
      </svg>
    </div>
  `;

  el.querySelector('[data-open-goals]')?.addEventListener('click', () => {
    el.dispatchEvent(new CustomEvent('opengoals', { bubbles: true }));
  });

  return el;
}
