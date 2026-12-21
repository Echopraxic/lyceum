import { describe, expect, it } from 'vitest';
import { formatIssue, parseAssessment, parseLetters } from './assessment';
import { parseMinutes, parsePlan, parseWeights } from './plan';
import { detectFileKind, parseReading } from './reading';
import { serializeAssessment, serializePlan, serializeReading } from './serialize';
import type { Question } from './types';

const errors = <T extends { severity: string }>(issues: T[]) => issues.filter((i) => i.severity === 'error');

describe('parsePlan', () => {
  const plan = `COURSE: Intro
DESCRIPTION: A course.
LEVEL: Beginner

MODULE 1: First
GOAL: Learn.

ITEM: m1-reading
TITLE: Reading one
TYPE: reading
MINUTES: 30
FILE: m1-reading

ITEM: m1-test
TITLE: Test one
TYPE: test
FILE: m1-test.docx
`;

  it('reads courses, modules and items with defaults', () => {
    const { value, issues } = parsePlan(plan);
    expect(issues).toEqual([]);
    expect(value.title).toBe('Intro');
    expect(value.weights).toEqual({ homework: 40, tests: 40, final: 20 });
    expect(value.modules).toHaveLength(1);
    expect(value.modules[0]!.items).toEqual([
      { id: 'm1-reading', title: 'Reading one', type: 'reading', minutes: 30, file: 'm1-reading' },
      { id: 'm1-test', title: 'Test one', type: 'test', minutes: 45, file: 'm1-test.docx' },
    ]);
  });

  it('lets a description span several lines', () => {
    const { value } = parsePlan('COURSE: X\nDESCRIPTION: line one\nline two\nMODULE 1: M\nITEM: a\nTYPE: reading');
    expect(value.description).toBe('line one\nline two');
  });

  it('reads ChatGPT markdown output', () => {
    const md = `**COURSE:** Intro
## MODULE 1: First
**GOAL:** Learn.
- **ITEM:** m1-reading
- **TITLE:** Reading one
- **TYPE:** reading
- **MINUTES:** 30 minutes`;
    const { value, issues } = parsePlan(md);
    expect(errors(issues)).toEqual([]);
    expect(value.title).toBe('Intro');
    expect(value.modules[0]).toMatchObject({ number: 1, title: 'First', goal: 'Learn.' });
    expect(value.modules[0]!.items[0]).toMatchObject({ id: 'm1-reading', type: 'reading', minutes: 30 });
  });

  it('reports duplicate IDs, missing and unknown TYPEs without rejecting the course', () => {
    const { value, issues } = parsePlan('COURSE: X\nMODULE 1: M\nITEM: a\nTYPE: reading\nITEM: a\nTYPE: test\nITEM: b\nITEM: c\nTYPE: video');
    expect(value.modules[0]!.items.map((i) => i.id)).toEqual(['a', 'b', 'c']);
    expect(errors(issues).map((i) => i.message)).toEqual([
      expect.stringMatching(/item a appears twice/),
      expect.stringMatching(/item b: add a TYPE line/),
      expect.stringMatching(/item c: TYPE "video"/),
    ]);
  });

  it('defaults FILE to the item ID and lowercases IDs', () => {
    const { value } = parsePlan('COURSE: X\nMODULE 1: M\nITEM: M1-Reading\nTYPE: reading');
    expect(value.modules[0]!.items[0]).toMatchObject({ id: 'm1-reading', file: 'm1-reading' });
  });

  it('parses minutes and weights loosely', () => {
    expect(parseMinutes('45')).toBe(45);
    expect(parseMinutes('45-60 minutes')).toBe(60);
    expect(parseMinutes('1.5 hours')).toBe(90);
    expect(parseMinutes('about an hour')).toBeNull();
    expect(parseWeights('homework 30, tests 50, final 20')).toEqual({ homework: 30, tests: 50, final: 20 });
    expect(parseWeights('Homework: 30%, Test: 50%, Final exam: 20%')).toEqual({ homework: 30, tests: 50, final: 20 });
    expect(parseWeights('homework 50, tests 50')).toEqual({ homework: 50, tests: 50, final: 0 });
    expect(parseWeights('nonsense')).toBeNull();
    expect(parseWeights('homework 20, tests 30, projects 25, final 25')).toEqual({ homework: 20, tests: 30, projects: 25, final: 25 });
    expect(parseWeights('Homework: 20%, Project: 25%, Tests: 30%, Final exam: 25%')).toEqual({ homework: 20, tests: 30, projects: 25, final: 25 });
    expect(parseWeights('homework 20, tests 30, final 25')).not.toHaveProperty('projects');
  });

  it('reads project items and warns when WEIGHTS gives them no weight', () => {
    const base = 'COURSE: X\nMODULE 1: M\nITEM: p1\nTYPE: project\n';
    const withWeight = parsePlan('WEIGHTS: homework 20, tests 30, projects 25, final 25\n' + base);
    expect(withWeight.value.modules[0]!.items[0]!.type).toBe('project');
    expect(withWeight.issues).toEqual([]);
    const without = parsePlan('WEIGHTS: homework 40, tests 40, final 20\n' + base);
    expect(without.issues.map((i) => i.message).join(' ')).toMatch(/project items count as homework/);
    expect(parsePlan(serializePlan(withWeight.value)).value).toEqual(withWeight.value);
  });

  it('round-trips through the serializer', () => {
    const once = parsePlan(plan).value;
    expect(parsePlan(serializePlan(once)).value).toEqual(once);
  });
});

