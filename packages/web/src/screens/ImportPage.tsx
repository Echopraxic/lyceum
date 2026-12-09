import { useEffect, useRef, useState } from 'react';
import type { ImportAction, ImportKind, Issue } from '@lyceum/core';
import { api, ApiError, copyText, SOURCE_LABELS, type SourceStatus } from '../api';
import { useApp } from '../app-state';
import { Notice } from '../components/States';
import { Link, coursePath } from '../router';

interface PreviewFile {
  name: string;
  target: string | null;
  action: ImportAction;
  replaces: string[];
  kind: ImportKind;
  complete: boolean;
  reason?: string;
  notes: string[];
  issues: Issue[];
}

interface PreviewSource {
  file: string;
  title: string;
  authors: string;
  year: string;
  link: string;
  status: SourceStatus;
  foundTitle?: string;
}

interface Preview {
  files: PreviewFile[];
  courseTitle: string | null;
  suggestedId: string | null;
  courseId: string | null;
  isNew: boolean;
  folderProblem: string | null;
  needsCourse: boolean;
  problems: string[];
  version: string;
  itemCount: number;
  sources: PreviewSource[];
}

const KIND_LABEL: Record<ImportKind, string> = { plan: 'Course plan', reading: 'Reading', assessment: 'Test or homework', unlisted: 'Not in the plan' };

function actionLabel(f: PreviewFile): string {
  switch (f.action) {
    case 'create':
      return 'New file';
    case 'replace':
      return 'Replaces a file';
    case 'unchanged':
      return 'Unchanged';
    default:
      return 'Not saved';
  }
}

function CoursePrompt() {
  const [text, setText] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'copied' | 'blocked' | 'error'>('idle');
  const [error, setError] = useState('');
  const copy = async () => {
    try {
      const t = text ?? (await api<{ text: string }>('/api/course-prompt')).text;
      setText(t);
      setState((await copyText(t)) ? 'copied' : 'blocked');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState('error');
    }
  };
  return (
    <section className="card import-step" aria-labelledby="prompt-title">
      <h2 className="import-step-title" id="prompt-title">
        1. Ask a chat assistant for a course
      </h2>
      <p>Copy the course prompt, fill in the five lines under MY COURSE, and paste it into any chat assistant. Say NEXT after each file until it says COURSE COMPLETE.</p>
      <p>
        <button type="button" className="button button-secondary" onClick={() => void copy()}>
          Copy the course prompt
        </button>{' '}
        <span role="status" className="meta">
          {state === 'copied' ? 'Copied.' : state === 'blocked' ? 'Copying was blocked; select the text below and copy it.' : state === 'error' ? error : ''}
        </span>
      </p>
      {text !== null && (
        <details open={state === 'blocked' || undefined}>
          <summary>Show the prompt</summary>
          <textarea className="prompt-box" readOnly rows={10} value={text} aria-label="Course prompt" onFocus={(e) => e.currentTarget.select()} />
        </details>
      )}
    </section>
  );
}

function IssueList({ issues }: { issues: Issue[] }) {
  if (!issues.length) return null;
  return (
    <ul className="import-issues">
      {issues.slice(0, 8).map((i, n) => (
        <li key={n} data-severity={i.severity}>
          <span className="visually-hidden">{i.severity === 'error' ? 'Error: ' : 'Warning: '}</span>
          {i.question !== undefined ? `Question ${i.question}: ` : ''}
          {i.message}
        </li>
      ))}
      {issues.length > 8 && <li>…and {issues.length - 8} more.</li>}
    </ul>
  );
}

function FileRow({ f }: { f: PreviewFile }) {
  const errors = f.issues.filter((i) => i.severity === 'error').length;
  return (
    <li className="import-file" data-action={f.action}>
      <div className="import-file-head">
        <span className="import-file-name">{f.name}</span>
        <span className="import-badge" data-action={f.action}>
          {actionLabel(f)}
        </span>
        {f.action !== 'skip' && <span className="meta">{KIND_LABEL[f.kind]}</span>}
        {errors > 0 && (
          <span className="import-badge" data-action="problem">
            {errors} problem{errors === 1 ? '' : 's'}
          </span>
        )}
      </div>
      {f.action === 'skip' && f.reason && <p className="import-reason">Not saved: {f.reason}</p>}
      {f.target && f.action !== 'skip' && (
        <p className="meta">
          Saved as <code>{f.target}</code>
          {f.replaces.length > 0 && (
            <>
              ; the current {f.replaces.map((r, i) => (
                <span key={r}>
                  {i > 0 ? ' and ' : ''}
                  <code>{r}</code>
                </span>
              ))}{' '}
              {f.replaces.length === 1 ? 'moves' : 'move'} to the <code>.replaced</code> folder
            </>
          )}
          .
        </p>
      )}
      {f.notes.map((n, i) => (
        <p className="meta" key={i}>
          {n.charAt(0).toUpperCase() + n.slice(1)}
        </p>
      ))}
      <IssueList issues={f.issues} />
    </li>
  );
}

