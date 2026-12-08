export type TextSegment = { type: 'text'; text: string } | { type: 'math'; tex: string; display: boolean };

/**
 * Split rich text into plain text and LaTeX math.
 * `$$...$$` is display math, `$...$` inline math. To keep prices like "$5 and $10" as text, an
 * inline opening `$` must be followed by a non-space, and a closing `$` must follow a non-space
 * and not be followed by a digit (Pandoc's rule). `\$` is a literal dollar sign. Math never spans
 * a blank line.
 */
export function splitMath(input: string): TextSegment[] {
  const out: TextSegment[] = [];
  let text = '';
  const pushText = () => {
    if (text) out.push({ type: 'text', text });
    text = '';
  };
  let i = 0;
  while (i < input.length) {
    const ch = input[i]!;
    if (ch === '\\' && input[i + 1] === '$') {
      text += '$';
      i += 2;
      continue;
    }
    if (ch !== '$') {
      text += ch;
      i++;
      continue;
    }
    if (input[i + 1] === '$') {
      const end = findClose(input, i + 2, '$$');
      const tex = end === -1 ? '' : input.slice(i + 2, end);
      if (end !== -1 && tex.trim() && !tex.includes('\n\n')) {
        pushText();
        out.push({ type: 'math', tex: tex.trim(), display: true });
        i = end + 2;
      } else if (end !== -1 && !tex.trim()) {
        // "$$ $$": empty, keep the pair as text so it doesn't pair with a later $$.
        text += input.slice(i, end + 2);
        i = end + 2;
      } else {
        text += '$$';
        i += 2;
      }
      continue;
    }
    const end = findInlineClose(input, i + 1);
    if (end !== -1) {
      pushText();
      out.push({ type: 'math', tex: input.slice(i + 1, end), display: false });
      i = end + 1;
    } else {
      text += '$';
      i++;
    }
  }
  pushText();
  return out;
}

function findClose(s: string, from: number, delim: string): number {
  for (let j = from; j < s.length; j++) {
    if (s[j] === '\\') {
      j++;
      continue;
    }
    if (s.startsWith(delim, j)) return j;
  }
  return -1;
}

function findInlineClose(s: string, from: number): number {
  const first = s[from];
  if (first === undefined || /\s/.test(first) || first === '$') return -1;
  for (let j = from; j < s.length; j++) {
    const c = s[j]!;
    if (c === '\\') {
      j++;
      continue;
    }
    if (c === '\n' && s[j + 1] === '\n') return -1;
    if (c === '$') {
      // Inline math never crosses a $$ delimiter.
      if (s[j + 1] === '$') return -1;
      if (/\s/.test(s[j - 1]!) || /\d/.test(s[j + 1] ?? '')) continue;
      return j;
    }
  }
  return -1;
}
