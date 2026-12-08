import { questionHash, type AnswerValue, type Question } from '@lyceum/core';
import type { Draft, LyceumDb } from './db';

export const draftKey = (courseId: string, itemId: string) => `${courseId}/${itemId}`;

const uuid = () => crypto.randomUUID();

/** True when the value has the shape the question's input produces. */
export function fitsQuestion(q: Question, a: AnswerValue): boolean {
  if (a === null) return true;
  switch (q.type) {
    case 'choice':
      return typeof a === 'string' && q.options.some((o) => o.letter === a);
    case 'multiple':
      return Array.isArray(a) && a.every((l) => q.options.some((o) => o.letter === l));
    case 'truefalse':
      return typeof a === 'boolean';
    default:
      return typeof a === 'string';
  }
}

export function isBlankAnswer(a: AnswerValue | undefined): boolean {
  return a === null || a === undefined || (typeof a === 'string' && a.trim() === '') || (Array.isArray(a) && a.length === 0);
}

/**
 * Answers from a saved draft that still apply to the questions as they are now. An answer is
 * dropped if its question was removed, reworded or changed type since it was written.
 */
export function reconcileDraft(draft: Pick<Draft, 'answers' | 'hashes'>, questions: readonly Question[]): { answers: Record<string, AnswerValue>; dropped: number[] } {
  const answers: Record<string, AnswerValue> = {};
  const dropped: number[] = [];
  for (const [key, value] of Object.entries(draft.answers)) {
    if (isBlankAnswer(value)) continue;
    const q = questions.find((x) => String(x.number) === key);
    if (q && draft.hashes[key] === questionHash(q.text) && fitsQuestion(q, value)) answers[key] = value;
    else dropped.push(Number(key));
  }
  return { answers, dropped: dropped.sort((a, b) => a - b) };
}

export function loadDraft(db: LyceumDb, courseId: string, itemId: string): Promise<Draft | undefined> {
  return db.drafts.get(draftKey(courseId, itemId));
}

export async function startDraft(db: LyceumDb, courseId: string, itemId: string, now: Date): Promise<Draft> {
  const existing = await loadDraft(db, courseId, itemId);
  if (existing) return existing;
  const draft: Draft = {
    key: draftKey(courseId, itemId),
    courseId,
    itemId,
    attemptId: uuid(),
    startedAt: now.toISOString(),
    updatedAt: now.toISOString(),
    answers: {},
    hashes: {},
  };
  await db.drafts.put(draft);
  return draft;
}

/** Write every answer through to the device, with the hash of the question it answers. */
export async function saveAnswers(db: LyceumDb, draft: Draft, answers: Record<string, AnswerValue>, questions: readonly Question[], now: Date): Promise<Draft> {
  const hashes: Record<string, string> = {};
  for (const q of questions) if (String(q.number) in answers) hashes[String(q.number)] = questionHash(q.text);
  const next: Draft = { ...draft, answers, hashes, updatedAt: now.toISOString() };
  await db.drafts.put(next);
  return next;
}

export function discardDraft(db: LyceumDb, courseId: string, itemId: string): Promise<void> {
  return db.drafts.delete(draftKey(courseId, itemId));
}
