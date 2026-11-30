import { describe, it, expect } from 'vitest';
import { computePRs, PR_DISTANCE_TOLERANCE } from '../src/data/analyze';
import type { Activity } from '../src/data/types';

function run(id: string, distanceKm: number, movingMin: number, date: string): Activity {
  return {
    id,
    source: 'csv',
    date,
    ts: new Date(date + 'T07:00:00').getTime(),
    name: 'Run',
    type: 'Run',
    distanceKm,
    movingTimeMin: movingMin,
    elapsedTimeMin: movingMin,
    avgHr: 150,
    maxHr: 170,
    avgSpeedKmh: null,
    elevationGainM: null,
    cadence: null,
    hrHistogram: null,
    route: null,
  } as Activity;
}

describe('PR regression (review priority 1)', () => {
  it('does not carry a date when no effort matches the target distance', () => {
    // Only a 9 km run exists: no marathon-length effort, so Marathon has no best time.
    const prs = computePRs([run('a', 9, 40, '2026-07-19')]);
    const marathon = prs.find((p) => p.label === 'Marathon')!;
    expect(marathon.bestSec).toBeNull();
    expect(marathon.date).toBeNull();
  });

  it('does not treat a 5.4 km run as a 5K time', () => {
    // 5.4 km is 8% long: outside the ±3% tolerance, so no 5K PR should be set.
    expect(0.08).toBeGreaterThan(PR_DISTANCE_TOLERANCE);
    const prs = computePRs([run('b', 5.4, 26, '2026-05-01')]);
    expect(prs.find((p) => p.label === '5K')!.bestSec).toBeNull();
  });

  it('still counts a run within tolerance (e.g. 5.05 km) as a 5K effort', () => {
    const prs = computePRs([run('c', 5.05, 25, '2026-05-02')]);
    const fiveK = prs.find((p) => p.label === '5K')!;
    expect(fiveK.bestSec).toBe(25 * 60);
    expect(fiveK.date).toBe('2026-05-02');
  });
});
