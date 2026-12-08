import { describe, expect, it } from 'vitest';
import type { CourseFile } from './course';
import { checkFileName, planImport, stripFences, suggestFolderName } from './import';

const PLAN = `COURSE: Intro to Testing
WEIGHTS: homework 40, tests 40, final 20

MODULE 1: Basics
ITEM: m1-reading
TITLE: Reading
TYPE: reading
MINUTES: 30
FILE: m1-reading

ITEM: m1-test
TITLE: Test
TYPE: test
MINUTES: 20
FILE: m1-test`;

const READING = `HEADING: Start
Some text.`;

const TEST = `TEST: Module 1
QUESTION 1: Is this true?
TYPE: truefalse
ANSWER: true
EXPLANATION: Yes.`;

const BROKEN_TEST = `TEST: Module 1
QUESTION 1: Pick one
TYPE: choice
OPTION A: x
OPTION B: y`;

const wrap = (name: string, body: string, end = true) => `FILE START: ${name}\n${body}\n${end ? 'FILE END\n' : ''}`;
const file = (name: string, text: string | null): CourseFile => ({ name, text });

describe('checkFileName', () => {
  it('accepts ordinary names', () => {
    expect(checkFileName('m1-test')).toBeNull();
    expect(checkFileName('Week 3 reading (part 2)')).toBeNull();
  });
  it.each([
    ['../evil', 'path'], ['a/b', 'path'], ['a\\b', 'path'], ['C:evil', 'character'], ['..', 'path'],
    ['.hidden', 'dot'], ['~$lock', '~$'], ['con', 'reserved'], ['COM1', 'reserved'], ['lpt9', 'reserved'],
    ['nul.txt', 'reserved'], ['a<b', 'character'], ['a?b', 'character'], ['a|b', 'character'], ['a"b', 'character'],
    ['tab\there', 'character'], ['trailing.', 'end'], ['trailing ', 'end'], ['', 'empty'], ['x'.repeat(121), 'long'],
  ])('rejects %j', (name, why) => {
    expect(checkFileName(name)).toMatch(new RegExp(why.replace(/[$.?*]/g, '\\$&'), 'i'));
  });
});

describe('suggestFolderName', () => {
  it('makes a safe folder name from a title', () => {
    expect(suggestFolderName('Intro to Bayes: A First Course!')).toBe('intro-to-bayes-a-first-course');
    expect(suggestFolderName('Über café')).toBe('uber-cafe');
    expect(suggestFolderName('???')).toBe('course');
    expect(suggestFolderName('con')).toBe('con-course');
    expect(suggestFolderName('a'.repeat(100)).length).toBeLessThanOrEqual(60);
  });
});

describe('stripFences', () => {
  it('drops code fence lines at the start and end of a block', () => {
    expect(stripFences('```text\nA\nB\n```')).toBe('A\nB');
    expect(stripFences('```\nA\n```\n')).toBe('A');
    expect(stripFences('A\n```\nB')).toBe('A\n```\nB');
  });
});

describe('planImport: a new course', () => {
  const paste = `Here you go!\n\n${wrap('course-plan', PLAN)}\nAnd:\n${wrap('m1-reading', READING)}${wrap('m1-test', TEST)}Reply NEXT.`;

  it('creates every file and names the folder from the title', () => {
    const p = planImport(paste, null);
    expect(p.courseTitle).toBe('Intro to Testing');
    expect(p.suggestedId).toBe('intro-to-testing');
    expect(p.needsCourse).toBe(false);
    expect(p.files.map((f) => [f.name, f.target, f.action, f.kind])).toEqual([
      ['course-plan', 'course-plan.txt', 'create', 'plan'],
      ['m1-reading', 'm1-reading.txt', 'create', 'reading'],
      ['m1-test', 'm1-test.txt', 'create', 'assessment'],
    ]);
    expect(p.files.every((f) => f.issues.every((i) => i.severity !== 'error'))).toBe(true);
    expect(p.course?.items.map((i) => i.status)).toEqual(['ready', 'ready']);
    expect(p.files[2]!.text).toBe(`${TEST}\n`);
  });

  it('reports nothing found when the paste has no FILE START', () => {
    const p = planImport('just chatting', null);
    expect(p.files).toEqual([]);
    expect(p.problems[0]).toMatch(/no FILE START/);
  });

  it('asks which course when there is no plan and no course', () => {
    const p = planImport(wrap('m1-test', TEST), null);
    expect(p.needsCourse).toBe(true);
    expect(p.courseTitle).toBeNull();
  });
});

describe('planImport: a cut-off paste', () => {
  it('keeps the complete files and names the incomplete one', () => {
    const p = planImport(`${wrap('course-plan', PLAN)}${wrap('m1-reading', READING)}${wrap('m1-test', 'TEST: T\nQUESTION 1: half a quest', false)}`, null);
    expect(p.files.map((f) => [f.name, f.action])).toEqual([
      ['course-plan', 'create'],
      ['m1-reading', 'create'],
      ['m1-test', 'skip'],
    ]);
    expect(p.files[2]!.complete).toBe(false);
    expect(p.files[2]!.reason).toMatch(/cut off/);
    expect(p.problems.join(' ')).toMatch(/m1-test.*cut off/);
  });
});