function Sources({ sources }: { sources: PreviewSource[] }) {
  if (!sources.length) return null;
  return (
    <div className="import-sources">
      <h3 className="import-subtitle">Sources in the readings</h3>
      <p className="meta">DOIs are looked up on Crossref. Chat assistants sometimes invent sources, so a source that wasn't found or checked is not verified.</p>
      <ul>
        {sources.map((s, i) => (
          <li key={i}>
            <span className="source-check" data-status={s.status}>
              {SOURCE_LABELS[s.status]}
            </span>{' '}
            <span className="source-title">{s.title}</span>
            {s.year && <span className="meta"> ({s.year})</span>}
            {s.status === 'mismatch' && s.foundTitle && <span className="meta"> · Crossref has “{s.foundTitle}”</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ImportPage({ courseId }: { courseId: string | null }) {
  const { courses, client, status } = useApp();
  const course = courseId ? courses?.find((c) => c.id === courseId) : undefined;
  const [text, setText] = useState('');
  const [chosen, setChosen] = useState('');
  const [folderName, setFolderName] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [saved, setSaved] = useState<{ courseId: string; saved: string[]; replaced: string[] } | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    document.title = course ? `Paste files · ${course.title}` : 'Add a course · Lyceum';
  }, [course]);

  const target = courseId ?? (chosen || undefined);
  const request = (extra: object = {}) => ({ text, courseId: target, folderName: folderName ?? undefined, ...extra });

  const check = async (opts: { focus?: boolean } = {}) => {
    setBusy(true);
    setError('');
    setSaved(null);
    try {
      const p = await api<Preview>('/api/import/preview', request());
      setPreview(p);
      setConfirm(false);
      if (p.isNew && folderName === null && p.courseId) setFolderName(p.courseId);
      if (opts.focus !== false) requestAnimationFrame(() => resultRef.current?.focus());
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  // A changed folder name is checked again after a short pause.
  useEffect(() => {
    if (!preview?.isNew || folderName === null || folderName === preview.courseId) return;
    const t = window.setTimeout(() => void check({ focus: false }), 400);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderName]);

  const save = async () => {
    if (!preview) return;
    setBusy(true);
    setError('');
    try {
      const r = await api<{ courseId: string; saved: string[]; replaced: string[] }>('/api/import/save', request({ version: preview.version, confirmReplace: confirm }));
      setSaved(r);
      setPreview(null);
      setText('');
      setFolderName(null);
      void client.sync();
      requestAnimationFrame(() => resultRef.current?.focus());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const writes = preview?.files.filter((f) => f.action === 'create' || f.action === 'replace') ?? [];
  const replacing = writes.some((f) => f.action === 'replace');
  const blocked = !preview || !writes.length || (preview.isNew && (!!preview.folderProblem || !folderName?.trim())) || (!preview.isNew && !preview.courseId) || (replacing && !confirm);
  const savedCourse = saved ? courses?.find((c) => c.id === saved.courseId) : undefined;

  return (
    <main id="main" className="page page-narrow">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/">Courses</Link>
        {course && (
          <>
            <span aria-hidden="true"> / </span>
            <Link href={coursePath(course.id)}>{course.title}</Link>
          </>
        )}
      </nav>
      <h1 className="page-title">{course ? 'Paste files' : 'Add a course'}</h1>
      <p className="page-lede">
        {course
          ? `Paste a chat reply with FILE START and FILE END lines. The files are added to ${course.title}.`
          : 'Paste a chat reply with FILE START and FILE END lines. A reply with a course plan makes a new course; other files go into a course you choose.'}
      </p>

      {status.state === 'offline' && (
        <Notice kind="warn" title="Your computer isn’t reachable.">
          <p>Adding and reviewing courses needs Lyceum running on your computer and a connection to it.</p>
        </Notice>
      )}
      {!course && <CoursePrompt />}

      <section className="card import-step" aria-labelledby="paste-title">
        <h2 className="import-step-title" id="paste-title">
          {course ? 'Paste the reply' : '2. Paste the reply'}
        </h2>
        <label className="field">
          <span className="field-label">The chat reply, as it is. Text outside FILE START and FILE END is ignored.</span>
          <textarea
            className="paste-box"
            rows={12}
            value={text}
            spellCheck={false}
            onChange={(e) => {
              setText(e.target.value);
              setPreview(null);
              setSaved(null);
              // A different paste must not inherit the course or folder chosen for the last one.
              setChosen('');
              setFolderName(null);
            }}
          />
        </label>
        <p className="import-actions">
          <button type="button" className="button" onClick={() => void check()} disabled={!text.trim() || busy}>
            {busy && !preview ? 'Checking…' : 'Check the paste'}
          </button>
        </p>
      </section>

      <div ref={resultRef} tabIndex={-1} className="import-result" aria-live="polite">
        {error && (
          <Notice kind="error" title="That didn't work.">
            <p>{error}</p>
          </Notice>
        )}

        {saved && (
          <Notice kind="info" title={`Saved ${saved.saved.length} file${saved.saved.length === 1 ? '' : 's'}.`}>
            <p>
              {saved.saved.join(', ')}
              {saved.replaced.length > 0 && <> · moved to .replaced: {saved.replaced.join(', ')}</>}
            </p>
            <p>
              <Link href={coursePath(saved.courseId)}>Open {savedCourse?.title ?? 'the course'}</Link>
            </p>
          </Notice>
        )}

        {preview && (
          <section className="card import-step import-preview" aria-labelledby="preview-title">
            <h2 className="import-step-title" id="preview-title">
              {course ? 'Check and save' : '3. Check and save'}
            </h2>
            {preview.problems.map((p, i) => (
              <Notice key={i} kind="warn">
                <p>{p}</p>
              </Notice>
            ))}

            {preview.isNew && (
              <div className="import-course">
                <p>
                  New course: <strong>{preview.courseTitle ?? 'Untitled'}</strong>
                </p>
                <label className="field field-short">
                  <span className="field-label">Folder name</span>
                  <input value={folderName ?? ''} onChange={(e) => setFolderName(e.target.value)} spellCheck={false} autoCapitalize="off" />
                </label>
                {preview.folderProblem && <p className="field-error">{preview.folderProblem}</p>}
                {folderName !== null && !folderName.trim() && <p className="field-error">Give the course a folder name.</p>}
              </div>
            )}

            {preview.needsCourse && !courseId && (
              <div className="import-course">
                <p>There is no course plan in the paste. Which course are these files for?</p>
                <label className="field field-short">
                  <span className="field-label">Course</span>
                  <select value={chosen} onChange={(e) => setChosen(e.target.value)}>
                    <option value="">Choose a course</option>
                    {courses?.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </label>
                <p>
                  <button type="button" className="button button-secondary" onClick={() => void check()} disabled={!chosen || busy}>
                    Check again for this course
                  </button>
                </p>
              </div>
            )}

            {preview.files.length > 0 && (
              <>
                <h3 className="import-subtitle">Files found</h3>
                <ul className="import-files">
                  {preview.files.map((f, i) => (
                    <FileRow key={i} f={f} />
                  ))}
                </ul>
              </>
            )}

            <Sources sources={preview.sources} />

            {writes.length > 0 && (preview.courseId || preview.isNew) && !preview.needsCourse && (
              <div className="import-save">
                {replacing && (
                  <label className="check-row">
                    <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
                    <span>Replace the files marked “Replaces a file”. The current copies move to the course’s .replaced folder.</span>
                  </label>
                )}
                <p>
                  <button type="button" className="button" onClick={() => void save()} disabled={blocked || busy}>
                    Save {writes.length} file{writes.length === 1 ? '' : 's'}
                  </button>
                </p>
              </div>
            )}
            {preview.files.length > 0 && writes.length === 0 && <p className="meta">Nothing to save: every file is unchanged or can't be saved.</p>}
          </section>
        )}
      </div>
    </main>
  );
}
