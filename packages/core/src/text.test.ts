import { describe, expect, it } from 'vitest';
import { parseNumber } from './number';
import { cleanSpaces, foldTypography, questionHash, splitLines } from './text';
import { findLabel, tokenize } from './tokenize';
import { ASSESSMENT_VOCAB } from './assessment';
import { PLAN_VOCAB } from './plan';

describe('text normalization', () => {
  it('splits every kind of line break', () => {
    expect(splitLines('a\r\nb\rc\nd\u2028e\u2029f\vg')).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
    expect(splitLines('\uFEFFx')).toEqual(['x']);
  });

  it('turns non-breaking and odd spaces into plain spaces and removes invisible characters', () => {
    expect(cleanSpaces('A\u00A0B\u202FC\u200BD\uFEFFE')).toBe('A B CDE');
  });

  it('folds Word and chat typography', () => {
    expect(foldTypography('“Bayes’ rule” – a ‘test’ — really… −3 and ½ and 1½')).toBe(
      `"Bayes' rule" - a 'test' -- really... -3 and 1/2 and 1 1/2`,
    );
  });

  it('hashes question text so Word re-saves do not change it', () => {
    const a = questionHash("Explain Bayes' rule -- briefly.");
    const b = questionHash('Explain  Bayes’ rule —\u00A0briefly. ');
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(questionHash('Explain Bayes rule.')).not.toBe(a);
  });
});

describe('parseNumber', () => {
  const ok = (s: string, v: number) => {
    const r = parseNumber(s);
    expect(r, s).toEqual({ ok: true, value: expect.closeTo(v, 12) });
  };
  const bad = (s: string, msg?: RegExp) => {
    const r = parseNumber(s);
    expect(r.ok, s).toBe(false);
    if (msg && !r.ok) expect(r.message).toMatch(msg);
  };

  it('reads plain decimals', () => {
    ok('0.154', 0.154);
    ok('  42 ', 42);
    ok('-3', -3);
    ok('+3', 3);
    ok('.5', 0.5);
    ok('5.', 5);
    ok('−2.5', -2.5); // Unicode minus
    ok('–2.5', -2.5); // en dash from Word
  });

  it('accepts thousands commas only', () => {
    ok('1,234', 1234);
    ok('1,234,567.5', 1234567.5);
    bad('0,15', /dot for decimals/);
    bad('0,154', /dot for decimals/);
    bad('12,34', /dot for decimals/);
  });

  it('reads fractions', () => {
    ok('3/4', 0.75);
    ok('-1/3', -1 / 3);
    ok('1 1/2', 1.5);
    ok('½', 0.5);
    ok('1½', 1.5);
    ok('⅞', 0.875);
    bad('1/0', /zero/);
  });

  it('reads scientific notation', () => {
    ok('1.5e-3', 0.0015);
    ok('1.5E3', 1500);
    ok('1.5×10^-3', 0.0015);
    ok('1.5 x 10^-3', 0.0015);
    ok('1.5 * 10^(-3)', 0.0015);
    ok('1.5·10⁻³', 0.0015);
    ok('2×10³', 2000);
    ok('10^6', 1e6);
  });

  it('rejects things that are not numbers', () => {
    bad('');
    bad('abc');
    bad('1.2.3');
    bad('0.15 apples');
  });
});

describe('labels and markdown decoration', () => {
  it('reads labels case-insensitively with numbers and letters', () => {
    expect(findLabel('question 3: Why?', ASSESSMENT_VOCAB)).toEqual({ name: 'question', arg: '3', value: 'Why?' });
    expect(findLabel('Option b: maybe', ASSESSMENT_VOCAB)).toEqual({ name: 'option', arg: 'B', value: 'maybe' });
    expect(findLabel('MODEL ANSWER: text', ASSESSMENT_VOCAB)).toEqual({ name: 'model answer', value: 'text' });
    expect(findLabel('QUESTION 03:', ASSESSMENT_VOCAB)).toEqual({ name: 'question', arg: '3', value: '' });
  });

  it('strips ChatGPT-style decoration only when a label remains', () => {
    expect(findLabel('**COURSE:** Intro', PLAN_VOCAB)).toEqual({ name: 'course', value: 'Intro' });
    expect(findLabel('**COURSE: Intro**', PLAN_VOCAB)).toEqual({ name: 'course', value: 'Intro' });
    expect(findLabel('## MODULE 1: Basics', PLAN_VOCAB)).toEqual({ name: 'module', arg: '1', value: 'Basics' });
    expect(findLabel('- OPTION A: x', ASSESSMENT_VOCAB)).toEqual({ name: 'option', arg: 'A', value: 'x' });
    expect(findLabel('1. QUESTION 1: x', ASSESSMENT_VOCAB)).toEqual({ name: 'question', arg: '1', value: 'x' });
    expect(findLabel('**QUESTION 2**: x', ASSESSMENT_VOCAB)).toEqual({ name: 'question', arg: '2', value: 'x' });
    expect(findLabel('> ANSWER: B', ASSESSMENT_VOCAB)).toEqual({ name: 'answer', value: 'B' });
    // Not labels: decoration stays.
    expect(findLabel('- a bullet point', ASSESSMENT_VOCAB)).toBeNull();
    expect(findLabel('Note: unknown label', ASSESSMENT_VOCAB)).toBeNull();
    expect(findLabel('In short: a sentence', ASSESSMENT_VOCAB)).toBeNull();
  });

  it('keeps bullets in text and never scans inside CODE blocks', () => {
    const tokens = tokenize(
      ['QUESTION 1: Look:', '- a bullet', 'CODE: python', '# ANSWER: not a label', '    x = 1', '', 'ANSWER: 2', 'END CODE', 'ANSWER: 1'].join('\n'),
      ASSESSMENT_VOCAB,
      { foldAll: true },
    );
    expect(tokens.map((t) => t.kind)).toEqual(['label', 'text', 'code', 'label']);
    expect(tokens[1]).toMatchObject({ text: '- a bullet' });
    expect(tokens[2]).toMatchObject({ lang: 'python', lines: ['# ANSWER: not a label', '    x = 1', 'ANSWER: 2'], closed: true });
  });

  it('drops blank lines outside code', () => {
    const a = tokenize('QUESTION 1: x\n\n\n\nANSWER: 1\n', ASSESSMENT_VOCAB, { foldAll: true });
    const b = tokenize('QUESTION 1: x\nANSWER: 1', ASSESSMENT_VOCAB, { foldAll: true });
    expect(a.map((t) => ({ ...t, line: 0 }))).toEqual(b.map((t) => ({ ...t, line: 0 })));
  });
});
