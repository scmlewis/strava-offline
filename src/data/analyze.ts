import type { Activity, ZonesConfig } from './types';
import { zoneForHr, intensityForHr } from './zones';
import { toLocalDate, todayLocal, yesterdayLocal } from '../utils';

export function mondayOf(ts: number): string {
  const d = new Date(ts);
  const day = (d.getDay() + 6) % 7; // Mon=0 (local)
  d.setDate(d.getDate() - day);
  d.setHours(0, 0, 0, 0);
  const y = d.getFullYear();
  const mo = d.getMonth() + 1;
  const day2 = d.getDate();
  return `${y}-${String(mo).padStart(2, '0')}-${String(day2).padStart(2, '0')}`;
}

// --- Histogram-based HR helpers (zone-independent; recompute on config change) ---

/** total seconds represented by the HR histogram (1 bucket = 1s) */
export function histogramSeconds(hist: Record<number, number> | null | undefined): number {
  if (!hist) return 0;
  return Object.values(hist).reduce((s, v) => s + v, 0);
}

/** seconds spent at or below a given zone (1..5). Needs config to assign bpm->zone. */
export function secondsInZone(
  hist: Record<number, number> | null | undefined,
  zone: number,
  cfg: ZonesConfig,
): number {
  if (!hist) return 0;
  let sec = 0;
  for (const [bp, count] of Object.entries(hist)) {
    const z = zoneForHr(Number(bp), cfg);
    if (z === zone) sec += count;
  }
  return sec;
}

/** average intensity factor across the histogram (HRR if fthr, else HRmax%) */
export function avgIntensity(
  hist: Record<number, number> | null | undefined,
  cfg: ZonesConfig,
): number | null {
  if (!hist) return null;
  let total = 0;
  let acc = 0;
  for (const [bp, count] of Object.entries(hist)) {
    const hr = Number(bp);
    total += count;
    acc += intensityForHr(hr, cfg) * count;
  }
  return total > 0 ? acc / total : null;
}

// --- TSS / CTL / ATL / TSB ---

/** Training Stress Score for a single activity (HR-based estimate) */
export function activityTSS(a: Activity, cfg: ZonesConfig): number | null {
  const sec = histogramSeconds(a.hrHistogram);
  if (sec <= 0 || a.movingTimeMin == null || a.movingTimeMin <= 0) return null;
  const iff = avgIntensity(a.hrHistogram, cfg);
  if (iff == null) return null;
  // TSS = (sec/3600) * IF^2 * 100 * factor
  const tss = (sec / 3600) * iff * iff * 100 * (cfg.tssFactor / 2.06);
  return tss;
}

export interface DayLoad {
  date: string; // YYYY-MM-DD (Mon-aligned week start, but here actual day)
  tss: number;
}

/** daily TSS aligned to calendar days */
export function dailyTSS(acts: Activity[], cfg: ZonesConfig): DayLoad[] {
  const byDay = new Map<string, number>();
  for (const a of acts) {
    if (!a.date) continue;
    const tss = activityTSS(a, cfg);
    if (tss == null) continue;
    byDay.set(a.date, (byDay.get(a.date) || 0) + tss);
  }
  return [...byDay.entries()].map(([date, tss]) => ({ date, tss }));
}

export interface LoadPoint {
  date: string;
  ctl: number; // 42d fitness
  atl: number; // 7d fatigue
  tsb: number; // form = ctl - atl
}

/**
 * Exponentially-weighted CTL/ATL over a continuous daily series.
 * CTL/ATL time constants from config (default 42/7 days). Anchored to first day with data.
 */
