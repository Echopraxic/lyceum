import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { Server, copySample, tempDirs } from './helpers';

// Test, results and gradebook screens at desktop and phone width, light and dark.

const SHOTS = join(import.meta.dirname, '..', 'test-results', 'screens');
const WIDTHS = [
  { name: 'desktop', width: 1280, height: 860 },
  { name: 'phone', width: 390, height: 844 },
  { name: 'small', width: 360, height: 780 },
];

async function shot(page: Page, name: string, full = true) {
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: full });
}

async function noSidewaysScroll(page: Page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over).toBeLessThanOrEqual(1);
}

for (const scheme of ['light', 'dark'] as const) {
  for (const vp of WIDTHS) {
    test(`${scheme} ${vp.name}: test, results and grades`, async ({ page }) => {
      const prefix = `${scheme === 'dark' ? 'dark-' : ''}${vp.name}`;
      const dirs = tempDirs();
      copySample(dirs.courses);
      const server = new Server(dirs.courses, dirs.data);
      await server.start();
      try {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.goto(`${server.url}/course/intro-bayes/m1-test`);
        await expect(page.getByRole('button', { name: 'Start test' })).toBeVisible();
        await shot(page, `${prefix}-test-intro`);

        await page.getByRole('button', { name: 'Start test' }).click();
        await page.locator('#q-1').getByRole('radio').nth(0).check();
        await page.locator('#q-2').getByRole('checkbox').nth(0).check();
        await page.locator('#q-4').getByRole('textbox').fill('0.16x');
        await page.locator('#q-5').getByRole('textbox').fill('likelihood');
        await page.locator('#q-6').getByRole('textbox').fill('The base rate $p = 0.01$ matters.');
        await expect(page.getByText('Saved on this device')).toBeVisible();
        await noSidewaysScroll(page);
        await shot(page, `${prefix}-test-taking`);

        await page.locator('#q-4').getByRole('textbox').fill('0.162');
        await page.getByRole('button', { name: 'Submit answers' }).click();
        await expect(page.getByText('1 question is blank')).toBeVisible();
        await shot(page, `${prefix}-test-blank-warning`, false);
        await page.getByRole('button', { name: 'Submit anyway' }).click();

        await expect(page.locator('.score-big')).toHaveText('Waiting for grading');
        await noSidewaysScroll(page);
        await shot(page, `${prefix}-results`);

        await page.locator('#q-6').getByRole('button', { name: 'Enter a score yourself' }).click();
        await page.locator('#q-6').getByRole('textbox', { name: /Score/ }).fill('8');
        await page.locator('#q-6').getByRole('button', { name: 'Save score' }).click();
        await expect(page.locator('.score-big')).not.toHaveText('Waiting for grading');

        await page.goto(`${server.url}/course/intro-bayes/m2-homework`);
        await page.getByRole('button', { name: 'Start homework' }).click();
        await expect(page.locator('#q-2 pre')).toBeVisible();
        await shot(page, `${prefix}-homework-code`, false);

        await page.goto(`${server.url}/course/intro-bayes?view=grades`);
        await expect(page.getByRole('heading', { name: 'Course grade' })).toBeVisible();
        await noSidewaysScroll(page);
        await shot(page, `${prefix}-gradebook`);

        await page.goto(`${server.url}/course/intro-bayes`);
        await shot(page, `${prefix}-course-m3`);
        await page.goto(server.url);
        await shot(page, `${prefix}-dashboard-m3`);
      } finally {
        await server.stop();
      }
    });
  }
}
