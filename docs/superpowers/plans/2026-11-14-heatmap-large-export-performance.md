# Heatmap Large-Export Performance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cut the main-thread cost of opening the heatmap on a large export (~1200 routes) by reducing raster size and stroke-cap cost, without changing the look at fit.

**Architecture:** A pure `renderTuning(routeCount)` helper picks raster resolution and line cap; `drawHeat` uses it. Sport chips are derived from the already-sanitised routes so the tab sanitises once instead of twice.

**Tech Stack:** TypeScript, Canvas 2D, Leaflet, Vitest (node), Playwright.

**Spec:** `docs/superpowers/specs/2026-11-14-heatmap-large-export-performance.md`

## Global Constraints

- No new dependencies.
- No changes to stored routes, import decimation, the heat ramp, or glow geometry.
- No new user-visible strings; anything shown still goes through `t()`.
- Small exports must look exactly as they do today.
- `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, `npm run test:e2e` must pass.

## Review Focus

- **Run joins under `square` caps:** a 1200-route export must not show notches where colour runs meet. Task 3 checks this visually at fit and 2× zoom.
- **Zoom softness at 1024 px:** large exports will be softer when zoomed deep. Task 3 checks it is acceptable and that ≤399 routes stay at 2048.
- **Small-export regression:** one route and 64 routes must keep full resolution, round caps, cold/hot pixels, and the tight rim. Tasks 1 and 3.
- **Chip/count drift:** deriving chips from sanitised routes must produce the same types, counts, and order. Task 2.
- **Tier boundaries:** 399/400 and 799/800 must not be off by one. Task 1.

---

### Task 1: Render tuning helper

**Files:**
- Modify: `src/data/heatmap.ts`
- Test: `test/heatmap.test.ts`

**Interfaces:**
- Produces: `renderTuning(routeCount: number): { rasterLongSide: number; lineCap: 'round' | 'square' }`
- Consumes: `MAX_RASTER` (already exported by `src/data/heatmap.ts`).

- [ ] **Step 1: Write the failing test**

Add to `test/heatmap.test.ts` (import `renderTuning` and `MAX_RASTER` from `../src/data/heatmap`):

```ts
describe('renderTuning', () => {
  it('keeps full resolution and round caps for small exports', () => {
    expect(renderTuning(1)).toEqual({ rasterLongSide: MAX_RASTER, lineCap: 'round' });
    expect(renderTuning(399)).toEqual({ rasterLongSide: MAX_RASTER, lineCap: 'round' });
  });

  it('steps down at 400 and 800 routes', () => {
    expect(renderTuning(400)).toEqual({ rasterLongSide: 1536, lineCap: 'round' });
    expect(renderTuning(799)).toEqual({ rasterLongSide: 1536, lineCap: 'round' });
    expect(renderTuning(800)).toEqual({ rasterLongSide: 1024, lineCap: 'square' });
    expect(renderTuning(1200)).toEqual({ rasterLongSide: 1024, lineCap: 'square' });
  });

  it('never exceeds the maximum raster', () => {
    expect(renderTuning(0).rasterLongSide).toBeLessThanOrEqual(MAX_RASTER);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/heatmap.test.ts -t renderTuning`
Expected: FAIL — `renderTuning is not a function` (or a missing import).

- [ ] **Step 3: Implement in `src/data/heatmap.ts`**

```ts
/** Raster size and stroke cap chosen from the number of routes being drawn. */
export interface RenderTuning {
  /** Long side of the heat raster in pixels. */
  rasterLongSide: number;
  /** Canvas line cap for the core stroke. */
  lineCap: 'round' | 'square';
}

/**
 * Large exports trade raster sharpness for render time: 2048 px is only worth it when
 * the overlay holds few routes, and square caps avoid a round cap at every colour run.
 */
export function renderTuning(routeCount: number): RenderTuning {
  if (routeCount >= 800) return { rasterLongSide: 1024, lineCap: 'square' };
  if (routeCount >= 400) return { rasterLongSide: 1536, lineCap: 'round' };
  return { rasterLongSide: MAX_RASTER, lineCap: 'round' };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run test/heatmap.test.ts -t renderTuning`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/data/heatmap.ts test/heatmap.test.ts
git commit -m "feat: pick heat raster size and caps from route count"
```

---

### Task 2: Derive sport chips from sanitised routes

**Files:**
- Modify: `src/data/heatmap.ts`
- Modify: `src/ui/heatmap-view.ts` (import and one call site in `renderHeatmapTab`)
- Test: `test/heatmap.test.ts`

**Interfaces:**
- Produces: `sportTypesFromRoutes(routes: SanitizedRoute[]): SportTypeCount[]`
- `sportTypes(acts: Activity[])` keeps its signature and delegates to it.

- [ ] **Step 1: Write the failing test**

Add to `test/heatmap.test.ts`, inside the existing `sportTypes` describe:

```ts
it('produces the same chips from sanitised routes without sanitising again', () => {
  const acts = [
    activity('a', [[51.5, -0.1], [51.51, -0.1]], 'Run'),
    activity('b', [[51.5, -0.1], [51.51, -0.1]], 'Run'),
    activity('c', [[51.5, -0.1], [51.51, -0.1]], 'Ride'),
    activity('d', null, 'Swim'),
  ];
  expect(sportTypesFromRoutes(sanitizeRoutes(acts))).toEqual(sportTypes(acts));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/heatmap.test.ts -t 'produces the same chips'`
Expected: FAIL — `sportTypesFromRoutes` is not exported.

- [ ] **Step 3: Implement in `src/data/heatmap.ts`**

Move the counting loop out of `sportTypes` into the new function; `sportTypes` becomes
`sportTypesFromRoutes(sanitizeRoutes(acts))`. `normaliseType` is already in this module.

```ts
export function sportTypesFromRoutes(routes: SanitizedRoute[]): SportTypeCount[] {
  const counts = new Map<string, number>();
  for (const route of routes) {
    const type = normaliseType(route.type);
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run test/heatmap.test.ts -t sportTypes`
Expected: PASS (existing tests plus the new one).

- [ ] **Step 5: Use it in `renderHeatmapTab`**

In `src/ui/heatmap-view.ts`, import `sportTypesFromRoutes` (and drop `sportTypes` if it
is no longer referenced), then replace `const types = sportTypes(acts);` with
`const types = sportTypesFromRoutes(routes);`.

- [ ] **Step 6: Verify view/tests still pass**

Run: `npm run typecheck && npx vitest run test/heatmap.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/data/heatmap.ts src/ui/heatmap-view.ts test/heatmap.test.ts
git commit -m "perf: derive heatmap chips from sanitised routes"
```

---

### Task 3: Apply tuning in the renderer, verify, document

**Files:**
- Modify: `src/ui/heatmap-view.ts:261-413` (`drawHeat`)
- Modify: `SPEC.md` (heatmap pipeline paragraph)
- Modify: `docs/superpowers/specs/2026-11-14-heatmap-large-export-performance.md` (status)

**Interfaces:**
- Consumes: `renderTuning` from Task 1.
- The glow calculation is deliberately unchanged; half-resolution glow was dropped during
  planning because a 2×2 collapse at the current radius widens the rim (see Handoff note).

- [ ] **Step 1: Use the tuning in `drawHeat`**

Add `renderTuning` to the imports from `../data/heatmap.ts`. Remove the now-unused
`MAX_RASTER` import. At the top of `drawHeat`:

```ts
const tuning = renderTuning(routes.length);
const longSide = Math.min(
  tuning.rasterLongSide,
  Math.max(MIN_RASTER, Math.round(longestSpan * RASTER_SCALE)),
);
```

After `ctx.lineCap` is first assigned, use the tuned cap:

```ts
ctx.lineCap = tuning.lineCap;
```

- [ ] **Step 2: Build and run the heatmap e2e suite**

Run: `npm run build && npx playwright test test/e2e/heatmap.spec.ts`
Expected: PASS (10 tests), including cold/hot pixels and the 2000-route guard.

- [ ] **Step 3: Measure with the throwaway harness**

Start the preview server, then run the CPU-throttled 1200-route harness (`.tmp/bench/heat-perf.mjs`, not committed):

```powershell
Start-Process node -ArgumentList 'node_modules/vite/bin/vite.js','preview','--port','5301','--strictPort'
$env:THROTTLE='6'; node .tmp/bench/heat-perf.mjs 1200 after; Remove-Item Env:THROTTLE
```

Expected: click-to-overlay ≤ 4 s at 6× throttle (was 9.2 s), no page errors, no
`-timeout.png` written.

- [ ] **Step 4: Visual check**

Run the harness at 1200 and 2000 routes (fit and two zoom clicks). Confirm:
- no notches where colour runs meet (square caps),
- lines still read as lit lines with a tight rim,
- at fit the map is not visibly softer than before.

Keep the screenshots in `.tmp/bench/` for the report; delete them before finishing.

- [ ] **Step 5: Update docs**

In `SPEC.md`, the heatmap pipeline sentence that says the raster long side is
`min(2048, max(512, spanPx@z14))` must also say it drops to 1536 at 400 routes and 1024
at 800, and that caps become square at 800. Set the design doc `Status:` to `implemented`.

- [ ] **Step 6: Full verification**

Run: `npm run typecheck && npm run lint && npm test && npm run build && npm run test:e2e`
Expected: typecheck clean, lint 0 errors (5 pre-existing warnings), 121+ unit tests pass, build OK, 16 e2e pass.

- [ ] **Step 7: Commit**

```bash
git add src/ui/heatmap-view.ts SPEC.md docs/superpowers/specs/2026-11-14-heatmap-large-export-performance.md
git commit -m "perf: shrink heat raster and caps for large exports"
```

---

## Handoff note

The approved design listed a half-resolution glow blur. During planning, the arithmetic
showed that collapsing the grid 2×2 while keeping a minimum blur radius widens the rim
from ~5 px to ~8–12 px, which contradicts the approved "only the line is lit" look. The
measured savings from the raster tier and square caps already reach the ≤4 s target, so
the glow change is dropped. Revisit it only if the post-change measurement misses the
target.
