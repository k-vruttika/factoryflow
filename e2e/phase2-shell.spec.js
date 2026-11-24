// Phase 2 checks: design system and app shell.
import { expect, test } from '@playwright/test';
import { h1, settle, signInAs } from './support/helpers.js';

const PAGES = [
  ['Command Center', '/'],
  ['3D Factory', '/factory-3d'],
  ['Line Designer', '/line-designer'],
  ['Simulation Runs', '/simulation-runs'],
  ['Bottleneck Intelligence', '/bottleneck-intelligence'],
  ['AI Analysis', '/ai-analysis'],
  ['Orders and Schedule', '/orders-schedule'],
  ['Inventory', '/inventory'],
  ['OEE Analytics', '/oee-analytics'],
  ['QC Station', '/qc-station'],
  ['Maintenance', '/maintenance'],
  ['Admin and Audit', '/admin/users'],
];

test.describe('signed in as admin', () => {
  test.beforeEach(async ({ page }) => {
    await signInAs(page, 'admin');
  });

  test('every sidebar page opens from the sidebar', async ({ page }) => {
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Primary' });
    await expect(nav.getByRole('link')).toHaveCount(PAGES.length);
    for (const [title, path] of PAGES) {
      await nav.getByRole('link', { name: title }).click();
      await expect(page).toHaveURL(path);
      await expect(h1(page)).toHaveText(title);
      await expect(page.getByRole('alert')).toHaveCount(0); // no route error boundary
    }
  });

  test('/nonsense shows the 404 page inside the shell', async ({ page }) => {
    await page.goto('/nonsense');
    await expect(h1(page)).toHaveText('Page not found');
    await expect(page.getByText('404: nothing lives at this address')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
    await page.getByRole('link', { name: 'Back to Command Center' }).click();
    await expect(page).toHaveURL('/');
  });

  test('Ctrl+K, type "inv", Enter goes to Inventory', async ({ page }) => {
    await page.goto('/');
    await expect(h1(page)).toHaveText('Command Center');
    await page.keyboard.press('Control+k');
    const input = page.getByPlaceholder(/jump to a page/i);
    await expect(input).toBeFocused();
    await input.fill('inv');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL('/inventory');
    await expect(h1(page)).toHaveText('Inventory');
    await expect(input).toBeHidden();
  });

  test('/dev/ui renders; modal and drawer open; empty form shows errors', async ({ page }) => {
    await page.goto('/dev/ui');
    await expect(h1(page)).toHaveText('Design system');
    const dark = page.getByRole('group', { name: 'dark theme preview' });
    await expect(dark).toBeVisible();
    await expect(page.getByRole('group', { name: 'light theme preview' })).toBeVisible();

    await dark.getByRole('button', { name: 'Open modal' }).click();
    const modal = page.getByRole('dialog', { name: 'Delete layout?' });
    await expect(modal).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();

    await dark.getByRole('button', { name: 'Open drawer' }).click();
    const drawer = page.getByRole('dialog', { name: 'Machine M-102' });
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: 'Close' }).click();
    await expect(drawer).toBeHidden();

    await dark.getByRole('button', { name: 'Save machine' }).click();
    await expect(dark.getByText('Enter at least 2 characters')).toBeVisible();
    await expect(dark.getByText('Pick a machine type')).toBeVisible();
    await expect(dark.getByLabel('Machine name')).toHaveAttribute('aria-invalid', 'true');
  });

  test('at 390 px wide the sidebar becomes a top strip with no sideways scroll', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await expect(h1(page)).toHaveText('Command Center');
    const nav = await page.getByRole('navigation', { name: 'Primary' }).boundingBox();
    const header = await page.getByRole('banner').boundingBox();
    expect(nav.y).toBeLessThan(header.y); // strip above the top bar
    expect(nav.width).toBeGreaterThan(350); // spans the width
    expect(nav.height).toBeLessThan(80); // one row, not a column
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    await page.setViewportSize({ width: 1280, height: 800 });
    const wide = await page.getByRole('navigation', { name: 'Primary' }).boundingBox();
    expect(wide.width).toBeLessThan(80); // back to the icon rail
    expect(wide.height).toBeGreaterThan(400);
  });
});

test('no page scrolls sideways at 390 px wide', async ({ page }) => {
  // Tables must scroll inside their own box, not push the whole page wider than the phone.
  test.setTimeout(90_000); // visits 17 pages
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAs(page, 'admin');
  const paths = [
    ...PAGES.map(([, path]) => path),
    '/admin/plants',
    '/admin/audit',
    '/account/sessions',
    '/dev/ui',
    '/nonsense',
  ];
  for (const path of paths) {
    await page.goto(path);
    await expect(h1(page)).toBeVisible();
    // /dev/ui shows skeleton and loading states on purpose, so it never "settles".
    if (path === '/dev/ui') await page.waitForLoadState('networkidle');
    else await settle(page);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `${path} overflows by ${overflow}px`).toBeLessThanOrEqual(0);
  }
});

test('theme toggle switches and survives a reload', async ({ page }) => {
  // Signed out on purpose: a signed-in toggle saves to the shared seeded profile.
  await page.goto('/login');
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-theme', 'dark'); // follows the system (dark here)

  await page.getByRole('button', { name: 'Switch to light theme' }).click();
  await expect(html).toHaveAttribute('data-theme', 'light');
  const bodyLight = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);

  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await expect(page.getByRole('button', { name: 'Switch to dark theme' })).toBeVisible();

  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  const bodyDark = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(bodyDark).not.toBe(bodyLight); // the tokens really switched
});
