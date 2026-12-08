import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test, type Page } from '@playwright/test';
import { Server, copySample, tempDirs } from './helpers';

// BUILD_GUIDE M3 "done when": correcting a key changes past grades; editing a test file
// leaves old results unchanged; closing the browser mid-test loses nothing.

const TEST_URL = (s: Server) => `${s.url}/course/intro-bayes/m1-test`;

async function answerAll(page: Page, opts: { q1: 'A' | 'B' } = { q1: 'A' }) {
  await page.locator('#q-1').getByRole('radio').nth(opts.q1 === 'A' ? 0 : 1).check();
  const q2 = page.locator('#q-2').getByRole('checkbox');
  await q2.nth(0).check();
  await q2.nth(1).check();
  await q2.nth(2).check();
  await page.locator('#q-3').getByRole('radio', { name: 'False' }).check();
  await page.locator('#q-4').getByRole('textbox').fill('0.162');
  await page.locator('#q-5').getByRole('textbox').fill('Likelihood.');
  await page.locator('#q-6').getByRole('textbox').fill('They confuse $P(+|D)$ with $P(D|+)$ and ignore the base rate.');
}

test('closing the browser mid-test loses nothing', async () => {
  const dirs = tempDirs();
  copySample(dirs.courses);
  const server = new Server(dirs.courses, dirs.data);
  const profile = mkdtempSync(join(tmpdir(), 'lyceum-profile-'));
  await server.start();
  try {
    let ctx = await chromium.launchPersistentContext(profile, { viewport: { width: 1280, height: 900 } });
    let page = ctx.pages()[0] ?? (await ctx.newPage());
    await page.goto(TEST_URL(server));
    await page.getByRole('button', { name: 'Start test' }).click();
    await answerAll(page);
    await expect(page.getByText('Saved on this device')).toBeVisible();
    await ctx.close();

    ctx = await chromium.launchPersistentContext(profile, { viewport: { width: 1280, height: 900 } });
    page = ctx.pages()[0] ?? (await ctx.newPage());
    await page.goto(TEST_URL(server));
    await expect(page.locator('#q-1').getByRole('radio').nth(0)).toBeChecked();
    const q2 = page.locator('#q-2').getByRole('checkbox');
    await expect(q2.nth(0)).toBeChecked();
    await expect(q2.nth(2)).toBeChecked();
    await expect(q2.nth(3)).not.toBeChecked();
    await expect(page.locator('#q-3').getByRole('radio', { name: 'False' })).toBeChecked();
    await expect(page.locator('#q-4').getByRole('textbox')).toHaveValue('0.162');
    await expect(page.locator('#q-5').getByRole('textbox')).toHaveValue('Likelihood.');
    await expect(page.locator('#q-6').getByRole('textbox')).toHaveValue(/ignore the base rate/);
    await ctx.close();
  } finally {
    await server.stop();
  }
});

