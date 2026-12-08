import { describe, expect, it } from 'vitest';
import { buildCourse } from './course';
import { detectFileKind } from './reading';
import { findWrappedFiles, unwrapSavedFile } from './wrapper';

describe('FILE START / FILE END wrapper', () => {
  const chat = `Sure! Here is the first file.

\`\`\`
FILE START: course-plan
COURSE: X
FILE END
\`\`\`

And the test:
**FILE START:** m1-test
TEST: T
QUESTION 1: q
ANSWER: true
**FILE END**
Let me know when to continue (reply NEXT).`;

  it('finds every block and ignores chatter outside them', () => {
    expect(findWrappedFiles(chat)).toEqual([
      { name: 'course-plan', text: 'COURSE: X', complete: true, line: 4 },
      { name: 'm1-test', text: 'TEST: T\nQUESTION 1: q\nANSWER: true', complete: true, line: 10 },
    ]);
  });

  it('marks a block without FILE END as incomplete', () => {
    const blocks = findWrappedFiles('FILE START: a\nx\nFILE END\nFILE START: b\ny\nz');
    expect(blocks.map((b) => [b.name, b.complete])).toEqual([['a', true], ['b', false]]);
  });

  it('unwraps a saved file and warns about problems', () => {
    expect(unwrapSavedFile('no wrapper here', 'x')).toEqual({ text: 'no wrapper here', issues: [] });
    const cut = unwrapSavedFile('FILE START: m1-test\nTEST: T\nQUESTION 1: q', 'm1-test');
    expect(cut.text).toBe('TEST: T\nQUESTION 1: q');
    expect(cut.issues.map((i) => i.message)).toEqual([expect.stringMatching(/no FILE END/)]);
    const wrongName = unwrapSavedFile('FILE START: m2-test\nTEST: T\nFILE END', 'm1-test');
    expect(wrongName.issues.map((i) => i.message)).toEqual([expect.stringMatching(/names "m2-test"/)]);
  });

  it('keeps FILE END out of the last value when a course is built from saved files', () => {
    const course = buildCourse('c', [
      { name: 'course-plan.txt', text: 'FILE START: course-plan\nCOURSE: C\nMODULE 1: M\nITEM: final-exam\nTYPE: final\nFILE: final-exam\nFILE END' },
      { name: 'final-exam.txt', text: 'Here it is:\nFILE START: final-exam\nFINAL: F\nQUESTION 1: q\nTYPE: truefalse\nANSWER: true\nFILE END\nGood luck!' },
    ]);
    expect(course.planIssues).toEqual([]);
    expect(course.items[0]).toMatchObject({ file: 'final-exam', fileName: 'final-exam.txt', status: 'ready', issues: [] });
    expect(course.items[0]!.assessment!.questions[0]).toMatchObject({ type: 'truefalse', answer: true });
  });

  it('reports a cut-off saved file on its item', () => {
    const course = buildCourse('c', [
      { name: 'course-plan.txt', text: 'COURSE: C\nMODULE 1: M\nITEM: r\nTYPE: reading' },
      { name: 'r.txt', text: 'FILE START: r\nHEADING: H\nSome text' },
    ]);
    expect(course.items[0]!.status).toBe('ready');
    expect(course.items[0]!.issues.map((i) => i.message)).toEqual([expect.stringMatching(/no FILE END/)]);
  });
});

describe('detectFileKind with worked examples', () => {
  it('keeps a templated reading with QUESTION/ANSWER examples as a reading', () => {
    expect(detectFileKind('HEADING: Worked examples\nQUESTION 1: What is 2+2?\nANSWER: 4')).toBe('reading');
    expect(detectFileKind('TEST: T\nHEADING: odd\nQUESTION 1: q\nANSWER: 4')).toBe('assessment');
  });

  it('flags an over-size file for review', () => {
    const course = buildCourse('c', [
      { name: 'course-plan.txt', text: 'COURSE: C\nMODULE 1: M\nITEM: big\nTYPE: reading' },
      { name: 'big.pdf', text: null, tooLarge: true },
    ]);
    expect(course.items[0]).toMatchObject({ status: 'review' });
    expect(course.items[0]!.issues[0]!.message).toMatch(/over 50 MB/);
  });
});
