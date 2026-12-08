import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  baseNameOf,
  foldTypography,
  parseAssessment,
  parsePlan,
  parseReading,
  serializeAssessment,
  serializePlan,
  serializeReading,
  buildCourse,
  type Course,
  type CourseFile,
} from '@lyceum/core';
import { docxToText, isCourseFileName, loadCourseFolder, readCourseFileText } from './files';

const ROOT = resolve(__dirname, '../../..');
const TXT = join(ROOT, 'fixtures/sample-course/intro-bayes');
const GENERATED_DOCX = join(ROOT, 'fixtures/sample-course-docx/intro-bayes');
/** Copies the learner makes by pasting the sample into Word and Google Docs. Tested when present. */
const HAND_MADE = [
  { label: 'Microsoft Word', dir: join(ROOT, 'fixtures/sample-course-word/intro-bayes') },
  { label: 'Google Docs', dir: join(ROOT, 'fixtures/sample-course-gdocs/intro-bayes') },
];

/**
 * A course in a form that ignores which file format it came from: file names lose
 * their extension, and reading prose is compared with typography folded (readings
 * keep Word's typography for display; see DECISIONS.md).
 */
function comparable(c: Course) {
  return {
    ...c,
    planFile: c.planFile && baseNameOf(c.planFile),
    items: c.items.map((i) => ({
      ...i,
      fileName: i.fileName && baseNameOf(i.fileName),
      ...(i.reading
        ? {
            reading: {
              ...i.reading,
              blocks: i.reading.blocks.map((b) => (b.type === 'paragraph' ? { ...b, text: foldTypography(b.text) } : b)),
            },
          }
        : {}),
    })),
  };
}

describe('sample course from .txt', async () => {
  const course = await loadCourseFolder(TXT);
  const item = (id: string) => course.items.find((i) => i.id === id)!;

  it('parses without problems', () => {
    expect(course.id).toBe('intro-bayes');
    expect(course.title).toBe('Introduction to Bayesian Statistics');
    expect(course.planIssues).toEqual([]);
    for (const i of course.items) expect(i.issues, i.id).toEqual([]);
    expect(course.plan.modules.map((m) => m.items.length)).toEqual([3, 4, 1]);
  });

  it('shows the missing PDF as not added yet, with default minutes', () => {
    expect(item('m2-paper')).toMatchObject({ status: 'missing', fileName: null, minutes: 45 });
    expect(course.items.filter((i) => i.status !== 'ready').map((i) => i.id)).toEqual(['m2-paper']);
  });

  it('covers every question type', () => {
    const types = new Set(course.items.flatMap((i) => i.assessment?.questions.map((q) => q.type) ?? []));
    expect([...types].sort()).toEqual(['choice', 'multiple', 'number', 'short', 'truefalse', 'written']);
    expect(item('m1-test').assessment!.questions.map((q) => q.type)).toEqual(['choice', 'multiple', 'truefalse', 'number', 'short', 'written']);
  });

  it('reads the details that need care', () => {
    const m2test = item('m2-test').assessment!.questions;
    expect(m2test[1]).toMatchObject({ type: 'number', answer: 2 / 3, tolerance: 0.005 });
    expect(m2test[3]).toMatchObject({ type: 'truefalse', answer: true, points: 1 }); // TYPE inferred
    expect(item('m2-homework').assessment!.questions[1]!.text).toContain('CODE: python\na, b = 2, 2');
    expect(item('m2-reading').reading!.templated).toBe(false);
    const r = item('m1-reading').reading!;
    expect(r.templated).toBe(true);
    expect(r.sources.map((s) => s.link)).toEqual([
      'https://doi.org/10.1037/0033-295X.102.4.684',
      'https://doi.org/10.1098/rstl.1763.0053',
      'not available',
    ]);
    expect(r.blocks.find((b) => b.type === 'code')).toMatchObject({ lang: 'python' });
  });

  it('round-trips parse > serialize > parse for every file', async () => {
    for (const name of readdirSync(TXT)) {
      const text = (await readCourseFileText(join(TXT, name)))!;
      const base = baseNameOf(name);
      if (base === 'course-plan') {
        const once = parsePlan(text).value;
        expect(parsePlan(serializePlan(once)).value, name).toEqual(once);
      } else if (base.includes('reading')) {
        const once = parseReading(text, base).value;
        expect(parseReading(serializeReading(once), base).value, name).toEqual(once);
      } else {
        const once = parseAssessment(text, base).value;
        expect(parseAssessment(serializeAssessment(once), base).value, name).toEqual(once);
      }
    }
  });
});

