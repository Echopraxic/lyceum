import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { Server, copySample, tempDirs } from './helpers';

// Milestone 4 in the browser, with the clock fixed so dates and statuses are predictable.
// The sample course is 430 minutes; at Mon/Wed/Fri 45 from Mon 7 Dec it finishes Mon 28 Dec.

const SHOTS = join(import.meta.dirname, '..', 'test-results', 'screens');
const WIDTHS = [
  { name: 'desktop', width: 1280, height: 860 },
  { name: 'phone', width: 390, height: 844 },
  { name: 'small', width: 360, height: 780 },
];

test.use({ locale: 'en-US', timezoneId: 'America/Detroit' });

/** A time in December 2026, Detroit (UTC-5). */
const dec = (day: number, hour = 10, minute = 0) => new Date(Date.UTC(2026, 11, day, hour + 5, minute));

async function shot(page: Page, name: string) {
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true });
}

async function noSidewaysScroll(page: Page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over).toBeLessThanOrEqual(1);
}

for (const scheme of ['light', 'dark'] as const) {
  for (const vp of WIDTHS) {
    test(`${scheme} ${vp.name}: set a pace, fall behind a week, catch up`, async ({ page }) => {
      const prefix = `${scheme === 'dark' ? 'dark-' : ''}${vp.name}`;
      const dirs = tempDirs();
      copySample(dirs.courses);
      const server = new Server(dirs.courses, dirs.data);
      await server.start();
      try {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.clock.setFixedTime(dec(7));
        await page.goto(`${server.url}/course/intro-bayes`);

        // No dates until a pace is set.
        await expect(page.locator('.item-due')).toHaveCount(0);
        await page.getByRole('button', { name: 'Set a pace' }).click();
        const form = page.getByRole('form', { name: 'Set a pace' });
        await expect(form.getByLabel('Start date')).toHaveValue('2026-12-07');
        await expect(form.getByRole('checkbox', { name: 'Monday' })).toBeChecked();
        await expect(form.getByRole('checkbox', { name: 'Tuesday' })).not.toBeChecked();
        await expect(form).toContainText('You would finish on Mon, Dec 28, after 10 study days.');
        await noSidewaysScroll(page);
        await shot(page, `${prefix}-pace-form`);
        await form.getByRole('button', { name: 'Start pace' }).click();

        const panel = page.getByRole('region', { name: 'Pace' });
        await expect(panel).toContainText('On track');
        await expect(panel).toContainText('Mon, Dec 28');
        await expect(page.locator('.item-row', { hasText: 'From belief to evidence' }).locator('.item-due')).toContainText('Today');

        // Today's plan, then done for today.
        await page.goto(server.url);
        await expect(page.getByText('45 min planned today')).toBeVisible();
        await noSidewaysScroll(page);
        await shot(page, `${prefix}-today`);
        await page.getByRole('link', { name: 'Start From belief to evidence' }).click();
        await page.clock.setFixedTime(dec(7, 11));
        await page.getByRole('button', { name: 'Mark complete' }).click();
        await expect(page.getByText('✓ Completed')).toBeVisible();
        await page.goto(server.url);
        await expect(page.getByText('Done for today.')).toBeVisible();
        await expect(page.getByText('next, due Fri, Dec 11')).toBeVisible();
        await shot(page, `${prefix}-done-for-today`);

        // A week passes with nothing done.
        await page.clock.setFixedTime(dec(14));
        await page.goto(server.url);
        await expect(page.getByText('Behind by 4 days')).toBeVisible();
        await expect(page.getByText('planned for Fri, Dec 11')).toBeVisible();
        await noSidewaysScroll(page);
        await shot(page, `${prefix}-behind-dashboard`);

        await page.goto(`${server.url}/course/intro-bayes`);
        await expect(panel).toContainText('Behind by 4 days');
        await expect(panel.getByRole('button', { name: 'Also study on Tuesdays' })).toBeVisible();
        await expect(panel.getByRole('button', { name: 'Keep my pace and move the finish date' })).toBeVisible();
        await noSidewaysScroll(page);
        await shot(page, `${prefix}-behind-course`);

        // Nothing changes until a suggestion is clicked.
        await panel.getByRole('button', { name: 'Study 55 min a day' }).click();
        await expect(panel).toContainText('On track');
        await expect(panel).toContainText('55 min a day');
        await expect(panel).toContainText('Mon, Dec 28');

        // Changing the pace keeps the original target unless asked to move it.
        await page.clock.setFixedTime(dec(14, 11));
        await panel.getByRole('button', { name: 'Change pace' }).click();
        const change = page.getByRole('form', { name: 'Change pace' });
        await change.getByLabel('Minutes per study day').fill('20');
        await change.getByRole('button', { name: 'Save pace' }).click();
        await expect(panel).toContainText(/Behind by \d+ days/);
        await expect(panel).toContainText('target Mon, Dec 28');

        await page.clock.setFixedTime(dec(14, 12));
        await panel.getByRole('button', { name: 'Keep my pace and move the finish date' }).click();
        await expect(panel).toContainText('On track');
        await expect(panel).not.toContainText('target');
      } finally {
        await server.stop();
      }
    });
  }
}

test('two paced courses show a combined load', async ({ page }) => {
  const dirs = tempDirs();
  copySample(dirs.courses, 'intro-bayes');
  copySample(dirs.courses, 'second-course');
  // A different title, so the two are told apart on the dashboard.
  const plan = join(dirs.courses, 'second-course', 'course-plan.txt');
  writeFileSync(plan, readFileSync(plan, 'utf8').replace(/^(﻿?COURSE:).*$/m, '$1 Second sample course'));
  const server = new Server(dirs.courses, dirs.data);
  await server.start();
  try {
    await page.clock.setFixedTime(dec(7));
    await page.goto(`${server.url}/course/intro-bayes`);
    await page.getByRole('button', { name: 'Set a pace' }).click();
    await page.getByRole('button', { name: 'Start pace' }).click();
    await expect(page.getByRole('region', { name: 'Pace' })).toContainText('On track');

    await page.goto(`${server.url}/course/second-course`);
    await page.getByRole('button', { name: 'Set a pace' }).click();
    const form = page.getByRole('form', { name: 'Set a pace' });
    await expect(form).toContainText('90 min on Mondays');
    await form.getByRole('button', { name: 'Start pace' }).click();
    await expect(page.getByRole('region', { name: 'Pace' })).toContainText('On track');

    await page.goto(server.url);
    await expect(page.getByText('90 min planned today across your courses')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Second sample course' })).toBeVisible();
    await shot(page, 'desktop-today-two-courses');
  } finally {
    await server.stop();
  }
});
