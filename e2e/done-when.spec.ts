import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test } from '@playwright/test';
import { Server, copySample, tempDirs } from './helpers';

// BUILD_GUIDE M2 "done when": a folder dropped into courses/ appears without a restart,
// and progress survives restarting both the browser and the server.

test('a course folder dropped in while the app is open appears without a restart', async ({ page }) => {
  const dirs = tempDirs();
  const server = new Server(dirs.courses, dirs.data);
  await server.start();
  try {
    await page.goto(server.url);
    await expect(page.getByRole('heading', { name: 'No courses yet' })).toBeVisible();
    copySample(dirs.courses);
    await expect(page.getByRole('link', { name: 'Introduction to Bayesian Statistics' })).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.next-up-title', { hasText: 'From belief to evidence' })).toBeVisible();
  } finally {
    await server.stop();
  }
});

test('completion and reading position survive restarting the browser and the server', async () => {
  const dirs = tempDirs();
  copySample(dirs.courses);
  const server = new Server(dirs.courses, dirs.data);
  const profile = mkdtempSync(join(tmpdir(), 'lyceum-profile-'));
  await server.start();

  // First session: finish one reading, stop partway through another.
  let ctx = await chromium.launchPersistentContext(profile, { viewport: { width: 1280, height: 600 } });
  let page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.goto(`${server.url}/course/intro-bayes/m1-reading`);
  await page.getByRole('button', { name: 'Mark complete' }).click();
  await expect(page.getByText('✓ Completed')).toBeVisible();

  await page.goto(`${server.url}/course/intro-bayes/m2-reading`);
  await expect(page.getByRole('heading', { level: 1, name: 'Priors, likelihoods and posteriors' })).toBeVisible();
  await page.mouse.wheel(0, 900);
  await page.waitForTimeout(500);
  const scrolledTo = await page.evaluate(() => window.scrollY);
  expect(scrolledTo).toBeGreaterThan(300);
  // Leaving the reading records where the learner stopped.
  await page.getByRole('link', { name: 'Courses', exact: true }).click();
  await expect(page.getByText('Synced')).toBeVisible();
  await ctx.close();
  await server.stop();

  // Both restarted.
  await server.start();
  ctx = await chromium.launchPersistentContext(profile, { viewport: { width: 1280, height: 600 } });
  page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.goto(`${server.url}/course/intro-bayes`);
  const row = page.locator('.item-row', { hasText: 'From belief to evidence' });
  await expect(row.getByText('Done')).toBeVisible();
  await expect(page.locator('.item-row', { hasText: 'Priors, likelihoods' }).getByText('In progress')).toBeVisible();

  await page.getByRole('link', { name: 'Priors, likelihoods and posteriors' }).click();
  await expect(page.getByText('Picked up where you left off')).toBeVisible();
  const restored = await page.evaluate(() => window.scrollY);
  expect(Math.abs(restored - scrolledTo)).toBeLessThan(120);
  await ctx.close();

  // A brand-new browser (e.g. the phone) gets the same progress from the server.
  const fresh = await chromium.launch();
  const p2 = await fresh.newPage({ viewport: { width: 1280, height: 600 } });
  await p2.goto(`${server.url}/course/intro-bayes`);
  await expect(p2.locator('.item-row', { hasText: 'From belief to evidence' }).getByText('Done')).toBeVisible();
  // The position reached the server too, not just the first browser's storage.
  await expect(p2.locator('.item-row', { hasText: 'Priors, likelihoods' }).getByText('In progress')).toBeVisible();
  await fresh.close();
  await server.stop();
});

test('reaching the header by keyboard keeps your place in a reading', async ({ page }) => {
  const dirs = tempDirs();
  copySample(dirs.courses);
  const server = new Server(dirs.courses, dirs.data);
  await server.start();
  try {
    await page.setViewportSize({ width: 1280, height: 600 });
    await page.goto(`${server.url}/course/intro-bayes/m2-reading`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.mouse.wheel(0, 900);
    await page.waitForTimeout(500);
    const before = await page.evaluate(() => window.scrollY);
    expect(before).toBeGreaterThan(300);
    await page.getByRole('link', { name: 'Courses', exact: true }).focus();
    expect(await page.evaluate(() => window.scrollY)).toBe(before);
  } finally {
    await server.stop();
  }
});
