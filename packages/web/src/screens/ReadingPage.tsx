import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { extensionOf, isDone, type Course, type CourseItem, type CourseState, type Source } from '@lyceum/core';
import { api, SOURCE_LABELS, type SourceStatus } from '../api';
import { useApp } from '../app-state';
import { isTracked, typeLabel } from '../items';
import { TestPage } from './TestPage';
import { DocxView } from '../components/DocxView';
import { PdfViewer } from '../components/PdfViewer';
import { CodeBlock, MathText } from '../components/RichText';
import { Loading, Notice } from '../components/States';
import { Link, coursePath, itemPath } from '../router';
import { useReadingPosition } from '../use-position';
import { issueText } from './CoursePage';
import { NotFound } from './NotFound';

const SCALES = [0.9, 1, 1.1, 1.2, 1.3, 1.4];
const SCALE_KEY = 'lyceum.textScale';
const OUTLINE_KEY = 'lyceum.outline';
const NARROW = '(max-width: 900px)';

function useTextScale(): [number, (n: number) => void] {
  const [scale, setScale] = useState(() => {
    const v = Number(localStorage.getItem(SCALE_KEY));
    return SCALES.includes(v) ? v : 1;
  });
  const set = (n: number) => {
    setScale(n);
    localStorage.setItem(SCALE_KEY, String(n));
  };
  return [scale, set];
}

function useOutline(): [boolean, (open: boolean) => void] {
  const narrow = window.matchMedia(NARROW).matches;
  const [open, setOpen] = useState(() => (narrow ? false : localStorage.getItem(OUTLINE_KEY) !== 'closed'));
  const set = (v: boolean) => {
    setOpen(v);
    if (!window.matchMedia(NARROW).matches) localStorage.setItem(OUTLINE_KEY, v ? 'open' : 'closed');
  };
  return [open, set];
}

function fileUrl(course: Course, item: CourseItem, html = false): string {
  return `/api/files/${encodeURIComponent(course.id)}/${encodeURIComponent(item.fileName ?? '')}${html ? '?format=html' : ''}`;
}

