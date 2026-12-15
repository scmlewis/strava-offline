import type { Activity } from './types';
import { toLocalDate, todayLocal } from '../utils';

/**
 * Generates a realistic, deterministic 12-week sample dataset relative to today
 * so first-time visitors can explore every chart, heatmap, PR, and Coach's Note
 * before exporting their own Strava archive.
 */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

/** Synthesize a scenic loop GPS route around a waterfront park. */
function makeLoopRoute(
  centerLat: number,
  centerLon: number,
  radiusLat: number,
  radiusLon: number,
  angleOffset: number,
  wobbleSeed: number,
  points = 48,
): [number, number][] {
  const rand = seeded(wobbleSeed);
  const phase1 = rand() * Math.PI * 2;
  const phase2 = rand() * Math.PI * 2;
  const out: [number, number][] = [];
  for (let i = 0; i <= points; i++) {
    const t = (i / points) * Math.PI * 2;
    const rScale = 1 + 0.16 * Math.sin(t * 2 + phase1) + 0.08 * Math.cos(t * 3 + phase2);
    const lat = centerLat + Math.sin(t + angleOffset) * radiusLat * rScale;
    const lon = centerLon + Math.cos(t + angleOffset) * radiusLon * rScale;
    out.push([+lat.toFixed(5), +lon.toFixed(5)]);
  }
  return out;
}

/** Synthesize a bell-curve HR histogram (bpm -> seconds) around avgHr. */
function makeHrHistogram(avgHr: number, movingTimeMin: number, spread: number): Record<number, number> {
  const totalSec = Math.round(movingTimeMin * 60);
  const hist: Record<number, number> = {};
  const weights: Array<[number, number]> = [];
  let sumW = 0;
  const minBpm = Math.max(105, Math.round(avgHr - spread * 2.2));
  const maxBpm = Math.min(192, Math.round(avgHr + spread * 2.2));
  for (let bpm = minBpm; bpm <= maxBpm; bpm += 2) {
    const z = (bpm - avgHr) / spread;
    const w = Math.exp(-0.5 * z * z);
    weights.push([bpm, w]);
    sumW += w;
  }
  for (const [bpm, w] of weights) {
    const sec = Math.round((w / sumW) * totalSec);
    if (sec > 0) hist[bpm] = sec;
  }
  return hist;
}

interface SessionTemplate {
  name: string;
  type: 'Run' | 'Ride';
  distKm: number;
  paceMinPerKm: number;
  avgHr: number;
  maxHr: number;
  elevM: number;
  spread: number;
  routeStyle: number;
}

const TEMPLATES: SessionTemplate[] = [
  { name: 'Morning Easy Run', type: 'Run', distKm: 7.4, paceMinPerKm: 5.55, avgHr: 140, maxHr: 152, elevM: 42, spread: 7, routeStyle: 0 },
  { name: 'Waterfront Aerobic 9K', type: 'Run', distKm: 9.2, paceMinPerKm: 5.42, avgHr: 143, maxHr: 156, elevM: 58, spread: 8, routeStyle: 1 },
  { name: 'Threshold Tempo', type: 'Run', distKm: 10.5, paceMinPerKm: 4.65, avgHr: 168, maxHr: 181, elevM: 76, spread: 10, routeStyle: 2 },
  { name: 'Track 5K Time Trial', type: 'Run', distKm: 5.05, paceMinPerKm: 4.32, avgHr: 176, maxHr: 189, elevM: 18, spread: 9, routeStyle: 0 },
  { name: 'Recovery Shakeout', type: 'Run', distKm: 5.6, paceMinPerKm: 5.85, avgHr: 132, maxHr: 144, elevM: 25, spread: 6, routeStyle: 1 },
  { name: 'Sunday Long Run', type: 'Run', distKm: 17.8, paceMinPerKm: 5.38, avgHr: 148, maxHr: 165, elevM: 164, spread: 9, routeStyle: 3 },
  { name: 'Hill Repeats — Park Ridge', type: 'Run', distKm: 8.6, paceMinPerKm: 5.18, avgHr: 161, maxHr: 180, elevM: 235, spread: 12, routeStyle: 2 },
  { name: 'Harbour 10K Progression', type: 'Run', distKm: 10.2, paceMinPerKm: 4.58, avgHr: 169, maxHr: 183, elevM: 64, spread: 11, routeStyle: 3 },
  { name: 'Coastal Endurance Ride', type: 'Ride', distKm: 34.5, paceMinPerKm: 2.25, avgHr: 136, maxHr: 158, elevM: 320, spread: 10, routeStyle: 4 },
  { name: 'Half Marathon Prep Long Run', type: 'Run', distKm: 21.3, paceMinPerKm: 4.88, avgHr: 160, maxHr: 176, elevM: 145, spread: 9, routeStyle: 3 },
];

