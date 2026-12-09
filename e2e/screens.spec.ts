import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { Server, addReadingFormats, copySample, tempDirs } from './helpers';

// Every M2 screen at desktop and phone width, with checks that each one works by keyboard.
// Screenshots land in test-results/screens for review.

const SHOTS = join(import.meta.dirname, '..', 'test-results', 'screens');
const WIDTHS = [
  { name: 'desktop', width: 1280, height: 860 },
  { name: 'phone', width: 390, height: 844 },
  { name: 'small', width: 360, height: 780 },
];

let server: Server;
let emptyServer: Server;

test.beforeAll(async () => {
  const dirs = tempDirs();
  copySample(dirs.courses);
  await addReadingFormats(join(dirs.courses, 'intro-bayes'));
  server = new Server(dirs.courses, dirs.data);
  await server.start();
  const empty = tempDirs();
  emptyServer = new Server(empty.courses, empty.data);
  await emptyServer.start();
});

test.afterAll(async () => {
  await server.stop();
  await emptyServer.stop();
});

async function shot(page: Page, name: string, full = true) {
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: full });
}

/** No element may stick out sideways: that means horizontal scrolling on a phone. */
async function noSidewaysScroll(page: Page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over).toBeLessThanOrEqual(1);
}

for (const vp of WIDTHS) {
  test.describe(vp.name, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test('dashboard, empty and loaded', async ({ page }) => {
      await page.goto(emptyServer.url);
      await expect(page.getByRole('heading', { name: 'No courses yet' })).toBeVisible();
      await expect(page.locator('code.path')).toBeVisible();
      await shot(page, `${vp.name}-dashboard-empty`);

      await page.goto(server.url);
      await expect(page.getByRole('heading', { name: 'Next up' })).toBeVisible();
      await expect(page.getByText('Synced')).toBeAttached();
      await noSidewaysScroll(page);
      await shot(page, `${vp.name}-dashboard`);

      // Keyboard: skip link first, then the brand.
      await page.keyboard.press('Tab');
      await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
      await shot(page, `${vp.name}-dashboard-skip-link`, false);
    });

    test('course page', async ({ page }) => {
      await page.goto(`${server.url}/course/intro-bayes`);
      await expect(page.getByRole('heading', { level: 1, name: 'Introduction to Bayesian Statistics' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Base rates in practice' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Module 1 test' })).toBeVisible();
      await noSidewaysScroll(page);
      await shot(page, `${vp.name}-course`);
    });

    test('text reading with math, outline and completion', async ({ page }) => {
      await page.goto(`${server.url}/course/intro-bayes/m1-reading`);
      await expect(page.getByRole('heading', { level: 1, name: 'From belief to evidence' })).toBeVisible();
      await expect(page.locator('.article .katex').first()).toBeVisible();
      await noSidewaysScroll(page);
      await shot(page, `${vp.name}-reading`);

      if (vp.width < 900) {
        await page.getByRole('button', { name: 'Outline' }).click();
        await expect(page.getByRole('navigation', { name: 'Course outline' })).toBeVisible();
        await shot(page, `${vp.name}-reading-outline`, false);
        await page.keyboard.press('Escape');
        await expect(page.getByRole('navigation', { name: 'Course outline' })).toHaveCount(0);
      } else {
        await expect(page.getByRole('navigation', { name: 'Course outline' })).toBeVisible();
      }

      await page.getByRole('button', { name: 'Larger text' }).click();
      await page.getByRole('button', { name: 'Mark complete' }).focus();
      await page.keyboard.press('Enter');
      await expect(page.getByText('✓ Completed')).toBeVisible();
      await page.getByText('✓ Completed').scrollIntoViewIfNeeded();
      await shot(page, `${vp.name}-reading-complete`, false);
      await page.getByRole('button', { name: 'Mark as not done' }).click();
      await expect(page.getByRole('button', { name: 'Mark complete' })).toBeVisible();
      await page.getByRole('button', { name: 'Smaller text' }).click();
    });

    test('PDF reading', async ({ page }) => {
      await page.goto(`${server.url}/course/intro-bayes/m2-paper`);
      await expect(page.getByRole('img', { name: /page 1 of 3/ })).toBeVisible();
      await page.getByRole('button', { name: 'Next page ›' }).click();
      await expect(page.getByRole('img', { name: /page 2 of 3/ })).toBeVisible();
      await page.getByRole('button', { name: 'Zoom in' }).click();
      await shot(page, `${vp.name}-reading-pdf`, false);
      await page.getByRole('button', { name: 'Fit width' }).click();
      await noSidewaysScroll(page);
    });

    test('Word reading in its own layout', async ({ page }) => {
      await page.goto(`${server.url}/course/intro-bayes/m2-extra`);
      await expect(page.locator('.docx h1', { hasText: 'Why base rates matter' })).toBeVisible();
      await noSidewaysScroll(page);
      await shot(page, `${vp.name}-reading-docx`);
    });

    test('missing file and not found', async ({ page }) => {
      await page.goto(`${server.url}/course/intro-bayes/m2-reading`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await page.goto(`${server.url}/course/intro-bayes/nope`);
      await expect(page.getByRole('heading', { name: 'Item not found' })).toBeVisible();
      await shot(page, `${vp.name}-not-found`, false);
    });
  });
}

test('missing reading file', async ({ page }) => {
  const dirs = tempDirs();
  copySample(dirs.courses);
  const s = new Server(dirs.courses, dirs.data);
  await s.start();
  try {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto(`${s.url}/course/intro-bayes/m2-paper`);
    await expect(page.getByText('The file for this reading is missing.')).toBeVisible();
    await shot(page, 'desktop-reading-missing', false);
    await page.goto(`${s.url}/course/intro-bayes`);
    await expect(page.getByText('File missing')).toBeVisible();
  } finally {
    await s.stop();
  }
});

test.describe('dark mode', () => {
  test.use({ colorScheme: 'dark' });
  for (const vp of WIDTHS) {
    test(`${vp.name} screens`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(server.url);
      await expect(page.getByRole('heading', { name: 'Next up' })).toBeVisible();
      await shot(page, `dark-${vp.name}-dashboard`);
      await page.goto(`${server.url}/course/intro-bayes`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await shot(page, `dark-${vp.name}-course`);
      await page.goto(`${server.url}/course/intro-bayes/m1-reading`);
      await expect(page.locator('.article .katex').first()).toBeVisible();
      await shot(page, `dark-${vp.name}-reading`);
      if (vp.width < 900) {
        await page.getByRole('button', { name: 'Outline' }).click();
        await shot(page, `dark-${vp.name}-reading-outline`, false);
      }
      await page.goto(`${server.url}/course/intro-bayes/m2-paper`);
      await expect(page.getByRole('img', { name: /page 1 of 3/ })).toBeVisible();
      await shot(page, `dark-${vp.name}-reading-pdf`, false);
      await page.goto(`${server.url}/course/intro-bayes/m2-extra`);
      await expect(page.locator('.docx h1')).toBeVisible();
      await shot(page, `dark-${vp.name}-reading-docx`, false);
    });
  }
});