function Outline({ course, cs, currentId, onClose }: { course: Course; cs: CourseState | undefined; currentId: string; onClose: () => void }) {
  return (
    <nav className="outline" id="outline" aria-label="Course outline">
      <div className="outline-head">
        <Link className="outline-course" href={coursePath(course.id)}>
          {course.title}
        </Link>
        <button type="button" className="button button-quiet" onClick={onClose} aria-label="Hide outline">
          ✕
        </button>
      </div>
      {course.plan.modules.map((m) => {
        const items = course.items.filter((it) => it.moduleNumber === m.number && isTracked(it));
        if (!items.length) return null;
        return (
          <div className="outline-module" key={m.number}>
            <div className="outline-module-title">
              {m.number}. {m.title}
            </div>
            <ul>
              {items.map((it) => {
                const done = isDone(cs, it.id);
                return (
                  <li key={it.id}>
                    <Link href={itemPath(course.id, it.id)} aria-current={it.id === currentId ? 'page' : undefined}>
                      <span className="outline-check" aria-hidden="true">
                        {done ? '✓' : ''}
                      </span>
                      <span>
                        {it.title}
                        {it.type !== 'reading' && <span className="outline-type"> · {typeLabel(it.type)}</span>}
                        {done && <span className="visually-hidden"> (done)</span>}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

function Blocks({ item }: { item: CourseItem }) {
  const blocks = item.reading?.blocks ?? [];
  if (!blocks.length) return <p className="meta">This reading is empty.</p>;
  return (
    <>
      {blocks.map((b, i) =>
        b.type === 'heading' ? (
          <h2 key={i}>
            <MathText text={b.text} />
          </h2>
        ) : b.type === 'code' ? (
          <CodeBlock key={i} lang={b.lang} code={b.code} />
        ) : (
          <p key={i}>
            <MathText text={b.text} />
          </p>
        ),
      )}
    </>
  );
}

/** Crossref results for a reading's sources; every source is "not checked" until the server answers. */
function useSourceCheck(sources: readonly Source[]): (SourceStatus | null)[] {
  const [results, setResults] = useState<(SourceStatus | null)[]>(() => sources.map(() => null));
  const key = sources.map((s) => `${s.title}|${s.link}`).join(' ~ ');
  useEffect(() => {
    if (!sources.length) return;
    let alive = true;
    api<{ results: { status: SourceStatus }[] }>('/api/sources/check', { sources: sources.map((s) => ({ title: s.title, link: s.link })) })
      .then((r) => alive && setResults(r.results.map((x) => x.status)))
      .catch(() => alive && setResults(sources.map(() => 'not-checked')));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return results;
}

function Sources({ item }: { item: CourseItem }) {
  const sources = item.reading?.sources ?? [];
  const checks = useSourceCheck(sources);
  if (!sources.length) return null;
  return (
    <section className="sources" aria-labelledby="sources-title">
      <h2 className="section-title" id="sources-title">
        Sources
      </h2>
      <p className="source-note">Listed by the course author. Lyceum looks up DOIs on Crossref; a source that is not found or not checked has not been verified.</p>
      <ol>
        {sources.map((s, i) => {
          const link = /^https?:\/\//i.test(s.link) ? s.link : null;
          return (
            <li key={i}>
              <span className="source-check" data-status={checks[i] ?? 'checking'}>
                {checks[i] ? SOURCE_LABELS[checks[i]!] : 'Checking…'}
              </span>{' '}
              <span className="source-title">{s.title}</span>
              {(s.authors || s.year) && <span>. {[s.authors, s.year && `(${s.year})`].filter(Boolean).join(' ')}</span>}
              {link && (
                <>
                  {' '}
                  <a href={link} target="_blank" rel="noopener noreferrer">
                    Link<span className="visually-hidden"> to {s.title} (opens in a new tab)</span>
                  </a>
                </>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function ItemPage({ courseId, itemId }: { courseId: string; itemId: string }) {
  const { state, courses, client } = useApp();
  const course = courses?.find((c) => c.id === courseId);
  const item = course?.items.find((it) => it.id === itemId);

  useEffect(() => {
    document.title = item && course ? `${item.title} · ${course.title}` : 'Lyceum';
  }, [item, course]);

  if (!courses || !state) return <main id="main" className="page"><Loading /></main>;
  if (!course) return <NotFound what="course" />;
  if (!item) return <NotFound what="item" />;
  // Test files never open as readings.
  if (item.type !== 'reading') return <TestPage key={`${course.id}/${item.id}`} course={course} item={item} cs={state.courses[course.id]} client={client} />;
  // A fresh component per reading, so position and loading state never leak between readings.
  return <Reader key={`${course.id}/${item.id}`} course={course} item={item} cs={state.courses[course.id]} client={client} />;
}

function Reader({ course, item, cs, client }: { course: Course; item: CourseItem; cs: CourseState | undefined; client: ReturnType<typeof useApp>['client'] }) {
  const [scale, setScale] = useTextScale();
  const [outlineOpen, setOutlineOpen] = useOutline();
  const articleRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const done = isDone(cs, item.id);
  // The saved position as it was when the page opened; later events don't move the reader.
  const [saved] = useState(() => cs?.positions[item.id]);
  const [resumed, setResumed] = useState(false);

  const isPdf = item.readingFormat === 'pdf';
  const isWordLayout = !isPdf && !!item.fileName && extensionOf(item.fileName) === '.docx' && item.reading?.templated === false;
  const [ready, setReady] = useState(!isPdf && !isWordLayout);
  const markReady = useCallback(() => setReady(true), []);

  const visible = useMemo(() => course.items.filter(isTracked), [course]);
  const index = visible.findIndex((it) => it.id === item.id);
  const prev = index > 0 ? visible[index - 1] : undefined;
  const next = index >= 0 && index < visible.length - 1 ? visible[index + 1] : undefined;

  useEffect(() => {
    if (!saved || done) window.scrollTo({ top: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useReadingPosition({
    articleRef,
    saved,
    ready,
    restore: !isPdf && !done,
    enabled: !isPdf && item.status !== 'missing',
    save: (fraction, anchor) => void client.record(course.id, 'reading_position', { itemId: item.id, fraction, ...(anchor ? { anchor } : {}) }),
    onRestored: setResumed,
  });

  const pdfTimer = useRef<number | undefined>(undefined);
  const pendingPage = useRef<{ page: number; pages: number } | null>(null);
  const flushPage = useCallback(() => {
    window.clearTimeout(pdfTimer.current);
    const p = pendingPage.current;
    pendingPage.current = null;
    if (p) void client.record(course.id, 'reading_position', { itemId: item.id, fraction: p.pages > 1 ? (p.page - 1) / (p.pages - 1) : 0, page: p.page });
  }, [client, course.id, item.id]);
  const onPdfPage = useCallback(
    (page: number, pages: number) => {
      pendingPage.current = { page, pages };
      window.clearTimeout(pdfTimer.current);
      pdfTimer.current = window.setTimeout(flushPage, 4000);
    },
    [flushPage],
  );
  useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && flushPage();
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      flushPage();
    };
  }, [flushPage]);

  // Escape closes the outline when it covers the text on small screens.
  useEffect(() => {
    if (!outlineOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && window.matchMedia(NARROW).matches) {
        setOutlineOpen(false);
        toggleRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outlineOpen]);

  const closeIfNarrow = () => {
    if (window.matchMedia(NARROW).matches) setOutlineOpen(false);
  };

  const errors = item.issues.filter((i) => i.severity === 'error');

  let content;
  if (item.status === 'missing') {
    content = (
      <Notice kind="error" title="The file for this reading is missing.">
        <p>
          The course plan points to <code>{item.file}</code>, but there is no matching file in the folder <code>{course.id}</code>. Add the
          file or fix the plan; this page updates by itself.
        </p>
      </Notice>
    );
  } else if (isPdf) {
    content = <PdfViewer url={fileUrl(course, item)} title={item.title} initialPage={done ? 1 : (saved?.page ?? null)} onReady={markReady} onPage={onPdfPage} />;
  } else if (isWordLayout) {
    content = <DocxView url={fileUrl(course, item, true)} onReady={markReady} fallback={<Blocks item={item} />} />;
  } else {
    content = <Blocks item={item} />;
  }

  return (
    <div className="reader" data-outline={outlineOpen ? 'open' : 'closed'} style={{ ['--reading-scale' as string]: scale }}>
      {outlineOpen && <Outline course={course} cs={cs} currentId={item.id} onClose={() => setOutlineOpen(false)} />}
      <div className="outline-backdrop" onClick={() => setOutlineOpen(false)} aria-hidden="true" />
      <main id="main" className="reader-main">
        <div className="reader-toolbar">
          <button
            ref={toggleRef}
            type="button"
            className="button button-quiet"
            aria-expanded={outlineOpen}
            aria-controls="outline"
            onClick={() => setOutlineOpen(!outlineOpen)}
          >
            {outlineOpen ? 'Hide outline' : 'Outline'}
          </button>
          <span className="spacer" />
          {!isPdf && (
            <div className="text-size" role="group" aria-label="Text size">
              <button type="button" onClick={() => setScale(SCALES[SCALES.indexOf(scale) - 1]!)} disabled={scale <= SCALES[0]!} aria-label="Smaller text">
                A−
              </button>
              <button
                type="button"
                onClick={() => setScale(SCALES[SCALES.indexOf(scale) + 1]!)}
                disabled={scale >= SCALES[SCALES.length - 1]!}
                aria-label="Larger text"
              >
                A+
              </button>
            </div>
          )}
        </div>

        {resumed && (
          <p className="resume-note" role="status">
            Picked up where you left off.{' '}
            <button
              type="button"
              className="link-button"
              onClick={() => {
                window.scrollTo({ top: 0 });
                setResumed(false);
              }}
            >
              Back to the top
            </button>
          </p>
        )}

        <article className="article" ref={articleRef} aria-labelledby="reading-title">
          <p className="article-kicker">
            <Link href={coursePath(course.id)} onClick={closeIfNarrow}>
              {course.title}
            </Link>{' '}
            · Module {item.moduleNumber} · about {item.minutes} min
          </p>
          <h1 className="article-title" id="reading-title">
            {item.title}
          </h1>
          {errors.length > 0 && item.status !== 'missing' && (
            <Notice kind="warn" title="Parts of this file couldn't be read as written.">
              <ul>
                {errors.slice(0, 8).map((i, n) => (
                  <li key={n}>{issueText(i)}</li>
                ))}
              </ul>
            </Notice>
          )}
          {content}
        </article>

        {!isPdf && <Sources item={item} />}

        <footer className="reader-footer">
          {item.status !== 'missing' &&
            (done ? (
              <div className="complete-box">
                <span className="complete-done" role="status">
                  ✓ Completed
                </span>
                <button type="button" className="button button-quiet" onClick={() => void client.record(course.id, 'item_reopened', { itemId: item.id })}>
                  Mark as not done
                </button>
              </div>
            ) : (
              <div className="complete-box">
                <button type="button" className="button" onClick={() => void client.record(course.id, 'item_completed', { itemId: item.id })}>
                  Mark complete
                </button>
                <span className="meta">When you have finished this reading.</span>
              </div>
            ))}
          {(prev || next) && (
            <nav className="prev-next" aria-label="Previous and next">
              {prev && (
                <Link href={itemPath(course.id, prev.id)}>
                  <span className="dir">Previous</span>
                  {prev.title}
                </Link>
              )}
              {next && (
                <Link className="next" href={itemPath(course.id, next.id)}>
                  <span className="dir">Next</span>
                  {next.title}
                </Link>
              )}
            </nav>
          )}
        </footer>
      </main>
    </div>
  );
}