/** Synthesize a realistic rolling elevation profile (meters) along a route. */
function makeElevationProfile(elevGainM: number, seedVal: number, count = 48): number[] {
  const rand = seeded(seedVal);
  const p1 = rand() * Math.PI * 2;
  const p2 = rand() * Math.PI * 2;
  const baseAlt = 14 + rand() * 35;
  const amp = Math.max(8, Math.min(180, elevGainM * 0.45));
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const hill =
      Math.sin(t * Math.PI) * amp * 0.65 +
      Math.sin(t * Math.PI * 3 + p1) * amp * 0.25 +
      Math.cos(t * Math.PI * 5 + p2) * amp * 0.1;
    out.push(+(baseAlt + Math.max(0, hill)).toFixed(1));
  }
  return out;
}

/** Synthesize per-km splits matching the run's distance, average pace, and hills. */
function makeDemoSplits(
  distanceKm: number,
  paceMinPerKm: number,
  elevProfile: number[],
  avgHr: number,
  seedVal: number,
): Array<{ km: number; paceSec: number; elevDiffM?: number; avgHr?: number }> {
  const rand = seeded(seedVal + 99);
  const fullKms = Math.min(42, Math.floor(distanceKm));
  if (fullKms < 2) return [];
  const baseSec = paceMinPerKm * 60;
  const splits: Array<{ km: number; paceSec: number; elevDiffM?: number; avgHr?: number }> = [];
  for (let k = 0; k < fullKms; k++) {
    const i0 = Math.floor((k / fullKms) * (elevProfile.length - 1));
    const i1 = Math.min(elevProfile.length - 1, Math.floor(((k + 1) / fullKms) * (elevProfile.length - 1)));
    const elevDiffM = Math.round(elevProfile[i1] - elevProfile[i0]);
    const fatigueFactor = (k / fullKms - 0.5) * -6; // subtle negative split feel
    const hillFactor = elevDiffM * 0.75;
    const jitter = (rand() - 0.5) * 10;
    const paceSec = Math.max(150, Math.round(baseSec + hillFactor + fatigueFactor + jitter));
    const splitHr = Math.min(200, Math.max(105, Math.round(avgHr - 4 + (k / fullKms) * 8 + elevDiffM * 0.15)));
    splits.push({ km: k + 1, paceSec, elevDiffM, avgHr: splitHr });
  }
  return splits;
}