describe('planImport: an existing course', () => {
  const existing = { id: 'intro', files: [file('course-plan.txt', PLAN), file('m1-reading.txt', READING), file('m1-test.txt', BROKEN_TEST)] };

  it('replaces a changed file and leaves an identical one alone', () => {
    const p = planImport(wrap('m1-test', TEST) + wrap('m1-reading', READING), existing);
    expect(p.needsCourse).toBe(false);
    const [test, reading] = p.files;
    expect([test!.action, test!.target, test!.replaces]).toEqual(['replace', 'm1-test.txt', ['m1-test.txt']]);
    expect([reading!.action, reading!.replaces]).toEqual(['unchanged', []]);
    expect(p.course?.items.find((i) => i.id === 'm1-test')?.status).toBe('ready');
  });

  it('retires a reviewed copy made from the file being replaced', () => {
    const p = planImport(wrap('m1-test', TEST), { id: 'intro', files: [...existing.files, file('m1-test.reviewed.txt', TEST)] });
    expect(p.files[0]!.replaces).toEqual(['m1-test.txt', 'm1-test.reviewed.txt']);
    expect(p.course?.items.find((i) => i.id === 'm1-test')?.fileName).toBe('m1-test.txt');
  });

  it('saves a clean test as .reviewed.txt when a Word file would hide it', () => {
    const files = [file('course-plan.txt', PLAN), file('m1-test.docx', BROKEN_TEST)];
    const p = planImport(wrap('m1-test', TEST), { id: 'intro', files });
    expect([p.files[0]!.action, p.files[0]!.target]).toEqual(['create', 'm1-test.reviewed.txt']);
    expect(p.files[0]!.notes.join(' ')).toMatch(/m1-test\.docx/);
    expect(p.course?.items.find((i) => i.id === 'm1-test')?.status).toBe('ready');
    // A second paste replaces the reviewed copy.
    const again = planImport(wrap('m1-test', TEST.replace('Yes.', 'Yes!')), { id: 'intro', files: [...files, file('m1-test.reviewed.txt', TEST)] });
    expect([again.files[0]!.action, again.files[0]!.replaces]).toEqual(['replace', ['m1-test.reviewed.txt']]);
  });

  it('does not save a test with errors that a Word file would hide', () => {
    const p = planImport(wrap('m1-test', BROKEN_TEST), { id: 'intro', files: [file('course-plan.txt', PLAN), file('m1-test.docx', TEST)] });
    expect(p.files[0]!.action).toBe('skip');
    expect(p.files[0]!.reason).toMatch(/m1-test\.docx/);
  });

  it('does not save a reading that a Markdown file would hide', () => {
    const p = planImport(wrap('m1-reading', READING), { id: 'intro', files: [file('course-plan.txt', PLAN), file('m1-reading.md', READING)] });
    expect(p.files[0]!.action).toBe('skip');
    expect(p.files[0]!.reason).toMatch(/m1-reading\.md/);
  });

  it('warns about a file the plan does not list', () => {
    const p = planImport(wrap('extra-notes', READING), existing);
    expect([p.files[0]!.action, p.files[0]!.kind]).toEqual(['create', 'unlisted']);
    expect(p.files[0]!.notes.join(' ')).toMatch(/plan doesn't list/);
  });

  it('accepts a name given with .txt or .md, and refuses .docx', () => {
    const p = planImport(wrap('m1-test.txt', TEST) + wrap('m1-reading.docx', READING), existing);
    expect([p.files[0]!.target, p.files[0]!.action]).toEqual(['m1-test.txt', 'replace']);
    expect(p.files[1]!.action).toBe('skip');
    expect(p.files[1]!.reason).toMatch(/Word/);
  });

  it('refuses unsafe names', () => {
    const p = planImport(wrap('../../etc/passwd', 'x') + wrap('CON', 'x') + wrap('.env', 'x'), existing);
    expect(p.files.map((f) => [f.action, f.target])).toEqual([['skip', null], ['skip', null], ['skip', null]]);
  });

  it('uses the last complete copy of a repeated name', () => {
    const p = planImport(wrap('m1-test', BROKEN_TEST) + wrap('m1-test', TEST), existing);
    expect(p.files.map((f) => f.action)).toEqual(['skip', 'replace']);
    expect(p.files[0]!.reason).toMatch(/again later/);
    expect(p.files[1]!.text).toBe(`${TEST}\n`);
  });

  it('matches existing names without regard to case', () => {
    const p = planImport(wrap('M1-Test', TEST), existing);
    expect([p.files[0]!.target, p.files[0]!.replaces]).toEqual(['m1-test.txt', ['m1-test.txt']]);
  });
});
