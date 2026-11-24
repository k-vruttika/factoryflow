// Phase 3 checks: authentication, role homes, guards, logout.
import { expect, test } from '@playwright/test';
import { SEEDED_USERS } from './support/env.js';
import { h1, signInAs, signInWithForm } from './support/helpers.js';

const ROLE_LABEL = {
  admin: 'Admin',
  plantManager: 'Plant Manager',
  operator: 'Operator',
  qcInspector: 'QC Inspector',
  maintenanceTech: 'Maintenance Tech',
};

for (const [role, user] of Object.entries(SEEDED_USERS)) {
  test(`${role} signs in and lands on ${user.home}`, async ({ page }) => {
    await signInWithForm(page, role);
    await expect(page).toHaveURL(user.home);
    await expect(h1(page)).toBeVisible();
    await expect(
      page.getByRole('button', { name: `Account menu for ${user.name}, ${ROLE_LABEL[role]}` }),
    ).toBeVisible();
  });
}

test('a wrong password shows an error and stays on login', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill(SEEDED_USERS.admin.email);
  await page.getByLabel('Password').fill('not-the-password-1');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toHaveText('Email or password is incorrect');
  await expect(page).toHaveURL('/login');
});

test('an operator is blocked from the admin pages', async ({ page }) => {
  await signInAs(page, 'operator');
  for (const path of ['/admin/users', '/admin/plants', '/admin/audit']) {
    await page.goto(path);
    await expect(h1(page)).toHaveText('No access');
    await expect(page.getByText(/Your role \(Operator\) cannot open it/)).toBeVisible();
  }
  const nav = page.getByRole('navigation', { name: 'Primary' });
  await expect(nav.getByRole('link', { name: 'Admin and Audit' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Go to your home page' }).click();
  await expect(page).toHaveURL('/simulation-runs');
});

test('logout works, and protected pages then redirect to login', async ({ page }) => {
  await signInAs(page, 'admin');
  await page.goto('/admin/users');
  await expect(h1(page)).toHaveText('Admin and Audit');

  await page.getByRole('button', { name: /Account menu for Asha Admin/ }).click();
  await page.getByRole('menuitem', { name: 'Log out' }).click();
  await expect(page).toHaveURL('/login');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();

  // The session is gone for real: neither a reload nor a deep link brings it back.
  for (const path of ['/admin/users', '/', '/account/sessions']) {
    await page.goto(path);
    await expect(page).toHaveURL('/login');
  }
  const refresh = await page.request.post('/api/v1/auth/refresh');
  expect(refresh.status()).toBe(401);
});

test('a signed-out visitor is sent to login and back to the page they wanted', async ({ page }) => {
  await page.goto('/inventory');
  await expect(page).toHaveURL('/login');
  await page.getByLabel('Email').fill(SEEDED_USERS.plantManager.email);
  await page.getByLabel('Password').fill('Factory@2026');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/inventory');
  await expect(h1(page)).toHaveText('Inventory');
});

test('the session survives a reload (silent restore from the refresh cookie)', async ({ page }) => {
  await signInAs(page, 'qcInspector');
  await page.goto('/qc-station');
  await expect(h1(page)).toHaveText('QC Station');
  await page.reload();
  await expect(h1(page)).toHaveText('QC Station');
  const cookies = await page.context().cookies();
  const refresh = cookies.find((c) => c.name === 'ff_refresh');
  expect(refresh).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/api/v1/auth' });
});
