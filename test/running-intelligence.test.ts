import { describe, it, expect } from 'vitest';
import {
  computeYoYCumulative,
  computeAerobicEfficiency,
  computeACWR,
} from '../src/data/analyze';
import { acwrMarkerPct } from '../src/ui/intelligence-widgets';
import { DEFAULT_ZONES } from '../src/data/zones';
import { generateDemoActivities } from '../src/data/demo';
import type { Activity } from '../src/data/types';

function makeAct(overrides: Partial<Activity> & { date: string }): Activity {
  const ts = new Date(`${overrides.date}T07:00:00Z`).getTime();
  const avgHr = overrides.avgHr !== undefined ? overrides.avgHr : 150;
  const movingTimeMin = overrides.movingTimeMin !== undefined ? overrides.movingTimeMin : 50;
  const hrHistogram =
    overrides.hrHistogram !== undefined
      ? overrides.hrHistogram
      : avgHr != null && movingTimeMin != null
        ? { [Math.round(avgHr)]: Math.round(movingTimeMin * 60) }
        : undefined;
  return {
    id: `act-${overrides.date}-${Math.random().toString(36).slice(2, 7)}`,
    source: 'csv',
    ts,
    name: 'Test Run',
    type: 'Run',
    distanceKm: 10,
    movingTimeMin,
    elapsedTimeMin: 51,
    avgSpeedKmh: 12,
    elevationGainM: 50,
    avgHr,
    maxHr: 170,
    cadence: null,
    hrHistogram,
    ...overrides,
  };
}

describe('computeYoYCumulative', () => {
  it('handles empty activities gracefully', () => {
    const res = computeYoYCumulative([], '2026-06-01');
    expect(res.series).toEqual([]);
    expect(res.latestYear).toBeNull();
    expect(res.deltaKm).toBeNull();
    expect(res.projectedYearEndKm).toBeNull();
  });

  it('aligns multiple years on 365 days, truncates active year at asOf, and computes ahead/behind delta + projection', () => {
    const acts: Activity[] = [
      // Prior year (2025): 30 km by Feb 10, plus 50 km later in Nov
      makeAct({ date: '2025-01-10', distanceKm: 15 }),
      makeAct({ date: '2025-02-05', distanceKm: 15 }),
      makeAct({ date: '2025-11-15', distanceKm: 50 }),
      // Active year (2026): 45 km by Feb 10
      makeAct({ date: '2026-01-12', distanceKm: 20 }),
      makeAct({ date: '2026-02-01', distanceKm: 25 }),
    ];

    const res = computeYoYCumulative(acts, '2026-02-10'); // DOY 41
    expect(res.series.map((s) => s.year)).toEqual([2026, 2025]);
    expect(res.latestYear).toBe(2026);
    expect(res.latestDoy).toBe(41);
    expect(res.latestYtdKm).toBe(45);
    expect(res.prevYear).toBe(2025);
    expect(res.prevAtSameDoyKm).toBe(30);
    expect(res.deltaKm).toBe(15);
    expect(res.deltaPct).toBe(50);
    // Active year is null past DOY 41; prior year extends to full 365 days (total 80 km)
    expect(res.series[0].cumulative[40]).toBe(45);
    expect(res.series[0].cumulative[41]).toBeNull();
    expect(res.series[1].cumulative[364]).toBe(80);
    expect(res.projectedYearEndKm).toBe(Math.round((45 / 41) * 365));
  });

  it('caps output to at most 4 newest years', () => {
    const acts = [2021, 2022, 2023, 2024, 2025, 2026].map((y) =>
      makeAct({ date: `${y}-03-15`, distanceKm: 12 }),
    );
    const res = computeYoYCumulative(acts, '2026-05-01');
    expect(res.series.map((s) => s.year)).toEqual([2026, 2025, 2024, 2023]);
  });
});

