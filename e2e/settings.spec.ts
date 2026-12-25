import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { Server, copySample, tempDirs } from './helpers';

// Settings and "Download to this device" at three widths, light and dark,
// plus moving progress by file and keeping the theme choice across a reload.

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
    test(`${scheme} ${vp.name}: settings and download`, async ({ page }) => {
      const prefix = `${scheme === 'dark' ? 'dark-' : ''}${vp.name}`;
      const dirs = tempDirs();
      copySample(dirs.courses);
      const server = new Server(dirs.courses, dirs.data);
      await server.start();
      try {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width: vp.width, height: vp.height });

        await page.goto(`${server.url}/course/intro-bayes`);
        const download = page.getByRole('button', { name: /Download to this device \(/ });
        await expect(download).toBeVisible();
        await noSidewaysScroll(page);
        await shot(page, `${prefix}-course-download`, false);
        await download.click();
        await expect(page.getByText(/On this device · /)).toBeVisible();
        await noSidewaysScroll(page);
        await shot(page, `${prefix}-course-downloaded`, false);

        await page.goto(`${server.url}/settings`);
        for (const name of ['Phone setup', 'This device', 'Devices', 'Progress', 'Appearance']) {
          await expect(page.getByRole('heading', { level: 2, name })).toBeVisible();
        }
        // Wi-Fi access is off until turned on; then a phone can be paired by code.
        const access = page.getByRole('checkbox', { name: 'Let paired phones reach Lyceum over Wi-Fi' });
        await expect(access).not.toBeChecked();
        await expect(page.getByText('Off. Nothing else on your network can reach Lyceum.')).toBeVisible();
        await access.click();
        await expect(access).toBeChecked();
        await page.getByRole('button', { name: 'Pair a phone' }).click();
        await expect(page.getByRole('img', { name: 'Pairing code to scan with the Lyceum app' })).toBeVisible();
        await expect(page.locator('.pairing-code')).toHaveText(/^[0-9A-Z]{5}-[0-9A-Z]{5}:\d+$/);
        await noSidewaysScroll(page);
        await shot(page, `${prefix}-settings-pairing`);
        await access.click();
        await expect(access).not.toBeChecked();
        await expect(page.getByText('Introduction to Bayesian Statistics')).toBeVisible();
        await noSidewaysScroll(page);
        await shot(page, `${prefix}-settings`);
      } finally {
        await server.stop();
      }
    });
  }
}

test('progress moves between devices by file, and importing twice changes nothing', async ({ browser }) => {
  const a = tempDirs();
  const b = tempDirs();
  copySample(a.courses);
  copySample(b.courses);
  const one = new Server(a.courses, a.data);
  const two = new Server(b.courses, b.data);
  await one.start();
  await two.start();
  try {
    const first = await browser.newPage();
    await first.goto(`${one.url}/course/intro-bayes/m1-reading`);
    await first.getByRole('button', { name: 'Mark complete' }).click();
    await expect(first.getByText('✓ Completed')).toBeVisible();
    await first.goto(`${one.url}/settings`);
    const saved = first.waitForEvent('download');
    await first.getByRole('button', { name: 'Export progress' }).click();
    const file = await saved;
    const path = join(a.data, 'export.json');
    await file.saveAs(path);
    expect(JSON.parse(readFileSync(path, 'utf8')).format).toBe('lyceum-progress');
    await expect(first.getByText(/Exported \d+ event/)).toBeVisible();

    const second = await browser.newPage();
    await second.goto(`${two.url}/settings`);
    await second.getByLabel('Progress file to import').setInputFiles(path);
    await expect(second.getByRole('status').filter({ hasText: 'Added' })).toBeVisible();
    await second.getByLabel('Progress file to import').setInputFiles(path);
    await expect(second.getByRole('status').filter({ hasText: 'Nothing changed.' })).toBeVisible();

    await second.goto(`${two.url}/course/intro-bayes/m1-reading`);
    await expect(second.getByText('✓ Completed')).toBeVisible();

    const bad = join(b.data, 'bad.json');
    await import('node:fs').then((fs) => fs.writeFileSync(bad, '{"format":"something else"}'));
    await second.goto(`${two.url}/settings`);
    await second.getByLabel('Progress file to import').setInputFiles(bad);
    await expect(second.locator('.field-error')).toBeVisible();
  } finally {
    await one.stop();
    await two.stop();
  }
});

test('the theme choice holds across a reload and is set before the page draws', async ({ page }) => {
  const dirs = tempDirs();
  copySample(dirs.courses);
  const server = new Server(dirs.courses, dirs.data);
  await server.start();
  try {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(`${server.url}/settings`);
    await page.getByRole('radio', { name: 'Dark' }).check();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    // Record the theme at the first moment the body exists, before any module script runs.
    await page.addInitScript(() => {
      document.addEventListener('readystatechange', () => {
        if (document.readyState === 'interactive') (window as unknown as { firstTheme?: string }).firstTheme ??= document.documentElement.dataset.theme;
      });
    });
    await page.reload();
    expect(await page.evaluate(() => (window as unknown as { firstTheme?: string }).firstTheme)).toBe('dark');
    await expect(page.getByRole('radio', { name: 'Dark' })).toBeChecked();

    await page.getByRole('radio', { name: 'Same as the system' }).check();
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'dark');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  } finally {
    await server.stop();
  }
});
