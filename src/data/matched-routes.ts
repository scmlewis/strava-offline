import type { Activity } from './types';

export interface MatchedEffort {
  id: string;
  date: string;
  ts: number;
  name: string;
  distanceKm: number;
  movingTimeMin: number;
  paceSecPerKm: number;
  avgHr: number | null;
  ef: number | null;
  isPr: boolean;
}

export interface MatchedRouteCluster {
  id: string;
  name: string;
  type: string;
  effortCount: number;
  avgDistKm: number;
  bestPaceSecPerKm: number;
  avgPaceSecPerKm: number;
  latestPaceSecPerKm: number;
  /** Latest pace minus earliest pace in sec/km (negative = faster!) */
  trendDeltaSec: number;
  bestEf: number | null;
  avgHr: number | null;
  representativeRoute: [number, number][];
  efforts: MatchedEffort[];
}

const DEG_TO_RAD = Math.PI / 180;
const EARTH_KM = 6371;

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLon = (lon2 - lon1) * DEG_TO_RAD;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * DEG_TO_RAD) *
      Math.cos(lat2 * DEG_TO_RAD) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return 2 * EARTH_KM * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Resamples a polyline to `count` evenly spaced [lat, lon] points along its path length. */
export function resampleRoute(route: [number, number][], count = 16): [number, number][] {
  if (route.length <= 2) return route.slice();
  const cum: number[] = [0];
  let total = 0;
  for (let i = 1; i < route.length; i++) {
    total += haversineKm(route[i - 1][0], route[i - 1][1], route[i][0], route[i][1]);
    cum.push(total);
  }
  if (total <= 1e-6) return Array.from({ length: count }, () => route[0]);

  const out: [number, number][] = [];
  let seg = 1;
  for (let k = 0; k < count; k++) {
    const target = (k / (count - 1)) * total;
    while (seg < cum.length - 1 && cum[seg] < target) seg++;
    const segLen = cum[seg] - cum[seg - 1] || 1e-9;
    const t = Math.max(0, Math.min(1, (target - cum[seg - 1]) / segLen));
    const lat = route[seg - 1][0] + (route[seg][0] - route[seg - 1][0]) * t;
    const lon = route[seg - 1][1] + (route[seg][1] - route[seg - 1][1]) * t;
    out.push([lat, lon]);
  }
  return out;
}

/**
 * Computes symmetric mean nearest-point distance (km) between two resampled routes.
 * Direction-agnostic and tolerant of shifted loop start/stop points.
 */
export function corridorDistanceKm(a: [number, number][], b: [number, number][]): number {
  if (a.length === 0 || b.length === 0) return Infinity;
  let sumA = 0;
  for (let i = 0; i < a.length; i++) {
    let best = Infinity;
    for (let j = 0; j < b.length; j++) {
      const d = haversineKm(a[i][0], a[i][1], b[j][0], b[j][1]);
      if (d < best) best = d;
    }
    sumA += best;
  }
  let sumB = 0;
  for (let j = 0; j < b.length; j++) {
    let best = Infinity;
    for (let i = 0; i < a.length; i++) {
      const d = haversineKm(b[j][0], b[j][1], a[i][0], a[i][1]);
      if (d < best) best = d;
    }
    sumB += best;
  }
  return (sumA / a.length + sumB / b.length) / 2;
}

interface RouteSig {
  act: Activity;
  sportBucket: string;
  distKm: number;
  centroidLat: number;
  centroidLon: number;
  samples: [number, number][];
}

function sportBucketOf(type: string | null | undefined): string {
  const t = (type || '').toLowerCase();
  if (t.includes('run')) return 'Run';
  if (t.includes('ride') || t.includes('bike') || t.includes('cycl')) return 'Ride';
  return type || 'Activity';
}

/**
 * Automatically detects repeated personal route corridors ("Matched Routes") from
 * GPS-tracked activities and computes course PRs, pace trends, and aerobic efficiency.
 */
