import { describe, expect, it } from 'vitest';
import { EventEnvelope, makeEvent, type LyceumEvent } from './events';
import { reduce } from './reducer';

/** Small seeded PRNG so failures are reproducible. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(xs: T[], rand: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

const baseline = { items: [{ itemId: 'm1-reading', due: '2026-12-09' }], finish: '2026-12-09' };
const snapshot = [{ number: 1, type: 'truefalse' as const, text: 'q', points: 1, explanation: '', answer: true }];

/** A realistic random history across two devices and two courses, with clashing timestamps. */
function randomHistory(rand: () => number, n: number): LyceumEvent[] {
  const events: LyceumEvent[] = [];
  const items = ['m1-reading', 'm1-homework', 'm1-test'];
  const courses = ['intro-bayes', 'other'];
  for (let i = 0; i < n; i++) {
    // Few distinct timestamps, so many events share the same `at`.
    const at = new Date(Date.UTC(2026, 11, 1 + Math.floor(rand() * 4), 12, 0, Math.floor(rand() * 3))).toISOString();
    const fields = { id: `e${i}-${Math.floor(rand() * 1e6)}`, deviceId: rand() < 0.5 ? 'desktop' : 'phone', courseId: courses[Math.floor(rand() * 2)]!, at };
    const item = items[Math.floor(rand() * items.length)]!;
    const r = rand();
    if (r < 0.1) events.push(makeEvent('course_started', fields, { startDate: '2026-12-01', weekdays: [5, 1, 3], minutesPerDay: 45, baseline }));
    else if (r < 0.2) events.push(makeEvent('pace_changed', fields, { weekdays: [1, 2], minutesPerDay: 30 + Math.floor(rand() * 4) * 5, ...(rand() < 0.5 ? { rebaseline: true, baseline: { ...baseline, finish: '2027-01-0' + (1 + Math.floor(rand() * 9)) } } : {}) }));
    else if (r < 0.4) events.push(makeEvent('item_completed', fields, { itemId: item }));
    else if (r < 0.5) events.push(makeEvent('item_reopened', fields, { itemId: item }));
    else if (r < 0.65) events.push(makeEvent('attempt_submitted', fields, { attemptId: `a${Math.floor(rand() * 5)}`, itemId: item, itemType: 'test', answers: { '1': rand() < 0.5 }, questions: snapshot }));
    else if (r < 0.8) events.push(makeEvent('written_graded', fields, { attemptId: `a${Math.floor(rand() * 5)}`, question: 1, score: Math.floor(rand() * 10), feedback: 'ok', source: rand() < 0.5 ? 'llm' : 'manual' }));
    else if (r < 0.9) events.push(makeEvent('question_corrected', fields, { itemId: item, question: 1, hash: 'h' + Math.floor(rand() * 2), correction: rand() < 0.5 ? { action: 'void' } : { action: 'answer', answer: 'false' } }));
    else events.push(makeEvent(rand() < 0.5 ? 'course_archived' : 'course_restored', fields, {}));
  }
  return events;
}

