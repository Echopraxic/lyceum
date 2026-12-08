// Generates the three messy Word tests used to check the review screen (M5):
// Word automatic numbering, an answer key at the end, and no answers at all.
// Run: node scripts/make-review-fixtures.ts, then strip-docx-metadata.ts on the folder.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AlignmentType, Document, HighlightColor, LevelFormat, Math as OMath, MathRun, Packer, Paragraph, TextRun } from 'docx';

const OUT = 'fixtures/messy-tests';

const numbering = {
  config: [
    {
      reference: 'quiz',
      levels: [
        { level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 360, hanging: 360 } } } },
        { level: 1, format: LevelFormat.LOWER_LETTER, text: '%2)', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } },
      ],
    },
    {
      reference: 'key',
      levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT }],
    },
  ],
};

const p = (text: string, opts: { bold?: boolean } = {}) => new Paragraph({ children: [new TextRun({ text, bold: opts.bold })] });
const q = (text: string) => new Paragraph({ numbering: { reference: 'quiz', level: 0 }, children: [new TextRun(text)] });
const opt = (text: string, mark: 'bold' | 'highlight' | null = null) =>
  new Paragraph({
    numbering: { reference: 'quiz', level: 1 },
    children: [new TextRun({ text, bold: mark === 'bold', highlight: mark === 'highlight' ? HighlightColor.YELLOW : undefined })],
  });
const keyLine = (text: string) => new Paragraph({ numbering: { reference: 'key', level: 0 }, children: [new TextRun(text)] });

function doc(children: Paragraph[]): Document {
  return new Document({ creator: 'Lyceum fixtures', title: '', description: '', numbering, sections: [{ children }] });
}

// 1. Automatic numbering: questions and options are Word lists, the teacher bolded or highlighted the answers.
const autoNumbered = doc([
  p('Unit 2 quiz: probability', { bold: true }),
  p('Answer every question. Bold or highlighted options are the teacher’s answers.'),
  q('A fair die is rolled once. What is the probability of an even number?'),
  opt('1/6'),
  opt('1/3'),
  opt('1/2', 'bold'),
  opt('2/3'),
  q('Two events are independent when'),
  opt('they cannot both happen'),
  opt('P(A and B) = P(A) × P(B)', 'highlight'),
  opt('P(A) + P(B) = 1'),
  q('Which of these are valid probabilities? Select all that apply.'),
  opt('0', 'bold'),
  opt('0.35', 'bold'),
  opt('1.2'),
  opt('−0.1'),
  q('Explain the difference between independent and mutually exclusive events, with an example of each.'),
]);

// 2. Typed numbers and lettered options, with the answers in a key at the end (itself an automatic list).
const answerKey = doc([
  p('Chapter 4 review'),
  p('1. What is the expected value of a fair six-sided die?'),
  p('2. A coin is tossed three times. How many outcomes are possible?'),
  p('A. 3'),
  p('B. 6'),
  p('C. 8'),
  p('D. 9'),
  p('3. The variance of a constant is zero.'),
  p('A. True'),
  p('B. False'),
  p('4. Name the distribution of the number of successes in n independent yes/no trials.'),
  p('Answer Key', { bold: true }),
  keyLine('3.5'),
  keyLine('C'),
  keyLine('A'),
  keyLine('Binomial'),
]);

// 3. No answers anywhere, and a Word equation that the app cannot show.
const noAnswers = doc([
  p('Practice questions (no answers given)'),
  p('Question 1. Which measure of centre is least affected by outliers?'),
  p('a) Mean'),
  p('b) Median'),
  p('c) Range'),
  p('Question 2. Simplify the expression below.'),
  new Paragraph({ children: [new OMath({ children: [new MathRun('(x^2 - 1)/(x - 1)')] })] }),
  p('Question 3. How many ways can 5 books be arranged on a shelf?'),
  p('Question 4. Describe a situation where the median is a better summary than the mean.'),
]);

mkdirSync(OUT, { recursive: true });
for (const [name, d] of [['auto-numbered', autoNumbered], ['answer-key', answerKey], ['no-answers', noAnswers]] as const) {
  writeFileSync(join(OUT, `${name}.docx`), await Packer.toBuffer(d));
  console.log('wrote', join(OUT, `${name}.docx`));
}
writeFileSync(
  join(OUT, 'course-plan.txt'),
  `COURSE: Messy tests
DESCRIPTION: Three tests saved from Word the way teachers write them, for checking the review screen.
WEIGHTS: homework 0, tests 100, final 0

MODULE 1: Review screen checks

ITEM: auto-numbered
TITLE: Quiz with automatic numbering
TYPE: test
MINUTES: 10
FILE: auto-numbered

ITEM: answer-key
TITLE: Review with an answer key at the end
TYPE: test
MINUTES: 10
FILE: answer-key

ITEM: no-answers
TITLE: Practice questions without answers
TYPE: test
MINUTES: 10
FILE: no-answers
`,
);