export function computeLoad(acts: Activity[], cfg: ZonesConfig, asOf?: string): LoadPoint[] {
  const daily = dailyTSS(acts, cfg);
  if (daily.length === 0) return [];
  const sorted = daily.sort((a, b) => (a.date < b.date ? -1 : 1));

  // build continuous day range; extend to `asOf` (e.g. today) so rest days decay CTL/ATL
  const start = new Date(sorted[0].date + 'T00:00:00').getTime();
  const lastDay = sorted[sorted.length - 1].date;
  const endDay = asOf && asOf > lastDay ? asOf : lastDay;
  const end = new Date(endDay + 'T00:00:00').getTime();
  const dayMs = 86400000;
  const tssByDay = new Map(sorted.map((d) => [d.date, d.tss]));
  const days: string[] = [];
  for (let t = start; t <= end; t += dayMs) {
    days.push(toLocalDate(t));
  }

  const ctlA = 1 - Math.exp(-1 / cfg.ctlTau);
  const atlA = 1 - Math.exp(-1 / cfg.atlTau);
  let ctl = 0;
  let atl = 0;
  const out: LoadPoint[] = [];
  for (const d of days) {
    const tss = tssByDay.get(d) || 0;
    ctl = ctl + ctlA * (tss - ctl);
    atl = atl + atlA * (tss - atl);
    out.push({ date: d, ctl, atl, tsb: ctl - atl });
  }
  return out;
}

// --- Personal Records ---

export interface PR {
  distanceKm: number;
  label: string;
  bestSec: number | null;
  activityId: string | null;
  date: string | null;
}

const PR_DISTANCES: Array<{ km: number; label: string }> = [
  { km: 5, label: '5K' },
  { km: 10, label: '10K' },
  { km: 21.1, label: 'Half' },
  { km: 42.195, label: 'Marathon' },
];

/**
 * Tolerance around each standard distance for a run to count as an effort at
 * that distance. Kept tight (±3%) because the raw moving time of a run that is
 * 8% longer or shorter is NOT the time for the target distance; the old ±8%
 * window let a 5.4 km run stand in as a "5K" time. Change here to widen/narrow.
 */
export const PR_DISTANCE_TOLERANCE = 0.03;

/**
 * Best effort per standard distance. Picks runs whose distance is within
 * ±PR_DISTANCE_TOLERANCE of the target and minimizes moving time. Falls back to
 * the longest shorter run as a reference (with no best time or date) if none match.
 */
export function computePRs(acts: Activity[]): PR[] {
  const runs = acts.filter(
    (a) =>
      a.distanceKm &&
      a.distanceKm > 0 &&
      a.movingTimeMin &&
      a.movingTimeMin > 0 &&
      /run/i.test(a.type || ''),
  );
  return PR_DISTANCES.map(({ km, label }) => {
    let best: { sec: number; id: string; date: string; d: number } | null = null;
    let fallback: { sec: number; id: string; date: string; d: number } | null = null;
    for (const a of runs) {
      const d = a.distanceKm!;
      const sec = a.movingTimeMin! * 60;
      if (Math.abs(d - km) / km <= PR_DISTANCE_TOLERANCE) {
        if (!best || sec < best.sec) best = { sec, id: a.id, date: a.date, d };
      } else if (d < km) {
        // keep the longest shorter run as a reference (closest to target)
        if (!fallback || d > fallback.d) fallback = { sec, id: a.id, date: a.date, d };
      }
    }
    if (best) {
      return { distanceKm: km, label, bestSec: best.sec, activityId: best.id, date: best.date };
    }
    if (fallback) {
      // No qualifying effort: keep the reference run but do NOT carry its date,
      // otherwise the PR table shows a date next to an empty best time.
      return { distanceKm: km, label, bestSec: null, activityId: fallback.id, date: null };
    }
    return { distanceKm: km, label, bestSec: null, activityId: null, date: null };
  });
}

// --- Race prediction (Riegel) ---
// T2 = T1 * (D2/D1)^1.06 , using the best matched effort as the anchor.

export interface RacePrediction {
  label: string;
  distanceKm: number;
  predictedSec: number | null;
  anchorLabel: string | null;
}

const RACE_DISTANCES: Array<{ km: number; label: string }> = [
  { km: 5, label: '5K' },
  { km: 10, label: '10K' },
  { km: 21.1, label: 'Half' },
  { km: 42.195, label: 'Marathon' },
];