export function generateDemoActivities(): Activity[] {
  const rand = seeded(20260401);
  const todayMs = new Date(todayLocal() + 'T07:30:00').getTime();
  const acts: Activity[] = [];

  // Continuous 16-month (~480-day) running log spanning two calendar years so YoY
  // cumulative mileage, aerobic efficiency, and load curves have no artificial gaps.
  const TOTAL_DAYS = 480;
  const weeklySchedule = [0, 1, 2, 4, 5]; // Sun, Mon, Tue, Thu, Fri offsets
  let idx = 0;

  for (let daysAgo = TOTAL_DAYS; daysAgo >= 1; daysAgo--) {
    const ms = todayMs - daysAgo * 86400000;
    const d = new Date(ms);
    const dow = d.getDay();

    // Steady gradual ramp from ~3-4 sessions/wk earlier to ~4-5/wk in recent months
    const progress = (TOTAL_DAYS - daysAgo) / TOTAL_DAYS;
    const skipThreshold = 0.34 - progress * 0.18;
    const shouldTrain =
      weeklySchedule.includes(dow) ? rand() > skipThreshold : rand() > 0.88;
    if (!shouldTrain) continue;

    let tpl: SessionTemplate;
    if (dow === 0) {
      // Sunday long run (include one HM race/prep effort ~3 weeks ago)
      tpl = daysAgo >= 18 && daysAgo <= 25 ? TEMPLATES[9] : TEMPLATES[5];
    } else if (dow === 2) {
      // Tuesday quality session
      const quality = [TEMPLATES[2], TEMPLATES[6], TEMPLATES[7], TEMPLATES[3]];
      tpl = quality[idx % quality.length];
    } else if (dow === 6) {
      tpl = rand() > 0.45 ? TEMPLATES[8] : TEMPLATES[1];
    } else {
      tpl = rand() > 0.45 ? TEMPLATES[0] : rand() > 0.4 ? TEMPLATES[1] : TEMPLATES[4];
    }

    // Realistic long-term aerobic progression (gradually faster pace at lower HR + higher volume)
    const distScale = 0.84 + progress * 0.2;
    const paceScale = 1.06 - progress * 0.08;
    const hrOffset = Math.round((1 - progress) * 5);

    const distJitter = (0.92 + rand() * 0.16) * distScale;
    const paceJitter = (0.97 + rand() * 0.06) * paceScale;
    const distanceKm = +(tpl.distKm * distJitter).toFixed(2);
    const pace = tpl.paceMinPerKm * paceJitter;
    const movingTimeMin = +(distanceKm * pace).toFixed(1);
    const avgHr = Math.round(tpl.avgHr + hrOffset + (rand() - 0.5) * 6);
    const maxHr = Math.max(avgHr + 10, Math.round(tpl.maxHr + hrOffset + (rand() - 0.5) * 6));
    const elevationGainM = Math.round(tpl.elevM * (0.85 + rand() * 0.3));

    // Scenic San Francisco Bay / Embarcadero & Presidio coordinates for crisp heatmap trails
    const centers: Array<[number, number, number, number]> = [
      [37.8045, -122.4325, 0.011, 0.016],
      [37.7982, -122.4112, 0.013, 0.019],
      [37.7694, -122.4862, 0.012, 0.022],
      [37.7895, -122.4485, 0.022, 0.028],
      [37.8199, -122.4783, 0.032, 0.035],
    ];
    const [cLat, cLon, rLat, rLon] = centers[tpl.routeStyle];
    const route = makeLoopRoute(
      cLat + (rand() - 0.5) * 0.004,
      cLon + (rand() - 0.5) * 0.004,
      rLat * (0.85 + rand() * 0.25),
      rLon * (0.85 + rand() * 0.25),
      rand() * Math.PI * 0.4,
      1000 + idx * 37,
      daysAgo <= 120 ? 48 : 24,
    );

    const date = toLocalDate(ms);
    const elevationProfile = makeElevationProfile(elevationGainM, 3000 + idx * 19);
    const splits = makeDemoSplits(distanceKm, pace, elevationProfile, avgHr, 5000 + idx * 23);
    acts.push({
      id: `demo-${date}-${idx}`,
      source: 'gpx',
      date,
      ts: ms,
      name: tpl.name,
      type: tpl.type,
      distanceKm,
      movingTimeMin,
      elapsedTimeMin: +(movingTimeMin * 1.03).toFixed(1),
      avgSpeedKmh: +(distanceKm / (movingTimeMin / 60)).toFixed(2),
      elevationGainM,
      avgHr,
      maxHr,
      cadence: tpl.type === 'Run' ? Math.round(84 + rand() * 8) : Math.round(78 + rand() * 12),
      hrHistogram: makeHrHistogram(avgHr, movingTimeMin, tpl.spread),
      route,
      elevationProfile,
      splits,
    });
    idx++;
  }

  return acts;
}
