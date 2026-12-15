import type { Activity, Units } from '../data/types';
import { icon } from '../icons';

const KM_PER_MI = 1.60934;

export interface DisplaySplit {
  index: number;
  label: string;
  paceSec: number;
  elevDiffM: number | null;
  avgHr: number | null;
  isFastest: boolean;
  startFrac: number;
  endFrac: number;
}

export interface DerivedSplits {
  source: 'gps' | 'estimated';
  splits: DisplaySplit[];
  elevation: number[] | null;
}

function fmtPace(sec: number): string {
  const m = Math.floor(sec / 60);
  const r = Math.round(sec % 60);
  if (r === 60) return `${m + 1}:00`;
  return `${m}:${String(r).padStart(2, '0')}`;
}

/**
 * Produces unit-aligned per-km or per-mile splits and elevation profile for an activity.
 * Uses real GPS splits when captured during ingest; falls back to even-paced estimates
 * when only aggregate CSV metrics exist.
 */
export function deriveSplitsAndElevation(act: Activity, units: Units): DerivedSplits {
  const isMi = units.dist === 'mi';
  const unitFactor = isMi ? KM_PER_MI : 1;
  const unitTag = isMi ? 'mi' : 'km';
  const elevation = act.elevationProfile && act.elevationProfile.length >= 4 ? act.elevationProfile : null;

  let rawSplits: Array<{ paceSec: number; elevDiffM: number | null; avgHr: number | null }> = [];
  let source: 'gps' | 'estimated' = 'estimated';

  if (act.splits && act.splits.length >= 2) {
    source = 'gps';
    if (!isMi) {
      rawSplits = act.splits.map((s) => ({
        paceSec: s.paceSec,
        elevDiffM: s.elevDiffM ?? null,
        avgHr: s.avgHr ?? null,
      }));
    } else {
      // Group km splits into mile-equivalent buckets
      const totalMiles = Math.max(1, Math.floor(act.splits.length / KM_PER_MI));
      for (let m = 0; m < totalMiles; m++) {
        const startKm = m * KM_PER_MI;
        const endKm = Math.min(act.splits.length, (m + 1) * KM_PER_MI);
        const i0 = Math.floor(startKm);
        const i1 = Math.min(act.splits.length - 1, Math.floor(endKm - 0.001));
        const slice = act.splits.slice(i0, i1 + 1);
        const avgKmPace = slice.reduce((acc, s) => acc + s.paceSec, 0) / slice.length;
        const elevSum = slice.every((s) => s.elevDiffM != null)
          ? Math.round(slice.reduce((acc, s) => acc + (s.elevDiffM ?? 0), 0))
          : null;
        const hrSlice = slice.filter((s) => s.avgHr != null);
        const avgHr = hrSlice.length
          ? Math.round(hrSlice.reduce((acc, s) => acc + (s.avgHr ?? 0), 0) / hrSlice.length)
          : null;
        rawSplits.push({
          paceSec: Math.round(avgKmPace * KM_PER_MI),
          elevDiffM: elevSum,
          avgHr,
        });
      }
    }
  } else if (act.distanceKm != null && act.distanceKm >= 1.5 && act.movingTimeMin != null && act.movingTimeMin > 0) {
    const unitDist = act.distanceKm / unitFactor;
    const count = Math.min(42, Math.max(2, Math.floor(unitDist)));
    const avgPaceSec = Math.round(((act.movingTimeMin * 60) / act.distanceKm) * unitFactor);
    const avgHr = act.avgHr != null ? Math.round(act.avgHr) : null;
    for (let i = 0; i < count; i++) {
      rawSplits.push({ paceSec: avgPaceSec, elevDiffM: null, avgHr });
    }
  }

  if (rawSplits.length === 0) {
    return { source, splits: [], elevation };
  }

  let bestPace = Infinity;
  let bestIdx = 0;
  rawSplits.forEach((s, i) => {
    if (s.paceSec < bestPace) {
      bestPace = s.paceSec;
      bestIdx = i;
    }
  });

  const n = rawSplits.length;
  const splits: DisplaySplit[] = rawSplits.map((s, i) => ({
    index: i + 1,
    label: `${unitTag} ${i + 1}`,
    paceSec: s.paceSec,
    elevDiffM: s.elevDiffM,
    avgHr: s.avgHr,
    isFastest: i === bestIdx,
    startFrac: i / n,
    endFrac: (i + 1) / n,
  }));

  return { source, splits, elevation };
}

export interface SyncedSplitsHandle {
  el: HTMLElement;
  setProgress: (frac: number) => void;
}

/**
 * Renders an interactive Elevation Profile + Split Bars panel inside the Activity Drawer,
 * bidirectionally synced to the GPS Route Replay scrubber.
 */
