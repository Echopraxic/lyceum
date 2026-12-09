import { readdirSync, readFileSync, type Dirent } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { ROOT, Server, addReadingFormats, copySample, tempDirs } from './helpers';

// M6 "done when", as an automated stand-in for the real phone: in offline mode the phone
// opens a downloaded course, reads and takes a test; meanwhile different work happens on
// the desktop; after reconnecting both show identical progress and grades, and repeating
// a sync changes nothing. The guide also asks for a check on the learner's real phone.

const SHOTS = join(import.meta.dirname, '..', 'test-results', 'screens');
const PHONE = { width: 390, height: 844 };

/** Every event ID on a device, from its IndexedDB. */
async function eventIds(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open('lyceum');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const req = open.result.transaction('events').objectStore('events').getAllKeys();
          req.onsuccess = () => resolve((req.result as string[]).sort());
          req.onerror = () => reject(req.error);
        };
      }),
  );
}

async function controlled(page: Page, url: string) {
  await page.goto(url);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
}

test('the app is stored for offline use, including the PDF worker and the fonts', () => {
  const dist = join(ROOT, 'packages/web/dist');
  const sw = readFileSync(join(dist, 'sw.js'), 'utf8');
  const urls = new Set([...sw.matchAll(/"url":"([^"]+)"/g)].map((m) => m[1]!));
  const built = (readdirSync(dist, { recursive: true, withFileTypes: true }) as Dirent[])
    .filter((e) => e.isFile())
    .map((e) => relative(dist, join(e.parentPath, e.name)).split(sep).join('/'));
  // Not needed offline: source maps, the service worker itself, and KaTeX's .woff and .ttf
  // fallbacks (browsers that run the app load the .woff2 listed first).
  const needed = built.filter((f) => !/\.map$/.test(f) && f !== 'sw.js' && !/KaTeX_.*\.(woff|ttf)$/.test(f));
  expect(needed.filter((f) => !urls.has(f))).toEqual([]);
  expect(urls).toContain('index.html');
  expect([...urls].some((u) => /pdf\.worker.*\.mjs$/.test(u))).toBe(true);
  expect([...urls].filter((u) => /KaTeX_.*\.woff2$/.test(u)).length).toBeGreaterThan(15);
  expect([...urls].some((u) => /\.map$/.test(u))).toBe(false);
});

test('offline phone and desktop end with identical progress and grades', async ({ browser }) => {
  test.setTimeout(120_000);
  const dirs = tempDirs();
  copySample(dirs.courses);
  await addReadingFormats(join(dirs.courses, 'intro-bayes'));
  const server = new Server(dirs.courses, dirs.data);
  await server.start();
  let phoneCtx: BrowserContext | null = null;
  let deskCtx: BrowserContext | null = null;
  try {
    phoneCtx = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true });
    deskCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const phone = await phoneCtx.newPage();
    const desk = await deskCtx.newPage();

    // The phone downloads the course while connected.
    await controlled(phone, `${server.url}/course/intro-bayes`);
    await phone.getByRole('button', { name: /^Download to this device/ }).click();
    await expect(phone.getByText(/^On this device · /)).toBeVisible();
    await phone.screenshot({ path: join(SHOTS, 'phone-course-downloaded.png') });

    // Offline: the app still opens, from its own copy.
    await phoneCtx.setOffline(true);
    await phone.goto(`${server.url}/`);
    await expect(phone.getByRole('heading', { level: 1, name: 'Your courses' })).toBeVisible();
    await phone.getByRole('link', { name: 'Introduction to Bayesian Statistics' }).first().click();
    await expect(phone.locator('.sync-status')).toHaveAttribute('data-state', 'offline');

    // Read: a text reading, the PDF and the Word layout.
    await phone.goto(`${server.url}/course/intro-bayes/m1-reading`);
    await phone.getByRole('button', { name: 'Mark complete' }).click();
    await phone.goto(`${server.url}/course/intro-bayes/m2-paper`);
    await expect(phone.locator('canvas').first()).toBeVisible();
    await expect(phone.getByText("This PDF couldn't be opened.")).toHaveCount(0);
    await phone.goto(`${server.url}/course/intro-bayes/m2-extra`);
    await expect(phone.locator('.docx h1')).toHaveText('Why base rates matter');
    await phone.screenshot({ path: join(SHOTS, 'phone-offline-word.png') });

    // Take the homework offline.
    await phone.goto(`${server.url}/course/intro-bayes/m1-homework`);
    await phone.getByRole('button', { name: 'Start homework' }).click();
    await phone.locator('#q-1').getByRole('radio').nth(1).check();
    await phone.locator('#q-2').getByRole('textbox').fill('0.154');
    await phone.locator('#q-3').getByRole('textbox').fill('prior');
    await phone.locator('#q-4').getByRole('textbox').fill('Ignoring how rare a condition is when reading a positive test.');
    await phone.getByRole('button', { name: 'Submit answers' }).click();
    await expect(phone.locator('.score-big')).toHaveText('Waiting for grading');
    await phone.locator('#q-4').getByRole('button', { name: 'Enter a score yourself' }).click();
    await phone.locator('#q-4').getByRole('textbox', { name: /Score/ }).fill('8');
    await phone.locator('#q-4').getByRole('button', { name: 'Save score' }).click();
    await expect(phone.locator('.score-big')).toHaveText(/^\d+% · [A-F]$/);
    await phone.screenshot({ path: join(SHOTS, 'phone-offline-results.png') });

    // Meanwhile, different work on the desktop.
    await desk.goto(`${server.url}/course/intro-bayes/m2-reading`);
    await desk.getByRole('button', { name: 'Mark complete' }).click();
    await desk.goto(`${server.url}/course/intro-bayes/m1-test`);
    await desk.getByRole('button', { name: 'Start test' }).click();
    await desk.locator('#q-1').getByRole('radio').nth(0).check();
    await desk.getByRole('button', { name: 'Submit answers' }).click();
    await desk.getByRole('button', { name: 'Submit anyway' }).click();
    await expect(desk.locator('.score-big')).toBeVisible();
    await expect(desk.locator('.sync-status')).toHaveAttribute('data-state', 'ok');

    // Reconnect: the phone syncs on reconnect; the desktop on its timer.
    await phoneCtx.setOffline(false);
    await expect(phone.locator('.sync-status')).toHaveAttribute('data-state', 'ok', { timeout: 15_000 });
    await desk.reload();
    await expect(desk.locator('.sync-status')).toHaveAttribute('data-state', 'ok');
    await expect.poll(async () => (await eventIds(desk)).length, { timeout: 15_000 }).toBe((await eventIds(phone)).length);
    const ids = await eventIds(phone);
    expect(await eventIds(desk)).toEqual(ids);

    // Same progress and grades on both.
    for (const p of [phone, desk]) await p.goto(`${server.url}/course/intro-bayes?view=grades`);
    const summary = async (p: Page) => (await p.locator('.gradebook-summary').innerText()).replace(/\s+/g, ' ');
    await expect(phone.locator('.gradebook-summary')).toBeVisible();
    expect(await summary(phone)).toEqual(await summary(desk));
    for (const p of [phone, desk]) await p.goto(`${server.url}/course/intro-bayes`);
    const progress = async (p: Page) => (await p.locator('.course-head .progress-label').innerText()) + ' | ' + (await p.locator('.item-list > li').allInnerTexts()).join(' / ');
    expect(await progress(phone)).toEqual(await progress(desk));

    // Repeating a sync changes nothing.
    for (const p of [phone, desk]) await p.reload();
    await expect(phone.locator('.sync-status')).toHaveAttribute('data-state', 'ok');
    await expect(desk.locator('.sync-status')).toHaveAttribute('data-state', 'ok');
    expect(await eventIds(phone)).toEqual(ids);
    expect(await eventIds(desk)).toEqual(ids);
  } finally {
    await phoneCtx?.close();
    await deskCtx?.close();
    await server.stop();
  }
});