export function computeRiegel(acts: Activity[], riegelExp = 1.06): RacePrediction[] {
  const prs = computePRs(acts);
  const anchors = prs.filter((p) => p.bestSec != null);
  if (anchors.length === 0) {
    return RACE_DISTANCES.map((r) => ({
      label: r.label,
      distanceKm: r.km,
      predictedSec: null,
      anchorLabel: null,
    }));
  }
  // pick the anchor with the most representative distance (prefer 10K if present, else middle)
  const anchor = anchors.find((a) => a.label === '10K') || anchors[Math.floor(anchors.length / 2)];
  const anchorSec = anchor.bestSec!;
  const anchorKm = anchor.distanceKm;

  return RACE_DISTANCES.map((r) => {
    if (r.km === anchorKm) {
      return {
        label: r.label,
        distanceKm: r.km,
        predictedSec: anchorSec,
        anchorLabel: anchor.label,
      };
    }
    const pred = anchorSec * Math.pow(r.km / anchorKm, riegelExp);
    return { label: r.label, distanceKm: r.km, predictedSec: pred, anchorLabel: anchor.label };
  });
}

// --- Summary / volume / easy% / zone dist / pace (MVP) ---

export interface Summary {
  count: number;
  totalDistanceKm: number;
  totalMovingHours: number;
  totalElevM: number;
  firstDate: string | null;
  lastDate: string | null;
  avgDistanceKm: number | null;
}

export function computeSummary(acts: Activity[]): Summary {
  let dist = 0;
  let moving = 0;
  let elev = 0;
  let first: number | null = null;
  let last: number | null = null;
  for (const a of acts) {
    if (a.distanceKm != null) dist += a.distanceKm;
    if (a.movingTimeMin != null) moving += a.movingTimeMin;
    if (a.elevationGainM != null) elev += a.elevationGainM;
    if (a.ts) {
      first = first == null ? a.ts : Math.min(first, a.ts);
      last = last == null ? a.ts : Math.max(last, a.ts);
    }
  }
  const n = acts.length;
  return {
    count: n,
    totalDistanceKm: dist,
    totalMovingHours: moving / 60,
    totalElevM: elev,
    firstDate: first ? toLocalDate(first) : null,
    lastDate: last ? toLocalDate(last) : null,
    avgDistanceKm: n && dist ? dist / n : null,
  };
}

export interface DailyPoint {
  date: string; // YYYY-MM-DD (local-ish, UTC day of the activity)
  distanceKm: number;
  movingMin: number;
  count: number;
}

/** Per-calendar-day totals, for the activity heatmap (GitHub-contribution style). */
export function computeDailyVolume(acts: Activity[]): DailyPoint[] {
  const map = new Map<string, DailyPoint>();
  for (const a of acts) {
    const d = a.date; // already local YYYY-MM-DD from parseDate
    if (!d) continue;
    const p = map.get(d) || { date: d, distanceKm: 0, movingMin: 0, count: 0 };
    p.distanceKm += a.distanceKm ?? 0;
    p.movingMin += a.movingTimeMin ?? 0;
    p.count += 1;
    map.set(d, p);
  }
  return [...map.values()].sort((x, y) => (x.date < y.date ? -1 : 1));
}

export interface WeeklyPoint {
  week: string;
  distanceKm: number;
  hours: number;
  count: number;
}

export function computeWeeklyVolume(acts: Activity[]): WeeklyPoint[] {
  const map = new Map<string, WeeklyPoint>();
  for (const a of acts) {
    if (!a.ts) continue;
    const wk = mondayOf(a.ts);
    const p = map.get(wk) || { week: wk, distanceKm: 0, hours: 0, count: 0 };
    p.distanceKm += a.distanceKm ?? 0;
    p.hours += (a.movingTimeMin ?? 0) / 60;
    p.count += 1;
    map.set(wk, p);
  }
  return [...map.values()].sort((x, y) => (x.week < y.week ? -1 : 1)).slice(-16);
}

export interface EasyResult {
  easyCount: number;
  hardCount: number;
  pct: number | null;
  basis: 'avgHr' | 'histogram';
}

