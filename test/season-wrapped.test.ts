import { describe, it, expect } from 'vitest';
import { classifyPersona, computeWrappedStats } from '../src/ui/season-wrapped';
import { DEFAULT_ZONES } from '../src/data/zones';
import { generateDemoActivities } from '../src/data/demo';

describe('Season Wrapped analytics & runner persona', () => {
  it('classifies distinct athletic personas accurately', () => {
    expect(
      classifyPersona({ totalDistKm: 500, totalElevM: 12000, easyPct: 70, longestStreak: 5, vdot: 44 })
        .title,
    ).toBe('Summit Chaser');
    expect(
      classifyPersona({ totalDistKm: 1850, totalElevM: 9000, easyPct: 72, longestStreak: 8, vdot: 46 })
        .title,
    ).toBe('Mileage Machine');
    expect(
      classifyPersona({ totalDistKm: 600, totalElevM: 3000, easyPct: 82, longestStreak: 6, vdot: 45 })
        .title,
    ).toBe('Aerobic Architect');
    expect(
      classifyPersona({ totalDistKm: 400, totalElevM: 2000, easyPct: 60, longestStreak: 16, vdot: 42 })
        .title,
    ).toBe('Consistency Legend');
    expect(
      classifyPersona({ totalDistKm: 350, totalElevM: 1500, easyPct: 60, longestStreak: 4, vdot: 54 })
        .title,
    ).toBe('Tempo Tactician');
  });

  it('computes multi-year Season Wrapped stats on demo activities', () => {
    const demo = generateDemoActivities();
    const allStats = computeWrappedStats(demo, DEFAULT_ZONES, 'all');

    expect(allStats.yearLabel).toBe('All-Time');
    expect(allStats.availableYears.length).toBeGreaterThanOrEqual(2);
    expect(allStats.totalDistKm).toBeGreaterThan(500);
    expect(allStats.marathonsEq).toBeGreaterThan(10);
    expect(allStats.routeCount).toBeGreaterThan(50);
    expect(allStats.longestRun).not.toBeNull();
    expect(allStats.persona.title.length).toBeGreaterThan(0);

    const latestYear = allStats.availableYears[0];
    const yearStats = computeWrappedStats(demo, DEFAULT_ZONES, latestYear);
    expect(yearStats.yearLabel).toBe(String(latestYear));
    expect(yearStats.totalRuns).toBeGreaterThan(0);
    expect(yearStats.totalDistKm).toBeLessThanOrEqual(allStats.totalDistKm);
  });
});
