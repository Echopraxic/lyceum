import { useEffect, useRef, type RefObject } from 'react';
import type { ReadingPosition } from '@lyceum/core';

/** How long the page must stay still before a scroll position is recorded. */
export const SETTLE_MS = 10_000;
/** Smaller moves than this are not worth an event. */
const MIN_MOVE = 0.03;

function maxScroll(): number {
  return Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
}

function headings(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('h1, h2, h3'));
}

function headingAt(root: HTMLElement, y: number): HTMLElement | null {
  let current: HTMLElement | null = null;
  for (const h of headings(root)) {
    if (h.getBoundingClientRect().top + window.scrollY <= y + 8) current = h;
    else break;
  }
  return current;
}

const text = (h: HTMLElement | null) => (h?.textContent ?? '').trim().slice(0, 300);

/**
 * Remember where the learner is in a text reading and bring them back there.
 * The fraction of the page is the position; the heading above it is a check that survives
 * small edits to the file (if the fraction now lands in another section, the heading wins).
 */
export function useReadingPosition(opts: {
  articleRef: RefObject<HTMLElement | null>;
  saved: ReadingPosition | undefined;
  /** True once the article's content is on screen. */
  ready: boolean;
  /** False for PDFs and readings that are already done. */
  restore: boolean;
  enabled: boolean;
  save: (fraction: number, anchor: string | undefined) => void;
  onRestored: (restored: boolean) => void;
}) {
  const { articleRef, saved, ready, restore, enabled } = opts;
  const latest = useRef(opts);
  latest.current = opts;
  const lastSaved = useRef<number | null>(saved?.fraction ?? null);
  const touched = useRef(false);
  const restoredOnce = useRef(false);
  /** Scrolls before this time were made by restoring, not by the learner. */
  const ignoreUntil = useRef(0);

  // Restore once, after the content is laid out.
  useEffect(() => {
    if (!ready || restoredOnce.current) return;
    restoredOnce.current = true;
    const root = articleRef.current;
    if (!restore || !saved || !root || saved.fraction < 0.01) {
      latest.current.onRestored(false);
      return;
    }
    requestAnimationFrame(() => {
      let y = saved.fraction * maxScroll();
      if (saved.anchor) {
        const target = headings(root).find((h) => text(h) === saved.anchor);
        const landed = headingAt(root, y);
        if (target && text(landed) !== saved.anchor) y = target.getBoundingClientRect().top + window.scrollY - 72;
      }
      ignoreUntil.current = Date.now() + 400;
      window.scrollTo({ top: y });
      latest.current.onRestored(true);
    });
  }, [ready, restore, saved, articleRef]);

  useEffect(() => {
    if (!enabled || !ready) return;
    let timer: number | undefined;
    let frame = 0;
    // Measured on every scroll, because by the time the page unmounts its DOM is gone.
    let current: { fraction: number; anchor: string } | null = null;
    const measure = () => {
      frame = 0;
      const root = articleRef.current;
      if (!root) return;
      const max = maxScroll();
      current = {
        fraction: max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0,
        anchor: text(headingAt(root, window.scrollY + 1)),
      };
    };
    const record = () => {
      window.clearTimeout(timer);
      if (!touched.current || !current) return;
      const { fraction, anchor } = current;
      // Opening a reading and leaving from the top is not a position worth keeping.
      if (lastSaved.current === null && fraction < 0.01) return;
      if (lastSaved.current !== null && Math.abs(fraction - lastSaved.current) < MIN_MOVE) return;
      lastSaved.current = fraction;
      latest.current.save(fraction, anchor || undefined);
    };
    const onScroll = () => {
      if (Date.now() < ignoreUntil.current) return;
      touched.current = true;
      if (!frame) frame = requestAnimationFrame(measure);
      window.clearTimeout(timer);
      timer = window.setTimeout(record, SETTLE_MS);
    };
    const onHide = () => {
      if (document.visibilityState === 'hidden') record();
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', record);
    return () => {
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', record);
      if (frame) cancelAnimationFrame(frame);
      // Leaving the reading counts as a pause.
      record();
    };
  }, [enabled, ready, articleRef]);
}
