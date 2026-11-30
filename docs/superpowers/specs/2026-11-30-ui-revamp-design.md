# UI/UX Revamp — Design Spec (2026-11-30)

## Decisions (from owner)
- Framework: stay vanilla TypeScript + small render helpers. No React/Preact rewrite.
- Language: English UI only.
- Target: desktop first; phone layout must be fully usable (not an afterthought).
- Scope: Tiers 0–2 first. Tier 3 (analysis features) only after 0–2 ship and tests are green.

## Reference date rule (Tier 0)
- "Today" = the user's local calendar day (HKT on the owner's machine).
- Load metrics (CTL / ATL / TSB) are decayed to today, so rest days count. A stale export
  therefore shows form fading toward zero, not a frozen value.
- Streak and date-range filters are relative to today.
- When the newest activity is older than 14 days, a banner states the newest activity date
  and how many days ago it was, and says how to refresh (import a newer export).
- A filter that matches nothing shows a specific empty state with a "Reset filters" action.

## Data safety (Tier 0)
- Re-importing a lighter record (CSV only) must not erase richer data already stored from a
  FIT/zip import (route, HR histogram, source). Storage merge rule lives in `db.ts`.

## Tier 1 — navigation (desktop + phone)
- Desktop: left sidebar listing every section, scrollable.
- Phone: bottom bar with 4 primary tabs + a "More" drawer. The drawer must not repeat the
  bottom-bar items.
- Settings (zones, goals, about) become pages, not modals.
- Topbar actions are grouped and labelled: Data / Settings / Danger. Destructive actions sit
  apart with confirmation.
- One page template: header card + sub-cards, consistent max width.

## Tier 2 — visual system
- Single token file; remove the `modern-*` override layers after merging.
- Type scale with a 12 px floor for labels.
- Reduced-motion respected.
- Delete dead `src/ui/enhanced-*` modules.

## Testing per phase
- Unit tests for every metric/merge change.
- Playwright e2e kept green; visual snapshots at 390 / 768 / 1366 px for layout changes.
- Manual 5-task usability walkthrough: load data, find a PR, change zones, restore a backup,
  export a filtered set.

## Open risks
- Tier 3 needs FIT streams; pages must show a "needs FIT data" state when absent.
- Shell changes touch every page; do in small, separately tested commits.
