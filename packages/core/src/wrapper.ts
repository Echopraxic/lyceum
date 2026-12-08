// The FILE START / FILE END wrapper from guide section 7. COURSE_PROMPT.md asks
// the LLM to put every file in one, and learners save those blocks as-is, so
// saved files are unwrapped too, not only pastes.

import { cleanSpaces, foldTypography, splitLines } from './text';
import { findLabel, type Vocabulary } from './tokenize';
import type { Issue } from './types';

const START_VOCAB: Vocabulary = { plain: new Set(['file start']) };
const END_RE = /^file\s+end\s*:?\s*$/i;

function normalized(line: string): string {
  return foldTypography(cleanSpaces(line)).trim();
}

export function fileStartName(line: string): string | null {
  const m = findLabel(normalized(line), START_VOCAB);
  return m ? m.value.trim() : null;
}

export function isFileEnd(line: string): boolean {
  // Ignore any markdown around it: **FILE END**, ## FILE END, `FILE END`.
  return END_RE.test(normalized(line).replace(/[*_`#>]+/g, ' ').trim());
}

export interface WrappedFile {
  name: string;
  /** The lines between FILE START and FILE END, joined by \n. */
  text: string;
  /** False when the block has no FILE END: the chat was probably cut off. */
  complete: boolean;
  /** 1-based line of the FILE START line. */
  line: number;
}

/** Every FILE START ... FILE END block in a text, ignoring anything outside them. */
export function findWrappedFiles(raw: string): WrappedFile[] {
  const lines = splitLines(raw);
  const out: WrappedFile[] = [];
  let current: { name: string; body: string[]; line: number } | null = null;
  lines.forEach((line, i) => {
    const start = fileStartName(line);
    if (start !== null) {
      if (current) out.push({ name: current.name, text: current.body.join('\n'), complete: false, line: current.line });
      current = { name: start, body: [], line: i + 1 };
      return;
    }
    if (!current) return;
    if (isFileEnd(line)) {
      out.push({ name: current.name, text: current.body.join('\n'), complete: true, line: current.line });
      current = null;
      return;
    }
    current.body.push(line);
  });
  if (current) {
    const c = current as { name: string; body: string[]; line: number };
    out.push({ name: c.name, text: c.body.join('\n'), complete: false, line: c.line });
  }
  return out;
}

/**
 * For a single saved file: if it contains a FILE START wrapper, keep only the
 * first block's contents. Text without a wrapper is returned unchanged.
 */
export function unwrapSavedFile(raw: string, fileLabel: string): { text: string; issues: Issue[] } {
  const blocks = findWrappedFiles(raw);
  const first = blocks[0];
  if (!first) return { text: raw, issues: [] };
  const issues: Issue[] = [];
  const warn = (message: string) => issues.push({ file: fileLabel, severity: 'warning', message });
  if (!first.complete) warn(`there is no FILE END line, so the chat may have cut this file off. Check that its end is complete.`);
  if (blocks.length > 1) warn(`this file holds ${blocks.length} FILE START blocks; only the first (${first.name}) was used.`);
  if (first.name.toLowerCase() !== fileLabel.toLowerCase()) warn(`the FILE START line names "${first.name}", but the file is called ${fileLabel}.`);
  return { text: first.text, issues };
}