describe('sample course from generated .docx (curly quotes, dashes, extra blank lines)', async () => {
  const fromTxt = await loadCourseFolder(TXT);
  const fromDocx = await loadCourseFolder(GENERATED_DOCX);

  it('really contains Word typography and blank paragraphs', async () => {
    const raw = await docxToText(join(GENERATED_DOCX, 'm1-test.docx'));
    expect(raw).toMatch(/[‘’“”]/);
    expect(raw).toMatch(/\n\n/);
    const reading = await docxToText(join(GENERATED_DOCX, 'm2-reading.docx'));
    expect(reading).toContain('–');
  });

  it('really uses soft line breaks in some files, as Google Docs does', async () => {
    const xml = await (await import('jszip')).default
      .loadAsync(readFileSync(join(GENERATED_DOCX, 'm1-test.docx')))
      .then((z) => z.file('word/document.xml')!.async('string'));
    expect(xml).toMatch(/<w:br\/>/);
  });

  it('parses identically to the .txt originals', () => {
    expect(comparable(fromDocx)).toEqual(comparable(fromTxt));
  });

  it('keeps code indentation and straightens quotes in code', () => {
    const code = fromDocx.items.find((i) => i.id === 'm1-reading')!.reading!.blocks.find((b) => b.type === 'code')!;
    expect(code).toMatchObject({ type: 'code' });
    if (code.type === 'code') expect(code.code).toContain('# "0.154"');
  });
});

/**
 * Each .docx the learner saved from Word or Google Docs is compared with the matching
 * .txt original, so any subset of the sample's files can be checked. The learner is
 * asked to paste the code block as ChatGPT shows it, wrapper lines included.
 */
for (const { label, dir } of HAND_MADE) {
  const docs = existsSync(dir) ? readdirSync(dir).filter((n) => n.toLowerCase().endsWith('.docx') && !n.startsWith('~$')) : [];
  describe.skipIf(docs.length === 0)(`sample files saved by ${label}`, () => {
    for (const doc of docs) {
      it(`${doc} parses identically to its .txt original`, async () => {
        const base = baseNameOf(doc);
        const original = await readCourseFileText(join(TXT, `${base}.txt`));
        const saved = await readCourseFileText(join(dir, doc));
        // Build one-file courses so the wrapper is removed exactly as in a real folder.
        const plan = base === 'course-plan' ? null : (await readCourseFileText(join(TXT, 'course-plan.txt')))!;
        const build = (name: string, text: string) =>
          comparable(buildCourse('intro-bayes', plan === null ? [{ name, text }] : [{ name: 'course-plan.txt', text: plan }, { name, text }]));
        const a = build(`${base}.txt`, original!);
        const b = build(doc, saved!);
        if (base === 'course-plan') {
          expect(b.plan).toEqual(a.plan);
          expect(b.planIssues).toEqual(a.planIssues);
        } else {
          const pick = (c: ReturnType<typeof build>) => c.items.find((i) => i.id === base);
          expect(pick(b)).toEqual(pick(a));
        }
      });
    }
  });
}

describe('sample course saved straight from the chat (wrapper and chatter included)', async () => {
  const fromTxt = await loadCourseFolder(TXT);
  const wrapped: CourseFile[] = [];
  for (const name of readdirSync(TXT)) {
    const text = (await readCourseFileText(join(TXT, name)))!;
    wrapped.push({
      name,
      text: `Here is the next file. Paste it into your app.

\`\`\`
FILE START: ${baseNameOf(name)}
${text}
FILE END
\`\`\`

Reply NEXT for the next file.`,
    });
  }
  it('parses identically to the unwrapped originals', () => {
    expect(comparable(buildCourse('intro-bayes', wrapped))).toEqual(comparable(fromTxt));
  });
});

describe('course folder files', () => {
  it('accepts course formats and ignores lock files and dotfiles', () => {
    expect(isCourseFileName('m1-test.docx')).toBe(true);
    expect(isCourseFileName('m1-test.reviewed.txt')).toBe(true);
    expect(isCourseFileName('paper.pdf')).toBe(true);
    expect(isCourseFileName('notes.md')).toBe(true);
    expect(isCourseFileName('~$m1-test.docx')).toBe(false);
    expect(isCourseFileName('.DS_Store')).toBe(false);
    expect(isCourseFileName('image.png')).toBe(false);
  });
});
