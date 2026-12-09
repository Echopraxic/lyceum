import { useEffect, useMemo, useRef, useState } from 'react';
import {
  baseNameOf, checkDraft, conversionPrompt, draftsFromAssessment, draftsToText, guessQuestions, linesFromText, parseAssessment,
  type AssessmentKind, type DraftQuestion, type Issue, type QuestionType, type SourceLine,
} from '@lyceum/core';
import { api, copyText } from '../api';
import { useApp } from '../app-state';
import { sanitizeDocHtml } from '../components/DocxView';
import { Loading, Notice } from '../components/States';
import { Link, addPath, coursePath, itemPath, navigate } from '../router';

interface ReviewData {
  item: { id: string; title: string; type: AssessmentKind };
  original: { name: string; format: 'docx' | 'text' | 'pdf'; html?: string; text?: string } | null;
  lines: SourceLine[];
  hasEquations: boolean;
  reviewed: { name: string; text: string } | null;
  originalNewer: boolean;
  issues: Issue[];
}

type Card = DraftQuestion & { key: number };

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const TYPES: { value: QuestionType; label: string }[] = [
  { value: 'choice', label: 'Choice (one answer)' },
  { value: 'multiple', label: 'Select all that apply' },
  { value: 'truefalse', label: 'True or false' },
  { value: 'number', label: 'Number' },
  { value: 'short', label: 'Short answer' },
  { value: 'written', label: 'Written (graded with a rubric)' },
];

let nextKey = 1;
const withKeys = (qs: DraftQuestion[]): Card[] => qs.map((q) => ({ ...q, key: nextKey++ }));
const blank = (): Card => ({
  key: nextKey++, text: '', type: null, points: 1, options: [], answer: '', tolerance: '', explanation: '', modelAnswer: '', rubric: '', flags: [],
});

function Original({ data, courseId }: { data: ReviewData; courseId: string }) {
  const o = data.original;
  const html = useMemo(() => (o?.html ? sanitizeDocHtml(o.html) : ''), [o?.html]);
  if (!o) return <p className="meta">The original file is no longer in the folder.</p>;
  const url = `/api/files/${encodeURIComponent(courseId)}/${encodeURIComponent(o.name)}`;
  return (
    <>
      <p className="meta review-original-name">
        <code>{o.name}</code> ·{' '}
        <a href={url} target="_blank" rel="noopener noreferrer">
          Open the original<span className="visually-hidden"> (opens in a new tab)</span>
        </a>
      </p>
      {o.format === 'pdf' ? (
        <Notice kind="warn" title="This is a PDF.">
          <p>PDFs can only be readings. Type or paste the questions into the cards, or convert the test with an LLM.</p>
        </Notice>
      ) : o.format === 'docx' ? (
        <div className="review-doc docx" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <pre className="review-doc review-text">{o.text}</pre>
      )}
    </>
  );
}

function OptionsEditor({ q, update }: { q: Card; update: (c: Partial<Card>) => void }) {
  const multiple = q.type === 'multiple';
  const setOption = (i: number, change: Partial<Card['options'][number]>) => {
    let options = q.options.map((o, j) => (j === i ? { ...o, ...change } : o));
    // One correct option for a choice question.
    if (!multiple && change.correct) options = options.map((o, j) => ({ ...o, correct: j === i }));
    update({ options });
  };
  return (
    <fieldset className="review-options">
      <legend className="field-label">{multiple ? 'Options (tick every correct one)' : 'Options (choose the correct one)'}</legend>
      {q.options.map((o, i) => (
        <div className="review-option" key={i}>
          <input
            type={multiple ? 'checkbox' : 'radio'}
            name={`correct-${q.key}`}
            checked={o.correct}
            onChange={(e) => setOption(i, { correct: e.target.checked })}
            aria-label={`Option ${LETTERS[i]} is correct`}
          />
          <span className="review-letter" aria-hidden="true">
            {LETTERS[i]}
          </span>
          <input className="review-option-text" value={o.text} onChange={(e) => setOption(i, { text: e.target.value })} aria-label={`Option ${LETTERS[i]} text`} />
          {o.suggested && <span className="review-suggested" title="Bold or highlighted in the original">suggested</span>}
          <button type="button" className="button button-quiet" onClick={() => update({ options: q.options.filter((_, j) => j !== i) })} aria-label={`Delete option ${LETTERS[i]}`}>
            ✕
          </button>
        </div>
      ))}
      <button type="button" className="button button-quiet" onClick={() => update({ options: [...q.options, { text: '', correct: false, suggested: false }] })}>
        + Add option
      </button>
    </fieldset>
  );
}