describe('computeAerobicEfficiency', () => {
  it('filters out non-runs, short runs, and invalid HR, then computes EF and rising trend', () => {
    const acts: Activity[] = [
      // Filtered out: Ride, short distance, missing HR
      makeAct({ date: '2026-01-01', type: 'Ride', distanceKm: 30, movingTimeMin: 60, avgHr: 140 }),
      makeAct({ date: '2026-01-02', type: 'Run', distanceKm: 1.2, movingTimeMin: 6, avgHr: 145 }),
      makeAct({ date: '2026-01-03', type: 'Run', distanceKm: 8, movingTimeMin: 44, avgHr: null }),
      // Baseline runs (5:30/km = 181.8 m/min @ 155 bpm -> EF ~1.173)
      makeAct({ date: '2026-01-10', distanceKm: 10, movingTimeMin: 55, avgHr: 155 }),
      makeAct({ date: '2026-01-20', distanceKm: 10, movingTimeMin: 55, avgHr: 155 }),
      // Recent runs (5:00/km = 200 m/min @ 150 bpm -> EF ~1.333)
      makeAct({ date: '2026-03-01', distanceKm: 10, movingTimeMin: 50, avgHr: 150 }),
      makeAct({ date: '2026-03-10', distanceKm: 10, movingTimeMin: 50, avgHr: 150 }),
    ];

    const res = computeAerobicEfficiency(acts);
    expect(res.points).toHaveLength(4);
    expect(res.points[0].ef).toBeCloseTo(181.818 / 155, 2);
    expect(res.points[3].ef).toBeCloseTo(200 / 150, 2);
    expect(res.recentAvg).toBeGreaterThan(res.baselineAvg!);
    expect(res.deltaPct).toBeGreaterThan(10);
  });
});

describe('computeACWR', () => {
  const cfg = DEFAULT_ZONES;

  it('returns insufficient baseline for empty data', () => {
    const res = computeACWR([], cfg, '2026-05-01');
    expect(res.zone).toBe('insufficient');
    expect(res.acwr).toBeNull();
  });

  it('detects sweet spot on steady training block and high spike on sudden overload', () => {
    const steady: Activity[] = [];
    const baseMs = new Date('2026-01-01T07:00:00Z').getTime();
    for (let d = 0; d < 60; d++) {
      if (d % 2 === 0) {
        const dt = new Date(baseMs + d * 86400000).toISOString().slice(0, 10);
        steady.push(makeAct({ date: dt, distanceKm: 10, movingTimeMin: 55, avgHr: 145 }));
      }
    }
    const lastDate = new Date(baseMs + 59 * 86400000).toISOString().slice(0, 10);
    const steadyRes = computeACWR(steady, cfg, lastDate);
    expect(steadyRes.acwr).not.toBeNull();
    expect(steadyRes.zone).toBe('optimal');
    expect(steadyRes.series.length).toBeGreaterThan(10);

    // Add a sudden 5-day heavy overload block to trigger spike/danger
    const spikeActs = [...steady];
    for (let d = 60; d < 65; d++) {
      const dt = new Date(baseMs + d * 86400000).toISOString().slice(0, 10);
      spikeActs.push(makeAct({ date: dt, distanceKm: 28, movingTimeMin: 140, avgHr: 174 }));
    }
    const spikeDate = new Date(baseMs + 64 * 86400000).toISOString().slice(0, 10);
    const spikeRes = computeACWR(spikeActs, cfg, spikeDate);
    expect(spikeRes.acwr).toBeGreaterThan(1.5);
    expect(spikeRes.zone).toBe('danger');
    expect(spikeRes.rampStatus).toBe('spike');
  });

  it('clamps ACWR bar marker percentage cleanly between 2% and 98%', () => {
    expect(acwrMarkerPct(0)).toBe(2);
    expect(acwrMarkerPct(1.0)).toBe(50);
    expect(acwrMarkerPct(3.5)).toBe(98);
  });

  it('works cleanly on multi-year demo dataset', () => {
    const demo = generateDemoActivities();
    const yoy = computeYoYCumulative(demo);
    const eff = computeAerobicEfficiency(demo);
    const acwr = computeACWR(demo, cfg);

    expect(yoy.series.length).toBeGreaterThanOrEqual(2);
    expect(eff.points.length).toBeGreaterThan(20);
    expect(acwr.acwr).not.toBeNull();
  });
});
