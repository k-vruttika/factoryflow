// Full-page screenshots of each main page: dark and light, desktop and phone width.
// Saved to e2e-screenshots/ (git-ignored) for visual review; nothing is compared automatically.
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { settle, signInAs } from './support/helpers.js';

const OUT = 'e2e-screenshots';

const SIGNED_OUT = [
  ['login', '/login'],
  ['forgot-password', '/forgot-password'],
];
const SIGNED_IN = [
  ['command-center', '/'],
  ['factory-3d', '/factory-3d'],
  ['line-designer', '/line-designer'],
  ['simulation-runs', '/simulation-runs'],
  ['bottleneck-intelligence', '/bottleneck-intelligence'],
  ['ai-analysis', '/ai-analysis'],
  ['orders-schedule', '/orders-schedule'],
  ['inventory', '/inventory'],
  ['oee-analytics', '/oee-analytics'],
  ['qc-station', '/qc-station'],
  ['maintenance', '/maintenance'],
  ['admin-users', '/admin/users'],
  ['admin-plants', '/admin/plants'],
  ['admin-audit', '/admin/audit'],
  ['my-sessions', '/account/sessions'],
  ['not-found', '/nonsense'],
];
const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844 },
};

async function shoot(page, name, url, theme, size) {
  await page.goto(url);
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await expect(page.locator('h1').first()).toBeVisible();
  await settle(page);
  await page.screenshot({
    path: path.join(OUT, `${name}-${theme}-${size}.png`),
    fullPage: true,
    animations: 'disabled',
  });
}

for (const theme of ['dark', 'light']) {
  for (const [size, viewport] of Object.entries(VIEWPORTS)) {
    test.describe(`${theme} ${size}`, () => {
      test.use({ viewport, colorScheme: theme });
      test.beforeEach(async ({ page }) => {
        // The saved choice wins over the system setting; set both so nothing flips mid-run.
        await page.addInitScript((t) => window.localStorage.setItem('ff-theme', t), theme);
      });

      test(`screenshots: signed-out pages`, async ({ page }) => {
        for (const [name, url] of SIGNED_OUT) await shoot(page, name, url, theme, size);
      });

      test(`screenshots: signed-in pages`, async ({ page }) => {
        test.setTimeout(120_000);
        await signInAs(page, 'admin');
        for (const [name, url] of SIGNED_IN) await shoot(page, name, url, theme, size);
      });
    });
  }
}