export function createSyncedSplitsPanel(
  act: Activity,
  units: Units,
  onSeek?: (frac: number) => void,
): SyncedSplitsHandle | null {
  const derived = deriveSplitsAndElevation(act, units);
  if (derived.splits.length === 0 && !derived.elevation) return null;

  const el = document.createElement('div');
  el.className = 'drawer-splits-panel';
  el.dataset.testid = 'drawer-splits';

  // 1. Elevation Profile SVG
  let elevHtml = '';
  const W = 380;
  const H = 84;
  const padX = 6;
  const padY = 10;
  let elevData: { values: number[]; minE: number; maxE: number } | null = null;

  if (derived.elevation) {
    const vals = derived.elevation;
    const minE = Math.min(...vals);
    const maxE = Math.max(...vals);
    const span = Math.max(5, maxE - minE);
    const xOf = (i: number) => padX + (i / (vals.length - 1)) * (W - 2 * padX);
    const yOf = (v: number) => padY + (1 - (v - minE) / span) * (H - 2 * padY);
    const linePts = vals.map((v, i) => `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(' ');
    const areaPts = `${xOf(0).toFixed(1)},${H - padY} ${linePts} ${xOf(vals.length - 1).toFixed(1)},${H - padY}`;
    elevData = { values: vals, minE, maxE };

    elevHtml = `
      <div class="ds-elev-box">
        <div class="ds-elev-head">
          <span>${icon('mountain', 13)} Elevation Profile</span>
          <span class="ds-elev-readout" data-ds-elev-readout>${Math.round(minE)} m – ${Math.round(maxE)} m</span>
        </div>
        <svg viewBox="0 0 ${W} ${H}" class="ds-elev-svg" data-testid="drawer-elev-svg" preserveAspectRatio="none">
          <polygon points="${areaPts}" fill="var(--accent)" fill-opacity="0.16"/>
          <polyline points="${linePts}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          <line class="ds-elev-cursor" x1="${W - padX}" y1="${padY}" x2="${W - padX}" y2="${H - padY}" stroke="var(--fg)" stroke-opacity="0.6" stroke-dasharray="2 2" stroke-width="1.2"/>
          <circle class="ds-elev-dot" cx="${W - padX}" cy="${yOf(vals[vals.length - 1]).toFixed(1)}" r="4" fill="#fbbf24" stroke="var(--surface-container-low)" stroke-width="1.5"/>
        </svg>
      </div>`;
  }

  // 2. Splits table with relative pace speed bars
  let splitsHtml = '';
  if (derived.splits.length > 0) {
    const paces = derived.splits.map((s) => s.paceSec);
    const minP = Math.min(...paces);
    const maxP = Math.max(...paces);
    const span = Math.max(15, maxP - minP);

    const rows = derived.splits
      .map((s, idx) => {
        // Faster split gets a longer bar (62%..100%) for immediate visual hierarchy
        const barPct = Math.round(62 + (1 - (s.paceSec - minP) / span) * 38);
        const elevStr =
          s.elevDiffM != null ? `${s.elevDiffM > 0 ? '+' : ''}${s.elevDiffM} m` : '—';
        return `
          <button type="button" class="ds-split-row${s.isFastest ? ' is-fastest' : ''}" data-split-idx="${idx}" title="Click to jump replay to ${s.label}">
            <span class="ds-sp-lbl">${s.label}</span>
            <span class="ds-sp-bar-wrap"><span class="ds-sp-bar" style="width:${barPct}%"></span></span>
            <span class="ds-sp-pace">${fmtPace(s.paceSec)}</span>
            <span class="ds-sp-elev">${elevStr}</span>
            <span class="ds-sp-hr">${s.avgHr != null ? `${s.avgHr}` : '—'}</span>
          </button>`;
      })
      .join('');

    splitsHtml = `
      <div class="ds-splits-box">
        <div class="ds-splits-head">
          <span>${derived.source === 'gps' ? 'GPS Splits' : 'Estimated Splits'} (${units.pace})</span>
          <span class="ds-splits-cols"><span>Pace</span><span>Elev</span><span>HR</span></span>
        </div>
        <div class="ds-splits-list">
          ${rows}
        </div>
      </div>`;
  }

  el.innerHTML = `${elevHtml}${splitsHtml}`;

  const elevSvg = el.querySelector<SVGSVGElement>('.ds-elev-svg');
  const elevCursor = el.querySelector<SVGLineElement>('.ds-elev-cursor');
  const elevDot = el.querySelector<SVGCircleElement>('.ds-elev-dot');
  const elevReadout = el.querySelector<HTMLSpanElement>('[data-ds-elev-readout]');
  const splitRows = Array.from(el.querySelectorAll<HTMLButtonElement>('.ds-split-row'));

  if (elevSvg && onSeek) {
    const seekFromPointer = (ev: MouseEvent) => {
      const rect = elevSvg.getBoundingClientRect();
      if (rect.width <= 0) return;
      const f = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      onSeek(f);
    };
    elevSvg.addEventListener('click', seekFromPointer);
  }

  splitRows.forEach((row, idx) => {
    row.addEventListener('click', () => {
      const sp = derived.splits[idx];
      if (sp && onSeek) onSeek((sp.startFrac + sp.endFrac) / 2);
    });
  });

  const setProgress = (frac: number) => {
    const clamped = Math.max(0, Math.min(1, frac));
    if (elevData && elevCursor && elevDot) {
      const vals = elevData.values;
      const fIdx = clamped * (vals.length - 1);
      const i0 = Math.floor(fIdx);
      const i1 = Math.min(vals.length - 1, i0 + 1);
      const alt = vals[i0] + (vals[i1] - vals[i0]) * (fIdx - i0);
      const span = Math.max(5, elevData.maxE - elevData.minE);
      const cx = padX + clamped * (W - 2 * padX);
      const cy = padY + (1 - (alt - elevData.minE) / span) * (H - 2 * padY);
      elevCursor.setAttribute('x1', cx.toFixed(1));
      elevCursor.setAttribute('x2', cx.toFixed(1));
      elevDot.setAttribute('cx', cx.toFixed(1));
      elevDot.setAttribute('cy', cy.toFixed(1));
      if (elevReadout) {
        elevReadout.textContent = `${Math.round(alt)} m · (${Math.round(elevData.minE)}–${Math.round(elevData.maxE)} m)`;
      }
    }
    if (splitRows.length > 0) {
      const activeIdx = Math.min(
        splitRows.length - 1,
        Math.floor(clamped * splitRows.length),
      );
      splitRows.forEach((r, i) => r.classList.toggle('is-active', i === activeIdx));
    }
  };

  setProgress(1);

  return { el, setProgress };
}
