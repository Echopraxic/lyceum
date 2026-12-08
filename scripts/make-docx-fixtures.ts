// Generates .docx copies of the sample course with the damage Word does to
// pasted text: curly quotes, en dashes, extra blank paragraphs, and (for some
// files) lines joined by soft line breaks the way Google Docs stores a paste.
// Run: npm run fixtures:docx
import { readdirSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Document, Packer, Paragraph, TextRun } from 'docx';

const SRC = 'fixtures/sample-course/intro-bayes';
const OUT = 'fixtures/sample-course-docx/intro-bayes';

/** Word's "smart quotes" and dash autoformat, applied to every line. */
export function wordify(line: string): string {
  return line
    .replace(/(^|[\s([{])"/g, '$1“')
    .replace(/"/g, '”')
    .replace(/(^|[\s([{])'/g, '$1‘')
    .replace(/'/g, '’')
    .replace(/ - /g, ' – ')
    .replace(/\.\.\./g, '…');
}

function toDocx(text: string, softBreaks: boolean): Document {
  const children: Paragraph[] = [];
  const lines = text.replace(/\n$/, '').split('\n');
  if (softBreaks) {
    // Google Docs style: each blank-line-separated block is one paragraph whose
    // lines are joined by soft line breaks (Shift+Enter, <w:br/>).
    const blocks: string[][] = [[]];
    for (const line of lines) {
      if (line === '') blocks.push([]);
      else blocks[blocks.length - 1]!.push(line);
    }
    for (const block of blocks.filter((b) => b.length)) {
      children.push(new Paragraph({ children: block.map((l, i) => new TextRun({ text: wordify(l), ...(i > 0 ? { break: 1 } : {}) })) }));
      children.push(new Paragraph({}));
    }
  } else {
    lines.forEach((line, i) => {
      children.push(new Paragraph({ children: [new TextRun(wordify(line))] }));
      // Extra blank paragraphs, the way pasted text often ends up.
      if (/^(QUESTION|HEADING|MODULE|ITEM|SOURCE)\b/.test(line)) children.push(new Paragraph({}));
      if (i % 7 === 3) children.push(new Paragraph({}), new Paragraph({}));
    });
  }
  return new Document({ creator: 'Lyceum fixtures', title: '', description: '', sections: [{ children }] });
}

/** These files use soft line breaks instead of paragraphs, like a paste into Google Docs. */
const SOFT_BREAK_FILES = new Set(['m1-test.txt', 'm2-homework.txt', 'course-plan.txt']);

mkdirSync(OUT, { recursive: true });
for (const name of readdirSync(SRC)) {
  if (!name.endsWith('.txt')) continue;
  const doc = toDocx(readFileSync(join(SRC, name), 'utf8'), SOFT_BREAK_FILES.has(name));
  const buf = await Packer.toBuffer(doc);
  writeFileSync(join(OUT, name.replace(/\.txt$/, '.docx')), buf);
  console.log('wrote', join(OUT, name.replace(/\.txt$/, '.docx')));
}
