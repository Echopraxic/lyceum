import { describe, expect, it } from 'vitest';
import type { EventEnvelope } from './events';
import { applyCorrection, defaultTolerance, normalizeShort, scoreAttempt, scoreQuestion } from './grading';
import type { QuestionSnapshot } from './events';
import { reduce } from './reducer';
import { questionHash } from './text';

const base = { text: 'Q', points: 2, explanation: '' };
const choice: QuestionSnapshot = { ...base, number: 1, type: 'choice', options: [{ letter: 'A', text: 'a' }, { letter: 'B', text: 'b' }, { letter: 'C', text: 'c' }], answer: 'B' };
const multiple: QuestionSnapshot = {
  ...base,
  number: 2,
  points: 3,
  type: 'multiple',
  options: ['A', 'B', 'C', 'D'].map((letter) => ({ letter, text: letter })),
  answer: ['A', 'C', 'D'],
};
const tf: QuestionSnapshot = { ...base, number: 3, type: 'truefalse', answer: false };
const num: QuestionSnapshot = { ...base, number: 4, type: 'number', answer: 0.154, tolerance: 0.002 };
const short: QuestionSnapshot = { ...base, number: 5, type: 'short', accept: ["Bayes' rule", "Bayes' theorem"] };
const written: QuestionSnapshot = { ...base, number: 6, points: 10, type: 'written', modelAnswer: 'm', rubric: 'r' };

describe('choice and true/false', () => {
  it('is all or nothing', () => {
    expect(scoreQuestion(choice, 'B')).toMatchObject({ earned: 2, possible: 2, status: 'correct' });
    expect(scoreQuestion(choice, 'b')).toMatchObject({ earned: 2, status: 'correct' });
    expect(scoreQuestion(choice, 'A')).toMatchObject({ earned: 0, status: 'wrong' });
    expect(scoreQuestion(choice, null)).toMatchObject({ earned: 0, status: 'blank' });
    expect(scoreQuestion(choice, '')).toMatchObject({ earned: 0, status: 'blank' });
    expect(scoreQuestion(choice, ['B'])).toMatchObject({ earned: 0, status: 'wrong' });
    expect(scoreQuestion(tf, false)).toMatchObject({ earned: 2, status: 'correct' });
    expect(scoreQuestion(tf, true)).toMatchObject({ earned: 0, status: 'wrong' });
    expect(scoreQuestion(tf, null)).toMatchObject({ earned: 0, status: 'blank' });
  });
});

describe('multiple', () => {
  it('scores points x max(0, right - wrong) / number correct', () => {
    expect(scoreQuestion(multiple, ['A', 'C', 'D'])).toMatchObject({ earned: 3, status: 'correct' });
    expect(scoreQuestion(multiple, ['A', 'C'])).toMatchObject({ earned: 2, status: 'partial' });
    expect(scoreQuestion(multiple, ['A', 'B', 'C'])).toMatchObject({ earned: 1, status: 'partial' });
    expect(scoreQuestion(multiple, ['A', 'B'])).toMatchObject({ earned: 0, status: 'wrong' });
    expect(scoreQuestion(multiple, ['B'])).toMatchObject({ earned: 0, status: 'wrong' });
    expect(scoreQuestion(multiple, ['A', 'B', 'C', 'D'])).toMatchObject({ earned: 2, status: 'partial' });
  });
  it('treats blanks, repeats and letters that are not options safely', () => {
    expect(scoreQuestion(multiple, [])).toMatchObject({ earned: 0, status: 'blank' });
    expect(scoreQuestion(multiple, null)).toMatchObject({ earned: 0, status: 'blank' });
    expect(scoreQuestion(multiple, ['A', 'A', 'a'])).toMatchObject({ earned: 1, status: 'partial' });
    expect(scoreQuestion(multiple, ['A', 'Z'])).toMatchObject({ earned: 0, status: 'wrong' });
    expect(scoreQuestion(multiple, 'A')).toMatchObject({ earned: 0, status: 'wrong' });
    const r = scoreQuestion(multiple, ['A', 'C']);
    expect(Number.isFinite(r.earned)).toBe(true);
  });
});

