// Turns file text into a flat stream of label, text and code tokens.
// Parsers for plans, tests and readings assemble values from this stream.

import { cleanSpaces, foldTypography, splitLines } from './text';

export type ArgKind = 'number' | 'letter';

/** Label vocabulary for one kind of file. Names are lowercase with single spaces. */
export interface Vocabulary {
  plain: ReadonlySet<string>;
  withArg?: ReadonlyMap<string, ArgKind>;
}

export type Token =
  | { kind: 'label'; name: string; arg?: string; value: string; line: number; raw: string }
  | { kind: 'text'; text: string; line: number }
  | { kind: 'code'; lang: string; lines: string[]; line: number; closed: boolean };

export interface TokenizeOptions {
  /** Fold typography on every line (plans, tests) or only on labels and code (readings). */
  foldAll: boolean;
}

const LABEL_RE = /^([a-z]+(?:\s+[a-z]+)?)(?:\s+([a-z0-9]+))?\s*:\s*(.*)$/i;
const END_CODE_RE = /^end\s+code\s*:?\s*$/i;
const DECORATION_RE = /^(?:#{1,6}\s+|#{1,6}(?=[A-Za-z])|>\s*|[-*+•]\s+|\d+[.)]\s+)/;

interface LabelMatch {
  name: string;
  arg?: string;
  value: string;
}

function matchLabel(line: string, vocab: Vocabulary): LabelMatch | null {
  const m = LABEL_RE.exec(line);
  if (!m) return null;
  const words = m[1]!.toLowerCase().replace(/\s+/g, ' ');
  const arg = m[2];
  const value = m[3] ?? '';
  // "MODEL ANSWER: x" is two words with no argument; "OPTION A: x" is one word with an argument.
  // The regex may split either way, so try both readings.
  const candidates: Array<{ name: string; arg?: string }> = [];
  if (arg === undefined) {
    candidates.push({ name: words });
    const parts = words.split(' ');
    if (parts.length === 2) candidates.push({ name: parts[0]!, arg: parts[1]! });
  } else {
    candidates.push({ name: words, arg });
    // "QUESTION 1" read as words="question", arg="1" is the normal case; nothing else to try.
  }
  for (const c of candidates) {
    if (c.arg === undefined) {
      if (vocab.plain.has(c.name)) return { name: c.name, value };
    } else {
      const kind = vocab.withArg?.get(c.name);
      if (kind === 'number' && /^\d+$/.test(c.arg)) return { name: c.name, arg: String(Number(c.arg)), value };
      if (kind === 'letter' && /^[a-z]$/i.test(c.arg)) return { name: c.name, arg: c.arg.toUpperCase(), value };
    }
  }
  return null;
}

/** Remove markdown decoration a chat app may add around a label. */
export function stripDecoration(line: string): string {
  let s = line;
  for (let i = 0; i < 4; i++) {
    const next = s.replace(DECORATION_RE, '').trimStart();
    if (next === s) break;
    s = next;
  }
  s = s.replace(/^(\*\*|__|\*|_)\s*/, '');
  s = s.replace(/\s*(\*\*|__|\*|_)\s*:/, ':');
  return s;
}

function cleanDecoratedValue(value: string): string {
  return value.replace(/^(\*\*|__|\*|_)\s*/, '').replace(/\s*(\*\*|__|\*|_)$/, '').trim();
}

/**
 * Find a label on a line. Plain match first; if that fails, strip markdown
 * decoration and try again. Decoration is only removed when a label remains.
 */
export function findLabel(line: string, vocab: Vocabulary): LabelMatch | null {
  const direct = matchLabel(line, vocab);
  if (direct) return { ...direct, value: direct.value.trim() };
  const stripped = stripDecoration(line);
  if (stripped === line) return null;
  const m = matchLabel(stripped, vocab);
  return m ? { ...m, value: cleanDecoratedValue(m.value) } : null;
}

export function isEndCode(line: string): boolean {
  return END_CODE_RE.test(stripDecoration(line.trim()));
}

/**
 * Tokenize a file. Blank lines are dropped everywhere, including inside CODE
 * blocks, so extra blank lines from Word never change the result. Lines inside
 * CODE blocks keep their indentation.
 */
export function tokenize(raw: string, vocab: Vocabulary, opts: TokenizeOptions): Token[] {
  const tokens: Token[] = [];
  const lines = splitLines(raw);
  let code: Extract<Token, { kind: 'code' }> | null = null;

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const spaced = cleanSpaces(lines[i]!);
    const folded = foldTypography(spaced);

    if (code) {
      if (isEndCode(folded)) {
        code.closed = true;
        trimTrailingBlank(code.lines);
        tokens.push(code);
        code = null;
      } else if (folded.trim() !== '') {
        // Blank lines are dropped even in code: Word and Google Docs add them on paste (DECISIONS.md).
        code.lines.push(folded.replace(/\s+$/, ''));
      }
      continue;
    }

    const trimmedFolded = folded.trim();
    if (trimmedFolded === '') continue;

    const label = findLabel(trimmedFolded, vocab);
    if (label && label.name === 'code') {
      code = { kind: 'code', lang: label.value, lines: [], line: lineNo, closed: false };
      continue;
    }
    if (label) {
      tokens.push({ kind: 'label', name: label.name, ...(label.arg !== undefined ? { arg: label.arg } : {}), value: label.value, line: lineNo, raw: trimmedFolded });
      continue;
    }
    const text = opts.foldAll ? trimmedFolded : spaced.trim();
    tokens.push({ kind: 'text', text, line: lineNo });
  }
  if (code) {
    trimTrailingBlank(code.lines);
    tokens.push(code);
  }
  return tokens;
}

function trimTrailingBlank(lines: string[]) {
  while (lines.length && lines[0] === '') lines.shift();
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
}

/** Render a code token back into the labeled-line form used inside values. */
export function codeToText(t: Extract<Token, { kind: 'code' }>): string {
  return [`CODE:${t.lang ? ' ' + t.lang : ''}`, ...t.lines, 'END CODE'].join('\n');
}