// easy = activity whose HR histogram is predominantly Z1/Z2
export function computeEasy(acts: Activity[], cfg: ZonesConfig, easyZones = 2): EasyResult {
  let easy = 0;
  let hard = 0;
  let basis: 'avgHr' | 'histogram' = 'avgHr';
  let usedHist = false;
  for (const a of acts) {
    if (a.hrHistogram) {
      usedHist = true;
      let easySec = 0;
      for (let z = 1; z <= easyZones; z++) easySec += secondsInZone(a.hrHistogram, z, cfg);
      const total = histogramSeconds(a.hrHistogram);
      if (total > 0) {
        if (easySec / total >= 0.5) easy++;
        else hard++;
      }
    } else if (a.avgHr != null) {
      const z = zoneForHr(a.avgHr, cfg);
      if (z != null && z <= easyZones) easy++;
      else hard++;
    }
  }
  if (usedHist) basis = 'histogram';
  const total = easy + hard;
  return { easyCount: easy, hardCount: hard, pct: total ? (easy / total) * 100 : null, basis };
}

export interface ZoneDist {
  byActivity: Record<number, number>;
  byTime: Record<number, number>;
  basis: 'avgHr' | 'histogram';
}

export function computeZoneDistribution(acts: Activity[], cfg: ZonesConfig): ZoneDist {
  const byActivity: Record<number, number> = {};
  const byTime: Record<number, number> = {};
  let basis: 'avgHr' | 'histogram' = 'avgHr';
  for (const a of acts) {
    if (a.hrHistogram) {
      basis = 'histogram';
      for (let z = 1; z <= 5; z++) {
        byTime[z] = (byTime[z] || 0) + secondsInZone(a.hrHistogram, z, cfg);
      }
    } else if (a.avgHr != null) {
      const z = zoneForHr(a.avgHr, cfg);
      if (z != null) byActivity[z] = (byActivity[z] || 0) + 1;
    }
  }
  return { byActivity, byTime, basis };
}

export interface PacePoint {
  ts: number;
  date: string;
  paceMinPerKm: number | null;
  distanceKm: number | null;
}

export function computePaceTrend(acts: Activity[]): PacePoint[] {
  return acts
    .filter(
      (a) =>
        a.distanceKm &&
        a.distanceKm > 0 &&
        a.movingTimeMin &&
        a.movingTimeMin > 0 &&
        /run/i.test(a.type || ''),
    )
    .map((a) => ({
      ts: a.ts,
      date: a.date,
      distanceKm: a.distanceKm,
      paceMinPerKm: a.movingTimeMin! / a.distanceKm!,
    }))
    .sort((x, y) => x.ts - y.ts);
}

// ─────────────────────────────────────────────────────────────────────────
// Effective VO2max (VDOT) — Daniels & Gilbert oxygen-power formula.
// VDOT = (-4.6 + 0.182258·v + 0.000104·v²) / (0.8 + 0.1894393·e^(-0.012778·t) + 0.2989558·e^(-0.1932605·t))
//   v = speed in metres/min, t = time in minutes.
// ─────────────────────────────────────────────────────────────────────────

/** VDOT from a race result. distM = metres, timeSec = seconds. Returns null if inputs invalid. */
export function vdotFromRace(distM: number, timeSec: number): number | null {
  if (!isFinite(distM) || !isFinite(timeSec) || distM <= 0 || timeSec <= 0) return null;
  const t = timeSec / 60;
  const v = distM / t; // m/min
  const num = -4.6 + 0.182258 * v + 0.000104 * v * v;
  const den = 0.8 + 0.1894393 * Math.exp(-0.012778 * t) + 0.2989558 * Math.exp(-0.1932605 * t);
  if (den <= 0) return null;
  const vdot = num / den;
  return vdot > 20 && vdot < 100 ? +vdot.toFixed(1) : null;
}