test('submit, grade the written answer by paste, and correct a key: past grades change', async ({ page }) => {
  const dirs = tempDirs();
  copySample(dirs.courses);
  const server = new Server(dirs.courses, dirs.data);
  await server.start();
  try {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(TEST_URL(server));
    await page.getByRole('button', { name: 'Start test' }).click();
    await answerAll(page, { q1: 'B' });
    await page.getByRole('button', { name: 'Submit answers' }).click();

    await expect(page.getByRole('heading', { level: 1, name: 'Module 1 test' })).toBeVisible();
    await expect(page.locator('.score-big')).toHaveText('Waiting for grading');
    await expect(page.locator('#q-1 .status-badge')).toHaveText('Incorrect');
    await expect(page.locator('#q-5 .status-badge')).toHaveText('Correct');

    // The grading round trip, with chatter and a code fence around the reply.
    await page.getByText('Show the prompt').click();
    const prompt = await page.getByRole('textbox', { name: 'Grading prompt' }).inputValue();
    expect(prompt).toContain('ANSWER START\nThey confuse');
    const code = /ATTEMPT: ([A-Z0-9]{6})/.exec(prompt)![1]!;
    await page
      .getByRole('textbox', { name: 'Grading reply' })
      .fill(`Here you go:\n\`\`\`\nATTEMPT: ${code}\nQUESTION: 6\nSCORE: 7\nFEEDBACK: Identifies the swap and the base rate.\nDoes not explain why rarity matters.\nEND GRADES\n\`\`\``);
    await page.getByRole('button', { name: 'Read grades' }).click();
    await expect(page.getByRole('region', { name: 'Grades found in the reply' })).toContainText('7 / 10');
    await page.getByRole('button', { name: 'Save 1 grade' }).click();
    // 0 + 3 + 1 + 4 + 2 + 7 = 17 of 22
    await expect(page.locator('.score-big')).toHaveText('77% · C');
    await expect(page.locator('#q-6')).toContainText('Does not explain why rarity matters.');

    // The key for question 1 was "wrong": correct it to B. The past attempt regrades.
    await page.locator('#q-1').getByText('Something wrong?').click();
    await page.locator('#q-1').getByRole('textbox', { name: 'Correct the answer' }).fill('B');
    await page.locator('#q-1').getByRole('button', { name: 'Save the corrected answer' }).click();
    await expect(page.locator('#q-1 .status-badge')).toHaveText('Correct');
    await expect(page.locator('.score-big')).toHaveText('86% · B');

    // Remove question 4 from the grade: 15 of 18.
    await page.locator('#q-4').getByText('Something wrong?').click();
    await page.locator('#q-4').getByRole('button', { name: 'Remove from grade' }).click();
    await expect(page.locator('#q-4 .status-badge')).toHaveText('Removed from grade');
    await expect(page.locator('.score-big')).toHaveText('83% · B');

    // The gradebook agrees.
    await page.goto(`${server.url}/course/intro-bayes?view=grades`);
    await expect(page.locator('.gradebook-summary .score-big')).toHaveText('83% · B');
    await expect(page.getByRole('row', { name: /Module 1 test/ })).toContainText('83% · B');
  } finally {
    await server.stop();
  }
});

test('editing a test file leaves old results unchanged', async ({ page }) => {
  const dirs = tempDirs();
  copySample(dirs.courses);
  const server = new Server(dirs.courses, dirs.data);
  await server.start();
  try {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(TEST_URL(server));
    await page.getByRole('button', { name: 'Start test' }).click();
    await page.locator('#q-1').getByRole('radio').nth(0).check();
    await page.getByRole('button', { name: 'Submit answers' }).click();
    // Blank questions need a second confirmation.
    await expect(page.getByText('5 questions are blank')).toBeVisible();
    await page.getByRole('button', { name: 'Submit anyway' }).click();
    await expect(page.locator('#q-1 .status-badge')).toHaveText('Correct');
    const resultsUrl = page.url();

    // Start a practice retake and answer question 1 and 5, with the page left open.
    await page.goto(TEST_URL(server));
    await page.getByRole('button', { name: 'Start a practice retake' }).click();
    await page.locator('#q-1').getByRole('radio').nth(0).check();
    await page.locator('#q-5').getByRole('textbox').fill('likelihood');
    await expect(page.getByText('Saved on this device')).toBeVisible();

    // Rewrite question 1 and its key in the course folder.
    const file = join(dirs.courses, 'intro-bayes', 'm1-test.txt');
    writeFileSync(
      file,
      readFileSync(file, 'utf8')
        .replace('A test is 90% sensitive. Which probability is that?', 'Which probability is the false positive rate?')
        .replace('ANSWER: A\n', 'ANSWER: C\n'),
    );

    // The open page picks up the new question and clears only the answer to the changed one.
    await expect(page.getByText('Which probability is the false positive rate?')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('The test file changed since you started.')).toBeVisible();
    await expect(page.locator('#q-1').getByRole('radio').nth(0)).not.toBeChecked();
    await expect(page.locator('#q-5').getByRole('textbox')).toHaveValue('likelihood');
    page.once('dialog', (d) => void d.accept());
    await page.getByRole('button', { name: 'Discard answers' }).click();
    await expect(page.getByRole('button', { name: 'Start a practice retake' })).toBeVisible();

    // The old results still show what was asked and how it was marked.
    await page.goto(resultsUrl);
    await expect(page.locator('#q-1')).toContainText('A test is 90% sensitive.');
    await expect(page.locator('#q-1 .status-badge')).toHaveText('Correct');
    await expect(page.locator('#q-6 .status-badge')).toHaveText('Blank');
    await expect(page.locator('.score-big')).toHaveText('9% · F');
  } finally {
    await server.stop();
  }
});
