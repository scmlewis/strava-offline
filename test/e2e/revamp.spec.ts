import { test, expect } from '@playwright/test';

test.describe('Frontend revamp flows', () => {
  test('Try sample data loads full dashboard and can exit cleanly', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('[data-testid="demo-btn"]')).toBeVisible();
    await page.locator('[data-testid="demo-btn"]').click();

    await expect(page.locator('[data-testid="demo-banner"]')).toBeVisible();
    await expect(page.locator('#dashboard .kpi-primary-grid .kpi-hero')).toHaveCount(4);
    await expect(page.locator('[data-testid="topbar-import"]')).toBeVisible();
    await expect(page.locator('[data-testid="topbar-unit"]')).toHaveText('km');

    // Switch units via topbar pill
    await page.locator('[data-testid="topbar-unit"]').click();
    await expect(page.locator('[data-testid="topbar-unit"]')).toHaveText('mi');

    // Exit sample mode returns cleanly to onboarding
    await page.locator('#demo-exit-btn').click();
    await expect(page.locator('#dropzone')).toBeVisible();
    await expect(page.locator('[data-testid="demo-banner"]')).toBeHidden();
  });

  test('filter bar pills and active filter chips work interactively', async ({ page }) => {
    await page.goto('/');
    await page.locator('[data-testid="demo-btn"]').click();
    await expect(page.locator('[data-testid="toolbar"]')).toBeVisible();

    // Click 90d range pill -> active chip appears
    await page.locator('.tb-range-pill[data-range="90"]').click();
    await expect(page.locator('[data-testid="tb-chips"]')).toBeVisible();
    await expect(page.locator('[data-clear-filter="range"]')).toBeVisible();

    // Remove the chip -> chips row disappears
    await page.locator('[data-clear-filter="range"]').click();
    await expect(page.locator('[data-testid="tb-chips"]')).toHaveCount(0);
  });

  test('activity log opens slide-over detail drawer and delete toast has clickable Undo', async ({
    page,
  }) => {
    await page.goto('/');
    await page.locator('[data-testid="demo-btn"]').click();

    await page.locator('[data-testid="nav-tab-log"]').click();
    const rows = page.locator('.act-log-table tbody tr.act-row');
    await expect(rows.first()).toBeVisible();
    const initialCount = await rows.count();
    expect(initialCount).toBeGreaterThan(5);

    // Click first row -> opens slide-over detail drawer
    await rows.first().click();
    await expect(page.locator('.modal.detail-drawer')).toBeVisible();

    // Delete from drawer footer -> confirm -> clickable Undo toast restores activity
    const totalHeading = page.locator('#dashboard h3');
    const beforeHeading = await totalHeading.textContent();
    await page.locator('[data-del-detail]').click();
    await page.locator('#del-go').click();
    await expect(page.locator('[data-toast-action]')).toBeVisible();
    await expect(totalHeading).not.toHaveText(beforeHeading!);

    await page.locator('[data-toast-action]').click();
    await expect(totalHeading).toHaveText(beforeHeading!);
  });

  test('running widgets, clickable calendar, presets, race simulator, and route replay work', async ({
    page,
  }) => {
    await page.goto('/');
    await page.locator('[data-testid="demo-btn"]').click();

    // Form Readiness Arc Gauge + Weekly 400m Track Oval visible on Overview
    await expect(page.locator('[data-testid="form-gauge"]')).toBeVisible();
    await expect(page.locator('[data-testid="track-goal-card"]')).toBeVisible();

    // Click an active calendar heatmap day -> Day Inspector opens -> open Activity Drawer
    await page.locator('.hm-cell.hm-clickable').last().click();
    await expect(page.locator('[data-testid="hm-day-inspector"]')).toBeVisible();
    await page.locator('.hm-insp-item').first().click();

    // Drawer shows Route Replay Player, Cadence, and Run Card PNG button
    await expect(page.locator('.modal.detail-drawer')).toBeVisible();
    await expect(page.locator('[data-testid="route-player"]')).toBeVisible();
    await expect(page.locator('[data-testid="export-run-card"]')).toBeVisible();
    await expect(page.locator('.modal.detail-drawer')).toContainText('Cadence');
    await page.locator('[data-testid="route-play-btn"]').click();
    await page.keyboard.press('Escape');
    await expect(page.locator('.modal.detail-drawer')).toBeHidden();

    // Quick Runner Filter Preset toggles cleanly
    await page.locator('[data-preset="long"]').click();
    await expect(page.locator('[data-preset="long"]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('[data-preset="long"]').click();
    await expect(page.locator('[data-preset="long"]')).toHaveAttribute('aria-pressed', 'false');

    // Interactive Race Pace & Split Simulator on PR / Predict tab
    await page.locator('[data-testid="nav-tab-perf"]').click();
    await expect(page.locator('[data-testid="race-simulator"]')).toBeVisible();
    await page.locator('[data-sim-race="marathon"]').click();
    await page.locator('[data-sim-strat="negative"]').click();
    await expect(page.locator('[data-testid="sim-finish-time"]')).toContainText(':');

    // Year-over-Year Cumulative Mileage chart on Volume / Routes tab
    await page.locator('[data-testid="nav-tab-volume"]').click();
    await expect(page.locator('[data-testid="yoy-chart"]')).toBeVisible();
    await expect(page.locator('[data-testid="yoy-chart"] .yoy-summary-strip')).toContainText('YTD');

    // ACWR Injury-Risk Guardrail & Aerobic Efficiency chart on Load / Pace tab
    await page.locator('[data-testid="nav-tab-load"]').click();
    await expect(page.locator('[data-testid="acwr-card"]')).toBeVisible();
    await expect(page.locator('[data-testid="acwr-value"]')).toContainText('.');
    await expect(page.locator('[data-testid="efficiency-chart"]')).toBeVisible();
  });

  test('Map-First Spatial OS dock, Map Peek, route lock, and Season Wrapped deck work', async ({
    page,
  }) => {
    await page.goto('/');
    await page.locator('[data-testid="demo-btn"]').click();

    // Spatial Atlas backdrop is active with GPS routes
    await expect(page.locator('[data-testid="spatial-atlas"]')).toHaveAttribute(
      'data-has-routes',
      'true',
    );

    // Map Peek toggles cleanly on floating dock and exits via Escape
    await page.locator('[data-testid="map-peek-btn"]').click();
    await expect(page.locator('html')).toHaveAttribute('data-map-peek', 'true');
    await page.keyboard.press('Escape');
    await expect(page.locator('html')).toHaveAttribute('data-map-peek', 'false');

    // Hovering an Activity Log row with GPS locks route on the Spatial Atlas HUD pill
    await page.locator('[data-testid="nav-tab-log"]').click();
    await page.locator('tr.act-row[data-has-route="true"]').first().hover();
    await expect(page.locator('[data-testid="spatial-focus-pill"]')).toBeVisible();

    // Clicking a GPS run opens Activity Drawer with synced Elevation Profile & Splits
    await page.locator('tr.act-row[data-has-route="true"]').first().click();
    await expect(page.locator('[data-testid="drawer-splits"]')).toBeVisible();
    await expect(page.locator('[data-testid="drawer-elev-svg"]')).toBeVisible();
    await page.keyboard.press('Escape');

    // Matched Routes (Personal Segments) card renders detected corridors on Volume / Routes tab
    await page.locator('[data-testid="nav-tab-volume"]').click();
    await expect(page.locator('[data-testid="matched-routes-card"]')).toBeVisible();
    await expect(page.locator('[data-testid="mr-corridor-0"]')).toBeVisible();

    // Spatial Timeline Scrubber filters history and resets cleanly
    await expect(page.locator('[data-testid="timeline-scrubber"]')).toBeVisible();
    const tlRange = page.locator('[data-testid="timeline-range"]');
    await tlRange.fill('3');
    await tlRange.dispatchEvent('input');
    await expect(page.locator('[data-testid="timeline-label"]')).toContainText('Through');
    await page.locator('[data-testid="timeline-reset"]').click();
    await expect(page.locator('[data-testid="timeline-label"]')).toContainText('All Time');

    // Season Wrapped interactive 5-slide story deck opens, navigates, and offers PNG download
    await page.locator('[data-testid="wrapped-btn"]').click();
    await expect(page.locator('[data-testid="wrapped-modal"]')).toBeVisible();
    await expect(page.locator('[data-testid="wrapped-slide"]')).toHaveAttribute('data-slide-idx', '0');

    for (let i = 1; i <= 4; i++) {
      await page.locator('[data-wr-next]').click();
      await expect(page.locator('[data-testid="wrapped-slide"]')).toHaveAttribute(
        'data-slide-idx',
        String(i),
      );
    }
    await expect(page.locator('[data-testid="wrapped-download-png"]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-testid="wrapped-modal"]')).toHaveCount(0);
  });
});