describe('reduce', () => {
  it('gives the same state for any arrival order, with duplicates and identical timestamps', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const rand = rng(seed);
      const history = randomHistory(rand, 40);
      // Duplicate deliveries: a repeated sync sends some events twice.
      const withDupes = [...history, ...history.filter(() => rand() < 0.3)];
      const expected = reduce(history);
      expect(reduce(shuffle(withDupes, rand)), `seed ${seed}`).toEqual(expected);
      expect(reduce(shuffle(withDupes, rand)).applied, `seed ${seed}`).toBe(history.length);
    }
  });

  it('later events win for settings and completion', () => {
    const f = (id: string, at: string) => ({ id, deviceId: 'd', courseId: 'c', at });
    const s = reduce([
      makeEvent('item_reopened', f('2', '2026-12-02T10:00:00.000Z'), { itemId: 'x' }),
      makeEvent('item_completed', f('1', '2026-12-01T10:00:00.000Z'), { itemId: 'x' }),
      makeEvent('course_archived', f('3', '2026-12-01T10:00:00.000Z'), {}),
      makeEvent('course_restored', f('4', '2026-12-03T10:00:00.000Z'), {}),
    ]);
    expect(s.courses.c!.completed).toEqual({ x: false });
    expect(s.courses.c!.archived).toBe(false);
  });

  it('breaks identical timestamps by event ID', () => {
    const at = '2026-12-01T10:00:00.000Z';
    const s = reduce([
      makeEvent('item_completed', { id: 'b', deviceId: 'd', courseId: 'c', at }, { itemId: 'x' }),
      makeEvent('item_reopened', { id: 'a', deviceId: 'd', courseId: 'c', at }, { itemId: 'x' }),
    ]);
    expect(s.courses.c!.completed.x).toBe(true);
  });

  it('submitting an attempt completes its item, and attempts never conflict', () => {
    const f = (id: string, at: string, deviceId = 'd') => ({ id, deviceId, courseId: 'c', at });
    const s = reduce([
      makeEvent('item_reopened', f('1', '2026-12-01T09:00:00.000Z'), { itemId: 't' }),
      makeEvent('attempt_submitted', f('2', '2026-12-01T10:00:00.000Z', 'phone'), { attemptId: 'p1', itemId: 't', itemType: 'test', answers: { '1': true }, questions: snapshot }),
      makeEvent('attempt_submitted', f('3', '2026-12-01T10:00:00.000Z', 'desktop'), { attemptId: 'd1', itemId: 't', itemType: 'test', answers: { '1': false }, questions: snapshot }),
    ]);
    expect(s.courses.c!.completed.t).toBe(true);
    expect(s.courses.c!.attempts.map((a) => a.attemptId)).toEqual(['p1', 'd1']);
  });

  it('rebaselines only when asked', () => {
    const f = (id: string, at: string) => ({ id, deviceId: 'd', courseId: 'c', at });
    const later = { items: [], finish: '2027-02-01' };
    const s1 = reduce([
      makeEvent('course_started', f('1', '2026-12-01T09:00:00.000Z'), { startDate: '2026-12-01', weekdays: [1, 3, 5], minutesPerDay: 45, baseline }),
      makeEvent('pace_changed', f('2', '2026-12-05T09:00:00.000Z'), { weekdays: [1, 3], minutesPerDay: 60, baseline: later }),
    ]);
    expect(s1.courses.c!.baseline).toEqual(baseline);
    expect(s1.courses.c!.pace).toEqual({ startDate: '2026-12-01', weekdays: [1, 3], minutesPerDay: 60 });
    const s2 = reduce([
      makeEvent('course_started', f('1', '2026-12-01T09:00:00.000Z'), { startDate: '2026-12-01', weekdays: [1, 3, 5], minutesPerDay: 45, baseline }),
      makeEvent('pace_changed', f('2', '2026-12-05T09:00:00.000Z'), { weekdays: [1, 3], minutesPerDay: 60, rebaseline: true, baseline: later }),
    ]);
    expect(s2.courses.c!.baseline).toEqual(later);
  });

  it('skips unknown event types and invalid payloads instead of failing', () => {
    const f = (id: string) => ({ id, deviceId: 'd', courseId: 'c', at: '2026-12-01T09:00:00.000Z' });
    const s = reduce([
      { ...f('1'), type: 'from_the_future', payload: { anything: 1 } },
      { ...f('2'), type: 'item_completed', payload: { notItemId: 'x' } },
      { ...f('3'), type: 'item_completed', payload: { itemId: 'x' } },
    ]);
    expect(s.skipped).toBe(2);
    expect(s.applied).toBe(1);
    expect(s.courses.c!.completed).toEqual({ x: true });
  });

  it('validates envelopes', () => {
    const ok = { id: '1', deviceId: 'd', courseId: 'c', at: '2026-12-01T09:00:00.000Z', type: 'anything', payload: null };
    expect(EventEnvelope.safeParse(ok).success).toBe(true);
    expect(EventEnvelope.safeParse({ ...ok, at: '2026-12-01' }).success).toBe(false);
    expect(EventEnvelope.safeParse({ ...ok, at: '2026-12-01T09:00:00+02:00' }).success).toBe(false);
    expect(EventEnvelope.safeParse({ ...ok, id: '' }).success).toBe(false);
  });
});