describe('number', () => {
  it('uses the tolerance, inclusive, despite floating point', () => {
    expect(scoreQuestion(num, '0.154')).toMatchObject({ status: 'correct' });
    expect(scoreQuestion(num, '0.156')).toMatchObject({ status: 'correct' });
    expect(scoreQuestion(num, '0.152')).toMatchObject({ status: 'correct' });
    expect(scoreQuestion(num, '0.1561')).toMatchObject({ status: 'wrong' });
  });
  it('accepts commas, fractions and scientific notation', () => {
    const big: QuestionSnapshot = { ...base, number: 1, type: 'number', answer: 1234.5, tolerance: null };
    expect(scoreQuestion(big, '1,234.5')).toMatchObject({ status: 'correct' });
    const half: QuestionSnapshot = { ...base, number: 1, type: 'number', answer: 0.5, tolerance: null };
    expect(scoreQuestion(half, '1/2')).toMatchObject({ status: 'correct' });
    expect(scoreQuestion(half, '5e-1')).toMatchObject({ status: 'correct' });
    expect(scoreQuestion(half, '5 × 10^-1')).toMatchObject({ status: 'correct' });
  });
  it('defaults to 1% of the answer, or 0.01 for zero, and handles negative answers', () => {
    expect(defaultTolerance(200)).toBeCloseTo(2);
    expect(defaultTolerance(-200)).toBeCloseTo(2);
    expect(defaultTolerance(0)).toBe(0.01);
    const neg: QuestionSnapshot = { ...base, number: 1, type: 'number', answer: -200, tolerance: null };
    expect(scoreQuestion(neg, '-198')).toMatchObject({ status: 'correct' });
    expect(scoreQuestion(neg, '-197.9')).toMatchObject({ status: 'wrong' });
    expect(scoreQuestion(neg, '198')).toMatchObject({ status: 'wrong' });
    const zero: QuestionSnapshot = { ...base, number: 1, type: 'number', answer: 0, tolerance: null };
    expect(scoreQuestion(zero, '0.01')).toMatchObject({ status: 'correct' });
    expect(scoreQuestion(zero, '-0.011')).toMatchObject({ status: 'wrong' });
  });
  it('explains an answer it cannot read', () => {
    const r = scoreQuestion(num, 'about a sixth');
    expect(r).toMatchObject({ earned: 0, status: 'wrong' });
    expect(r.note).toMatch(/not a number/);
    expect(scoreQuestion(num, '   ')).toMatchObject({ status: 'blank' });
  });
});

describe('short', () => {
  it('ignores case, outer spaces, final punctuation and curly quotes', () => {
    expect(scoreQuestion(short, "bayes' rule")).toMatchObject({ status: 'correct' });
    expect(scoreQuestion(short, '  Bayes’ Theorem. ')).toMatchObject({ status: 'correct' });
    expect(scoreQuestion(short, "Bayes'  rule!")).toMatchObject({ status: 'correct' });
    expect(scoreQuestion(short, 'Bayes rule')).toMatchObject({ status: 'wrong' });
    expect(scoreQuestion(short, '')).toMatchObject({ status: 'blank' });
  });
  it('keeps punctuation inside the answer', () => {
    expect(normalizeShort('  P(A|B).  ')).toBe('p(a|b)');
    expect(normalizeShort('U.S.A.')).toBe('u.s.a');
  });
});

describe('written', () => {
  it('waits for a grade, clamps scores, and scores a blank as 0', () => {
    expect(scoreQuestion(written, 'An answer')).toMatchObject({ earned: 0, possible: 10, status: 'pending' });
    expect(scoreQuestion(written, 'An answer', { score: 7, feedback: 'ok', source: 'llm', at: 'x' })).toMatchObject({ earned: 7, status: 'partial' });
    expect(scoreQuestion(written, 'An answer', { score: 12, feedback: '', source: 'manual', at: 'x' })).toMatchObject({ earned: 10, status: 'correct' });
    expect(scoreQuestion(written, 'An answer', { score: 0, feedback: '', source: 'manual', at: 'x' })).toMatchObject({ earned: 0, status: 'wrong' });
    expect(scoreQuestion(written, '  ')).toMatchObject({ earned: 0, status: 'blank' });
    expect(scoreQuestion(written, null)).toMatchObject({ earned: 0, status: 'blank' });
  });
});

describe('applyCorrection', () => {
  it('voids any question', () => {
    expect(applyCorrection(written, { action: 'void' })).toEqual({ kind: 'void' });
  });
  it('replaces answers using the file syntax', () => {
    expect(applyCorrection(choice, { action: 'answer', answer: 'C' })).toEqual({ kind: 'answer', question: { ...choice, answer: 'C' } });
    expect(applyCorrection(multiple, { action: 'answer', answer: 'A and B' })).toEqual({ kind: 'answer', question: { ...multiple, answer: ['A', 'B'] } });
    expect(applyCorrection(tf, { action: 'answer', answer: 'true' })).toEqual({ kind: 'answer', question: { ...tf, answer: true } });
    expect(applyCorrection(num, { action: 'answer', answer: '0.16' })).toEqual({ kind: 'answer', question: { ...num, answer: 0.16 } });
    expect(applyCorrection(num, { action: 'answer', answer: '0.16', tolerance: '0.01' })).toEqual({ kind: 'answer', question: { ...num, answer: 0.16, tolerance: 0.01 } });
    expect(applyCorrection(short, { action: 'answer', answer: 'Bayes | Bayes rule' })).toEqual({ kind: 'answer', question: { ...short, accept: ['Bayes', 'Bayes rule'] } });
  });
  it('ignores corrections that do not fit the question', () => {
    expect(applyCorrection(choice, { action: 'answer', answer: 'Z' })).toEqual({ kind: 'invalid' });
    expect(applyCorrection(multiple, { action: 'answer', answer: 'A, Q' })).toEqual({ kind: 'invalid' });
    expect(applyCorrection(tf, { action: 'answer', answer: 'maybe' })).toEqual({ kind: 'invalid' });
    expect(applyCorrection(num, { action: 'answer', answer: 'lots' })).toEqual({ kind: 'invalid' });
    expect(applyCorrection(written, { action: 'answer', answer: 'x' })).toEqual({ kind: 'invalid' });
  });
});

