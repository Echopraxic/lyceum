import { cleanSpaces, foldTypography } from './text';

export type NumberResult = { ok: true; value: number } | { ok: false; message: string };

const SUPERSCRIPT: Record<string, string> = {
  '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9',
  '⁻': '-', '⁺': '+',
};

// A plain decimal: optional sign, digits with optional thousands commas, optional fraction.
const DECIMAL = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?\.?$/;

function parseDecimal(s: string): NumberResult {
  if (!/\d/.test(s) || !DECIMAL.test(s)) {
    if (/\d,\d/.test(s)) return { ok: false, message: 'use a dot for decimals; commas only separate thousands (1,234)' };
    return { ok: false, message: `"${s}" is not a number` };
  }
  if (/^[+-]?0,/.test(s)) return { ok: false, message: 'use a dot for decimals; commas only separate thousands (1,234)' };
  const value = Number(s.replace(/,/g, ''));
  return Number.isFinite(value) ? { ok: true, value } : { ok: false, message: `"${s}" is not a number` };
}

/**
 * Parse a number typed by the learner or written in an answer key.
 * Accepts thousands commas, fractions (3/4, 1 1/2, ½), scientific notation
 * (1.5e-3, 1.5×10^-3, 1.5 x 10^-3, 1.5*10^-3, 1.5·10⁻³) and Unicode minus.
 */
export function parseNumber(input: string): NumberResult {
  let s = foldTypography(cleanSpaces(input)).trim();
  s = s.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺]+/g, (m) => '^' + [...m].map((c) => SUPERSCRIPT[c]).join(''));
  s = s.replace(/\^\^/g, '^');
  if (s === '') return { ok: false, message: 'no number given' };

  // Scientific notation with an explicit power of ten.
  const sciMatch = /^(.+?)\s*[x×*·]\s*10\s*\^\s*\(?\s*([+-]?\d+)\s*\)?$/i.exec(s);
  if (sciMatch) {
    const mant = parseNumber(sciMatch[1]!);
    if (!mant.ok) return mant;
    return finite(mant.value * Math.pow(10, Number(sciMatch[2])), s);
  }
  const pow = /^([+-]?)10\s*\^\s*\(?\s*([+-]?\d+)\s*\)?$/.exec(s);
  if (pow) return finite((pow[1] === '-' ? -1 : 1) * Math.pow(10, Number(pow[2])), s);

  // e-notation.
  const e = /^([+-]?(?:\d+\.?\d*|\.\d+))e([+-]?\d+)$/i.exec(s);
  if (e) return finite(Number(`${e[1]}e${e[2]}`), s);

  // Mixed number: 1 1/2, -2 3/4.
  const mixed = /^([+-]?)(\d+)\s+(\d+)\s*\/\s*(\d+)$/.exec(s);
  if (mixed) {
    const den = Number(mixed[4]);
    if (den === 0) return { ok: false, message: 'division by zero' };
    const v = Number(mixed[2]) + Number(mixed[3]) / den;
    return finite(mixed[1] === '-' ? -v : v, s);
  }

  // Fraction: 3/4, -1/3, 0.5/2.
  const frac = /^(.+?)\s*\/\s*(.+)$/.exec(s);
  if (frac) {
    const num = parseDecimal(frac[1]!);
    const den = parseDecimal(frac[2]!);
    if (!num.ok) return num;
    if (!den.ok) return den;
    if (den.value === 0) return { ok: false, message: 'division by zero' };
    return finite(num.value / den.value, s);
  }

  return parseDecimal(s.replace(/\s+/g, ''));
}

function finite(value: number, s: string): NumberResult {
  return Number.isFinite(value) ? { ok: true, value } : { ok: false, message: `"${s}" is not a number` };
}

/** True when the string looks like a number on its own (used for TYPE inference). */
export function isNumeric(s: string): boolean {
  return parseNumber(s).ok;
}
