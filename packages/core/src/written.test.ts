import { describe, expect, it } from 'vitest';
import type { QuestionSnapshot } from './events';
import { attemptCode, buildGradingPrompt, parseGradingReply, promptQuestions } from './written';
import type { Attempt } from './reducer';

const w = (number: number, points: number): QuestionSnapshot => ({
  number,
  text: `Explain idea ${number}.`,
  points,
  explanation: '',
  type: 'written',
  modelAnswer: `Model ${number}`,
  rubric: `${points} points: says it.`,
});
const choice: QuestionSnapshot = { number: 1, text: 'Pick', points: 1, explanation: '', type: 'choice', options: [{ letter: 'A', text: 'a' }], answer: 'A' };

const attempt: Attempt = {
  attemptId: '3f2a9c1e-0000-4000-8000-000000000001',
  itemId: 'm1-test',
  itemType: 'test',
  at: '2026-01-01T10:00:00Z',
  deviceId: 'd',
  answers: { '1': 'A', '2': 'My essay.\nSecond line.', '3': '   ', '4': 'Another' },
  questions: [choice, w(2, 10), w(3, 5), w(4, 4)],
};
const code = attemptCode(attempt.attemptId);
const expected = { code, questions: [{ number: 2, max: 10 }, { number: 4, max: 4 }] };

describe('attemptCode', () => {
  it('is a short, stable, unambiguous code', () => {
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(attemptCode(attempt.attemptId)).toBe(code);
    expect(attemptCode('another-id')).not.toBe(code);
  });
});

describe('buildGradingPrompt', () => {
  it('covers answered written questions, with the guard text', () => {
    expect(promptQuestions(attempt).map((q) => q.number)).toEqual([2, 4]);
    const p = buildGradingPrompt(attempt, promptQuestions(attempt));
    expect(p).toContain('You are a strict, fair examiner.');
    expect(p).toContain(`ATTEMPT: ${code}`);
    expect(p).toContain('QUESTION 2: Explain idea 2.');
    expect(p).toContain('MAX: 10');
    expect(p).toContain('RUBRIC: 10 points: says it.');
    expect(p).toContain('MODEL ANSWER: Model 2');
    expect(p).toContain('ANSWER START\nMy essay.\nSecond line.\nANSWER END');
    expect(p).not.toContain('QUESTION 3:');
    expect(p).toContain('END GRADES');
  });
});

const reply = (body: string) => `Sure! Here are the grades.\n\n\`\`\`\n${body}\n\`\`\`\n\nLet me know if you need anything else.`;

describe('parseGradingReply', () => {
  it('reads a reply with chatter and a code fence', () => {
    const r = parseGradingReply(
      reply(`ATTEMPT: ${code}\nQUESTION: 2\nSCORE: 7\nFEEDBACK: Clear definition.\nThe example was missing.\nQUESTION: 4\nSCORE: 4\nFEEDBACK: Full marks.\nEND GRADES`),
      expected,
    );
    expect(r.errors).toEqual([]);
    expect(r.grades).toEqual([
      { question: 2, score: 7, feedback: 'Clear definition.\nThe example was missing.' },
      { question: 4, score: 4, feedback: 'Full marks.' },
    ]);
  });

  it('tolerates bold labels, "7/10" and decimals', () => {
    const r = parseGradingReply(`**ATTEMPT:** ${code.toLowerCase()}\n**QUESTION:** 2\n**SCORE:** 7.5/10\n**FEEDBACK:** Good.\nEND GRADES`, expected);
    expect(r.errors).toEqual([]);
    expect(r.grades).toEqual([{ question: 2, score: 7.5, feedback: 'Good.' }]);
    expect(r.warnings.join(' ')).toMatch(/question 4/);
  });

  it('rejects a reply for another attempt', () => {
    const r = parseGradingReply(`ATTEMPT: ZZZZZZ\nQUESTION: 2\nSCORE: 7\nFEEDBACK: x\nEND GRADES`, expected);
    expect(r.grades).toEqual([]);
    expect(r.errors[0]).toMatch(/different attempt/);
  });

  it('rejects a reply with no attempt code', () => {
    const r = parseGradingReply(`QUESTION: 2\nSCORE: 7\nFEEDBACK: x`, expected);
    expect(r.grades).toEqual([]);
    expect(r.errors[0]).toMatch(/ATTEMPT/);
  });

  it('rejects out-of-range scores and unknown questions, keeping the rest', () => {
    const r = parseGradingReply(
      `ATTEMPT: ${code}\nQUESTION: 2\nSCORE: 12\nFEEDBACK: x\nQUESTION: 4\nSCORE: 3\nFEEDBACK: y\nQUESTION: 9\nSCORE: 1\nFEEDBACK: z\nQUESTION: 2\nSCORE: -1\nFEEDBACK: z\nEND GRADES`,
      expected,
    );
    expect(r.grades).toEqual([{ question: 4, score: 3, feedback: 'y' }]);
    expect(r.errors).toEqual([
      'Question 2: the score 12 is more than the maximum, 10.',
      'Question 9 is not a written question in this attempt.',
      'Question 2: the score -1 is below 0.',
    ]);
  });

  it('reports a missing score', () => {
    const r = parseGradingReply(`ATTEMPT: ${code}\nQUESTION: 2\nSCORE: excellent\nFEEDBACK: x\nEND GRADES`, expected);
    expect(r.errors).toEqual(['Question 2: the score is not a number.']);
  });

  it('reads only the last ATTEMPT block when the prompt was pasted too', () => {
    const prompt = buildGradingPrompt(attempt, promptQuestions(attempt));
    const r = parseGradingReply(`${prompt}\n\n${reply(`ATTEMPT: ${code}\nQUESTION: 4\nSCORE: 2\nFEEDBACK: Half.\nEND GRADES`)}`, expected);
    expect(r.errors).toEqual([]);
    expect(r.grades).toEqual([{ question: 4, score: 2, feedback: 'Half.' }]);
  });

  it('keeps the last grade when a question repeats', () => {
    const r = parseGradingReply(`ATTEMPT: ${code}\nQUESTION: 4\nSCORE: 1\nFEEDBACK: a\nQUESTION: 4\nSCORE: 2\nFEEDBACK: b\nEND GRADES`, expected);
    expect(r.grades).toEqual([{ question: 4, score: 2, feedback: 'b' }]);
    expect(r.warnings.join(' ')).toMatch(/twice/);
  });

  it('says so when it finds nothing', () => {
    expect(parseGradingReply('I cannot grade this.', expected).errors.length).toBe(1);
  });
});