// ---------- Whole attempts, via events ----------

let n = 0;
function ev(type: string, payload: unknown, at: string): EventEnvelope {
  n++;
  return { id: `e${String(n).padStart(4, '0')}`, deviceId: 'd1', courseId: 'c', at, type, payload } as EventEnvelope;
}
const submit = (attemptId: string, answers: Record<string, unknown>, at: string, questions: QuestionSnapshot[] = [choice, num, written], itemId = 'm1-test') =>
  ev('attempt_submitted', { attemptId, itemId, itemType: 'test', answers, questions }, at);

describe('scoreAttempt', () => {
  it('totals points and waits for written grades', () => {
    const s = reduce([submit('a1', { '1': 'B', '4': '0.2', '6': 'essay' }, '2026-01-01T10:00:00Z')]);
    const cs = s.courses.c!;
    const r = scoreAttempt(cs.attempts[0]!, cs);
    expect(r).toMatchObject({ earned: 2, possible: 14, pending: true });
    expect(r.questions.map((q) => q.status)).toEqual(['correct', 'wrong', 'pending']);
  });

  it('applies written grades', () => {
    const s = reduce([
      submit('a1', { '1': 'B', '4': '0.154', '6': 'essay' }, '2026-01-01T10:00:00Z'),
      ev('written_graded', { attemptId: 'a1', question: 6, score: 6, feedback: 'f', source: 'llm' }, '2026-01-01T11:00:00Z'),
    ]);
    const cs = s.courses.c!;
    expect(scoreAttempt(cs.attempts[0]!, cs)).toMatchObject({ earned: 10, possible: 14, pending: false });
  });

  it('a correction changes past attempts, matched by question text', () => {
    const events = [
      submit('a1', { '1': 'A', '4': '0.154', '6': '' }, '2026-01-01T10:00:00Z'),
      ev('question_corrected', { itemId: 'm1-test', question: 1, hash: questionHash('Q'), correction: { action: 'answer', answer: 'A' } }, '2026-01-02T10:00:00Z'),
    ];
    const cs = reduce(events).courses.c!;
    const r = scoreAttempt(cs.attempts[0]!, cs);
    expect(r.questions[0]).toMatchObject({ status: 'correct', corrected: true });
    expect(r).toMatchObject({ earned: 4, possible: 14, pending: false });
  });

  it('a void removes the question from both sides of the grade', () => {
    const cs = reduce([
      submit('a1', { '1': 'A', '4': '0.154', '6': 'essay' }, '2026-01-01T10:00:00Z'),
      ev('question_corrected', { itemId: 'm1-test', question: 6, hash: questionHash('Q'), correction: { action: 'void' } }, '2026-01-02T10:00:00Z'),
    ]).courses.c!;
    const r = scoreAttempt(cs.attempts[0]!, cs);
    expect(r.questions[2]).toMatchObject({ status: 'voided', earned: 0, possible: 0 });
    expect(r).toMatchObject({ earned: 2, possible: 4, pending: false });
  });

  it('a correction for different question text does not apply', () => {
    const cs = reduce([
      submit('a1', { '1': 'A' }, '2026-01-01T10:00:00Z'),
      ev('question_corrected', { itemId: 'm1-test', question: 1, hash: questionHash('Another question'), correction: { action: 'answer', answer: 'A' } }, '2026-01-02T10:00:00Z'),
    ]).courses.c!;
    expect(scoreAttempt(cs.attempts[0]!, cs).questions[0]).toMatchObject({ status: 'wrong', corrected: false });
  });

  it('an unusable correction (e.g. from a newer device) is ignored, not a crash', () => {
    const cs = reduce([
      submit('a1', { '1': 'B' }, '2026-01-01T10:00:00Z'),
      ev('question_corrected', { itemId: 'm1-test', question: 1, hash: questionHash('Q'), correction: { action: 'answer', answer: 'Q' } }, '2026-01-02T10:00:00Z'),
    ]).courses.c!;
    expect(scoreAttempt(cs.attempts[0]!, cs).questions[0]).toMatchObject({ status: 'correct', corrected: false });
  });

  it('all questions voided gives an ungraded attempt, not 0/0', () => {
    const cs = reduce([
      submit('a1', { '1': 'B' }, '2026-01-01T10:00:00Z', [choice]),
      ev('question_corrected', { itemId: 'm1-test', question: 1, hash: questionHash('Q'), correction: { action: 'void' } }, '2026-01-02T10:00:00Z'),
    ]).courses.c!;
    expect(scoreAttempt(cs.attempts[0]!, cs)).toMatchObject({ earned: 0, possible: 0, percent: null });
  });
});