function QuestionCard(props: {
  q: Card;
  index: number;
  count: number;
  update: (c: Partial<Card>) => void;
  move: (by: number) => void;
  remove: () => void;
  split: () => void;
  merge: () => void;
}) {
  const { q, index, count, update } = props;
  const problems = checkDraft(q);
  const id = `q-${q.key}`;
  const setType = (type: QuestionType | null) => {
    const c: Partial<Card> = { type };
    if ((type === 'choice' || type === 'multiple') && q.options.length === 0) c.options = [{ text: '', correct: false, suggested: false }, { text: '', correct: false, suggested: false }];
    if (type === 'choice' && q.options.filter((o) => o.correct).length > 1) c.options = q.options.map((o) => ({ ...o, correct: false }));
    if (type === 'truefalse' && q.answer !== 'true' && q.answer !== 'false') c.answer = '';
    update(c);
  };
  return (
    <li className="card review-card" data-ok={problems.length === 0} aria-labelledby={`${id}-title`}>
      <div className="review-card-head">
        <h3 className="review-card-title" id={`${id}-title`}>
          Question {index + 1}
        </h3>
        <span className={`review-state ${problems.length ? 'needs' : 'ok'}`}>{problems.length ? 'Needs attention' : 'Ready'}</span>
      </div>
      {q.flags.length > 0 && problems.length > 0 && (
        <ul className="review-flags">
          {q.flags.map((f, i) => (
            <li key={i}>{f}</li>
          ))}
        </ul>
      )}
      <label className="field">
        <span className="field-label">Question</span>
        <textarea rows={Math.min(8, Math.max(2, q.text.split('\n').length + 1))} value={q.text} onChange={(e) => update({ text: e.target.value })} />
      </label>
      <div className="review-row">
        <label className="field">
          <span className="field-label">Type</span>
          <select value={q.type ?? ''} onChange={(e) => setType((e.target.value || null) as QuestionType | null)}>
            <option value="">Choose a type</option>
            {TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field review-points">
          <span className="field-label">Points</span>
          <input type="number" min={0} step="any" inputMode="decimal" value={Number.isFinite(q.points) ? q.points : ''} onChange={(e) => update({ points: e.target.value === '' ? NaN : Number(e.target.value) })} />
        </label>
      </div>

      {(q.type === 'choice' || q.type === 'multiple') && <OptionsEditor q={q} update={update} />}
      {q.type === 'truefalse' && (
        <fieldset className="review-options">
          <legend className="field-label">Correct answer</legend>
          {['true', 'false'].map((v) => (
            <label key={v} className="check-row">
              <input type="radio" name={`tf-${q.key}`} checked={q.answer === v} onChange={() => update({ answer: v })} />
              <span>{v === 'true' ? 'True' : 'False'}</span>
            </label>
          ))}
        </fieldset>
      )}
      {q.type === 'number' && (
        <div className="review-row">
          <label className="field">
            <span className="field-label">Answer</span>
            <input value={q.answer} inputMode="decimal" onChange={(e) => update({ answer: e.target.value })} />
          </label>
          <label className="field">
            <span className="field-label">Tolerance (optional, ±)</span>
            <input value={q.tolerance} inputMode="decimal" onChange={(e) => update({ tolerance: e.target.value })} />
          </label>
        </div>
      )}
      {q.type === 'short' && (
        <label className="field">
          <span className="field-label">Accepted answers, separated by |</span>
          <input value={q.answer} onChange={(e) => update({ answer: e.target.value })} />
        </label>
      )}
      {q.type === 'written' && (
        <>
          <label className="field">
            <span className="field-label">Model answer</span>
            <textarea rows={3} value={q.modelAnswer} onChange={(e) => update({ modelAnswer: e.target.value })} />
          </label>
          <label className="field">
            <span className="field-label">Rubric (for example “2 points: … 1 point: …”)</span>
            <textarea rows={2} value={q.rubric} onChange={(e) => update({ rubric: e.target.value })} />
          </label>
        </>
      )}
      {q.type && q.type !== 'written' && (
        <label className="field">
          <span className="field-label">Explanation (optional, shown after answering)</span>
          <textarea rows={2} value={q.explanation} onChange={(e) => update({ explanation: e.target.value })} />
        </label>
      )}

      {problems.length > 0 && (
        <ul className="review-problems" aria-label={`Question ${index + 1} needs`}>
          {problems.map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ul>
      )}

      <div className="review-card-actions">
        <button type="button" className="button button-quiet" onClick={() => props.move(-1)} disabled={index === 0}>
          Move up
        </button>
        <button type="button" className="button button-quiet" onClick={() => props.move(1)} disabled={index === count - 1}>
          Move down
        </button>
        <button type="button" className="button button-quiet" onClick={props.split} disabled={!q.text.trim().includes('\n')} title="The first line stays here; the rest becomes a new question">
          Split
        </button>
        <button type="button" className="button button-quiet" onClick={props.merge} disabled={index === count - 1} title="Join this question with the next one">
          Merge with next
        </button>
        <button type="button" className="button button-quiet danger-text" onClick={props.remove}>
          Delete
        </button>
      </div>
    </li>
  );
}

function ConvertWithLlm({ data, courseId }: { data: ReviewData; courseId: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'blocked'>('idle');
  const [open, setOpen] = useState(false);
  const docText = data.lines.map((l) => (l.list ? `${'  '.repeat(l.list.level)}- ${l.text}` : l.text)).join('\n') || data.original?.text || '';
  const prompt = conversionPrompt(baseNameOf(data.original?.name ?? data.item.id), data.item.type, docText);
  return (
    <section className="card review-llm" aria-labelledby="llm-title">
      <h2 className="import-step-title" id="llm-title">
        Or convert it with an LLM
      </h2>
      <p>Copy a prompt with the format rules and this document's text, paste it into a chat assistant, then paste its reply on the Paste files page. Check its answers: it may get some wrong.</p>
      <p>
        <button
          type="button"
          className="button button-secondary"
          onClick={async () => {
            const ok = await copyText(prompt);
            setState(ok ? 'copied' : 'blocked');
            if (!ok) setOpen(true);
          }}
        >
          Copy the conversion prompt
        </button>{' '}
        <Link className="button button-quiet" href={addPath(courseId)}>
          Paste the reply
        </Link>{' '}
        <span role="status" className="meta">
          {state === 'copied' ? 'Copied.' : state === 'blocked' ? 'Copying was blocked; select the text below and copy it.' : ''}
        </span>
      </p>
      <details open={open || undefined} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>Show the prompt</summary>
        <textarea className="prompt-box" readOnly rows={10} value={prompt} aria-label="Conversion prompt" onFocus={(e) => e.currentTarget.select()} />
      </details>
    </section>
  );
}

export function ReviewPage({ courseId, itemId }: { courseId: string; itemId: string }) {
  const { courses, client, status } = useApp();
  const course = courses?.find((c) => c.id === courseId);
  const [data, setData] = useState<ReviewData | null>(null);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [cards, setCards] = useState<Card[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  const [fromOriginal, setFromOriginal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [showProblems, setShowProblems] = useState(false);
  const problemsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    api<ReviewData>(`/api/review/${encodeURIComponent(courseId)}/${encodeURIComponent(itemId)}`)
      .then((d) => alive && setData(d))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [courseId, itemId]);

  // Start from the saved review if there is one, otherwise from guesses about the original.
  const start = (d: ReviewData, original: boolean) => {
    // A saved review is read exactly; only a hand-edited one with errors goes through the guesser again.
    const saved = !original && d.reviewed ? d.reviewed.text : null;
    const parsed = saved === null ? null : parseAssessment(saved, d.item.id);
    const exact = parsed && parsed.value.questions.length > 0 && !parsed.issues.some((i) => i.severity === 'error') ? parsed.value : null;
    const g = exact
      ? { title: exact.title, questions: draftsFromAssessment(exact), notes: [] }
      : guessQuestions(saved === null ? d.lines : linesFromText(saved));
    setTitle(g.title || d.item.title);
    setCards(withKeys(g.questions));
    setNotes(g.notes);
    setFromOriginal(original || !d.reviewed);
    setShowProblems(false);
  };
  useEffect(() => {
    if (data) start(data, false);
  }, [data]);

  useEffect(() => {
    document.title = data ? `Review ${data.item.title} · Lyceum` : 'Review · Lyceum';
  }, [data]);

  const result = useMemo(() => draftsToText(data?.item.type ?? 'test', title, cards), [cards, title, data?.item.type]);
  const remaining = new Set(result.problems.map((p) => p.question)).size;

  const update = (i: number, c: Partial<Card>) => setCards((cs) => cs.map((q, j) => (j === i ? { ...q, ...c, flags: c.flags ?? q.flags } : q)));
  const move = (i: number, by: number) =>
    setCards((cs) => {
      const out = [...cs];
      const [q] = out.splice(i, 1);
      out.splice(i + by, 0, q!);
      return out;
    });
  const remove = (i: number) => setCards((cs) => cs.filter((_, j) => j !== i));
  const split = (i: number) =>
    setCards((cs) => {
      const q = cs[i]!;
      const [first, ...rest] = q.text.trim().split('\n');
      const a: Card = { ...blank(), text: first!.trim(), points: q.points };
      const b: Card = { ...q, text: rest.join('\n').trim() };
      return [...cs.slice(0, i), a, b, ...cs.slice(i + 1)];
    });
  const merge = (i: number) =>
    setCards((cs) => {
      const a = cs[i]!;
      const b = cs[i + 1]!;
      const m: Card = {
        ...a,
        text: [a.text, b.text].filter(Boolean).join('\n'),
        type: a.type ?? b.type,
        options: [...a.options, ...b.options],
        answer: a.answer || b.answer,
        explanation: [a.explanation, b.explanation].filter(Boolean).join('\n'),
        modelAnswer: a.modelAnswer || b.modelAnswer,
        rubric: a.rubric || b.rubric,
        flags: [...a.flags, ...b.flags],
      };
      return [...cs.slice(0, i), m, ...cs.slice(i + 2)];
    });

  const save = async () => {
    setShowProblems(true);
    if (result.problems.length) {
      requestAnimationFrame(() => problemsRef.current?.focus());
      return;
    }
    setSaving(true);
    setSaveError('');
    try {
      await api(`/api/review/${encodeURIComponent(courseId)}/${encodeURIComponent(itemId)}`, { text: result.text });
      await client.sync();
      navigate(itemPath(courseId, itemId));
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
      requestAnimationFrame(() => problemsRef.current?.focus());
    } finally {
      setSaving(false);
    }
  };

  const crumbs = (
    <nav className="breadcrumb" aria-label="Breadcrumb">
      <Link href="/">Courses</Link>
      {course && (
        <>
          <span aria-hidden="true"> / </span>
          <Link href={coursePath(course.id)}>{course.title}</Link>
          <span aria-hidden="true"> / </span>
          <Link href={itemPath(courseId, itemId)}>{course.items.find((i) => i.id === itemId)?.title ?? itemId}</Link>
        </>
      )}
    </nav>
  );

  if (error)
    return (
      <main id="main" className="page page-narrow">
        {crumbs}
        <h1 className="page-title">Review</h1>
        {status.state === 'offline' && (
          <Notice kind="warn" title="Your computer isn’t reachable.">
            <p>The review screen needs Lyceum running on your computer and a connection to it.</p>
          </Notice>
        )}
        <Notice kind="error" title="The review screen couldn't open this item.">
          <p>{error}</p>
        </Notice>
      </main>
    );
  if (!data)
    return (
      <main id="main" className="page">
        <Loading label="Opening the file…" />
      </main>
    );

  return (
    <main id="main" className="page page-wide">
      {crumbs}
      <h1 className="page-title">Review: {data.item.title}</h1>
      <p className="page-lede">
        Check each question against the original. The first guesses come from numbering, lettered options and answer lines; anything unclear is marked. Saving writes{' '}
        <code>{baseNameOf(data.original?.name ?? data.item.id)}.reviewed.txt</code> next to the original, which is never changed.
      </p>

      {data.hasEquations && (
        <Notice kind="warn" title="This document has equations that can't be shown here.">
          <p>
            Word equations are dropped when the document is read. Open the original to see them, and type them into the questions (as LaTeX between $ signs) where they matter.{' '}
            {data.original && (
              <a href={`/api/files/${encodeURIComponent(courseId)}/${encodeURIComponent(data.original.name)}`} target="_blank" rel="noopener noreferrer">
                Open the original
              </a>
            )}
          </p>
        </Notice>
      )}
      {data.originalNewer && !fromOriginal && (
        <Notice kind="warn" title="The original was changed after this review was saved.">
          <p>The cards below are the saved review. Review the changed original again to pick up its changes.</p>
          <p>
            <button type="button" className="button button-secondary" onClick={() => start(data, true)}>
              Review the original again
            </button>
          </p>
        </Notice>
      )}
      {data.reviewed && !data.originalNewer && !fromOriginal && (
        <p className="meta">
          Showing the saved review.{' '}
          <button type="button" className="link-button" onClick={() => start(data, true)}>
            Start again from the original
          </button>
        </p>
      )}

      <div className="review-layout">
        <section className="review-left" aria-labelledby="original-title">
          <h2 className="section-title" id="original-title">
            Original
          </h2>
          <div className="card review-original">
            <Original data={data} courseId={courseId} />
          </div>
        </section>

        <section className="review-right" aria-labelledby="cards-title">
          <h2 className="section-title" id="cards-title">
            Questions ({cards.length})
          </h2>
          <label className="field">
            <span className="field-label">Title</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          {notes.length > 0 && (
            <details className="review-notes">
              <summary>Text before the first question ({notes.length} line{notes.length === 1 ? '' : 's'})</summary>
              {notes.map((n, i) => (
                <p key={i} className="meta">
                  {n}
                </p>
              ))}
            </details>
          )}
          {cards.length === 0 && <p className="meta">No questions were found. Add them below, or convert the test with an LLM.</p>}
          <ol className="review-cards">
            {cards.map((q, i) => (
              <QuestionCard
                key={q.key}
                q={q}
                index={i}
                count={cards.length}
                update={(c) => update(i, c)}
                move={(by) => move(i, by)}
                remove={() => remove(i)}
                split={() => split(i)}
                merge={() => merge(i)}
              />
            ))}
          </ol>
          <p>
            <button type="button" className="button button-secondary" onClick={() => setCards((cs) => [...cs, blank()])}>
              + Add a question
            </button>
          </p>

          <div className="review-save card" ref={problemsRef} tabIndex={-1}>
            {saveError && (
              <Notice kind="error" title="Couldn't save.">
                <p>{saveError}</p>
              </Notice>
            )}
            {showProblems && result.problems.length > 0 && (
              <Notice kind="error" title={`${remaining || 1} question${remaining === 1 ? ' needs' : 's need'} attention before saving.`}>
                <ul>
                  {result.problems.slice(0, 10).map((p, i) => (
                    <li key={i}>{p.question ? `Question ${p.question}: ${p.message}` : p.message}</li>
                  ))}
                </ul>
              </Notice>
            )}
            <p className="review-save-row">
              <button type="button" className="button" onClick={() => void save()} disabled={saving}>
                {saving ? 'Saving…' : 'Save the reviewed test'}
              </button>
              <span className="meta" role="status">
                {result.problems.length === 0 ? 'Every question is ready.' : `${remaining} of ${cards.length} question${cards.length === 1 ? '' : 's'} still need attention.`}
              </span>
            </p>
          </div>

          <ConvertWithLlm data={data} courseId={courseId} />
        </section>
      </div>
    </main>
  );
}
