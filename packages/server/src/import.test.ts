import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { draftsToText, guessQuestions, type DraftQuestion } from '@lyceum/core';
import { buildApp } from './app';
import { SourceChecker } from './crossref';
import { docxHtmlToReviewLines } from './files';
import { CourseLibrary } from './library';
import { EventStore } from './store';

const ROOT = resolve(__dirname, '../../..');
const SAMPLE = join(ROOT, 'fixtures/sample-course/intro-bayes');
const MESSY = join(ROOT, 'fixtures/messy-tests');
const CHAT = readFileSync(join(ROOT, 'fixtures/chat-replies/free-chat.txt'), 'utf8');
const PORT = 8420;
const HOST = { host: `localhost:${PORT}` };
const NOW = new Date('2026-12-08T10:15:30.000Z');

let dir: string;
let courses: string;
let store: EventStore;
let library: CourseLibrary;
let requests: { url: string; headers: Record<string, string> }[];

/** A fake Crossref: one real title, one 404, anything else a network failure. */
const fakeFetch: typeof fetch = async (input, init) => {
  const url = String(input);
  requests.push({ url, headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)) });
  if (url.endsWith('/works/10.1371/journal.pmed.0020124')) {
    return new Response(JSON.stringify({ message: { title: ['Why Most Published Research Findings Are False'] } }), { status: 200 });
  }
  if (url.includes('10.9999')) return new Response('Resource not found.', { status: 404 });
  throw new Error('offline');
};

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'lyceum-import-'));
  courses = join(dir, 'courses');
  mkdirSync(courses);
  cpSync(SAMPLE, join(courses, 'intro-bayes'), { recursive: true });
  cpSync(MESSY, join(courses, 'messy'), { recursive: true });
  store = new EventStore(':memory:');
  library = new CourseLibrary(courses, 50);
  await library.start(false);
  requests = [];
});