/** Invert the VDOT formula to get race-equivalent speed (m/min) for a given VDOT. */
export function vdotToSpeed(vdot: number): number | null {
  if (!isFinite(vdot) || vdot <= 0) return null;
  let best: { t: number; v: number; err: number } | null = null;
  for (let t = 1; t <= 600; t += 0.5) {
    const den = 0.8 + 0.1894393 * Math.exp(-0.012778 * t) + 0.2989558 * Math.exp(-0.1932605 * t);
    const c = -4.6 - vdot * den;
    const a = 0.000104;
    const b = 0.182258;
    const disc = b * b - 4 * a * c;
    if (disc < 0) continue;
    const v = (-b + Math.sqrt(disc)) / (2 * a);
    if (v <= 0) continue;
    const recomputed = (-4.6 + 0.182258 * v + 0.000104 * v * v) / den;
    const err = Math.abs(recomputed - vdot);
    if (!best || err < best.err) best = { t, v, err };
  }
  return best && best.err < 0.05 ? best.v : null;
}

export interface JDResult {
  vdot: number | null;
  anchorLabel: string | null;
  anchorDistKm: number | null;
  pacesSecPerKm: { E: number; M: number; T: number; I: number; R: number } | null;
}

// Daniels training-pace factors: multiplier ON seconds-per-km (slower = larger).
const JD_FACTOR: Record<'E' | 'M' | 'T' | 'I' | 'R', number> = {
  E: 1.3,
  M: 1.11,
  T: 1.04,
  I: 0.98,
  R: 0.9,
};

export function computeVO2max(acts: Activity[]): JDResult {
  const prs = computePRs(acts);
  let best: { vdot: number; label: string; km: number } | null = null;
  for (const p of prs) {
    if (p.bestSec == null || p.distanceKm == null) continue;
    const v = vdotFromRace(p.distanceKm * 1000, p.bestSec);
    if (v == null) continue;
    if (!best || v > best.vdot) best = { vdot: v, label: p.label, km: p.distanceKm };
  }
  if (!best) return { vdot: null, anchorLabel: null, anchorDistKm: null, pacesSecPerKm: null };

  const v = vdotToSpeed(best.vdot);
  let paces: JDResult['pacesSecPerKm'] = null;
  if (v != null) {
    const raceSecPerKm = (1000 / v) * 60;
    paces = {
      E: +(raceSecPerKm * JD_FACTOR.E).toFixed(1),
      M: +(raceSecPerKm * JD_FACTOR.M).toFixed(1),
      T: +(raceSecPerKm * JD_FACTOR.T).toFixed(1),
      I: +(raceSecPerKm * JD_FACTOR.I).toFixed(1),
      R: +(raceSecPerKm * JD_FACTOR.R).toFixed(1),
    };
  }
  return { vdot: best.vdot, anchorLabel: best.label, anchorDistKm: best.km, pacesSecPerKm: paces };
}

export function computeClimbScore(
  acts: Activity[],
): Array<{ id: string; date: string; score: number; gainM: number; grad: number }> {
  return acts
    .filter((a) => a.elevationGainM && a.elevationGainM > 0 && a.distanceKm && a.distanceKm > 0)
    .map((a) => {
      const gain = a.elevationGainM!;
      const distM = a.distanceKm! * 1000;
      const grad = gain / distM;
      const score = Math.round(gain * (1 + Math.min(grad, 0.15) * 6));
      return { id: a.id, date: a.date, score, gainM: gain, grad: +grad.toFixed(3) };
    })
    .sort((x, y) => y.score - x.score);
}

export interface StreakResult {
  current: number;
  longest: number;
  currentEnds: string | null;
}

export function computeStreaks(acts: Activity[]): StreakResult {
  const days = new Set(
    acts
      .map((a) => a.date)
      .filter(Boolean)
      .sort(),
  );
  if (days.size === 0) return { current: 0, longest: 0, currentEnds: null };
  const arr = [...days];
  let longest = 1;
  let run = 1;
  for (let i = 1; i < arr.length; i++) {
    const prev = new Date(arr[i - 1] + 'T00:00:00');
    const cur = new Date(arr[i] + 'T00:00:00');
    const diff = (cur.getTime() - prev.getTime()) / 86400000;
    if (diff === 1) run++;
    else run = 1;
    if (run > longest) longest = run;
  }
  const last = arr[arr.length - 1];
  const today = todayLocal();
  const yest = yesterdayLocal();
  let current = 0;
  let cursor = last;
  if (last === today || last === yest) {
    current = 1;
    for (let i = arr.length - 2; i >= 0; i--) {
      const prev = new Date(arr[i] + 'T00:00:00');
      const cur = new Date(cursor + 'T00:00:00');
      if ((cur.getTime() - prev.getTime()) / 86400000 === 1) {
        current++;
        cursor = arr[i];
      } else break;
    }
  }
  return { current, longest, currentEnds: last };
}

