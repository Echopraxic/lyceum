import { appFetch } from '../native';
import DOMPurify from 'dompurify';
import { useEffect, useState } from 'react';
import { Loading, Notice } from './States';

let hooked = false;
function sanitizer() {
  if (!hooked) {
    hooked = true;
    DOMPurify.addHook('afterSanitizeAttributes', (node) => {
      if (node.tagName === 'A') {
        const href = node.getAttribute('href') ?? '';
        if (!/^(https?:|mailto:|#)/i.test(href)) node.removeAttribute('href');
        else if (!href.startsWith('#')) {
          node.setAttribute('target', '_blank');
          node.setAttribute('rel', 'noopener noreferrer');
        }
      }
      if (node.tagName === 'IMG') {
        // Word images arrive embedded; anything else would load from the network.
        const src = node.getAttribute('src') ?? '';
        if (!/^data:image\/(png|jpe?g|gif|webp|bmp);/i.test(src)) node.removeAttribute('src');
        if (!node.hasAttribute('alt')) node.setAttribute('alt', '');
      }
    });
  }
  return DOMPurify;
}

export function sanitizeDocHtml(html: string): string {
  return sanitizer().sanitize(html, {
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe', 'object', 'embed', 'svg', 'math'],
    FORBID_ATTR: ['style', 'class', 'id'],
  });
}

type Load = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ok'; html: string };

/** A Word reading without Lyceum labels, shown as Word laid it out (headings, lists, tables, images). */
export function DocxView({ url, onReady, fallback }: { url: string; onReady: () => void; fallback: React.ReactNode }) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  useEffect(() => {
    let alive = true;
    setLoad({ state: 'loading' });
    appFetch(url)
      .then(async (r) => {
        if (!r.ok) throw new Error(`The server answered ${r.status}.`);
        const j = (await r.json()) as { html: string };
        if (alive) setLoad({ state: 'ok', html: sanitizeDocHtml(j.html) });
      })
      .catch((e: unknown) => alive && setLoad({ state: 'error', message: e instanceof Error ? e.message : String(e) }));
    return () => {
      alive = false;
    };
  }, [url]);

  useEffect(() => {
    if (load.state !== 'loading') onReady();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load.state]);

  if (load.state === 'loading') return <Loading label="Opening the Word file…" />;
  if (load.state === 'error')
    return (
      <>
        <Notice kind="warn" title="Couldn't show the Word layout, so this is the plain text.">
          <p>{load.message === 'Failed to fetch' ? 'This file isn’t on this device. Download the course from its page while connected to the computer, then it opens offline.' : load.message}</p>
        </Notice>
        {fallback}
      </>
    );
  return <div className="docx" dangerouslySetInnerHTML={{ __html: load.html }} />;
}