afterEach(async () => {
  await library.stop();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const app = () =>
  buildApp({ store, library, port: PORT, now: () => NOW, coursePromptPath: join(ROOT, 'COURSE_PROMPT.md'), sourceChecker: new SourceChecker({ fetch: fakeFetch, baseUrl: 'https://crossref.test' }) });
const post = (url: string, payload: unknown) => app().inject({ method: 'POST', url, headers: HOST, payload: payload as object });
const get = (url: string) => app().inject({ method: 'GET', url, headers: HOST });

describe('paste import: a new course from a chat', () => {
  it('previews the files, the cut-off one and the sources', async () => {
    const res = await post('/api/import/preview', { text: CHAT });
    expect(res.statusCode).toBe(200);
    const p = res.json();
    expect(p.courseTitle).toBe('Reading Research Papers');
    expect(p.courseId).toBe('reading-research-papers');
    expect(p.isNew).toBe(true);
    expect(p.files.map((f: { name: string; action: string }) => [f.name, f.action])).toEqual([
      ['course-plan', 'create'],
      ['m1-reading', 'create'],
      ['m1-test', 'create'],
      ['m2-reading', 'skip'],
    ]);
    expect(p.problems.join(' ')).toMatch(/m2-reading was cut off/);
    expect(p.sources.map((s: { status: string }) => s.status)).toEqual(['found', 'not-found']);
    // Only the DOI goes to Crossref, with a generic User-Agent.
    expect(requests.map((r) => r.url)).toEqual(['https://crossref.test/works/10.1371/journal.pmed.0020124', 'https://crossref.test/works/10.9999/fake.2024.001']);
    for (const r of requests) expect(JSON.stringify(r.headers)).not.toMatch(/@|mailto/);
  });

  it('saves the complete files into a new folder', async () => {
    const preview = (await post('/api/import/preview', { text: CHAT, folderName: 'papers' })).json();
    expect(preview.courseId).toBe('papers');
    const res = await post('/api/import/save', { text: CHAT, folderName: 'papers', version: preview.version });
    expect(res.statusCode).toBe(200);
    expect(res.json().saved).toEqual(['course-plan.txt', 'm1-reading.txt', 'm1-test.txt']);
    expect(readdirSync(join(courses, 'papers')).sort()).toEqual(['course-plan.txt', 'm1-reading.txt', 'm1-test.txt']);
    const course = library.get('papers')!.course;
    expect(course.items.map((i) => [i.id, i.status])).toEqual([['m1-reading', 'ready'], ['m1-test', 'ready'], ['m2-reading', 'missing']]);
  });

  it('refuses a folder that already exists, and asks for a course when there is no plan', async () => {
    const p = (await post('/api/import/preview', { text: CHAT, folderName: 'intro-bayes' })).json();
    expect(p.folderProblem).toMatch(/already exists/);
    const save = await post('/api/import/save', { text: CHAT, folderName: 'intro-bayes', version: 'new' });
    expect(save.statusCode).toBe(409);
    const noPlan = (await post('/api/import/preview', { text: 'FILE START: m1-test\nTEST: T\nFILE END' })).json();
    expect(noPlan.needsCourse).toBe(true);
  });
});

describe('paste import: into an existing course', () => {
  const newTest = readFileSync(join(SAMPLE, 'm1-test.txt'), 'utf8').replace('Sensitivity conditions', 'Sensitivity always conditions');
  const paste = `FILE START: m1-test\n${newTest}FILE END\n`;

  it('replaces a file only after confirmation, and keeps the old copy in .replaced', async () => {
    const preview = (await post('/api/import/preview', { text: paste, courseId: 'intro-bayes' })).json();
    expect(preview.files[0]).toMatchObject({ action: 'replace', target: 'm1-test.txt', replaces: ['m1-test.txt'] });
    const unconfirmed = await post('/api/import/save', { text: paste, courseId: 'intro-bayes', version: preview.version });
    expect(unconfirmed.statusCode).toBe(409);
    const res = await post('/api/import/save', { text: paste, courseId: 'intro-bayes', version: preview.version, confirmReplace: true });
    expect(res.statusCode).toBe(200);
    const folder = join(courses, 'intro-bayes');
    expect(readFileSync(join(folder, 'm1-test.txt'), 'utf8')).toMatch(/always conditions/);
    expect(readdirSync(join(folder, '.replaced'))).toEqual(['2026-12-08T10-15-30-000Z-m1-test.txt']);
    expect(readFileSync(join(folder, '.replaced', '2026-12-08T10-15-30-000Z-m1-test.txt'), 'utf8')).toBe(readFileSync(join(SAMPLE, 'm1-test.txt'), 'utf8'));
    // The watcher-free library was reloaded; .replaced is not a course file.
    expect(library.get('intro-bayes')!.files).not.toContain('.replaced');
  });

  it('rejects a save when the folder changed since the preview', async () => {
    const preview = (await post('/api/import/preview', { text: paste, courseId: 'intro-bayes' })).json();
    writeFileSync(join(courses, 'intro-bayes', 'notes.txt'), 'new file');
    const res = await post('/api/import/save', { text: paste, courseId: 'intro-bayes', version: preview.version, confirmReplace: true });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/changed since the preview/);
  });

  it('saves a converted test next to the Word original as .reviewed.txt', async () => {
    const converted = `FILE START: answer-key\nTEST: Chapter 4 review\nQUESTION 1: What is the expected value of a fair six-sided die?\nTYPE: number\nANSWER: 3.5\nEXPLANATION: (1+2+3+4+5+6)/6.\nFILE END`;
    const preview = (await post('/api/import/preview', { text: converted, courseId: 'messy' })).json();
    expect(preview.files[0]).toMatchObject({ action: 'create', target: 'answer-key.reviewed.txt' });
    const res = await post('/api/import/save', { text: converted, courseId: 'messy', version: preview.version });
    expect(res.statusCode).toBe(200);
    expect(library.get('messy')!.course.items.find((i) => i.id === 'answer-key')).toMatchObject({ status: 'ready', fileName: 'answer-key.reviewed.txt', originalFile: 'answer-key.docx' });
    expect(readFileSync(join(courses, 'messy', 'answer-key.docx'))).toEqual(readFileSync(join(MESSY, 'answer-key.docx')));
  });
});

describe('path traversal and hostile names', () => {
  it('never writes outside the courses folder', async () => {
    for (const folderName of ['../escaped', '..\\escaped', 'C:\\escaped', 'con', '.hidden', 'a/b']) {
      const p = (await post('/api/import/preview', { text: CHAT, folderName })).json();
      expect(p.folderProblem).toMatch(/can't be used/);
      const s = await post('/api/import/save', { text: CHAT, folderName, version: 'new' });
      expect(s.statusCode).toBe(400);
    }
    const hostile = 'FILE START: ../../escaped\nTEST: T\nFILE END\nFILE START: ..\\..\\escaped2\nx\nFILE END\nFILE START: CON\nx\nFILE END';
    const p = (await post('/api/import/preview', { text: hostile, courseId: 'intro-bayes' })).json();
    expect(p.files.map((f: { action: string }) => f.action)).toEqual(['skip', 'skip', 'skip']);
    const s = await post('/api/import/save', { text: hostile, courseId: 'intro-bayes', version: p.version });
    expect(s.statusCode).toBe(400);
    expect(existsSync(join(dir, 'escaped'))).toBe(false);
    expect(existsSync(join(dir, 'escaped.txt'))).toBe(false);
    expect(readdirSync(dir).sort()).toEqual(['courses']);
  });

  it('rejects traversal in course IDs and file names on every route', async () => {
    writeFileSync(join(dir, 'secret.txt'), 'secret');
    for (const url of ['/api/files/intro-bayes/..%2F..%2Fsecret.txt', '/api/files/..%2F/secret.txt', '/api/files/intro-bayes/%2E%2E%5Csecret.txt']) {
      const res = await get(url);
      expect(res.statusCode).toBe(404);
      expect(res.body).not.toContain('secret');
    }
    expect((await get('/api/review/..%2F..%2F/x')).statusCode).toBe(404);
    expect((await post('/api/review/..%2Fintro-bayes/m1-test', { text: 'x' })).statusCode).toBe(404);
    expect((await post('/api/import/preview', { text: 'FILE START: a\nx\nFILE END', courseId: '../intro-bayes' })).statusCode).toBe(404);
  });
});

describe('review', () => {
  it('reads Word numbering, bold and highlight, and warns about equations', async () => {
    const auto = (await get('/api/review/messy/auto-numbered')).json();
    expect(auto.original).toMatchObject({ name: 'auto-numbered.docx', format: 'docx' });
    expect(auto.hasEquations).toBe(false);
    const g = guessQuestions(auto.lines);
    expect(g.questions).toHaveLength(4);
    expect(g.questions.map((q) => q.options.filter((o) => o.suggested).length)).toEqual([1, 1, 2, 0]);
    const none = (await get('/api/review/messy/no-answers')).json();
    expect(none.hasEquations).toBe(true);
  });

  it('turns each messy fixture into a working test, leaving the original alone', async () => {
    const fill: Record<string, (qs: DraftQuestion[]) => DraftQuestion[]> = {
      // The learner accepts the suggestions and makes the essay a written question.
      'auto-numbered': (qs) =>
        qs.map((q) => (q.options.length ? { ...q, options: q.options.map((o) => ({ ...o, correct: o.suggested })) } : { ...q, type: 'written', rubric: '2 points: both definitions. 2 points: an example of each.', points: 4 })),
      // The key gives everything.
      'answer-key': (qs) => qs,
      // The learner supplies every answer.
      'no-answers': (qs) => [
        { ...qs[0]!, options: qs[0]!.options.map((o, i) => ({ ...o, correct: i === 1 })) },
        { ...qs[1]!, type: 'short', answer: 'x + 1' },
        { ...qs[2]!, type: 'number', answer: '120' },
        { ...qs[3]!, type: 'written', modelAnswer: 'Incomes, which are skewed by a few very high values.' },
      ],
    };
    for (const id of Object.keys(fill)) {
      const before = readFileSync(join(courses, 'messy', `${id}.docx`));
      const data = (await get(`/api/review/messy/${id}`)).json();
      const g = guessQuestions(data.lines);
      const out = draftsToText('test', g.title, fill[id]!(g.questions));
      expect(out.problems, id).toEqual([]);
      const res = await post(`/api/review/messy/${id}`, { text: out.text });
      expect(res.statusCode, id).toBe(200);
      expect(res.json().saved).toBe(`${id}.reviewed.txt`);
      const item = library.get('messy')!.course.items.find((i) => i.id === id)!;
      expect([item.status, item.fileName], id).toEqual(['ready', `${id}.reviewed.txt`]);
      expect(readFileSync(join(courses, 'messy', `${id}.docx`))).toEqual(before);
    }
  });

  it('refuses a test with errors, moves an older review aside, and notices a newer original', async () => {
    const bad = await post('/api/review/messy/answer-key', { text: 'TEST: T\nQUESTION 1: q\nTYPE: choice\nOPTION A: a\nANSWER: C' });
    expect(bad.statusCode).toBe(400);
    const good = 'TEST: T\nQUESTION 1: q\nTYPE: truefalse\nANSWER: true\nEXPLANATION: e\n';
    const first = await post('/api/review/messy/answer-key', { text: good });
    expect(first.json()).toEqual({ saved: 'answer-key.reviewed.txt', replaced: null });
    const second = await post('/api/review/messy/answer-key', { text: good.replace('ANSWER: true', 'ANSWER: false') });
    expect(second.json()).toEqual({ saved: 'answer-key.reviewed.txt', replaced: 'answer-key.reviewed.txt' });
    expect(readdirSync(join(courses, 'messy', '.replaced'))).toEqual(['2026-12-08T10-15-30-000Z-answer-key.reviewed.txt']);
    const later = new Date(statSync(join(courses, 'messy', 'answer-key.reviewed.txt')).mtimeMs + 60_000);
    utimesSync(join(courses, 'messy', 'answer-key.docx'), later, later);
    await library.reload('messy');
    const data = (await get('/api/review/messy/answer-key')).json();
    expect(data.originalNewer).toBe(true);
    expect(data.reviewed.text).toMatch(/ANSWER: false/);
    expect((await get('/api/review/intro-bayes/m1-reading')).statusCode).toBe(400);
  });
});

describe('docxHtmlToReviewLines', () => {
  it('keeps list levels, bold and highlight', () => {
    expect(docxHtmlToReviewLines('<p><strong>Title</strong></p><ol><li>Q one<ol><li>a</li><li><mark>b</mark></li></ol></li></ol><p>x<br />y &amp; z</p>')).toEqual([
      { text: 'Title', bold: true },
      { text: 'Q one', list: { level: 0, ordered: true } },
      { text: 'a', list: { level: 1, ordered: true } },
      { text: 'b', list: { level: 1, ordered: true }, highlight: true },
      { text: 'x' },
      { text: 'y & z' },
    ]);
  });
});

describe('course prompt and source check routes', () => {
  it('serves the prompt below the --- line', async () => {
    const res = await get('/api/course-prompt');
    expect(res.statusCode).toBe(200);
    expect(res.json().text).toMatch(/^You are an expert course designer/);
  });

  it('checks sources and reports failures as not checked', async () => {
    const res = await post('/api/sources/check', {
      sources: [
        { title: 'Why most published research findings are false', link: 'doi:10.1371/journal.pmed.0020124' },
        { title: 'Something else entirely', link: 'https://doi.org/10.1371/journal.pmed.0020124' },
        { title: 'Fake', link: 'https://doi.org/10.9999/x' },
        { title: 'Offline', link: 'https://doi.org/10.5555/y' },
        { title: 'A website', link: 'https://www.learncpp.com/' },
      ],
    });
    expect(res.json().results.map((r: { status: string }) => r.status)).toEqual(['found', 'mismatch', 'not-found', 'not-checked', 'not-checked']);
    // The real Crossref title is cached: one request for two sources with the same DOI.
    expect(requests.filter((r) => r.url.includes('pmed')).length).toBe(1);
  });
});
