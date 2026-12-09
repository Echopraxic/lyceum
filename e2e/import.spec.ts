import { createServer, type Server as HttpServer } from 'node:http';
import { cpSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { MESSY, ROOT, Server, copySample, tempDirs } from './helpers';

// M5: paste import, the source check and the review screen.
// Done when: a real free-chat course imports by paste; three messy fixtures become
// working tests; a cut-off paste is handled; path traversal is rejected.

const SHOTS = join(import.meta.dirname, '..', 'test-results', 'screens');
const CHAT = readFileSync(join(ROOT, 'fixtures', 'chat-replies', 'free-chat.txt'), 'utf8');
const REAL_CHAT = join(ROOT, 'courses', 'chatgpt-replies.txt');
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

/** A stand-in for Crossref: knows one DOI, answers 404 for the rest. */
async function fakeCrossref(): Promise<{ url: string; close: () => void; seen: string[] }> {
  const seen: string[] = [];
  const srv: HttpServer = createServer((req, res) => {
    seen.push(req.url ?? '');
    if (req.url === '/works/10.1371/journal.pmed.0020124') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ message: { title: ['Why Most Published Research Findings Are False'] } }));
    } else {
      res.writeHead(404);
      res.end('Resource not found.');
    }
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, close: () => srv.close(), seen };
}

async function pasteAndCheck(page: Page, text: string) {
  await page.getByRole('textbox', { name: /The chat reply/ }).fill(text);
  await page.getByRole('button', { name: 'Check the paste' }).click();
}