describe('parseAssessment', () => {
  const guideExample = `TEST: Module 1 test

QUESTION 1: A test is 90% sensitive. Which probability is that?
TYPE: choice
POINTS: 2
OPTION A: P(positive | disease)
OPTION B: P(disease | positive)
ANSWER: A
EXPLANATION: Sensitivity conditions on having the disease.

QUESTION 2: Prior 0.01, sensitivity 0.9, false positive rate 0.05. Find the posterior to three decimals.
TYPE: number
POINTS: 4
ANSWER: 0.154
TOLERANCE: 0.002
EXPLANATION: 0.009 / (0.009 + 0.0495) = 0.1538.

QUESTION 3: Explain the base-rate fallacy with an example of your own.
TYPE: written
POINTS: 10
MODEL ANSWER: Ignoring how rare a condition is when judging evidence...
RUBRIC: 4 points: correct definition. 3 points: valid example. 3 points: explains the mechanism.
`;

  it('parses the build guide example', () => {
    const { value, issues } = parseAssessment(guideExample, 'm1-test');
    expect(issues).toEqual([]);
    expect(value.kind).toBe('test');
    expect(value.title).toBe('Module 1 test');
    expect(value.questions).toEqual<Question[]>([
      {
        number: 1, type: 'choice', points: 2, text: 'A test is 90% sensitive. Which probability is that?',
        options: [{ letter: 'A', text: 'P(positive | disease)' }, { letter: 'B', text: 'P(disease | positive)' }],
        answer: 'A', explanation: 'Sensitivity conditions on having the disease.',
      },
      {
        number: 2, type: 'number', points: 4,
        text: 'Prior 0.01, sensitivity 0.9, false positive rate 0.05. Find the posterior to three decimals.',
        answer: 0.154, tolerance: 0.002, explanation: '0.009 / (0.009 + 0.0495) = 0.1538.',
      },
      {
        number: 3, type: 'written', points: 10, text: 'Explain the base-rate fallacy with an example of your own.',
        modelAnswer: 'Ignoring how rare a condition is when judging evidence...',
        rubric: '4 points: correct definition. 3 points: valid example. 3 points: explains the mechanism.',
        explanation: '',
      },
    ]);
  });

  it('names the file, question and fix in errors', () => {
    const { value, issues } = parseAssessment(
      'TEST: T\nQUESTION 4: Pick\nTYPE: choice\nOPTION A: x\nOPTION B: y\nOPTION C: z\nANSWER: D\nQUESTION 5: ok\nTYPE: truefalse\nANSWER: true',
      'm1-test',
    );
    expect(issues.map(formatIssue)).toEqual(['m1-test, question 4: the answer is D but there is no option D.']);
    // The rest of the file still works.
    expect(value.questions.map((q) => q.number)).toEqual([5]);
  });

  it('defaults POINTS to 1 and accepts every answer style', () => {
    const { value, issues } = parseAssessment(
      `HOMEWORK: H
QUESTION 1: m
TYPE: multiple
OPTION A: a
OPTION B: b
OPTION C: c
ANSWER: C and A
QUESTION 2: tf
TYPE: True/False
ANSWER: False.
QUESTION 3: s
TYPE: short
ACCEPT: Bayes' rule | Bayes' theorem |
QUESTION 4: n
TYPE: numeric
ANSWER: 1,234.5
TOLERANCE: ±0.5`,
      'h',
    );
    expect(errors(issues)).toEqual([]);
    expect(value.kind).toBe('homework');
    expect(parseAssessment('PROJECT: Check-in\nQUESTION 1: Why?\nTYPE: written\nPOINTS: 5', 'p').value.kind).toBe('project');
    expect(value.questions).toMatchObject([
      { type: 'multiple', points: 1, answer: ['A', 'C'] },
      { type: 'truefalse', answer: false },
      { type: 'short', accept: ["Bayes' rule", "Bayes' theorem"] },
      { type: 'number', answer: 1234.5, tolerance: 0.5 },
    ]);
  });

  it('infers TYPE only when it is unambiguous', () => {
    const { value, issues } = parseAssessment(
      `TEST: T
QUESTION 1: one letter
OPTION A: a
OPTION B: b
ANSWER: B
QUESTION 2: letters
OPTION A: a
OPTION B: b
ANSWER: A, B
QUESTION 3: tf
ANSWER: true
QUESTION 4: number
ANSWER: 3/4
QUESTION 5: short
ACCEPT: yes
QUESTION 6: written
MODEL ANSWER: an essay
RUBRIC: points
QUESTION 7: unclear
ANSWER: something vague`,
      't',
    );
    expect(value.questions.map((q) => [q.number, q.type])).toEqual([
      [1, 'choice'], [2, 'multiple'], [3, 'truefalse'], [4, 'number'], [5, 'short'], [6, 'written'],
    ]);
    expect(issues.map(formatIssue)).toEqual([`t, question 7: the question type can't be worked out; add a TYPE line.`]);
  });

  it('treats ANSWER, ACCEPT, OPTION and TOLERANCE as text after MODEL ANSWER or RUBRIC', () => {
    const { value, issues } = parseAssessment(
      `TEST: T
QUESTION 1: Work it out.
TYPE: written
MODEL ANSWER: First compute the evidence.
Answer: the posterior is 0.154.
RUBRIC: 5 points: method.
Option A: also fine.
QUESTION 2: next
TYPE: truefalse
ANSWER: true`,
      't',
    );
    expect(errors(issues)).toEqual([]);
    expect(value.questions[0]).toMatchObject({
      type: 'written',
      modelAnswer: 'First compute the evidence.\nAnswer: the posterior is 0.154.',
      rubric: '5 points: method.\nOption A: also fine.',
    });
    // The rule resets at the next QUESTION.
    expect(value.questions[1]).toMatchObject({ type: 'truefalse', answer: true });
  });

  it('rejects duplicate question numbers and keeps gaps', () => {
    const { value, issues } = parseAssessment('TEST: T\nQUESTION 1: a\nANSWER: true\nQUESTION 3: b\nANSWER: 1\nQUESTION 3: c\nANSWER: 2', 't');
    expect(value.questions.map((q) => q.number)).toEqual([1, 3]);
    expect(issues.map(formatIssue)).toEqual(['t, question 3: question number 3 is used twice; renumber one of them.']);
  });

  it('reports bad numbers, bad points and missing parts', () => {
    const { issues } = parseAssessment(
      `TEST: T
QUESTION 1: a
TYPE: number
ANSWER: 0,15
QUESTION 2: b
TYPE: choice
POINTS: lots
OPTION A: x
OPTION B: y
ANSWER: A
QUESTION 3: c
TYPE: written
QUESTION 4: d
TYPE: choice
OPTION A: only one
ANSWER: A
QUESTION 5: e
TYPE: short
QUESTION 6: f
TYPE: number
ANSWER: 2
TOLERANCE: 5%`,
      't',
    );
    expect(issues.map(formatIssue)).toEqual([
      expect.stringMatching(/^t, question 1: the answer "0,15" is not a number: use a dot for decimals/),
      `t, question 2: POINTS "lots" must be a positive number.`,
      `t, question 3: a written question needs a MODEL ANSWER and a RUBRIC.`,
      `t, question 4: a choice question needs at least two OPTION lines.`,
      `t, question 5: a short question needs an ACCEPT line, like ACCEPT: Bayes' rule | Bayes' theorem.`,
      `t, question 6: TOLERANCE must be an absolute amount, not a percentage.`,
    ]);
  });

  it('reads ChatGPT-decorated tests the same as plain ones', () => {
    const decorated = `**TEST:** Module 1 test

**QUESTION 1:** A test is 90% sensitive. Which probability is that?
**TYPE:** choice
**POINTS:** 2
- **OPTION A:** P(positive | disease)
- **OPTION B:** P(disease | positive)
**ANSWER:** A
**EXPLANATION:** Sensitivity conditions on having the disease.`;
    const plain = guideExample.split('\n\nQUESTION 2')[0]!;
    expect(parseAssessment(decorated, 't').value).toEqual(parseAssessment(plain, 't').value);
  });

  it('keeps CODE blocks inside question text', () => {
    const src = 'TEST: T\nQUESTION 1: What prints?\nCODE: python\nif x:\n    print("hi")\nEND CODE\nPick one.\nTYPE: short\nACCEPT: hi';
    const { value } = parseAssessment(src, 't');
    expect(value.questions[0]!.text).toBe('What prints?\nCODE: python\nif x:\n    print("hi")\nEND CODE\nPick one.');
    expect(parseAssessment(serializeAssessment(value), 't').value).toEqual(value);
  });

  it('round-trips through the serializer, including inferred types', () => {
    const once = parseAssessment(guideExample + '\nQUESTION 9: inferred\nANSWER: true\n', 't').value;
    const text = serializeAssessment(once);
    expect(text).toContain('QUESTION 9: inferred\nTYPE: truefalse');
    expect(parseAssessment(text, 't').value).toEqual(once);
  });

  it('parses letters strictly', () => {
    expect(parseLetters('A, C')).toEqual(['A', 'C']);
    expect(parseLetters('a and c')).toEqual(['A', 'C']);
    expect(parseLetters('(B) and (D)')).toEqual(['B', 'D']);
    expect(parseLetters('B')).toEqual(['B']);
    expect(parseLetters('Both')).toBeNull();
  });
});

