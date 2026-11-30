import { describe, it, expect } from 'vitest';
import { mergeActivity } from '../src/data/merge';
import type { Activity } from '../src/data/types';

const base = (over: Partial<Activity>): Activity =>
  ({
    id: 'csv:1',
    source: 'csv',
    date: '2026-08-19',
    ts: 1,
    name: 'Run',
    type: 'Run',
    distanceKm: 5,
    movingTimeMin: 25,
    elapsedTimeMin: 26,
    avgHr: 150,
    maxHr: 170,
    avgSpeedKmh: null,
    elevationGainM: null,
    cadence: null,
    hrHistogram: { 150: 1500 },
    route: null,
    ...over,
  }) as Activity;

describe('mergeActivity (F5: lighter re-import must not erase FIT detail)', () => {
  it('returns incoming when nothing is stored', () => {
    const inc = base({});
    expect(mergeActivity(inc, undefined)).toBe(inc);
  });

  it('keeps stored route + real HR histogram when a CSV-only record arrives', () => {
    const stored = base({
      source: 'fit',
      route: [{ lat: 22.3, lon: 114.1 }] as unknown as Activity['route'],
      hrHistogram: { 120: 300, 160: 1200 },
      avgHr: 155,
    });
    const merged = mergeActivity(base({}), stored);
    expect(merged.source).toBe('fit');
    expect(merged.route).toEqual(stored.route);
    expect(merged.hrHistogram).toEqual(stored.hrHistogram);
    expect(merged.avgHr).toBe(155);
    expect(merged.distanceKm).toBe(5); // incoming scalar fields still update
  });

  it('a FIT record replaces a stored CSV record', () => {
    const stored = base({ source: 'csv' });
    const inc = base({ source: 'fit', hrHistogram: { 130: 900 } });
    const merged = mergeActivity(inc, stored);
    expect(merged.source).toBe('fit');
    expect(merged.hrHistogram).toEqual({ 130: 900 });
  });

  it('a missing incoming field never clears a stored one', () => {
    const stored = base({ route: [{ lat: 1, lon: 2 }] as unknown as Activity['route'] });
    const merged = mergeActivity(base({ route: null }), stored);
    expect(merged.route).toEqual(stored.route);
  });
});
