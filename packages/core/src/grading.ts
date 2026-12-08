import { parseAccept, parseLetter, parseLetters, parseTrueFalse } from './assessment';
import type { AnswerValue, Payload, QuestionSnapshot } from './events';
import { parseNumber } from './number';
import { correctionKey, type Attempt, type CourseState, type WrittenGrade } from './reducer';
import { collapseWhitespace, foldTypography, questionHash } from './text';

export type CorrectionValue = Payload<'question_corrected'>['correction'];

export type QuestionStatus = 'correct' | 'partial' | 'wrong' | 'blank' | 'pending' | 'voided';

export interface QuestionResult {
  earned: number;
  possible: number;
  status: QuestionStatus;
  /** Why an answer could not be marked, e.g. a number that could not be read. */
  note?: string;
}

/** Default number tolerance: 1% of the answer, or 0.01 when the answer is 0 (guide section 3). */
export function defaultTolerance(answer: number): number {
  return answer === 0 ? 0.01 : Math.abs(answer) * 0.01;
}

/** Short answers match ignoring case, outer spaces, final punctuation and typography. */
export function normalizeShort(s: string): string {
  return collapseWhitespace(foldTypography(s.normalize('NFC')))
    .toLowerCase()
    .replace(/[.!?,;:]+$/, '')
    .trim();
}

const isBlank = (a: AnswerValue | undefined): boolean =>
  a === null || a === undefined || (typeof a === 'string' && a.trim() === '') || (Array.isArray(a) && a.length === 0);

const all = (q: QuestionSnapshot, earned: boolean): QuestionResult => ({
  earned: earned ? q.points : 0,
  possible: q.points,
  status: earned ? 'correct' : 'wrong',
});

/** Score one answer against one question. A written question needs its grade, if any. */
export function scoreQuestion(q: QuestionSnapshot, answer: AnswerValue | undefined, grade?: WrittenGrade): QuestionResult {
  if (isBlank(answer)) return { earned: 0, possible: q.points, status: 'blank' };
  switch (q.type) {
    case 'choice':
      return all(q, typeof answer === 'string' && answer.trim().toUpperCase() === q.answer.toUpperCase());
    case 'truefalse':
      return all(q, typeof answer === 'boolean' && answer === q.answer);
    case 'multiple': {
      if (!Array.isArray(answer)) return all(q, false);
      const correct = new Set(q.answer.map((l) => l.toUpperCase()));
      const picks = new Set(answer.map((l) => l.trim().toUpperCase()));
      if (correct.size === 0) return all(q, false);
      let right = 0;
      let wrong = 0;
      for (const p of picks) {
        if (correct.has(p)) right++;
        else wrong++;
      }
      const earned = (q.points * Math.max(0, right - wrong)) / correct.size;
      const status: QuestionStatus = earned >= q.points ? 'correct' : earned > 0 ? 'partial' : 'wrong';
      return { earned, possible: q.points, status };
    }
    case 'number': {
      if (typeof answer !== 'string') return all(q, false);
      const n = parseNumber(answer);
      if (!n.ok) return { earned: 0, possible: q.points, status: 'wrong', note: `Your answer couldn't be read as a number: ${n.message}.` };
      const tol = q.tolerance ?? defaultTolerance(q.answer);
      // A little slack for binary floating point: 0.156 vs 0.154 ± 0.002 must count.
      const slack = 1e-9 * Math.max(1, Math.abs(q.answer));
      return all(q, Math.abs(n.value - q.answer) <= tol + slack);
    }
    case 'short': {
      if (typeof answer !== 'string') return all(q, false);
      const a = normalizeShort(answer);
      return all(q, q.accept.some((acc) => normalizeShort(acc) === a));
    }
    case 'written': {
      if (!grade) return { earned: 0, possible: q.points, status: 'pending' };
      const earned = Math.min(q.points, Math.max(0, grade.score));
      return { earned, possible: q.points, status: earned >= q.points ? 'correct' : earned > 0 ? 'partial' : 'wrong' };
    }
  }
}

export type AppliedCorrection = { kind: 'void' } | { kind: 'answer'; question: QuestionSnapshot } | { kind: 'invalid' };

/** Apply a recorded correction to a question snapshot. Corrections that don't fit are ignored. */
export function applyCorrection(q: QuestionSnapshot, c: CorrectionValue): AppliedCorrection {
  if (c.action === 'void') return { kind: 'void' };
  const raw = c.answer;
  switch (q.type) {
    case 'choice': {
      const l = parseLetter(raw);
      return l && q.options.some((o) => o.letter === l) ? { kind: 'answer', question: { ...q, answer: l } } : { kind: 'invalid' };
    }
    case 'multiple': {
      const ls = parseLetters(raw);
      return ls && ls.every((l) => q.options.some((o) => o.letter === l)) ? { kind: 'answer', question: { ...q, answer: ls } } : { kind: 'invalid' };
    }
    case 'truefalse': {
      const b = parseTrueFalse(raw);
      return b === null ? { kind: 'invalid' } : { kind: 'answer', question: { ...q, answer: b } };
    }
    case 'number': {
      const n = parseNumber(raw);
      if (!n.ok) return { kind: 'invalid' };
      let tolerance = q.tolerance;
      if (c.tolerance !== undefined) {
        const t = parseNumber(c.tolerance);
        if (!t.ok || t.value < 0) return { kind: 'invalid' };
        tolerance = t.value;
      }
      return { kind: 'answer', question: { ...q, answer: n.value, tolerance } };
    }
    case 'short': {
      const accept = parseAccept(raw);
      return accept.length ? { kind: 'answer', question: { ...q, accept } } : { kind: 'invalid' };
    }
    case 'written':
      return { kind: 'invalid' };
  }
}

export interface ScoredQuestion extends QuestionResult {
  number: number;
  /** The question as graded: the snapshot, with any correction applied. */
  question: QuestionSnapshot;
  /** The snapshot as the learner saw it. */
  original: QuestionSnapshot;
  answer: AnswerValue;
  corrected: boolean;
  grade: WrittenGrade | null;
}

export interface AttemptScore {
  earned: number;
  possible: number;
  /** Some written answer is waiting for a grade. */
  pending: boolean;
  /** 0 to 100, or null when nothing counts (every question removed). */
  percent: number | null;
  questions: ScoredQuestion[];
}

/** Score an attempt from its own snapshot, applying corrections and written grades. */
export function scoreAttempt(attempt: Attempt, cs: CourseState | undefined): AttemptScore {
  const grades = cs?.writtenGrades[attempt.attemptId] ?? {};
  const questions = attempt.questions.map((original): ScoredQuestion => {
    const answer = attempt.answers[String(original.number)] ?? null;
    const grade = grades[String(original.number)] ?? null;
    const rec = cs?.corrections[correctionKey(attempt.itemId, original.number, questionHash(original.text))];
    const applied = rec ? applyCorrection(original, rec.correction) : null;
    if (applied?.kind === 'void') {
      return { number: original.number, question: original, original, answer, corrected: true, grade, earned: 0, possible: 0, status: 'voided' };
    }
    const question = applied?.kind === 'answer' ? applied.question : original;
    return { number: original.number, question, original, answer, corrected: applied?.kind === 'answer', grade, ...scoreQuestion(question, answer, grade ?? undefined) };
  });
  const earned = questions.reduce((s, q) => s + q.earned, 0);
  const possible = questions.reduce((s, q) => s + q.possible, 0);
  return {
    earned,
    possible,
    pending: questions.some((q) => q.status === 'pending'),
    percent: possible > 0 ? (earned / possible) * 100 : null,
    questions,
  };
}