for (const vp of WIDTHS) {
  test(`${vp.name}: a new course from a chat reply, cut off at the end`, async ({ page }) => {
    const crossref = await fakeCrossref();
    const dirs = tempDirs();
    const server = new Server(dirs.courses, dirs.data, undefined, { LYCEUM_CROSSREF: crossref.url });
    await server.start();
    try {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(server.url);
      await page.getByRole('link', { name: 'Add a course' }).first().click();
      await expect(page.getByRole('heading', { level: 1, name: 'Add a course' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Copy the course prompt' })).toBeVisible();
      // The built server finds COURSE_PROMPT.md: copied, or blocked with the text shown.
      await page.getByRole('button', { name: 'Copy the course prompt' }).click();
      await expect(page.getByText(/^Copied\.$|Copying was blocked/)).toBeVisible();
      await shot(page, `${vp.name}-add-course`);

      await pasteAndCheck(page, CHAT);
      const preview = page.locator('.import-preview');
      await expect(preview.getByText('New course:')).toBeVisible();
      await expect(page.getByRole('textbox', { name: 'Folder name' })).toHaveValue('reading-research-papers');
      await expect(preview.locator('.import-file')).toHaveCount(4);
      await expect(preview.locator('.import-file[data-action="create"]')).toHaveCount(3);
      // The cut-off file is named, and not saved.
      await expect(page.getByText('m2-reading was cut off (no FILE END)')).toBeVisible();
      await expect(preview.locator('.import-file[data-action="skip"]')).toContainText('it was cut off');
      // Sources: one real, one invented.
      await expect(preview.locator('.source-check[data-status="found"]')).toHaveText('Found');
      await expect(preview.locator('.source-check[data-status="not-found"]')).toHaveText('Not found');
      await noSidewaysScroll(page);
      await shot(page, `${vp.name}-import-preview`);

      await page.getByRole('textbox', { name: 'Folder name' }).fill('papers');
      await expect(page.getByRole('button', { name: 'Save 3 files' })).toBeEnabled();
      await page.getByRole('button', { name: 'Save 3 files' }).click();
      await expect(page.getByText('Saved 3 files.')).toBeVisible();
      expect(readdirSync(join(dirs.courses, 'papers')).sort()).toEqual(['course-plan.txt', 'm1-reading.txt', 'm1-test.txt']);
      await page.getByRole('link', { name: /Open Reading Research Papers/ }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Reading Research Papers' })).toBeVisible();

      // The reading shows the same source check when it is opened.
      await page.getByRole('link', { name: 'How a paper makes its case' }).click();
      await expect(page.locator('.sources .source-check[data-status="found"]')).toBeVisible();
      await expect(page.locator('.sources .source-check[data-status="not-found"]')).toBeVisible();
      // Only DOIs went to Crossref.
      expect(crossref.seen.every((u) => u.startsWith('/works/10.'))).toBe(true);
    } finally {
      await server.stop();
      crossref.close();
    }
  });
}

for (const vp of WIDTHS) {
  test(`${vp.name}: changed screens, and Add course is reachable with courses present`, async ({ page }) => {
    const dirs = tempDirs();
    copySample(dirs.courses);
    cpSync(MESSY, join(dirs.courses, 'messy'), { recursive: true });
    const server = new Server(dirs.courses, dirs.data);
    await server.start();
    try {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(server.url);
      await expect(page.getByRole('heading', { name: 'Introduction to Bayesian Statistics' })).toBeVisible();
      await shot(page, `${vp.name}-dashboard-m5`, false);
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Add course' }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Add a course' })).toBeVisible();
      await noSidewaysScroll(page);

      await page.goto(`${server.url}/course/intro-bayes`);
      await expect(page.getByRole('link', { name: 'Paste files' })).toBeVisible();
      await noSidewaysScroll(page);
      await shot(page, `${vp.name}-course-paste`, false);

      await page.goto(`${server.url}/course/messy/auto-numbered`);
      await expect(page.getByRole('link', { name: 'Review this test' })).toBeVisible();
      await noSidewaysScroll(page);
      await shot(page, `${vp.name}-broken-test`, false);

      await page.goto(`${server.url}/course/intro-bayes/m1-reading`);
      await expect(page.locator('.sources .source-check').first()).toHaveText('Not checked');
      await noSidewaysScroll(page);
      await page.locator('.sources').scrollIntoViewIfNeeded();
      await shot(page, `${vp.name}-reading-sources`, false);
    } finally {
      await server.stop();
    }
  });
}

test('pasting into an existing course replaces a file only after confirmation', async ({ page }) => {
  const dirs = tempDirs();
  copySample(dirs.courses);
  const server = new Server(dirs.courses, dirs.data);
  await server.start();
  try {
    await page.goto(`${server.url}/course/intro-bayes`);
    await page.getByRole('link', { name: 'Paste files' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Paste files' })).toBeVisible();
    const test = readFileSync(join(dirs.courses, 'intro-bayes', 'm1-test.txt'), 'utf8').replace('Module 1 test', 'Module 1 test (revised)');
    await pasteAndCheck(page, `Here it is:\nFILE START: m1-test\n${test}\nFILE END\nFILE START: m1-reading\n${readFileSync(join(dirs.courses, 'intro-bayes', 'm1-reading.txt'), 'utf8')}\nFILE END`);
    await expect(page.locator('.import-file[data-action="replace"]')).toContainText('m1-test');
    await expect(page.locator('.import-file[data-action="unchanged"]')).toContainText('m1-reading');
    const save = page.getByRole('button', { name: 'Save 1 file' });
    await expect(save).toBeDisabled();
    await page.getByRole('checkbox', { name: /Replace the files/ }).check();
    await save.click();
    await expect(page.getByText('Saved 1 file.')).toBeVisible();
    const replaced = readdirSync(join(dirs.courses, 'intro-bayes', '.replaced'));
    expect(replaced).toHaveLength(1);
    expect(replaced[0]).toMatch(/-m1-test\.txt$/);
  } finally {
    await server.stop();
  }
});

test('path traversal is rejected', async ({ request }) => {
  const dirs = tempDirs();
  copySample(dirs.courses);
  const server = new Server(dirs.courses, dirs.data);
  await server.start();
  try {
    const save = await request.post(`${server.url}/api/import/save`, { data: { text: CHAT, folderName: '../escaped', version: 'new' } });
    expect(save.status()).toBe(400);
    const preview = await request.post(`${server.url}/api/import/preview`, { data: { text: 'FILE START: ../../escaped\nx\nFILE END', courseId: 'intro-bayes' } });
    expect((await preview.json()).files[0].action).toBe('skip');
    const file = await request.get(`${server.url}/api/files/intro-bayes/..%2F..%2Fdata%2Fprogress.db`);
    expect(file.status()).toBe(404);
    expect(existsSync(join(dirs.courses, '..', 'escaped'))).toBe(false);
  } finally {
    await server.stop();
  }
});

test.describe('review screen: three messy Word tests become working tests', () => {
  for (const vp of WIDTHS) {
    test(`${vp.name}`, async ({ page }) => {
      const dirs = tempDirs();
      cpSync(MESSY, join(dirs.courses, 'messy'), { recursive: true });
      const server = new Server(dirs.courses, dirs.data);
      await server.start();
      const card = (n: number) => page.locator('.review-card').nth(n - 1);
      const saveAndStart = async () => {
        await page.getByRole('button', { name: 'Save the reviewed test' }).click();
        await expect(page.getByRole('button', { name: 'Start test' })).toBeVisible();
      };
      try {
        await page.setViewportSize({ width: vp.width, height: vp.height });

        // 1. Automatic numbering, answers in bold or highlight: suggested, not chosen.
        await page.goto(`${server.url}/course/messy/auto-numbered`);
        await page.getByRole('link', { name: 'Review this test' }).click();
        await expect(page.getByRole('heading', { level: 1, name: /Review: Quiz with automatic numbering/ })).toBeVisible();
        await expect(page.locator('.review-card')).toHaveCount(4);
        await expect(card(1).locator('.review-suggested')).toHaveCount(1);
        await expect(card(1).getByRole('radio', { name: 'Option C is correct' })).not.toBeChecked();
        await expect(page.getByText('3 of 4 questions still need attention.').or(page.getByText('4 of 4 questions still need attention.'))).toBeVisible();
        await noSidewaysScroll(page);
        await shot(page, `${vp.name}-review-auto-numbered`);
        // Saving is refused until every question is answered or written.
        await page.getByRole('button', { name: 'Save the reviewed test' }).click();
        await expect(page.getByText(/need attention before saving/)).toBeVisible();
        await card(1).getByRole('radio', { name: 'Option C is correct' }).check();
        await card(2).getByRole('radio', { name: 'Option B is correct' }).check();
        await card(3).getByRole('checkbox', { name: 'Option A is correct' }).check();
        await card(3).getByRole('checkbox', { name: 'Option B is correct' }).check();
        await card(4).getByRole('combobox', { name: 'Type' }).selectOption('written');
        await card(4).getByRole('textbox', { name: /Rubric/ }).fill('2 points: both definitions. 2 points: an example of each.');
        await card(4).getByRole('spinbutton', { name: 'Points' }).fill('4');
        await expect(page.getByText('Every question is ready.')).toBeVisible();
        await saveAndStart();
        expect(existsSync(join(dirs.courses, 'messy', 'auto-numbered.reviewed.txt'))).toBe(true);

        // 2. Answer key at the end: every answer comes from the key.
        await page.goto(`${server.url}/course/messy/answer-key/review`);
        await expect(page.locator('.review-card')).toHaveCount(4);
        await expect(page.getByText('Every question is ready.')).toBeVisible();
        await expect(card(2).getByRole('radio', { name: 'Option C is correct' })).toBeChecked();
        await shot(page, `${vp.name}-review-answer-key`);
        await saveAndStart();

        // 3. No answers, and a Word equation the app can't show.
        await page.goto(`${server.url}/course/messy/no-answers/review`);
        await expect(page.getByText("This document has equations that can't be shown here.")).toBeVisible();
        await expect(page.locator('.review-card')).toHaveCount(4);
        await card(1).getByRole('radio', { name: 'Option B is correct' }).check();
        await card(2).getByRole('combobox', { name: 'Type' }).selectOption('short');
        await card(2).getByRole('textbox', { name: /Accepted answers/ }).fill('x + 1 | 1 + x');
        await card(3).getByRole('combobox', { name: 'Type' }).selectOption('number');
        await card(3).getByRole('textbox', { name: 'Answer', exact: true }).fill('120');
        await card(4).getByRole('combobox', { name: 'Type' }).selectOption('written');
        await card(4).getByRole('textbox', { name: 'Model answer' }).fill('Household incomes, which a few very high values pull the mean up.');
        await shot(page, `${vp.name}-review-no-answers`);
        await saveAndStart();

        // The original Word files are untouched; each test is now ready.
        for (const n of ['auto-numbered', 'answer-key', 'no-answers']) {
          expect(readFileSync(join(dirs.courses, 'messy', `${n}.docx`))).toEqual(readFileSync(join(MESSY, `${n}.docx`)));
        }
        await page.goto(`${server.url}/course/messy`);
        await expect(page.getByText(/problem/)).toHaveCount(0);
      } finally {
        await server.stop();
      }
    });
  }
});

test('the real free-chat course imports by paste', async ({ page }) => {
  test.skip(!existsSync(REAL_CHAT), 'Save a real chat reply as courses/chatgpt-replies.txt to run this check.');
  const dirs = tempDirs();
  const server = new Server(dirs.courses, dirs.data);
  await server.start();
  try {
    await page.goto(`${server.url}/add`);
    await pasteAndCheck(page, readFileSync(REAL_CHAT, 'utf8'));
    await expect(page.getByText('New course:')).toBeVisible();
    const save = page.getByRole('button', { name: /^Save \d+ files?$/ });
    await save.click();
    await expect(page.getByText(/^Saved \d+ files?\.$/)).toBeVisible();
    await page.getByRole('link', { name: /^Open / }).click();
    await expect(page.getByText('The course plan has problems')).toHaveCount(0);
  } finally {
    await server.stop();
  }
});
