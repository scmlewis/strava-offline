import { describe, it, expect } from 'vitest';
import { classifyFormZone } from '../src/ui/running-widgets';
import {
  computeSplits,
  formatRaceClock,
  RACES,
  vdotForPerformance,
} from '../src/ui/race-simulator';
import { projectRoute } from '../src/ui/route-player';
import { formatCadence } from '../src/ui/run-card-export';
import type { Activity } from '../src/data/types';

describe('Form Readiness Gauge classification', () => {
  it('maps TSB values into the five training zones', () => {
    expect(classifyFormZone(-25).id).toBe('overreaching');
    expect(classifyFormZone(-15).id).toBe('fatigued');
    expect(classifyFormZone(0).id).toBe('optimal');
    expect(classifyFormZone(10).id).toBe('fresh');
    expect(classifyFormZone(25).id).toBe('detraining');
  });
});

describe('Race Pace & Split Simulator', () => {
  it('computes realistic VDOT for a 20:00 5K', () => {
    const vdot = vdotForPerformance(5000, 20 * 60);
    expect(vdot).toBeGreaterThan(49);
    expect(vdot).toBeLessThan(51);
  });

  it('formats race clock for sub-hour and multi-hour races', () => {
    expect(formatRaceClock(20 * 60 + 5)).toBe('20:05');
    expect(formatRaceClock(3 * 3600 + 5 * 60 + 9)).toBe('3:05:09');
  });

  it('computes even and negative splits ending at exact target time', () => {
    const half = RACES.find((r) => r.id === 'half')!;
    const target = 95 * 60;
    const even = computeSplits(half, target, 'even', { dist: 'km', pace: 'min/km' });
    const neg = computeSplits(half, target, 'negative', { dist: 'km', pace: 'min/km' });

    expect(Math.round(even[even.length - 1].cumulativeSec)).toBe(target);
    expect(Math.round(neg[neg.length - 1].cumulativeSec)).toBe(target);
    // Negative split starts slower and finishes faster
    expect(neg[0].splitPaceSec).toBeGreaterThan(neg[neg.length - 1].splitPaceSec);
  });
});

describe('Route projection and cadence formatting', () => {
  it('projects GPS polyline within bounding box with non-zero length', () => {
    const proj = projectRoute(
      [
        [37.8, -122.43],
        [37.805, -122.42],
        [37.81, -122.41],
      ],
      300,
      200,
      10,
    );
    expect(proj.points).toHaveLength(3);
    expect(proj.totalLength).toBeGreaterThan(10);
    for (const [x, y] of proj.points) {
      expect(x).toBeGreaterThanOrEqual(9);
      expect(x).toBeLessThanOrEqual(291);
      expect(y).toBeGreaterThanOrEqual(9);
      expect(y).toBeLessThanOrEqual(191);
    }
  });

  it('doubles single-foot running cadence into spm and keeps ride cadence as rpm', () => {
    const run = { type: 'Run', cadence: 88 } as Activity;
    const ride = { type: 'Ride', cadence: 85 } as Activity;
    expect(formatCadence(run)).toBe('176 spm');
    expect(formatCadence(ride)).toBe('85 rpm');
  });
});
