import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { Server, copySample, tempDirs } from './helpers';

// Project items: their own gradebook category when WEIGHTS gives one, best attempt counts.

const SHOTS = join(import.meta.dirname, '..', 'test-results', 'screens');

const PROJECT = `PROJECT: Project check-in: Bayes by simulation

QUESTION 1: Your simulation draws 100,000 patients. Which estimate of P(disease | positive) should it match?
TYPE: choice
POINTS: 4
OPTION A: About 0.16
OPTION B: About 0.95
OPTION C: About 0.01
ANSWER: A
EXPLANATION: With a 1% base rate the posterior is about 0.16.

QUESTION 2: Describe how you checked your simulation against the formula.
TYPE: written
POINTS: 6
MODEL ANSWER: Compare the simulated fraction with Bayes' rule and report the standard error.
RUBRIC: 3 points: compares with the formula. 3 points: reports the standard error.
`;

function addProject(coursesDir: string) {
  const dir = join(coursesDir, 'intro-bayes');
  const planPath = join(dir, 'course-plan.txt');
  const plan = readFileSync(planPath, 'utf8')
    .replace('WEIGHTS: homework 40, tests 40, final 20', 'WEIGHTS: homework 20, tests 30, projects 25, final 25')
    .replace(
      /(MODULE 2:)/,
      'ITEM: m1-project\nTITLE: Project check-in: Bayes by simulation\nTYPE: project\nMINUTES: 60\nFILE: m1-project\n\n$1',
    );
  writeFileSync(planPath, plan);
  writeFileSync(join(dir, 'm1-project.txt'), PROJECT);
}

async function noSidewaysScroll(page: Page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over).toBeLessThanOrEqual(1);
}

for (const vp of [
  { name: 'desktop', width: 1280, height: 860 },
  { name: 'phone', width: 390, height: 844 },
]) {
  test(`${vp.name}: a project counts its best attempt in its own category`, async ({ page }) => {
    const dirs = tempDirs();
    copySample(dirs.courses);
    addProject(dirs.courses);
    const server = new Server(dirs.courses, dirs.data);
    await server.start();
    try {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(`${server.url}/course/intro-bayes/m1-project`);
      await expect(page.getByText('Your best attempt counts toward your grade.')).toBeVisible();

      // First attempt: wrong choice, essay left blank.
      await page.getByRole('button', { name: 'Start project' }).click();
      await page.locator('#q-1').getByRole('radio').nth(1).check();
      await page.locator('#q-2').getByRole('textbox').fill('I compared it with the formula.');
      await page.getByRole('button', { name: 'Submit answers' }).click();
      await page.locator('#q-2').getByRole('button', { name: 'Enter a score yourself' }).click();
      await page.locator('#q-2').getByRole('textbox', { name: /Score/ }).fill('3');
      await page.locator('#q-2').getByRole('button', { name: 'Save score' }).click();
      await expect(page.locator('.score-big')).toContainText('30%');
      await expect(page.getByRole('link', { name: 'Try again' })).toBeVisible();

      // Second attempt is better and replaces the first.
      await page.getByRole('link', { name: 'Try again' }).click();
      await page.getByRole('button', { name: 'Try again' }).click();
      await page.locator('#q-1').getByRole('radio').nth(0).check();
      await page.locator('#q-2').getByRole('textbox').fill('Compared with Bayes rule and reported the standard error.');
      await page.getByRole('button', { name: 'Submit answers' }).click();
      await page.locator('#q-2').getByRole('button', { name: 'Enter a score yourself' }).click();
      await page.locator('#q-2').getByRole('textbox', { name: /Score/ }).fill('6');
      await page.locator('#q-2').getByRole('button', { name: 'Save score' }).click();
      await expect(page.locator('.score-big')).toContainText('100%');

      await page.goto(`${server.url}/course/intro-bayes?view=grades`);
      const projects = page.locator('.gradebook-summary tr', { has: page.getByRole('rowheader', { name: 'Projects' }) });
      await expect(projects).toContainText('25%');
      await expect(projects).toContainText('10 / 10');
      const row = page.locator('tr', { has: page.getByRole('link', { name: 'Project check-in: Bayes by simulation' }) });
      await expect(row).toContainText('Project');
      await expect(row).toContainText('Best attempt');
      await expect(page.locator('.score-big').first()).toContainText('100%');
      await noSidewaysScroll(page);
      await page.screenshot({ path: join(SHOTS, `${vp.name}-gradebook-projects.png`), fullPage: true });
    } finally {
      await server.stop();
    }
  });
}
