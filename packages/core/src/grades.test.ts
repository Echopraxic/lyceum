import { describe, expect, it } from 'vitest';
import type { EventEnvelope } from './events';
import { courseGrade, formatGrade, itemGrade, letterGrade, shownCategories, type GradedItem } from './grades';
import type { QuestionSnapshot } from './events';
import { reduce } from './reducer';
import { questionHash } from './text';

const q1: QuestionSnapshot = { number: 1, text: 'One', points: 4, explanation: '', type: 'choice', options: [{ letter: 'A', text: 'a' }, { letter: 'B', text: 'b' }], answer: 'A' };
const q2: QuestionSnapshot = { number: 2, text: 'Two', points: 6, explanation: '', type: 'written', modelAnswer: '', rubric: '' };

let n = 0;
function ev(type: string, payload: unknown, at: string): EventEnvelope {
  n++;
  return { id: `e${String(n).padStart(4, '0')}`, deviceId: 'd', courseId: 'c', at, type, payload } as EventEnvelope;
}
const day = (d: number) => `2026-01-${String(d).padStart(2, '0')}T10:00:00Z`;
function attempt(id: string, itemId: string, itemType: 'homework' | 'test' | 'final' | 'project', answers: Record<string, unknown>, d: number, questions = [q1]) {
  return ev('attempt_submitted', { attemptId: id, itemId, itemType, answers, questions }, day(d));
}
const grade = (attemptId: string, question: number, score: number, d: number) =>
  ev('written_graded', { attemptId, question, score, feedback: '', source: 'manual' }, day(d));

describe('letters', () => {
  it('uses A 90, B 80, C 70, D 60 on the rounded percent', () => {
    expect(letterGrade(95)).toBe('A');
    expect(letterGrade(89.6)).toBe('A');
    expect(letterGrade(89.4)).toBe('B');
    expect(letterGrade(80)).toBe('B');
    expect(letterGrade(70)).toBe('C');
    expect(letterGrade(60)).toBe('D');
    expect(letterGrade(59.4)).toBe('F');
    expect(letterGrade(0)).toBe('F');
    expect(formatGrade(86.7)).toBe('87% · B');
  });
});

describe('itemGrade', () => {
  it('has no grade before any attempt', () => {
    expect(itemGrade(reduce([]).courses.c, 'm1-test')).toMatchObject({ state: 'none', counting: null, attempts: [] });
  });

  it('tests count the first attempt; later ones are practice', () => {
    const cs = reduce([attempt('a1', 't', 'test', { '1': 'B' }, 1), attempt('a2', 't', 'test', { '1': 'A' }, 2)]).courses.c;
    const g = itemGrade(cs, 't');
    expect(g.state).toBe('graded');
    expect(g.counting?.attempt.attemptId).toBe('a1');
    expect(g.counting?.score.percent).toBe(0);
    expect(g.attempts.map((a) => [a.attempt.attemptId, a.counting, a.practice])).toEqual([
      ['a1', true, false],
      ['a2', false, true],
    ]);
  });

  it('first attempt is by time, whatever order the events arrived in', () => {
    const later = attempt('a2', 't', 'test', { '1': 'A' }, 2);
    const first = attempt('a1', 't', 'test', { '1': 'B' }, 1);
    expect(itemGrade(reduce([later, first]).courses.c, 't').counting?.attempt.attemptId).toBe('a1');
  });

  it('a test waiting for written grading waits, even if a practice retake is graded', () => {
    const cs = reduce([
      attempt('a1', 't', 'final', { '1': 'A', '2': 'essay' }, 1, [q1, q2]),
      attempt('a2', 't', 'final', { '1': 'A', '2': '' }, 2, [q1, q2]),
    ]).courses.c;
    const g = itemGrade(cs, 't');
    expect(g.state).toBe('pending');
    expect(g.counting).toBeNull();
  });

  it('homework counts the best fully graded attempt', () => {
    const cs = reduce([
      attempt('h1', 'hw', 'homework', { '1': 'B', '2': 'x' }, 1, [q1, q2]),
      grade('h1', 2, 6, 1),
      attempt('h2', 'hw', 'homework', { '1': 'A', '2': 'y' }, 2, [q1, q2]),
      grade('h2', 2, 3, 2),
      attempt('h3', 'hw', 'homework', { '1': 'A', '2': 'z' }, 3, [q1, q2]),
    ]).courses.c;
    const g = itemGrade(cs, 'hw');
    expect(g.state).toBe('graded');
    expect(g.counting?.attempt.attemptId).toBe('h2');
    expect(g.counting?.score.percent).toBe(70);
    expect(g.attempts.every((a) => !a.practice)).toBe(true);
  });

  it('homework with only ungraded attempts is pending', () => {
    const cs = reduce([attempt('h1', 'hw', 'homework', { '1': 'A', '2': 'x' }, 1, [q1, q2])]).courses.c;
    expect(itemGrade(cs, 'hw').state).toBe('pending');
  });

  it('an attempt with every question removed leaves the item ungraded', () => {
    const cs = reduce([
      attempt('a1', 't', 'test', { '1': 'A' }, 1),
      ev('question_corrected', { itemId: 't', question: 1, hash: questionHash('One'), correction: { action: 'void' } }, day(2)),
    ]).courses.c;
    expect(itemGrade(cs, 't').state).toBe('ungraded');
  });
});

