// Groups a token stream into labeled fields whose values span lines.

import { codeToText, type Token } from './tokenize';

export interface Field {
  name: string;
  arg?: string;
  /** Whole value: text after the colon plus continuation lines, joined by \n. */
  value: string;
  line: number;
  /** The label line as written (folded). */
  raw: string;
  /** Continuation lines only (after the label line). */
  tail: string[];
}

/**
 * Group tokens into fields. A value runs until the next label: text lines and
 * code blocks append to it. Lines before the first label are returned as preamble.
 */
export function groupFields(tokens: Token[]): { preamble: string[]; fields: Field[] } {
  const preamble: string[] = [];
  const fields: Field[] = [];
  let current: { field: Field; first: string } | null = null;
  const flush = () => {
    if (current) {
      current.field.value = [current.first, ...current.field.tail].filter((p) => p !== '').join('\n');
      fields.push(current.field);
    }
  };
  for (const t of tokens) {
    if (t.kind === 'label') {
      flush();
      current = {
        field: { name: t.name, ...(t.arg !== undefined ? { arg: t.arg } : {}), value: '', line: t.line, raw: t.raw, tail: [] },
        first: t.value,
      };
    } else {
      const text = t.kind === 'text' ? t.text : codeToText(t);
      if (current) current.field.tail.push(text);
      else preamble.push(text);
    }
  }
  flush();
  return { preamble, fields };
}

/** Turn a field back into plain text and append it to the previous field's value. */
export function mergeIntoPrevious(prev: Field, f: Field) {
  const extra = [f.raw, ...f.tail];
  prev.tail.push(...extra);
  prev.value = [prev.value, ...extra].filter((p) => p !== '').join('\n');
}
