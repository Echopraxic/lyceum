import { describe, expect, it } from 'vitest';
import { parseAssessment } from './assessment';
import { checkDraft, conversionPrompt, draftsFromAssessment, draftsToText, guessQuestions, linesFromText, type DraftQuestion, type SourceLine } from './review';

const correct = (q: DraftQuestion) => q.options.map((o, i) => (o.correct ? 'ABCDEFGH'[i] : '')).join('');

describe('linesFromText', () => {
  it('reads markdown bold, highlight and list markers', () => {
    expect(linesFromText('1. **What?**\n   - a) ==Yes==\n\n- b) No\n')).toEqual([
      { text: '1. What?', bold: true },
      { text: 'a) Yes', highlight: true, list: { level: 1, ordered: false } },
      { text: '' },
      { text: 'b) No', list: { level: 0, ordered: false } },
    ]);
  });
});

describe('guessQuestions: typed numbers, lettered options and Answer lines', () => {
  const text = `Chapter 3 quiz
1. Which is a prime number?
a) 4
b) 7
c) 9
Answer: b

2) True or false: the sun is a star.
Answer: True

3. How many sides has a hexagon?
Ans - 6

4. Name the capital of France.
Answer: Paris

5. Select all that are even.
(a) 2
(b) 3
(c) 8
Correct answer: A and C

6. Explain why the sky is blue.`;
  const g = guessQuestions(linesFromText(text));

  it('finds questions, options and answers', () => {
    expect(g.title).toBe('Chapter 3 quiz');
    expect(g.questions.map((q) => q.type)).toEqual(['choice', 'truefalse', 'number', 'short', 'multiple', null]);
    expect(g.questions[0]!.text).toBe('Which is a prime number?');
    expect(g.questions[0]!.options.map((o) => o.text)).toEqual(['4', '7', '9']);
    expect(correct(g.questions[0]!)).toBe('B');
    expect(g.questions[1]!.answer).toBe('true');
    expect(g.questions[2]!.answer).toBe('6');
    expect(g.questions[3]!.answer).toBe('Paris');
    expect(correct(g.questions[4]!)).toBe('AC');
  });

  it('flags a question with no answer and leaves its type open', () => {
    expect(g.questions[5]!.flags.join(' ')).toMatch(/No answer found/);
    expect(checkDraft(g.questions[5]!)).toContain('Choose a type.');
  });
});

describe('guessQuestions: Word automatic numbering (list levels)', () => {
  const lines: SourceLine[] = [
    { text: 'Unit test' },
    { text: 'What is 2 + 2?', list: { level: 0, ordered: true } },
    { text: '3', list: { level: 1, ordered: true } },
    { text: '4', list: { level: 1, ordered: true }, bold: true },
    { text: '5', list: { level: 1, ordered: true } },
    { text: 'Which colour is the sky?', list: { level: 0, ordered: true } },
    { text: 'Green', list: { level: 1, ordered: true } },
    { text: 'Blue', list: { level: 1, ordered: true }, highlight: true },
    { text: 'Answer: Blue' },
  ];
  const g = guessQuestions(lines);

  it('takes top-level items as questions and nested items as options', () => {
    expect(g.questions.map((q) => q.text)).toEqual(['What is 2 + 2?', 'Which colour is the sky?']);
    expect(g.questions[0]!.options.map((o) => o.text)).toEqual(['3', '4', '5']);
  });

  it('marks bold or highlighted options as suggested but does not select them', () => {
    expect(g.questions[0]!.options.map((o) => o.suggested)).toEqual([false, true, false]);
    expect(correct(g.questions[0]!)).toBe('');
    expect(g.questions[0]!.flags.join(' ')).toMatch(/suggested/i);
  });

  it('matches an answer given as option text', () => {
    expect(correct(g.questions[1]!)).toBe('B');
  });

  it('treats top-level list items as options when the question was typed with a number', () => {
    const g2 = guessQuestions([
      { text: '1. Pick one' },
      { text: 'Red', list: { level: 0, ordered: true } },
      { text: 'Blue', list: { level: 0, ordered: true } },
      { text: '2. Pick another' },
      { text: 'Up', list: { level: 0, ordered: false } },
      { text: 'Down', list: { level: 0, ordered: false } },
    ]);
    expect(g2.questions.map((q) => q.options.length)).toEqual([2, 2]);
  });
});

