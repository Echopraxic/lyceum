import { describe, expect, it } from 'vitest';
import { buildCourse, isIgnoredFileName, resolveFile } from './course';

describe('resolveFile', () => {
  const names = ['m1-test.txt', 'm1-test.docx', 'M1-Reading.md', 'paper.pdf', 'm1-test.reviewed.txt', 'notes.txt', 'notes.pdf', '~$m1-test.docx', '.hidden.txt'];

  it('prefers a reviewed version, then .docx, .md, .txt, .pdf', () => {
    expect(resolveFile('m1-test', names)).toBe('m1-test.reviewed.txt');
    expect(resolveFile('m1-test', names.filter((n) => !n.includes('reviewed')))).toBe('m1-test.docx');
    expect(resolveFile('notes', names)).toBe('notes.txt');
    expect(resolveFile('paper', names)).toBe('paper.pdf');
  });

  it('accepts a name with an extension and matches case-insensitively', () => {
    expect(resolveFile('paper.pdf', names)).toBe('paper.pdf');
    expect(resolveFile('notes.pdf', names)).toBe('notes.pdf');
    expect(resolveFile('m1-reading', names)).toBe('M1-Reading.md');
  });

  it('ignores lock files and dotfiles, and returns null when missing', () => {
    expect(isIgnoredFileName('~$m1-test.docx')).toBe(true);
    expect(isIgnoredFileName('.hidden.txt')).toBe(true);
    expect(resolveFile('hidden', names)).toBeNull();
    expect(resolveFile('missing', names)).toBeNull();
  });
});

describe('buildCourse', () => {
  const plan = `COURSE: C
MODULE 1: M
ITEM: r
TYPE: reading
ITEM: hw
TYPE: homework
ITEM: gone
TYPE: reading
ITEM: sneaky
TYPE: reading
ITEM: pdf-test
TYPE: test
ITEM: bad-test
TYPE: test
ITEM: untyped`;

  const course = buildCourse('c', [
    { name: 'course-plan.txt', text: plan },
    { name: 'r.txt', text: 'HEADING: H\nText' },
    { name: 'hw.txt', text: 'HOMEWORK: H\nQUESTION 1: q\nTYPE: truefalse\nANSWER: true' },
    { name: 'sneaky.txt', text: 'TEST: T\nQUESTION 1: q\nANSWER: true' },
    { name: 'pdf-test.pdf', text: null },
    { name: 'bad-test.txt', text: 'TEST: T\nQUESTION 1: q\nTYPE: choice\nOPTION A: a\nOPTION B: b\nANSWER: C' },
    { name: 'untyped.txt', text: 'TEST: T\nQUESTION 1: q\nANSWER: true' },
  ]);
  const item = (id: string) => course.items.find((i) => i.id === id)!;

  it('builds ready items', () => {
    expect(course.title).toBe('C');
    expect(item('r')).toMatchObject({ status: 'ready', readingFormat: 'text', fileName: 'r.txt' });
    expect(item('hw')).toMatchObject({ status: 'ready', fileName: 'hw.txt' });
    expect(item('hw').assessment!.questions).toHaveLength(1);
  });

  it('shows a missing file as not added yet', () => {
    expect(item('gone')).toMatchObject({ status: 'missing', fileName: null });
  });

  it('never shows a test file as a reading', () => {
    expect(item('sneaky').status).toBe('review');
    expect(item('sneaky').reading).toBeUndefined();
    expect(item('sneaky').issues[0]!.message).toMatch(/plan says this is a reading, but the file is a test/);
    expect(item('untyped').status).toBe('review');
    expect(item('untyped').reading).toBeUndefined();
  });

  it('sends PDFs used as tests and files with errors to review', () => {
    expect(item('pdf-test').status).toBe('review');
    expect(item('bad-test').status).toBe('review');
    expect(item('bad-test').issues[0]!.message).toBe('the answer is C but there is no option C.');
  });

  it('works without a course plan', () => {
    const c = buildCourse('lonely', [{ name: 'x.txt', text: 'hi' }]);
    expect(c.title).toBe('lonely');
    expect(c.items).toEqual([]);
    expect(c.planIssues[0]!.message).toMatch(/no course-plan/);
  });
});

describe('buildCourse: reviewed copies', () => {
  const plan = 'COURSE: C\nMODULE 1: M\nITEM: t\nTYPE: test';
  const good = 'TEST: T\nQUESTION 1: q\nTYPE: truefalse\nANSWER: true';
  it('names the original and notices when it was edited after the review', () => {
    const build = (orig: number, rev: number) =>
      buildCourse('c', [
        { name: 'course-plan.txt', text: plan },
        { name: 't.docx', text: 'messy', modified: orig },
        { name: 't.reviewed.txt', text: good, modified: rev },
      ]).items[0]!;
    expect(build(1000, 2000)).toMatchObject({ status: 'ready', fileName: 't.reviewed.txt', originalFile: 't.docx' });
    expect(build(1000, 2000).originalNewer).toBeUndefined();
    expect(build(3000, 2000).originalNewer).toBe(true);
  });
});
