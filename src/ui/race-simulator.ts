import type { Units } from '../data/types';
import { icon } from '../icons';
import { esc } from '../utils';

const KM_PER_MI = 1.60934;

export interface RaceSpec {
  id: '5k' | '10k' | 'half' | 'marathon';
  label: string;
  distKm: number;
  minSec: number;
  maxSec: number;
  defaultSec: number;
  stepSec: number;
  /** Checkpoint distances in km (metric) */
  splitsKm: number[];
  /** Checkpoint distances in miles (imperial) */
  splitsMi: number[];
}

export const RACES: RaceSpec[] = [
  {
    id: '5k',
    label: '5K',
    distKm: 5,
    minSec: 13 * 60,
    maxSec: 40 * 60,
    defaultSec: 22 * 60,
    stepSec: 5,
    splitsKm: [1, 2, 3, 4, 5],
    splitsMi: [1, 2, 3, 3.1069],
  },
  {
    id: '10k',
    label: '10K',
    distKm: 10,
    minSec: 27 * 60,
    maxSec: 80 * 60,
    defaultSec: 46 * 60,
    stepSec: 10,
    splitsKm: [2, 4, 6, 8, 10],
    splitsMi: [1, 2, 3, 4, 5, 6, 6.2137],
  },
  {
    id: 'half',
    label: 'Half Marathon',
    distKm: 21.0975,
    minSec: 60 * 60,
    maxSec: 175 * 60,
    defaultSec: 100 * 60,
    stepSec: 15,
    splitsKm: [5, 10, 15, 20, 21.0975],
    splitsMi: [3, 6, 9, 12, 13.1094],
  },
  {
    id: 'marathon',
    label: 'Marathon',
    distKm: 42.195,
    minSec: 125 * 60,
    maxSec: 360 * 60,
    defaultSec: 215 * 60,
    stepSec: 30,
    splitsKm: [5, 10, 15, 20, 21.0975, 25, 30, 35, 40, 42.195],
    splitsMi: [5, 10, 13.1094, 15, 20, 25, 26.2188],
  },
];

/** Daniels & Gilbert VDOT from distance (m) and time (s). */
export function vdotForPerformance(distMeters: number, timeSec: number): number {
  const tMin = timeSec / 60;
  const v = distMeters / tMin; // m/min
  const vo2 = -4.6 + 0.182258 * v + 0.000104 * v * v;
  const pct =
    0.8 +
    0.1894393 * Math.exp(-0.012778 * tMin) +
    0.2989558 * Math.exp(-0.1932605 * tMin);
  return vo2 / pct;
}