describe('guessQuestions: an answer key at the end', () => {
  const text = `Midterm practice

1. The derivative of x^2 is
A. x
B. 2x
C. x^2

2. Water boils at 100 degrees Celsius at sea level.
A. True
B. False

3. What is 6 x 7?

4. Which are mammals? (select all)
A. Whale
B. Shark
C. Bat
D. Trout

ANSWER KEY
1. B
2. A
3. 42
4. A, C — whales and bats nurse their young`;
  const g = guessQuestions(linesFromText(text));

  it('takes answers from the key', () => {
    expect(g.questions).toHaveLength(4);
    expect(correct(g.questions[0]!)).toBe('B');
    expect(g.questions[1]!.type).toBe('truefalse');
    expect(g.questions[1]!.answer).toBe('true');
    expect([g.questions[2]!.type, g.questions[2]!.answer]).toEqual(['number', '42']);
    expect([g.questions[3]!.type, correct(g.questions[3]!)]).toEqual(['multiple', 'AC']);
    expect(g.questions[3]!.explanation).toBe('whales and bats nurse their young');
  });

  it('reads a key written on one line, and a key of auto-numbered items', () => {
    const one = guessQuestions(linesFromText('1. a?\nA. x\nB. y\n2. b?\nA. x\nB. y\nAnswers: 1-B 2-A'));
    expect(one.questions.map(correct)).toEqual(['B', 'A']);
    const auto = guessQuestions([
      { text: 'p?', list: { level: 0, ordered: true } },
      { text: 'x', list: { level: 1, ordered: true } },
      { text: 'y', list: { level: 1, ordered: true } },
      { text: 'q?', list: { level: 0, ordered: true } },
      { text: 'x', list: { level: 1, ordered: true } },
      { text: 'y', list: { level: 1, ordered: true } },
      { text: 'r?', list: { level: 0, ordered: true } },
      { text: 'Answer key' },
      { text: 'b', list: { level: 0, ordered: true } },
      { text: 'a', list: { level: 0, ordered: true } },
      { text: '3.5', list: { level: 0, ordered: true } },
    ]);
    expect(auto.questions.map(correct)).toEqual(['B', 'A', '']);
    expect([auto.questions[2]!.type, auto.questions[2]!.answer]).toEqual(['number', '3.5']);
    const typed = guessQuestions(linesFromText(['1. x?', '2. y?', 'Answers', '1. 3.5', '2) 12.25'].join(String.fromCharCode(10))));
    expect(typed.questions.map((q) => q.answer)).toEqual(['3.5', '12.25']);
  });
});

describe('guessQuestions: no answers at all', () => {
  const g = guessQuestions(linesFromText('1. One?\na) x\nb) y\n2. Two?\na) x\nb) y\n3. Discuss.'));
  it('flags every question', () => {
    expect(g.questions.map((q) => q.flags.some((f) => /No answer found/.test(f)))).toEqual([true, true, true]);
    expect(g.questions.map((q) => q.type)).toEqual(['choice', 'choice', null]);
  });
});

describe('guessQuestions: a template file with errors', () => {
  const text = `TEST: Module 2
QUESTION 1: Pick one
TYPE: choice
OPTION A: x
OPTION B: y
EXPLANATION: because

QUESTION 2: Write about it
TYPE: written
POINTS: 4
MODEL ANSWER: A model
RUBRIC: 4 points: good`;
  const g = guessQuestions(linesFromText(text));
  it('keeps the labels it can read', () => {
    expect(g.title).toBe('Module 2');
    expect(g.questions.map((q) => q.type)).toEqual(['choice', 'written']);
    expect(g.questions[0]!.explanation).toBe('because');
    expect(g.questions[0]!.flags.join(' ')).toMatch(/No answer found/);
    expect([g.questions[1]!.points, g.questions[1]!.modelAnswer, g.questions[1]!.rubric]).toEqual([4, 'A model', '4 points: good']);
  });
});

