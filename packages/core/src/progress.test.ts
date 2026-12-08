import { describe, expect, it } from 'vitest';
import { buildCourse } from './course';
import { makeEvent } from './events';
import { reduce } from './reducer';
import { courseProgress, nextUnfinished } from './progress';

const f = (id: string, at: string, deviceId = 'desktop') => ({ id, deviceId, courseId: 'c1', at });

describe('reading_position event', () => {
  it('keeps the latest position per item, whatever the arrival order', () => {
    const a = makeEvent('reading_position', f('a', '2026-12-08T10:00:00.000Z'), { itemId: 'm1-reading', fraction: 0.2, anchor: 'Intro' });
    const b = makeEvent('reading_position', f('b', '2026-12-08T11:00:00.000Z', 'phone'), { itemId: 'm1-reading', fraction: 0.7, anchor: 'Later' });
    for (const order of [[a, b], [b, a]]) {
      const s = reduce(order).courses.c1!;
      expect(s.positions['m1-reading']).toEqual({ fraction: 0.7, anchor: 'Later', page: null, at: '2026-12-08T11:00:00.000Z' });
    }
  });

  it('stores a PDF page and survives completion', () => {
    const s = reduce([
      makeEvent('reading_position', f('a', '2026-12-08T10:00:00.000Z'), { itemId: 'r', fraction: 0.5, page: 4 }),
      makeEvent('item_completed', f('b', '2026-12-08T10:05:00.000Z'), { itemId: 'r' }),
    ]).courses.c1!;
    expect(s.completed.r).toBe(true);
    expect(s.positions.r?.page).toBe(4);
  });

  it('rejects fractions outside 0 to 1 as invalid payloads', () => {
    const s = reduce([makeEvent('reading_position', f('a', '2026-12-08T10:00:00.000Z'), { itemId: 'r', fraction: 1.5 } as never)]);
    expect(s.skipped).toBe(1);
  });
});

const plan = `COURSE: T
DESCRIPTION: d
LEVEL: Beginner
WEIGHTS: homework 40, tests 40, final 20
MODULE 1: One
GOAL: g
ITEM: r1
TITLE: Reading one
TYPE: reading
MINUTES: 30
FILE: r1
ITEM: t1
TITLE: Test one
TYPE: test
MINUTES: 30
FILE: t1
MODULE 2: Two
GOAL: g
ITEM: r2
TITLE: Reading two
TYPE: reading
MINUTES: 30
FILE: r2
ITEM: r3
TITLE: Reading three (missing file)
TYPE: reading
MINUTES: 30
FILE: r3
`;
const course = buildCourse('c1', [
  { name: 'course-plan.txt', text: plan },
  { name: 'r1.txt', text: 'HEADING: A\nSome text.' },
  { name: 'r2.txt', text: 'HEADING: B\nMore text.' },
  { name: 't1.txt', text: 'TEST: t\nQUESTION 1: q\nTYPE: truefalse\nPOINTS: 1\nANSWER: true\nEXPLANATION: e' },
]);
const readingsOnly = (it: { type: string | null }) => it.type === 'reading';

describe('nextUnfinished', () => {
  it('returns the first unfinished visible item in course order', () => {
    expect(nextUnfinished(course, undefined, readingsOnly)?.id).toBe('r1');
    const s = reduce([makeEvent('item_completed', f('a', '2026-12-08T10:00:00.000Z'), { itemId: 'r1' })]).courses.c1;
    expect(nextUnfinished(course, s, readingsOnly)?.id).toBe('r2');
    expect(nextUnfinished(course, s)?.id).toBe('t1');
  });

  it('counts a reopened item as unfinished and returns null when all are done', () => {
    const s = reduce([
      makeEvent('item_completed', f('a', '2026-12-08T10:00:00.000Z'), { itemId: 'r1' }),
      makeEvent('item_completed', f('b', '2026-12-08T10:01:00.000Z'), { itemId: 'r2' }),
      makeEvent('item_completed', f('c', '2026-12-08T10:02:00.000Z'), { itemId: 'r3' }),
    ]).courses.c1;
    expect(nextUnfinished(course, s, readingsOnly)).toBeNull();
    const reopened = reduce([
      makeEvent('item_completed', f('a', '2026-12-08T10:00:00.000Z'), { itemId: 'r1' }),
      makeEvent('item_reopened', f('b', '2026-12-08T10:01:00.000Z'), { itemId: 'r1' }),
    ]).courses.c1;
    expect(nextUnfinished(course, reopened, readingsOnly)?.id).toBe('r1');
  });
});

describe('courseProgress', () => {
  it('counts done and total visible items, including items with missing files', () => {
    const s = reduce([makeEvent('item_completed', f('a', '2026-12-08T10:00:00.000Z'), { itemId: 'r2' })]).courses.c1;
    expect(courseProgress(course, s, readingsOnly)).toEqual({ done: 1, total: 3 });
    expect(courseProgress(course, undefined)).toEqual({ done: 0, total: 4 });
  });

  it('ignores completions of items no longer in the plan', () => {
    const s = reduce([makeEvent('item_completed', f('a', '2026-12-08T10:00:00.000Z'), { itemId: 'gone' })]).courses.c1;
    expect(courseProgress(course, s)).toEqual({ done: 0, total: 4 });
  });
});