// --- Running Intelligence: Year-over-Year Cumulative, Aerobic Efficiency, ACWR ---

export interface YoYYearSeries {
  year: number;
  /** Length-365 array of cumulative distance (km) per day-of-year (1..365); null past asOf for active year */
  cumulative: Array<number | null>;
  totalKm: number;
}

export interface YoYResult {
  days: number[]; // 1..365
  series: YoYYearSeries[]; // newest first, up to 4 years
  latestYear: number | null;
  latestDoy: number;
  latestYtdKm: number;
  prevYear: number | null;
  prevAtSameDoyKm: number | null;
  deltaKm: number | null;
  deltaPct: number | null;
  projectedYearEndKm: number | null;
}

function dayOfYear365(dateStr: string): number {
  const y = Number(dateStr.slice(0, 4));
  const m = Number(dateStr.slice(5, 7)) - 1;
  const d = Number(dateStr.slice(8, 10));
  const start = Date.UTC(y, 0, 1);
  const cur = Date.UTC(y, m, d);
  const doy = Math.floor((cur - start) / 86400000) + 1;
  return Math.max(1, Math.min(365, doy));
}

/**
 * Computes Year-over-Year cumulative distance curves aligned on a 365-day calendar
 * so runners can compare YTD mileage against previous years and see year-end projections.
 */
export function computeYoYCumulative(acts: Activity[], asOf?: string): YoYResult {
  const days = Array.from({ length: 365 }, (_, i) => i + 1);
  const byYear = new Map<number, Float64Array>();

  for (const a of acts) {
    if (!a.date || a.distanceKm == null || a.distanceKm <= 0) continue;
    const year = Number(a.date.slice(0, 4));
    if (!Number.isFinite(year) || year < 1970) continue;
    let arr = byYear.get(year);
    if (!arr) {
      arr = new Float64Array(365);
      byYear.set(year, arr);
    }
    arr[dayOfYear365(a.date) - 1] += a.distanceKm;
  }

  const years = [...byYear.keys()].sort((a, b) => b - a).slice(0, 4);
  if (years.length === 0) {
    return {
      days,
      series: [],
      latestYear: null,
      latestDoy: 1,
      latestYtdKm: 0,
      prevYear: null,
      prevAtSameDoyKm: null,
      deltaKm: null,
      deltaPct: null,
      projectedYearEndKm: null,
    };
  }

  const refDate = asOf || todayLocal();
  const refYear = Number(refDate.slice(0, 4));
  const refDoy = dayOfYear365(refDate);
  const latestYear = years[0];
  const latestDoy = latestYear === refYear ? refDoy : 365;

  const series: YoYYearSeries[] = years.map((year) => {
    const daily = byYear.get(year)!;
    const cumulative: Array<number | null> = new Array(365).fill(null);
    const cutoff = year === refYear ? refDoy : 365;
    let sum = 0;
    for (let i = 0; i < cutoff; i++) {
      sum += daily[i];
      cumulative[i] = +sum.toFixed(1);
    }
    return { year, cumulative, totalKm: +sum.toFixed(1) };
  });

  const latest = series[0];
  const latestYtdKm = latest.cumulative[latestDoy - 1] ?? latest.totalKm;
  const prev = series.length > 1 ? series[1] : null;
  const prevAtSameDoyKm = prev ? (prev.cumulative[latestDoy - 1] ?? prev.totalKm) : null;
  const deltaKm = prevAtSameDoyKm != null ? +(latestYtdKm - prevAtSameDoyKm).toFixed(1) : null;
  const deltaPct =
    prevAtSameDoyKm != null && prevAtSameDoyKm >= 10
      ? +(((latestYtdKm - prevAtSameDoyKm) / prevAtSameDoyKm) * 100).toFixed(1)
      : null;

  const projectedYearEndKm =
    latestYear === refYear && latestDoy >= 7 && latestYtdKm > 0
      ? +((latestYtdKm / latestDoy) * 365).toFixed(0)
      : null;

  return {
    days,
    series,
    latestYear,
    latestDoy,
    latestYtdKm,
    prevYear: prev ? prev.year : null,
    prevAtSameDoyKm,
    deltaKm,
    deltaPct,
    projectedYearEndKm,
  };
}

