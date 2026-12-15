import { describe, it, expect } from 'vitest';
import {
  computeMatchedRoutes,
  corridorDistanceKm,
  haversineKm,
  resampleRoute,
} from '../src/data/matched-routes';
import { deriveSplitsAndElevation } from '../src/ui/route-splits';
import { buildTimelineMonths } from '../src/ui/timeline-scrubber';
import { generateDemoActivities } from '../src/data/demo';
import type { Activity } from '../src/data/types';

function makeLoop(lat0: number, lon0: number, r = 0.01, reverse = false): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= 24; i++) {
    const t = ((reverse ? 24 - i : i) / 24) * Math.PI * 2;
    pts.push([lat0 + Math.sin(t) * r, lon0 + Math.cos(t) * r]);
  }
  return pts;
}

describe('Matched Routes corridor engine', () => {
  it('computes Haversine distance and direction-agnostic corridor distance', () => {
    expect(haversineKm(37.8, -122.4, 37.8, -122.4)).toBeCloseTo(0, 6);
    expect(haversineKm(37.8, -122.4, 37.809, -122.4)).toBeCloseTo(1.0, 1);

    const fwd = resampleRoute(makeLoop(37.8, -122.42, 0.01, false), 16);
    const rev = resampleRoute(makeLoop(37.8, -122.42, 0.01, true), 16);
    expect(corridorDistanceKm(fwd, rev)).toBeLessThan(0.05);
  });

  it('clusters repeated loops (including reverse direction) and identifies Course PR + trend', () => {
    const loopA1 = makeLoop(37.8, -122.42, 0.012, false);
    const loopA2 = makeLoop(37.8003, -122.4202, 0.012, true);
    const loopB = makeLoop(37.65, -122.35, 0.012, false);

    const acts: Activity[] = [
      {
        id: 'r1',
        source: 'gpx',
        date: '2026-01-10',
        ts: new Date('2026-01-10T07:00:00Z').getTime(),
        name: 'Bay Loop',
        type: 'Run',
        distanceKm: 8.5,
        movingTimeMin: 47,
        elapsedTimeMin: 48,
        avgHr: 152,
        maxHr: 168,
        avgSpeedKmh: 10.8,
        elevationGainM: 45,
        cadence: 86,
        route: loopA1,
      },
      {
        id: 'r2',
        source: 'gpx',
        date: '2026-02-15',
        ts: new Date('2026-02-15T07:00:00Z').getTime(),
        name: 'Bay Loop',
        type: 'Run',
        distanceKm: 8.6,
        movingTimeMin: 43,
        elapsedTimeMin: 44,
        avgHr: 150,
        maxHr: 169,
        avgSpeedKmh: 12.0,
        elevationGainM: 45,
        cadence: 88,
        route: loopA2,
      },
      {
        id: 'r3',
        source: 'gpx',
        date: '2026-02-18',
        ts: new Date('2026-02-18T07:00:00Z').getTime(),
        name: 'Far Away Run',
        type: 'Run',
        distanceKm: 8.5,
        movingTimeMin: 45,
        elapsedTimeMin: 46,
        avgHr: 148,
        maxHr: 165,
        avgSpeedKmh: 11.3,
        elevationGainM: 30,
        cadence: 86,
        route: loopB,
      },
    ];

    const clusters = computeMatchedRoutes(acts);
    expect(clusters).toHaveLength(1);
    expect(clusters[0].name).toBe('Bay Loop');
    expect(clusters[0].effortCount).toBe(2);
    expect(clusters[0].efforts[1].isPr).toBe(true);
    expect(clusters[0].trendDeltaSec).toBeLessThan(0); // got faster!
  });

  it('detects multiple corridors on the multi-year demo dataset', () => {
    const demo = generateDemoActivities();
    const clusters = computeMatchedRoutes(demo);
    expect(clusters.length).toBeGreaterThanOrEqual(2);
    expect(clusters[0].effortCount).toBeGreaterThan(5);
  });
});

describe('Synced splits & elevation profile derivation', () => {
  it('uses GPS splits when present and converts cleanly to miles', () => {
    const demo = generateDemoActivities();
    const run = demo.find((a) => a.type === 'Run' && a.splits && a.splits.length >= 5)!;

    const kmRes = deriveSplitsAndElevation(run, { dist: 'km', pace: 'min/km' });
    expect(kmRes.source).toBe('gps');
    expect(kmRes.splits.length).toBe(run.splits!.length);
    expect(kmRes.elevation).not.toBeNull();
    expect(kmRes.splits.filter((s) => s.isFastest)).toHaveLength(1);

    const miRes = deriveSplitsAndElevation(run, { dist: 'mi', pace: 'min/mi' });
    expect(miRes.source).toBe('gps');
    expect(miRes.splits.length).toBeLessThan(kmRes.splits.length);
    expect(miRes.splits[0].label).toBe('mi 1');
  });

  it('falls back to estimated splits when only aggregate CSV fields exist', () => {
    const csvRun: Activity = {
      id: 'csv-1',
      source: 'csv',
      date: '2026-04-01',
      ts: 1,
      name: 'Tempo',
      type: 'Run',
      distanceKm: 6.2,
      movingTimeMin: 31,
      elapsedTimeMin: 31,
      avgHr: 162,
      maxHr: 178,
      avgSpeedKmh: 12,
      elevationGainM: 40,
      cadence: null,
    };
    const res = deriveSplitsAndElevation(csvRun, { dist: 'km', pace: 'min/km' });
    expect(res.source).toBe('estimated');
    expect(res.splits).toHaveLength(6);
    expect(res.splits[0].paceSec).toBe(300);
  });
});

describe('Spatial Timeline Scrubber months', () => {
  it('builds continuous ordered months with cumulative counts', () => {
    const demo = generateDemoActivities();
    const months = buildTimelineMonths(demo);
    expect(months.length).toBeGreaterThanOrEqual(12);
    expect(months[months.length - 1].cumCount).toBe(demo.length);
    for (let i = 1; i < months.length; i++) {
      expect(months[i].ym > months[i - 1].ym).toBe(true);
      expect(months[i].cumCount).toBeGreaterThanOrEqual(months[i - 1].cumCount);
    }
  });
});
