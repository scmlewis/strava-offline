import { test, expect, type Page } from '@playwright/test';

// Topbar Menu: behaviour, keyboard, grouping, and phone sheet.
// These run against a loaded dataset because the toolbar (and therefore the
// menu actions) only renders after an import.

const CSV_HEADER =
  'Activity ID,Activity Date,Activity Name,Activity Type,Distance,Elapsed Time,Moving Time,Average Heart Rate,Max Heart Rate,Average Speed,Elevation Gain,Average Run Cadence';

async function loadData(page: Page) {
  await page.goto('/');
  await page.setInputFiles('#file-input', {
    name: 'activities.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(`${CSV_HEADER}\n9999,2024-06-01 7:00:00 AM,Menu run,Run,5.0,1800,1700,150,175,2.0,50,88`),
  });
  await expect(page.locator('#topbar-menu')).toBeAttached();
  await expect(page.locator('#btn-backup')).toBeAttached();
}

const toggle = (page: Page) => page.locator('[data-testid="topbar-menu-toggle"]');
const panel = (page: Page) => page.locator('[data-testid="topbar-actions"]');

test.describe('topbar menu — desktop', () => {
  test.use({ viewport: { width: 1366, height: 860 } });

  test('starts closed and toggles aria-expanded', async ({ page }) => {
    await loadData(page);
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(panel(page)).toBeHidden();
    await toggle(page).click();
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true');
    await expect(panel(page)).toBeVisible();
  });

  test('closes on outside click', async ({ page }) => {
    await loadData(page);
    await toggle(page).click();
    await page.mouse.click(700, 780);
    await expect(panel(page)).toBeHidden();
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
  });

  test('closes on Escape and returns focus to the toggle', async ({ page }) => {
    await loadData(page);
    await toggle(page).click();
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeHidden();
    await expect(toggle(page)).toBeFocused();
  });

  test('actions are labelled text, not icon-only, and grouped', async ({ page }) => {
    await loadData(page);
    await toggle(page).click();
    for (const group of ['Data', 'Settings', 'Danger zone']) {
      await expect(panel(page).locator(`[data-testid="menu-group-${group.toLowerCase().replace(' ', '-')}"]`)).toBeVisible();
    }
    // every item carries a visible text label
    const items = panel(page).locator('button[data-menu-item]');
    const count = await items.count();
    expect(count).toBeGreaterThanOrEqual(8);
    for (let i = 0; i < count; i++) {
      const text = (await items.nth(i).innerText()).trim();
      expect(text.length, `item ${i} has no label`).toBeGreaterThan(0);
    }
  });

  test('choosing an action closes the menu', async ({ page }) => {
    await loadData(page);
    await toggle(page).click();
    await panel(page).locator('[data-testid="btn-zones"]').click();
    await expect(panel(page)).toBeHidden();
  });

  test('arrow keys move focus between menu items', async ({ page }) => {
    await loadData(page);
    await toggle(page).click();
    await page.keyboard.press('ArrowDown');
    const first = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'));
    await page.keyboard.press('ArrowDown');
    const second = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'));
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
  });

  test('menu expands inline and animates (no instant jump)', async ({ page }) => {
    await loadData(page);
    const transition = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="topbar-actions"]')!).transitionDuration);
    expect(transition).not.toBe('0s');
  });
});

test.describe('topbar menu — phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('opens as a sheet that stays inside the viewport', async ({ page }) => {
    await loadData(page);
    await toggle(page).tap();
    const box = await panel(page).boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390 + 1);
  });

  test('sheet is anchored to the bottom of the viewport (not clipped by the header)', async ({ page }) => {
    await loadData(page);
    await toggle(page).tap();
    // wait for the slide-up transition (220ms) to finish before measuring
    await expect(panel(page)).toHaveAttribute('data-open', 'true');
    await page.waitForTimeout(350);
    const box = await panel(page).boundingBox();
    expect(box).not.toBeNull();
    // bottom edge sits on the viewport bottom (844px), and it is tall enough to be a sheet
    expect(Math.abs(box!.y + box!.height - 844)).toBeLessThan(2);
    expect(box!.height).toBeGreaterThan(200);
  });

  test('touch targets are at least 44px tall', async ({ page }) => {
    await loadData(page);
    await toggle(page).tap();
    const heights = await panel(page).locator('button[data-menu-item]').evaluateAll((els) =>
      els.map((e) => e.getBoundingClientRect().height),
    );
    for (const h of heights) expect(h).toBeGreaterThanOrEqual(44);
  });

  test('does not overflow horizontally when opened', async ({ page }) => {
    await loadData(page);
    await toggle(page).tap();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);
  });
});
