import { describe, it, expect } from 'vitest';
import { bannerState, daysBetween, STALE_DAYS } from '../src/ui/banner';
import { computeLoad } from '../src/data/analyze';
import { DEFAULT_ZONES } from '../src/data/zones';
import type { Activity } from '../src/data/types';

describe('banner state (Tier 0)', () => {
  const today = '2026-11-30';
  it('shows nothing for fresh data', () => {
    expect(bannerState({ totalCount: 5, matchedCount: 5, newestDate: '2026-11-25', today })).toEqual({ kind: 'none' });
  });
  it('flags stale data beyond the threshold with the day count', () => {
    const s = bannerState({ totalCount: 5, matchedCount: 5, newestDate: '2026-08-19', today });
    expect(s).toEqual({ kind: 'stale', days: daysBetween('2026-08-19', today), newestDate: '2026-08-19' });
    expect(STALE_DAYS).toBe(14);
  });
  it('is not stale exactly at the threshold', () => {
    expect(bannerState({ totalCount: 1, matchedCount: 1, newestDate: '2026-11-16', today }).kind).toBe('none');
  });
  it('reports an empty filter result when activities exist', () => {
    expect(bannerState({ totalCount: 10, matchedCount: 0, newestDate: '2026-08-19', today }).kind).toBe('empty');
  });
  it('shows no empty state when there is no data at all', () => {
    expect(bannerState({ totalCount: 0, matchedCount: 0, newestDate: null, today }).kind).toBe('none');
  });
});

describe('computeLoad asOf decay (Tier 0)', () => {
  const run = (date: string): Activity =>
    ({
      id: date,
      source: 'csv',
      date,
      ts: new Date(date + 'T07:00:00').getTime(),
      name: 'r',
      type: 'Run',
      distanceKm: 10,
      movingTimeMin: 60,
      avgHr: 150,
      hrHistogram: { 150: 3600 },
      route: null,
    }) as unknown as Activity;

  it('is unchanged when asOf is not given (backward compatible)', () => {
    const load = computeLoad([run('2026-08-19')], DEFAULT_ZONES);
    expect(load[load.length - 1].date).toBe('2026-08-19');
  });

  it('extends to asOf and decays CTL on rest days', () => {
    const acts = [run('2026-08-19')];
    const atLast = computeLoad(acts, DEFAULT_ZONES);
    const later = computeLoad(acts, DEFAULT_ZONES, '2026-11-30');
    expect(later[later.length - 1].date).toBe('2026-11-30');
    expect(later[later.length - 1].ctl).toBeLessThan(atLast[atLast.length - 1].ctl);
    expect(later[later.length - 1].ctl).toBeGreaterThanOrEqual(0);
  });

  it('does not truncate when asOf is earlier than the last activity', () => {
    const load = computeLoad([run('2026-08-19')], DEFAULT_ZONES, '2026-01-01');
    expect(load[load.length - 1].date).toBe('2026-08-19');
  });
});