describe('parseReading', () => {
  const reading = `Intro paragraph with “curly quotes”.
HEADING: First section
Some text with $x^2$.
CODE: python
def f(x):
    return x  # “quoted”

    # blank line above is dropped
END CODE
HEADING: Next
More text.

SOURCE: Bayes’ theorem in clinical practice
AUTHORS: A. Author,
B. Author
YEAR: 2021
LINK: https://doi.org/10.1000/xyz
SOURCE: A book
LINK: not available`;

  it('reads headings, paragraphs, code and sources', () => {
    const { value, issues } = parseReading(reading, 'r');
    expect(issues).toEqual([]);
    expect(value.templated).toBe(true);
    expect(value.blocks).toEqual([
      { type: 'paragraph', text: 'Intro paragraph with “curly quotes”.' },
      { type: 'heading', text: 'First section' },
      { type: 'paragraph', text: 'Some text with $x^2$.' },
      { type: 'code', lang: 'python', code: 'def f(x):\n    return x  # "quoted"\n    # blank line above is dropped' },
      { type: 'heading', text: 'Next' },
      { type: 'paragraph', text: 'More text.' },
    ]);
    expect(value.sources).toEqual([
      { title: "Bayes' theorem in clinical practice", authors: 'A. Author, B. Author', year: '2021', link: 'https://doi.org/10.1000/xyz' },
      { title: 'A book', authors: '', year: '', link: 'not available' },
    ]);
  });

  it('shows plain prose as-is and is not templated', () => {
    const { value } = parseReading('Just text.\n\nIn short: more text.', 'r');
    expect(value.templated).toBe(false);
    expect(value.blocks).toEqual([
      { type: 'paragraph', text: 'Just text.' },
      { type: 'paragraph', text: 'In short: more text.' },
    ]);
  });

  it('round-trips through the serializer', () => {
    const once = parseReading(reading, 'r').value;
    expect(parseReading(serializeReading(once), 'r').value).toEqual(once);
  });

  it('detects tests by their first line or their questions', () => {
    expect(detectFileKind('TEST: x\nQUESTION 1: y')).toBe('assessment');
    expect(detectFileKind('**FINAL:** x')).toBe('assessment');
    expect(detectFileKind('PROJECT: x\nQUESTION 1: y')).toBe('assessment');
    expect(detectFileKind('QUESTION 1: y\nANSWER: B')).toBe('assessment');
    expect(detectFileKind('HEADING: x\nText')).toBe('reading');
    expect(detectFileKind('Question 1: is this a test? No, it is prose.')).toBe('reading');
  });
});
