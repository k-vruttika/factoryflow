import { expect } from '@playwright/test';
import { SEEDED_USERS, SEED_PASSWORD } from './env.js';

/**
 * Sign in through the API (fast). The refresh cookie lands in the browser context, so the app
 * restores the session on the next navigation, exactly as after a reload.
 */
export async function signInAs(page, role) {
  const res = await page.request.post('/api/v1/auth/login', {
    data: { email: SEEDED_USERS[role].email, password: SEED_PASSWORD },
  });
  expect(res.status(), `login as ${role}`).toBe(200);
}

/** Sign in through the login form, like a person would. */
export async function signInWithForm(page, role) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(SEEDED_USERS[role].email);
  await page.getByLabel('Password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

export const h1 = (page) => page.getByRole('heading', { level: 1 });

/** Waits until the page has no skeleton or loading state left. */
export async function settle(page) {
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('status', { name: /loading|restoring|checking/i })).toHaveCount(0);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
}