export interface EfficiencyPoint {
  date: string;
  ts: number;
  name: string;
  /** Efficiency Factor = (meters/min) / avgHr — higher means faster per heartbeat */
  ef: number;
  /** 28-day rolling mean EF */
  rollingEf: number;
  paceMinPerKm: number;
  avgHr: number;
}

export interface EfficiencyResult {
  points: EfficiencyPoint[];
  recentAvg: number | null;
  baselineAvg: number | null;
  deltaPct: number | null;
}

/**
 * Computes running Aerobic Efficiency (Speed / Heart Rate = m/min per bpm) over time
 * with a 28-day rolling trend. Rising EF indicates genuine aerobic base adaptation.
 */
export function computeAerobicEfficiency(acts: Activity[]): EfficiencyResult {
  const raw = acts
    .filter(
      (a) =>
        /run/i.test(a.type || '') &&
        a.distanceKm != null &&
        a.distanceKm >= 2 &&
        a.movingTimeMin != null &&
        a.movingTimeMin >= 10 &&
        a.avgHr != null &&
        a.avgHr >= 80 &&
        a.avgHr <= 220,
    )
    .sort((a, b) => a.ts - b.ts);

  if (raw.length === 0) {
    return { points: [], recentAvg: null, baselineAvg: null, deltaPct: null };
  }

  const WINDOW_MS = 28 * 86400000;
  const points: EfficiencyPoint[] = [];

  for (let i = 0; i < raw.length; i++) {
    const a = raw[i];
    const metersPerMin = (a.distanceKm! * 1000) / a.movingTimeMin!;
    const ef = +(metersPerMin / a.avgHr!).toFixed(3);
    const paceMinPerKm = +(a.movingTimeMin! / a.distanceKm!).toFixed(2);
    points.push({
      date: a.date,
      ts: a.ts,
      name: a.name || a.type || 'Run',
      ef,
      rollingEf: ef,
      paceMinPerKm,
      avgHr: Math.round(a.avgHr!),
    });
  }

  for (let i = 0; i < points.length; i++) {
    const tEnd = points[i].ts;
    let sum = 0;
    let count = 0;
    for (let j = i; j >= 0 && tEnd - points[j].ts <= WINDOW_MS; j--) {
      sum += points[j].ef;
      count++;
    }
    points[i].rollingEf = +(sum / count).toFixed(3);
  }

  if (points.length < 4) {
    const mean = +(points.reduce((s, p) => s + p.ef, 0) / points.length).toFixed(3);
    return { points, recentAvg: mean, baselineAvg: null, deltaPct: null };
  }

  const lastTs = points[points.length - 1].ts;
  const recentPts = points.filter((p) => lastTs - p.ts <= WINDOW_MS);
  const priorPts = points.filter(
    (p) => lastTs - p.ts > WINDOW_MS && lastTs - p.ts <= WINDOW_MS * 3,
  );

  const rSet =
    recentPts.length >= 2 && priorPts.length >= 2
      ? recentPts
      : points.slice(Math.floor(points.length / 2));
  const bSet =
    recentPts.length >= 2 && priorPts.length >= 2
      ? priorPts
      : points.slice(0, Math.floor(points.length / 2));

  const recentAvg = +(rSet.reduce((s, p) => s + p.ef, 0) / rSet.length).toFixed(3);
  const baselineAvg = +(bSet.reduce((s, p) => s + p.ef, 0) / bSet.length).toFixed(3);
  const deltaPct =
    baselineAvg > 0 ? +(((recentAvg - baselineAvg) / baselineAvg) * 100).toFixed(1) : null;

  return { points, recentAvg, baselineAvg, deltaPct };
}

