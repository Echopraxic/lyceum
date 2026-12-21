import { ASSESSMENT_VOCAB } from './assessment';
import { tokenize, type Vocabulary } from './tokenize';
import type { Issue, Parsed, Reading, Source } from './types';

export const READING_VOCAB: Vocabulary = {
  plain: new Set(['heading', 'code', 'source', 'authors', 'year', 'link']),
};

type SourceField = 'title' | 'authors' | 'year' | 'link';

export function parseReading(raw: string, fileName: string): Parsed<Reading> {
  const issues: Issue[] = [];
  const reading: Reading = { templated: false, blocks: [], sources: [] };
  let source: Source | null = null;
  let sourceField: SourceField | null = null;

  for (const t of tokenize(raw, READING_VOCAB, { foldAll: false })) {
    if (t.kind === 'code') {
      reading.templated = true;
      source = null;
      if (!t.closed) issues.push({ file: fileName, severity: 'warning', line: t.line, message: `a CODE block has no END CODE line; it runs to the end of the file.` });
      reading.blocks.push({ type: 'code', lang: t.lang, code: t.lines.join('\n') });
      continue;
    }
    if (t.kind === 'text') {
      if (source && sourceField) source[sourceField] = `${source[sourceField]} ${t.text}`.trim();
      else reading.blocks.push({ type: 'paragraph', text: t.text });
      continue;
    }
    switch (t.name) {
      case 'heading':
        reading.templated = true;
        source = null;
        sourceField = null;
        reading.blocks.push({ type: 'heading', text: t.value });
        break;
      case 'source':
        reading.templated = true;
        source = { title: t.value, authors: '', year: '', link: '' };
        sourceField = 'title';
        reading.sources.push(source);
        break;
      case 'authors':
      case 'year':
      case 'link':
        if (!source) {
          issues.push({ file: fileName, severity: 'warning', line: t.line, message: `${t.name.toUpperCase()} appears before any SOURCE line; it was kept as text.` });
          reading.blocks.push({ type: 'paragraph', text: t.raw });
          break;
        }
        sourceField = t.name;
        source[t.name] = t.value;
        break;
    }
  }
  return { value: reading, issues };
}

/**
 * Whether a text file is written as an assessment (starts with TEST:, HOMEWORK:
 * or FINAL:, or contains QUESTION lines with answers) or as a reading.
 */
export function detectFileKind(raw: string): 'assessment' | 'reading' {
  const tokens = tokenize(raw, ASSESSMENT_VOCAB, { foldAll: true });
  const first = tokens[0];
  if (first && first.kind === 'label' && (first.name === 'test' || first.name === 'homework' || first.name === 'project' || first.name === 'final')) {
    return 'assessment';
  }
  // A reading with HEADING or SOURCE labels stays a reading even if it has worked
  // examples written as QUESTION/ANSWER; only a TEST:/HOMEWORK:/FINAL: first line overrides that.
  const readingTokens = tokenize(raw, READING_VOCAB, { foldAll: true });
  if (readingTokens.some((t) => t.kind === 'label' && (t.name === 'heading' || t.name === 'source'))) return 'reading';
  const hasQuestion = tokens.some((t) => t.kind === 'label' && t.name === 'question');
  const hasKey = tokens.some((t) => t.kind === 'label' && (t.name === 'answer' || t.name === 'accept' || t.name === 'model answer'));
  return hasQuestion && hasKey ? 'assessment' : 'reading';
}
