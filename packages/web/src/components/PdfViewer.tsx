import { isNative } from '../native';
// The legacy build: the standard one needs a browser engine newer than many phones have.
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Loading, Notice } from './States';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

interface Props {
  url: string;
  title: string;
  initialPage: number | null;
  onReady: () => void;
  onPage: (page: number, pages: number) => void;
}

/** One page at a time, rendered to a canvas, with page and zoom controls. */
export function PdfViewer({ url, title, initialPage, onReady, onPage }: Props) {
  const [doc, setDoc] = useState<pdfjs.PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  /** null = fit to width. */
  const [zoom, setZoom] = useState<number | null>(null);
  const [fitScale, setFitScale] = useState(1);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    // One whole-file request, so a copy downloaded to the phone (a full response in Cache Storage) works offline.
    const task = pdfjs.getDocument({ url, disableRange: true, disableStream: true });
    task.promise
      .then((d) => {
        if (!alive) return;
        const start = initialPage && initialPage <= d.numPages ? initialPage : 1;
        setDoc(d);
        setPage(start);
        setPageInput(String(start));
        onReady();
      })
      .catch((e: unknown) => {
        if (!alive) return;
        const message = e instanceof Error ? e.message : String(e);
        // Offline and not downloaded: say how to get it, not pdf.js's network error.
        setError(/fetch|network|unexpected server response \(0\)/i.test(message) ? 'This file isn’t on this device. Download the course from its page while connected to the computer, then it opens offline.' : message);
        onReady();
      });
    return () => {
      alive = false;
      void task.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  // Fit-to-width follows the column width.
  useEffect(() => {
    const box = boxRef.current;
    if (!box || !doc) return;
    let cancelled = false;
    const measure = () => {
      void doc.getPage(page).then((p) => {
        if (cancelled) return;
        const w = p.getViewport({ scale: 1 }).width;
        setFitScale(Math.max(0.25, (box.clientWidth - 2) / w));
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    return () => {
      cancelled = true;
      ro.disconnect();
    };
  }, [doc, page]);

  const scale = zoom ?? fitScale;

  useEffect(() => {
    if (!doc || !canvasRef.current) return;
    let task: ReturnType<pdfjs.PDFPageProxy['render']> | null = null;
    let cancelled = false;
    void doc.getPage(page).then((p) => {
      const canvas = canvasRef.current;
      if (cancelled || !canvas) return;
      const ratio = window.devicePixelRatio || 1;
      const vp = p.getViewport({ scale: scale * ratio });
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      canvas.style.width = `${Math.floor(vp.width / ratio)}px`;
      canvas.style.height = `${Math.floor(vp.height / ratio)}px`;
      task = p.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport: vp });
      task.promise.catch(() => {});
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, page, scale]);

  const go = useCallback(
    (n: number) => {
      if (!doc) return;
      const p = Math.min(doc.numPages, Math.max(1, n));
      setPage(p);
      setPageInput(String(p));
      onPage(p, doc.numPages);
      window.scrollTo({ top: 0 });
    },
    [doc, onPage],
  );

  const zoomBy = (dir: 1 | -1) => {
    const cur = scale;
    const next = dir > 0 ? ZOOMS.find((z) => z > cur + 0.01) : [...ZOOMS].reverse().find((z) => z < cur - 0.01);
    if (next) setZoom(next);
  };

  if (error)
    return (
      <Notice kind="error" title="This PDF couldn't be opened.">
        <p>{error}</p>
        {isNative() ? (
          <p>Download the course from its page while this phone can reach your computer, then the PDF opens offline.</p>
        ) : (
          <p>
            <a href={url} target="_blank" rel="noopener noreferrer">
              Open the file in a new tab
            </a>
          </p>
        )}
      </Notice>
    );
  if (!doc) return <Loading label="Opening the PDF…" />;

  return (
    <div className="pdf">
      <div className="pdf-toolbar" role="toolbar" aria-label="PDF controls">
        <button type="button" className="button button-quiet" onClick={() => go(page - 1)} disabled={page <= 1}>
          ‹<span className="pdf-label"> Previous page</span>
        </button>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number.parseInt(pageInput, 10);
            if (Number.isFinite(n)) go(n);
            else setPageInput(String(page));
          }}
        >
          <label>
            Page{' '}
            <input
              inputMode="numeric"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              onBlur={() => setPageInput(String(page))}
              aria-label={`Page number, 1 to ${doc.numPages}`}
            />{' '}
            of {doc.numPages}
          </label>
        </form>
        <button type="button" className="button button-quiet" onClick={() => go(page + 1)} disabled={page >= doc.numPages}>
          <span className="pdf-label">Next page </span>›
        </button>
        <span className="spacer" />
        <button type="button" className="button button-quiet" onClick={() => zoomBy(-1)} aria-label="Zoom out" disabled={scale <= ZOOMS[0]! + 0.01}>
          −
        </button>
        <span aria-live="polite" className="meta">
          {Math.round(scale * 100)}%
        </span>
        <button type="button" className="button button-quiet" onClick={() => zoomBy(1)} aria-label="Zoom in" disabled={scale >= ZOOMS[ZOOMS.length - 1]! - 0.01}>
          +
        </button>
        <button type="button" className="button button-quiet" onClick={() => setZoom(null)} disabled={zoom === null}>
          Fit width
        </button>
      </div>
      <div className="pdf-page" ref={boxRef}>
        <canvas ref={canvasRef} role="img" aria-label={`${title}, page ${page} of ${doc.numPages}`} />
      </div>
    </div>
  );
}
