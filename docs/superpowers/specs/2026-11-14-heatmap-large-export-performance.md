# Heatmap render cost on large exports

Date: 2026-11-14
Status: implemented

## Intent

A 1200-route export can freeze the tab for several seconds when the heatmap is opened.
The render is correct and the look is approved; it is too expensive on slower CPUs, and
it all runs on the main thread. Goal: cut the blocking work by roughly 2–3× without a
worker and without changing the approved look at fit.

## What was measured

Live build, 1200 routes (the app caps stored routes at 120 points each), 6× CPU throttle
to emulate a slower machine:

| stage | time |
|---|---|
| sanitise + sport types (sanitising twice) | 0.8 s |
| overlap grid | 0.4 s |
| path building | 0.3 s |
| glow blur | 1.2 s |
| Skia rasterisation | 3.3 s |
| PNG encode | 1.2 s |
| **click → heat visible** | **9.2 s** |

Normal CPU: 1.5 s. The 32 vs 128 colour-level difference is within noise, so the recent
glow/level tuning is not the cause. Rasterising ~20k round-capped runs at up to 2048 px
is the dominant cost. `lineCap: 'butt'` alone took the throttled run 8.1 s → 5.4 s; a
1024 px raster took it 8.1 s → 4.1 s.

## Approaches

- **A — reduce main-thread work. Chosen.** Adaptive raster size, cheaper caps, a
  half-resolution glow blur, and sanitising once. Contained to the renderer, no new
  dependencies, measured 2×+ on the levers individually. Trade-off: deep zoom into a
  large export is slightly softer, and a 2–3 s block remains on very slow CPUs.
- **B — move rasterising to a Web Worker (`OffscreenCanvas`). Deferred.** The tab would
  never block, but it is a larger change (worker lifecycle, blob transfer, fallback) and
  total time stays similar. Revisit only if A still feels unresponsive.

## Decisions

1. **Adaptive raster.** Long side 2048 below 400 routes, 1536 for 400–799, 1024 at 800+.
   The overlay is displayed at roughly viewport size, so 1024 is still adequate at fit;
   only deep zoom on huge exports softens.
2. **Caps.** Use `square` caps at 800+ routes so run joins stay filled (measured
   saving from removing round caps is ~40%). Keep round caps for smaller exports where
   route ends are more visible.
3. **Glow unchanged.** Collapsing the grid 2×2 and keeping a minimum blur radius widens
   the rim from ~5 px to ~8–12 px, which would undo the approved "only the line is lit"
   look. The raster tier and square caps already reach the target, so the glow stays as
   it is.
4. **Sanitise once.** Derive sport chips from the already-sanitised routes instead of
   calling `sanitizeRoutes` again through `sportTypes`.
5. No changes to stored routes, decimation, the ramp, glow geometry, or tile handling.

## Files

- `src/data/heatmap.ts` — pure helpers: raster/cap tuning and sport-type derivation, so
  both are unit-testable in the node test environment.
- `src/ui/heatmap-view.ts` — use them in `drawHeat` / `renderHeatmapTab`.

## Verification

- Unit tests for the tuning helper (tier boundaries) and the sport-type derivation.
- Existing suite: 122 unit, 16 e2e, typecheck, lint, build.
- Before/after with the CPU-throttled 1200-route harness: 9.2 s → 3.7 s to overlay, longest
  block 6.2 s → 2.7 s.
- Visual A/B at 1200 and 2000 routes, fit and 2× zoom, against the 57f5d30 build: at fit
  the map area differs by 0.35/255 on average (3.2/255 over lit-line pixels, max 56) and
  the hot-line core width is identical, so the fit view reads unchanged. At 2× zoom the
  1024 px raster is upscaled roughly twice as far as the 2048 one and is visibly a little
  softer, but no softer than the old build's own upscaling was at the same zoom, and no
  notches appear at colour-run joins under square caps.
