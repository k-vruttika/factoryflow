// Phase 2 checks: design system and app shell.
import { expect, test } from '@playwright/test';
import { h1, signInAs } from './support/helpers.js';

const PAGES = [
  ['Command Center', '/'],
  ['3D Factory', '/factory-3d'],
  ['Line Designer', '/line-designer'],
  ['Products', '/products'],
  ['Simulation Runs', '/simulation-runs'],
  ['Bottleneck Intelligence', '/bottleneck-intelligence'],
  ['AI Analysis', '/ai-analysis'],
  ['Optimiser', '/optimiser'],
  ['Orders and Schedule', '/orders-schedule'],
  ['Inventory', '/inventory'],
  ['OEE Analytics', '/oee-analytics'],
  ['Reports', '/reports'],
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
      // No route error boundary (a page may show real alerts, e.g. a seeded QC hold).
      await expect(page.getByText('This page failed to load')).toHaveCount(0);
    }
  });

  test('Command Center shows the three lines; the chosen line is remembered', async ({ page }) => {
    await page.goto('/');
    const overview = page.getByRole('region', { name: 'Lines overview' });
    const cards = overview.getByRole('button');
    await expect(cards).toHaveCount(3);
    await expect(cards.nth(0)).toContainText('Line A');
    await expect(cards.nth(1)).toContainText('Line B');
    await expect(cards.nth(2)).toContainText('Line C');
    await expect(cards.nth(1)).toContainText('Oven / Dryer');

    await cards.nth(1).click();
    const picker = page.getByRole('combobox', { name: 'Line' });
    await expect(picker.locator('option:checked')).toHaveText('Line B');
    // Another page opens on the same line, from the profile (no ?line= in the link).
    await page
      .getByRole('navigation', { name: 'Primary' })
      .getByRole('link', { name: 'Maintenance' })
      .click();
    await expect(page.getByRole('combobox', { name: 'Line' }).locator('option:checked')).toHaveText(
      'Line B',
    );
    // Back to Line A so other tests see the default line.
    await page.goto('/');
    await page.getByRole('region', { name: 'Lines overview' }).getByRole('button').nth(0).click();
    await expect(picker.locator('option:checked')).toHaveText('Line A');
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