export function formatRaceClock(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function formatSplitPace(secPerUnit: number): string {
  const s = Math.max(0, Math.round(secPerUnit));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export interface SplitRow {
  label: string;
  splitPaceSec: number;
  cumulativeSec: number;
}

/**
 * Computes checkpoint splits for Even or 2% Negative Split strategy.
 * For negative split, first half runs ~1% slower and second half ~1% faster
 * so cumulative finish time matches targetSec exactly.
 */
export function computeSplits(
  race: RaceSpec,
  targetSec: number,
  strategy: 'even' | 'negative',
  units: Units,
): SplitRow[] {
  const isMi = units.dist === 'mi';
  const totalDist = isMi ? race.distKm / KM_PER_MI : race.distKm;
  const checkpoints = isMi ? race.splitsMi : race.splitsKm;
  const basePace = targetSec / totalDist;
  const half = totalDist / 2;
  const slowPace = strategy === 'negative' ? basePace * 1.015 : basePace;
  const fastPace = strategy === 'negative' ? basePace * 0.985 : basePace;

  const rows: SplitRow[] = [];
  let prevDist = 0;
  let cumSec = 0;

  for (const cp of checkpoints) {
    const segDist = cp - prevDist;
    // Compute exact time across segment, splitting cleanly if crossing halfway
    let segSec: number;
    if (prevDist >= half) {
      segSec = segDist * fastPace;
    } else if (cp <= half) {
      segSec = segDist * slowPace;
    } else {
      segSec = (half - prevDist) * slowPace + (cp - half) * fastPace;
    }
    cumSec += segSec;
    const isFinish = Math.abs(cp - totalDist) < 0.02;
    const isHalfMark =
      race.id === 'marathon' && Math.abs(cp - totalDist / 2) < 0.05;
    const label = isFinish
      ? 'Finish'
      : isHalfMark
        ? 'Halfway'
        : `${cp % 1 === 0 ? cp.toFixed(0) : cp.toFixed(1)} ${units.dist}`;
    rows.push({
      label,
      splitPaceSec: segSec / segDist,
      cumulativeSec: cumSec,
    });
    prevDist = cp;
  }

  return rows;
}

export interface RaceSimulatorInput {
  predictions: Array<{ label: string; predictedSec: number | null }>;
  currentVdot: number | null;
  units: Units;
}

function matchPredSec(
  race: RaceSpec,
  predictions: Array<{ label: string; predictedSec: number | null }>,
): number {
  const needle =
    race.id === '5k'
      ? /5k/i
      : race.id === '10k'
        ? /10k/i
        : race.id === 'half'
          ? /half/i
          : /^marathon/i;
  const found = predictions.find((p) => needle.test(p.label) && p.predictedSec != null);
  if (found?.predictedSec != null) {
    return Math.min(race.maxSec, Math.max(race.minSec, Math.round(found.predictedSec)));
  }
  return race.defaultSec;
}

export function renderRaceSimulator(input: RaceSimulatorInput): HTMLElement {
  const { predictions, currentVdot, units } = input;
  const el = document.createElement('div');
  el.className = 'chart-wrap race-sim-card';
  el.dataset.testid = 'race-simulator';

  let selectedRace: RaceSpec = RACES[1]; // Default 10K
  let targetSec = matchPredSec(selectedRace, predictions);
  let strategy: 'even' | 'negative' = 'even';

  const draw = () => {
    const distInUnit = units.dist === 'mi' ? selectedRace.distKm / KM_PER_MI : selectedRace.distKm;
    const paceSec = targetSec / distInUnit;
    const reqVdot = vdotForPerformance(selectedRace.distKm * 1000, targetSec);
    const splits = computeSplits(selectedRace, targetSec, strategy, units);

    let vdotBadge = `<span class="kpi-badge kpi-badge-neutral">VDOT ${reqVdot.toFixed(1)}</span>`;
    if (currentVdot != null) {
      const diff = reqVdot - currentVdot;
      if (diff <= 0.5) {
        vdotBadge = `<span class="kpi-badge kpi-badge-ok">Within fitness · VDOT ${reqVdot.toFixed(1)}</span>`;
      } else if (diff <= 3.0) {
        vdotBadge = `<span class="kpi-badge kpi-badge-warn">+${diff.toFixed(1)} VDOT stretch</span>`;
      } else {
        vdotBadge = `<span class="kpi-badge kpi-badge-danger">+${diff.toFixed(1)} VDOT ambitious</span>`;
      }
    }

    const raceButtons = RACES.map(
      (r) =>
        `<button type="button" class="sim-pill${r.id === selectedRace.id ? ' active' : ''}" data-sim-race="${r.id}" aria-pressed="${r.id === selectedRace.id}">${esc(r.label)}</button>`,
    ).join('');

    const splitRows = splits
      .map(
        (s) =>
          `<tr>
            <td>${esc(s.label)}</td>
            <td class="num">${formatSplitPace(s.splitPaceSec)} ${units.pace}</td>
            <td class="num">${formatRaceClock(s.cumulativeSec)}</td>
          </tr>`,
      )
      .join('');

    el.innerHTML = `
      <div class="chart-head">
        <h3 class="has-ico"><span class="sec-ico">${icon('zap', 15)}</span>Race Pace &amp; Split Simulator</h3>
        ${vdotBadge}
      </div>

      <div class="sim-controls-row">
        <div class="sim-pills" role="group" aria-label="Race distance">${raceButtons}</div>
        <div class="sim-pills" role="group" aria-label="Pacing strategy">
          <button type="button" class="sim-pill${strategy === 'even' ? ' active' : ''}" data-sim-strat="even" aria-pressed="${strategy === 'even'}">Even</button>
          <button type="button" class="sim-pill${strategy === 'negative' ? ' active' : ''}" data-sim-strat="negative" aria-pressed="${strategy === 'negative'}">Negative -2%</button>
        </div>
      </div>

      <div class="sim-hero-grid">
        <div class="sim-bib">
          <span class="sim-bib-k">Target Finish</span>
          <span class="sim-bib-v" data-testid="sim-finish-time">${formatRaceClock(targetSec)}</span>
        </div>
        <div class="sim-bib">
          <span class="sim-bib-k">Required Pace</span>
          <span class="sim-bib-v sim-bib-accent" data-testid="sim-pace">${formatSplitPace(paceSec)} <small>${units.pace}</small></span>
        </div>
        <div class="sim-bib">
          <span class="sim-bib-k">Required VDOT</span>
          <span class="sim-bib-v">${reqVdot.toFixed(1)}</span>
        </div>
      </div>

      <div class="sim-slider-row">
        <button type="button" class="sim-step-btn" data-sim-delta="-${selectedRace.stepSec}" aria-label="Faster">-${selectedRace.stepSec}s</button>
        <input
          type="range"
          class="sim-slider"
          data-testid="sim-slider"
          min="${selectedRace.minSec}"
          max="${selectedRace.maxSec}"
          step="${selectedRace.stepSec}"
          value="${targetSec}"
          aria-label="Target finish time"
        />
        <button type="button" class="sim-step-btn" data-sim-delta="${selectedRace.stepSec}" aria-label="Slower">+${selectedRace.stepSec}s</button>
      </div>

      <div class="table-scroll sim-splits-scroll">
        <table class="act-table">
          <thead>
            <tr>
              <th>Checkpoint</th>
              <th class="num">Segment Pace</th>
              <th class="num">Elapsed Clock</th>
            </tr>
          </thead>
          <tbody>${splitRows}</tbody>
        </table>
      </div>
    `;

    el.querySelectorAll<HTMLButtonElement>('[data-sim-race]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = RACES.find((r) => r.id === btn.dataset.simRace);
        if (!next) return;
        selectedRace = next;
        targetSec = matchPredSec(selectedRace, predictions);
        draw();
      });
    });

    el.querySelectorAll<HTMLButtonElement>('[data-sim-strat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        strategy = btn.dataset.simStrat === 'negative' ? 'negative' : 'even';
        draw();
      });
    });

    const slider = el.querySelector<HTMLInputElement>('.sim-slider');
    slider?.addEventListener('input', () => {
      targetSec = Number(slider.value);
      // Fast live update without destroying slider focus
      const finishEl = el.querySelector<HTMLElement>('[data-testid="sim-finish-time"]');
      const paceEl = el.querySelector<HTMLElement>('[data-testid="sim-pace"]');
      const newDist = units.dist === 'mi' ? selectedRace.distKm / KM_PER_MI : selectedRace.distKm;
      if (finishEl) finishEl.textContent = formatRaceClock(targetSec);
      if (paceEl) paceEl.innerHTML = `${formatSplitPace(targetSec / newDist)} <small>${units.pace}</small>`;
    });
    slider?.addEventListener('change', draw);

    el.querySelectorAll<HTMLButtonElement>('[data-sim-delta]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const d = Number(btn.dataset.simDelta) || 0;
        targetSec = Math.min(selectedRace.maxSec, Math.max(selectedRace.minSec, targetSec + d));
        draw();
      });
    });
  };

  draw();
  return el;
}