export type AcwrZone = 'undertraining' | 'optimal' | 'caution' | 'danger' | 'insufficient';

export interface AcwrResult {
  acwr: number | null;
  zone: AcwrZone;
  label: string;
  tip: string;
  ctl: number;
  atl: number;
  lastWeekKm: number;
  prevWeekKm: number;
  rampPct: number | null;
  rampStatus: 'safe' | 'caution' | 'spike' | 'neutral';
  series: Array<{ date: string; acwr: number }>;
}

/**
 * Computes Acute:Chronic Workload Ratio (ATL / CTL) and week-over-week volume ramp rate
 * as an injury-risk guardrail for endurance training blocks.
 */
export function computeACWR(acts: Activity[], cfg: ZonesConfig, asOf?: string): AcwrResult {
  const load = computeLoad(acts, cfg, asOf);
  const weekly = computeWeeklyVolume(acts);
  const lastWeekKm = weekly.length >= 1 ? +weekly[weekly.length - 1].distanceKm.toFixed(1) : 0;
  const prevWeekKm = weekly.length >= 2 ? +weekly[weekly.length - 2].distanceKm.toFixed(1) : 0;

  let rampPct: number | null = null;
  let rampStatus: AcwrResult['rampStatus'] = 'neutral';
  if (prevWeekKm >= 5) {
    rampPct = +(((lastWeekKm - prevWeekKm) / prevWeekKm) * 100).toFixed(0);
    rampStatus = rampPct > 20 ? 'spike' : rampPct > 10 ? 'caution' : 'safe';
  }

  if (load.length === 0) {
    return {
      acwr: null,
      zone: 'insufficient',
      label: 'Building Baseline',
      tip: 'Needs at least 2 weeks of HR or distance training to compute load ratio.',
      ctl: 0,
      atl: 0,
      lastWeekKm,
      prevWeekKm,
      rampPct,
      rampStatus,
      series: [],
    };
  }

  const series: Array<{ date: string; acwr: number }> = [];
  for (const pt of load) {
    if (pt.ctl >= 5) {
      series.push({ date: pt.date, acwr: +Math.min(2.5, pt.atl / pt.ctl).toFixed(2) });
    }
  }

  const latest = load[load.length - 1];
  const acwr = latest.ctl >= 5 ? +(latest.atl / latest.ctl).toFixed(2) : null;

  let zone: AcwrZone = 'insufficient';
  let label = 'Building Baseline';
  let tip = 'Keep logging runs — ACWR activates once chronic fitness (CTL) reaches 5+.';

  if (acwr != null) {
    if (acwr < 0.8) {
      zone = 'undertraining';
      label = 'Low Load';
      tip = 'Ratio below 0.80 · Light week or taper. Safe to add aerobic volume gradually.';
    } else if (acwr <= 1.3) {
      zone = 'optimal';
      label = 'Sweet Spot';
      tip = 'Ratio 0.80–1.30 · Ideal adaptation zone with low overuse injury risk.';
    } else if (acwr <= 1.5) {
      zone = 'caution';
      label = 'Elevated Ramp';
      tip = 'Ratio 1.30–1.50 · Noticeable load jump. Prioritize sleep and keep easy days truly easy.';
    } else {
      zone = 'danger';
      label = 'High Spike Risk';
      tip = 'Ratio above 1.50 · Rapid acute spike vs chronic base. Schedule a recovery day soon.';
    }
  }

  return {
    acwr,
    zone,
    label,
    tip,
    ctl: +latest.ctl.toFixed(1),
    atl: +latest.atl.toFixed(1),
    lastWeekKm,
    prevWeekKm,
    rampPct,
    rampStatus,
    series,
  };
}