describe('draftsToText', () => {
  const g = guessQuestions(linesFromText('1. Which?\na) x\nb) y\nAnswer: b\n2. Discuss.\n3. 2+2?\nAnswer: 4'));
  it('refuses to save until every question has an answer or is written', () => {
    const r = draftsToText('test', 'Quiz', g.questions);
    expect(r.problems).toEqual([{ question: 2, message: 'Choose a type.' }]);
  });
  it('writes the template format, which parses without errors', () => {
    const qs = g.questions.map((q, i) => (i === 1 ? { ...q, type: 'written' as const, modelAnswer: 'A model answer', flags: [] } : q));
    const r = draftsToText('test', 'Quiz', qs);
    expect(r.problems).toEqual([]);
    const parsed = parseAssessment(r.text, 'quiz');
    expect(parsed.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(parsed.value.kind).toBe('test');
    expect(parsed.value.questions.map((q) => q.type)).toEqual(['choice', 'written', 'number']);
    expect(parsed.value.questions[0]).toMatchObject({ answer: 'B', options: [{ letter: 'A', text: 'x' }, { letter: 'B', text: 'y' }] });
  });
  it('checks each kind of answer', () => {
    const base: DraftQuestion = { text: 'Q', type: 'choice', points: 1, options: [{ text: 'a', correct: false, suggested: false }, { text: 'b', correct: false, suggested: false }], answer: '', tolerance: '', explanation: '', modelAnswer: '', rubric: '', flags: [] };
    expect(checkDraft(base)).toEqual(['Mark the correct option.']);
    expect(checkDraft({ ...base, options: base.options.map((o) => ({ ...o, correct: true })) })).toEqual(['Mark only one correct option, or make it a "select all" question.']);
    expect(checkDraft({ ...base, type: 'multiple' })).toEqual(['Mark at least one correct option.']);
    expect(checkDraft({ ...base, type: 'number', answer: 'four' })).toEqual(['The answer must be a number.']);
    expect(checkDraft({ ...base, type: 'number', answer: '4', tolerance: '5%' })).toEqual(['The tolerance must be a number.']);
    expect(checkDraft({ ...base, type: 'truefalse', answer: '' })).toEqual(['Choose true or false.']);
    expect(checkDraft({ ...base, type: 'short', answer: ' ' })).toEqual(['Add at least one accepted answer.']);
    expect(checkDraft({ ...base, type: 'written', text: '', rubric: '1 point: x' })).toEqual(['The question has no text.']);
    expect(checkDraft({ ...base, type: 'written', points: 0, modelAnswer: 'm' })).toEqual(['Points must be more than 0.']);
    expect(checkDraft({ ...base, type: 'written' })).toEqual(['Add a model answer or a rubric, so a written answer can be graded.']);
  });
});

describe('conversionPrompt', () => {
  it('includes the rules, the wrapper and the document text', () => {
    const p = conversionPrompt('m1-test', 'test', 'Q1. Something');
    expect(p).toMatch(/FILE START: m1-test/);
    expect(p).toMatch(/QUESTION 1:/);
    expect(p).toMatch(/TEST:/);
    expect(p).toMatch(/Q1\. Something/);
  });
});

describe('reopening a saved review', () => {
  const NL = String.fromCharCode(10);
  const text = [
    'TEST: Code quiz', '',
    'QUESTION 1: What does this print?', 'CODE: python', 'def f(x):', '    return 2**x', 'print(f(3) == 8, __name__)', 'END CODE', 'TYPE: short', 'POINTS: 2', 'ACCEPT: True __main__', '',
    'QUESTION 2: Pick one', 'TYPE: multiple', 'POINTS: 1', 'OPTION A: x == 1', 'OPTION B: - 2', 'ANSWER: A, B', '',
    'QUESTION 3: Estimate', 'TYPE: number', 'POINTS: 1', 'ANSWER: 2.5', 'TOLERANCE: 0.1', 'EXPLANATION: Because.', '',
  ].join(NL);

  it('keeps every question exactly: saving the cards again gives the same test', () => {
    const first = parseAssessment(text, 't').value;
    const drafts = draftsFromAssessment(first);
    const again = draftsToText(first.kind, first.title, drafts);
    expect(again.problems).toEqual([]);
    expect(parseAssessment(again.text, 't').value).toEqual(first);
    expect(drafts[0]!.text).toContain('    return 2**x');
  });
});

describe('linesFromText leaves code alone', () => {
  it.each(['2**3 and 4**2', 'if a == 1 and b == 2:', 'call __init__ first'])('keeps %j', (s) => {
    expect(linesFromText(s)).toEqual([{ text: s }]);
  });
});
