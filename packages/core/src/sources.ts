// Helpers for the source check (guide section 7): find a DOI in a LINK value and
// compare a cited title with the one Crossref returns. The lookup itself is on the server.

import { foldTypography } from './text';

/** The DOI in a link (doi.org URL, "doi:" prefix or a bare 10.x/...), lowercased, or null. */
export function doiFromLink(link: string): string | null {
  let s = link.trim();
  try {
    s = decodeURIComponent(s);
  } catch {
    // keep as is
  }
  const m = /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/\S+)$/i.exec(s);
  if (!m) return null;
  return m[1]!.replace(/[.,;]+$/, '').toLowerCase();
}

const STOP = new Set(['a', 'an', 'the', 'and', 'of', 'in', 'on', 'for', 'to', 'with', 'at', 'by', 'from']);

function words(title: string): string[] {
  return foldTypography(title)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/<[^>]+>/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !STOP.has(w));
}

/**
 * Loose title comparison: the shorter title's words must nearly all appear in the
 * longer one, and it must cover at least half of it (so "Momentum" does not match
 * "Momentum crashes"). A missing subtitle is allowed.
 */
export function titlesMatch(cited: string, found: string): boolean {
  const a = words(cited);
  const b = words(found);
  if (!a.length || !b.length) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  const longSet = new Set(long);
  const hits = short.filter((w) => longSet.has(w)).length;
  if (hits / short.length < 0.85) return false;
  if (short.length === long.length) return true;
  // A subtitle may be missing: allow it when the shorter title is the start of the longer one, minus punctuation.
  const prefix = long.slice(0, short.length).join(' ') === short.join(' ');
  return prefix ? short.length >= 3 || short.length / long.length > 0.5 : short.length / long.length >= 0.6;
}
