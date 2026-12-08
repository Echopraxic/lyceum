import { isEndCode } from './tokenize';

export type RichBlock = { type: 'text'; text: string } | { type: 'code'; lang: string; code: string };

const START_RE = /^\s*code\s*:\s*([^\s]*)\s*$/i;

/**
 * Split question text, options, explanations and model answers into text and
 * `CODE: lang` ... `END CODE` blocks (the parser keeps them as lines). Math stays
 * inside text blocks; splitMath handles it.
 */
export function splitRich(input: string): RichBlock[] {
  const out: RichBlock[] = [];
  let text: string[] = [];
  let code: { lang: string; lines: string[] } | null = null;
  const flushText = () => {
    const t = text.join('\n').trim();
    if (t) out.push({ type: 'text', text: t });
    text = [];
  };
  for (const line of input.split('\n')) {
    if (code) {
      if (isEndCode(line)) {
        out.push({ type: 'code', lang: code.lang, code: code.lines.join('\n') });
        code = null;
      } else code.lines.push(line);
      continue;
    }
    const m = START_RE.exec(line);
    if (m) {
      flushText();
      code = { lang: m[1] ?? '', lines: [] };
    } else text.push(line);
  }
  if (code) out.push({ type: 'code', lang: code.lang, code: code.lines.join('\n') });
  flushText();
  return out;
}