export function computeMatchedRoutes(acts: Activity[], maxClusters = 8): MatchedRouteCluster[] {
  const sigs: RouteSig[] = [];

  for (const a of acts) {
    if (
      !a.route ||
      a.route.length < 6 ||
      a.distanceKm == null ||
      a.distanceKm < 1.5 ||
      a.movingTimeMin == null ||
      a.movingTimeMin <= 0
    ) {
      continue;
    }
    const samples = resampleRoute(a.route, 16);
    let sumLat = 0;
    let sumLon = 0;
    for (const [lat, lon] of samples) {
      sumLat += lat;
      sumLon += lon;
    }
    sigs.push({
      act: a,
      sportBucket: sportBucketOf(a.type),
      distKm: a.distanceKm,
      centroidLat: sumLat / samples.length,
      centroidLon: sumLon / samples.length,
      samples,
    });
  }

  if (sigs.length < 2) return [];

  // Process newest first so cluster representatives stay fresh and relevant
  sigs.sort((a, b) => b.act.ts - a.act.ts);

  const buckets: Array<{ anchor: RouteSig; members: RouteSig[] }> = [];

  for (const s of sigs) {
    let bestBucket: { anchor: RouteSig; members: RouteSig[] } | null = null;
    let bestDist = Infinity;

    for (const bucket of buckets) {
      const a = bucket.anchor;
      if (a.sportBucket !== s.sportBucket) continue;

      const distDiff = Math.abs(a.distKm - s.distKm) / Math.max(a.distKm, s.distKm);
      if (distDiff > 0.2) continue;

      // Fast centroid pre-filter
      const cDist = haversineKm(a.centroidLat, a.centroidLon, s.centroidLat, s.centroidLon);
      const maxCentroid = Math.max(0.9, a.distKm * 0.14);
      if (cDist > maxCentroid) continue;

      const corrDist = corridorDistanceKm(a.samples, s.samples);
      const maxCorr = Math.max(0.32, Math.min(0.85, a.distKm * 0.055));
      if (corrDist <= maxCorr && corrDist < bestDist) {
        bestDist = corrDist;
        bestBucket = bucket;
      }
    }

    if (bestBucket) {
      bestBucket.members.push(s);
    } else {
      buckets.push({ anchor: s, members: [s] });
    }
  }

  const clusters: MatchedRouteCluster[] = [];

  for (let idx = 0; idx < buckets.length; idx++) {
    const b = buckets[idx];
    if (b.members.length < 2) continue;

    // Sort efforts chronologically
    const ordered = b.members.slice().sort((x, y) => x.act.ts - y.act.ts);

    const efforts: MatchedEffort[] = ordered.map((m) => {
      const a = m.act;
      const paceSecPerKm = (a.movingTimeMin! * 60) / a.distanceKm!;
      const ef =
        a.avgHr != null && a.avgHr >= 80
          ? +((a.distanceKm! * 1000) / a.movingTimeMin! / a.avgHr).toFixed(3)
          : null;
      return {
        id: a.id,
        date: a.date,
        ts: a.ts,
        name: a.name || a.type || 'Run',
        distanceKm: a.distanceKm!,
        movingTimeMin: a.movingTimeMin!,
        paceSecPerKm,
        avgHr: a.avgHr != null ? Math.round(a.avgHr) : null,
        ef,
        isPr: false,
      };
    });

    let bestPace = Infinity;
    let bestIdx = 0;
    let sumPace = 0;
    let sumDist = 0;
    let hrSum = 0;
    let hrCount = 0;
    let bestEf: number | null = null;
    const nameCounts = new Map<string, number>();

    efforts.forEach((e, i) => {
      sumPace += e.paceSecPerKm;
      sumDist += e.distanceKm;
      if (e.paceSecPerKm < bestPace) {
        bestPace = e.paceSecPerKm;
        bestIdx = i;
      }
      if (e.avgHr != null) {
        hrSum += e.avgHr;
        hrCount++;
      }
      if (e.ef != null && (bestEf == null || e.ef > bestEf)) bestEf = e.ef;
      nameCounts.set(e.name, (nameCounts.get(e.name) || 0) + 1);
    });
    efforts[bestIdx].isPr = true;

    // Pick most common route name (tie-break: newest)
    let bestName = ordered[ordered.length - 1].act.name || b.anchor.sportBucket;
    let bestNameCount = 0;
    for (const [nm, cnt] of nameCounts.entries()) {
      if (cnt > bestNameCount) {
        bestNameCount = cnt;
        bestName = nm;
      }
    }

    const firstPace = efforts[0].paceSecPerKm;
    const latestPace = efforts[efforts.length - 1].paceSecPerKm;

    clusters.push({
      id: `corridor-${idx}-${b.anchor.act.id}`,
      name: bestName,
      type: b.anchor.sportBucket,
      effortCount: efforts.length,
      avgDistKm: +(sumDist / efforts.length).toFixed(1),
      bestPaceSecPerKm: bestPace,
      avgPaceSecPerKm: sumPace / efforts.length,
      latestPaceSecPerKm: latestPace,
      trendDeltaSec: Math.round(latestPace - firstPace),
      bestEf,
      avgHr: hrCount > 0 ? Math.round(hrSum / hrCount) : null,
      representativeRoute: b.anchor.act.route!,
      efforts,
    });
  }

  return clusters
    .sort((a, b) => b.effortCount - a.effortCount || b.efforts[b.efforts.length - 1].ts - a.efforts[a.efforts.length - 1].ts)
    .slice(0, maxClusters);
}
