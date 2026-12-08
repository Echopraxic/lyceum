import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { questionHash, type Question } from '@lyceum/core';
import { openDb } from './db';
import { discardDraft, loadDraft, reconcileDraft, saveAnswers, startDraft } from './drafts';

const qs: Question[] = [
  { number: 1, text: 'Pick one', points: 1, explanation: '', type: 'choice', options: [{ letter: 'A', text: 'a' }, { letter: 'B', text: 'b' }], answer: 'A' },
  { number: 2, text: 'How many?', points: 1, explanation: '', type: 'number', answer: 3, tolerance: null },
  { number: 3, text: 'Explain.', points: 5, explanation: '', type: 'written', modelAnswer: '', rubric: '' },
];

describe('reconcileDraft', () => {
  const hashes = Object.fromEntries(qs.map((q) => [String(q.number), questionHash(q.text)]));

  it('keeps answers to unchanged questions', () => {
    const r = reconcileDraft({ answers: { '1': 'B', '2': '3', '3': 'essay' }, hashes }, qs);
    expect(r).toEqual({ answers: { '1': 'B', '2': '3', '3': 'essay' }, dropped: [] });
  });

  it('drops answers whose question was reworded, removed or changed type', () => {
    const edited: Question[] = [
      { ...qs[0]!, text: 'Pick one, now reworded' },
      { number: 2, text: 'How many?', points: 1, explanation: '', type: 'truefalse', answer: true },
    ];
    const r = reconcileDraft({ answers: { '1': 'B', '2': '3', '3': 'essay' }, hashes }, edited);
    expect(r).toEqual({ answers: {}, dropped: [1, 2, 3] });
  });

  it('drops a choice whose option letter no longer exists', () => {
    const fewer: Question[] = [{ ...(qs[0] as Extract<Question, { type: 'choice' }>), options: [{ letter: 'A', text: 'a' }] }];
    expect(reconcileDraft({ answers: { '1': 'B' }, hashes }, fewer).dropped).toEqual([1]);
  });
});

describe('draft storage', () => {
  it('survives reopening the database, and keeps one attempt ID', async () => {
    const indexedDB = new IDBFactory();
    const db = openDb('t', { indexedDB, IDBKeyRange });
    const d = await startDraft(db, 'c', 'm1-test', new Date('2026-01-01T10:00:00Z'));
    await saveAnswers(db, d, { '1': 'B', '3': 'half an essay' }, qs, new Date('2026-01-01T10:05:00Z'));
    db.close();

    const db2 = openDb('t', { indexedDB, IDBKeyRange });
    const again = await startDraft(db2, 'c', 'm1-test', new Date('2026-01-01T11:00:00Z'));
    expect(again.attemptId).toBe(d.attemptId);
    expect(again.answers).toEqual({ '1': 'B', '3': 'half an essay' });
    expect(again.hashes['3']).toBe(questionHash('Explain.'));

    await discardDraft(db2, 'c', 'm1-test');
    expect(await loadDraft(db2, 'c', 'm1-test')).toBeUndefined();
  });
});
