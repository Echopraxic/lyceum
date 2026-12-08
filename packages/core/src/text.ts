// Text normalization shared by every parser. Pure functions only.

/** Characters that behave like spaces or should vanish. */
const SPACE_LIKE = /[\u00A0\u2007\u202F\u2000-\u200A\u3000\t]/g;
const INVISIBLE = /[\u200B-\u200D\u2060\uFEFF\u00AD]/g;

/**
 * Split raw file text into lines. Handles \r\n, \r, Unicode line and
 * paragraph separators and Word's vertical tab (soft line break).
 */
export function splitLines(raw: string): string[] {
  return raw.replace(/^\uFEFF/, '').split(/\r\n|\r|\n|\u2028|\u2029|\v/);
}

/** Replace space-like characters with plain spaces and remove invisible ones. Does not trim. */
export function cleanSpaces(line: string): string {
  return line.replace(INVISIBLE, '').replace(SPACE_LIKE, (c) => (c === '\t' ? '\t' : ' '));
}

const VULGAR: Record<string, string> = {
  '¼': '1/4', '½': '1/2', '¾': '3/4', '⅓': '1/3', '⅔': '2/3', '⅕': '1/5', '⅖': '2/5',
  '⅗': '3/5', '⅘': '4/5', '⅙': '1/6', '⅚': '5/6', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8',
};
const VULGAR_RE = new RegExp(`(\\d?)([${Object.keys(VULGAR).join('')}])`, 'g');

/**
 * Undo the typography that Word, Google Docs and chat apps apply, so a pasted
 * copy reads exactly like the plain-text original. See DECISIONS.md.
 */
export function foldTypography(s: string): string {
  return s
    .replace(/[‘’‚‛′´]/g, "'")
    .replace(/[“”„‟″«»]/g, '"')
    .replace(/—|―/g, '--')
    .replace(/[‐‑‒–−﹣－]/g, '-')
    .replace(/…/g, '...')
    .replace(VULGAR_RE, (_m, digit: string, frac: string) => (digit ? `${digit} ${VULGAR[frac]}` : VULGAR[frac]!));
}

/** Collapse runs of whitespace and trim. */
export function collapseWhitespace(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/**
 * Stable 64-bit-ish hash (two 32-bit lanes, cyrb53 style) as 16 hex chars.
 * Pure JS so Node and browsers agree without Web Crypto.
 */
export function hashString(s: string): string {
  let h1 = 0xdeadbeef ^ 0;
  let h2 = 0x41c6ce57 ^ 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, '0');
  return hex(h2) + hex(h1);
}

/** Hash of a question's text used by question_corrected. Survives re-saving in Word. */
export function questionHash(text: string): string {
  return hashString(collapseWhitespace(foldTypography(cleanSpaces(text.normalize('NFC')))));
}