describe('courseGrade', () => {
  const items: GradedItem[] = [
    { id: 'hw1', type: 'homework' },
    { id: 'hw2', type: 'homework' },
    { id: 't1', type: 'test' },
    { id: 'fin', type: 'final' },
    { id: 'r1', type: 'reading' },
  ];
  const weights = { homework: 40, tests: 40, final: 20 };
  const big: QuestionSnapshot = { ...q1, number: 1, points: 16 };

  it('is null with nothing graded', () => {
    expect(courseGrade(items, reduce([]).courses.c, weights).percent).toBeNull();
  });

  it('pools points within a category and rescales over graded categories', () => {
    const cs = reduce([
      attempt('a', 'hw1', 'homework', { '1': 'A' }, 1), // 4/4
      attempt('b', 'hw2', 'homework', { '1': 'B' }, 1, [big]), // 0/16
      attempt('c', 't1', 'test', { '1': 'A' }, 1), // 4/4
    ]).courses.c;
    const g = courseGrade(items, cs, weights);
    expect(g.categories.homework.percent).toBe(20); // 4 / 20, pooled by points
    expect(g.categories.tests.percent).toBe(100);
    expect(g.categories.final.percent).toBeNull();
    // (40*20 + 40*100) / 80
    expect(g.percent).toBe(60);
  });

  it('leaves out pending items and counts them', () => {
    const cs = reduce([
      attempt('c', 't1', 'test', { '1': 'A' }, 1),
      attempt('f', 'fin', 'final', { '1': 'A', '2': 'essay' }, 2, [q1, q2]),
    ]).courses.c;
    const g = courseGrade(items, cs, weights);
    expect(g.percent).toBe(100);
    expect(g.pending).toBe(1);
  });

  it('a correction changes the course grade', () => {
    const before = [attempt('c', 't1', 'test', { '1': 'B' }, 1)];
    expect(courseGrade(items, reduce(before).courses.c, weights).percent).toBe(0);
    const after = [...before, ev('question_corrected', { itemId: 't1', question: 1, hash: questionHash('One'), correction: { action: 'answer', answer: 'B' } }, day(3))];
    expect(courseGrade(items, reduce(after).courses.c, weights).percent).toBe(100);
  });

  it('pools all categories when every weight is zero', () => {
    const cs = reduce([attempt('a', 'hw1', 'homework', { '1': 'A' }, 1), attempt('c', 't1', 'test', { '1': 'B' }, 1, [big])]).courses.c;
    expect(courseGrade(items, cs, { homework: 0, tests: 0, final: 0 }).percent).toBe(20);
  });

  it('ignores attempts for items no longer in the plan', () => {
    const cs = reduce([attempt('x', 'gone', 'test', { '1': 'B' }, 1)]).courses.c;
    expect(courseGrade(items, cs, weights).percent).toBeNull();
  });
});

describe('projects', () => {
  const items: GradedItem[] = [
    { id: 'hw1', type: 'homework' },
    { id: 'p1', type: 'project' },
    { id: 't1', type: 'test' },
  ];
  const big: QuestionSnapshot = { ...q1, number: 1, points: 16 };

  it('counts the best attempt, like homework', () => {
    const cs = reduce([attempt('a', 'p1', 'project', { '1': 'B' }, 1), attempt('b', 'p1', 'project', { '1': 'A' }, 2)]).courses.c;
    const g = itemGrade(cs, 'p1');
    expect(g.counting?.attempt.attemptId).toBe('b');
    expect(g.attempts.some((a) => a.practice)).toBe(false);
  });

  it('is its own category when WEIGHTS gives a projects weight', () => {
    const cs = reduce([
      attempt('a', 'hw1', 'homework', { '1': 'A' }, 1), // 4/4
      attempt('b', 'p1', 'project', { '1': 'B' }, 1, [big]), // 0/16
      attempt('c', 't1', 'test', { '1': 'A' }, 1), // 4/4
    ]).courses.c;
    const g = courseGrade(items, cs, { homework: 20, tests: 30, projects: 25, final: 25 });
    expect(g.categories.homework.percent).toBe(100);
    expect(g.categories.projects.percent).toBe(0);
    expect(g.categories.projects.weight).toBe(25);
    // (20*100 + 30*100 + 25*0) / 75
    expect(g.percent).toBeCloseTo(66.667, 2);
  });

  it('pools into homework when WEIGHTS gives no projects weight', () => {
    const cs = reduce([
      attempt('a', 'hw1', 'homework', { '1': 'A' }, 1), // 4/4
      attempt('b', 'p1', 'project', { '1': 'B' }, 1, [big]), // 0/16
    ]).courses.c;
    const g = courseGrade(items, cs, { homework: 40, tests: 40, final: 20 });
    expect(g.categories.homework.percent).toBe(20);
    expect(g.categories.projects.percent).toBeNull();
    expect(g.percent).toBe(20);
  });

  it('shows the projects row only when the course weights projects', () => {
    expect(shownCategories({ homework: 40, tests: 40, final: 20 })).toEqual(['homework', 'tests', 'final']);
    expect(shownCategories({ homework: 20, tests: 30, projects: 25, final: 25 })).toEqual(['homework', 'tests', 'projects', 'final']);
  });
});
