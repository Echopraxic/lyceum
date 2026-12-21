import { useCallback, useEffect, useRef, useState } from 'react';
import { countsBestAttempt, formatGrade, itemGrade, parseNumber, questionHash, type AnswerValue, type Course, type CourseItem, type CourseState, type Question } from '@lyceum/core';
import type { useApp } from '../app-state';
import type { Draft } from '../db';
import { discardDraft, isBlankAnswer, loadDraft, reconcileDraft, saveAnswers, startDraft } from '../drafts';
import { typeLabel } from '../items';
import { MathText, Rich } from '../components/RichText';
import { Loading, Notice } from '../components/States';
import { Link, attemptPath, coursePath, navigate, reviewPath } from '../router';
import { issueText } from './CoursePage';

type Client = ReturnType<typeof useApp>['client'];
type SaveState = 'idle' | 'saving' | 'saved' | 'error';

const SAVE_DELAY = 300;

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function shortDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function TestPage({ course, item, cs, client }: { course: Course; item: CourseItem; cs: CourseState | undefined; client: Client }) {
  const questions = item.assessment?.questions ?? [];
  const totalPoints = questions.reduce((s, q) => s + q.points, 0);
  const grade = itemGrade(cs, item.id);
  const isHomework = countsBestAttempt(item.type);

  const [draft, setDraft] = useState<Draft | null | undefined>(undefined);
  const [answers, setAnswers] = useState<Record<string, AnswerValue>>({});
  const [dropped, setDropped] = useState<number[]>([]);
  /** Text hash of the question each answer was given to. */
  const answeredHashes = useRef<Record<string, string>>({});
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Latest values for the save timer and unmount flush.
  const latest = useRef({ draft, answers, questions });
  latest.current = { draft, answers, questions };
  const timer = useRef<number | undefined>(undefined);
  const dirty = useRef(false);

  useEffect(() => {
    let alive = true;
    void loadDraft(client.db, course.id, item.id).then((d) => {
      if (!alive) return;
      if (d) {
        const r = reconcileDraft(d, questions);
        answeredHashes.current = { ...d.hashes };
        setAnswers(r.answers);
        setDropped(r.dropped);
        if (r.dropped.length) setSaveState('saved');
      }
      setDraft(d ?? null);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, course.id, item.id]);

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    const { draft: d, answers: a, questions: qs } = latest.current;
    if (!d || !dirty.current) return;
    dirty.current = false;
    setSaveState('saving');
    try {
      const next = await saveAnswers(client.db, d, a, qs, new Date());
      latest.current.draft = next;
      setSaveState('saved');
    } catch {
      dirty.current = true;
      setSaveState('error');
    }
  }, [client]);

  useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && void flush();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flush);
      void flush();
    };
  }, [flush]);

  const setAnswer = (q: Question, value: AnswerValue) => {
    answeredHashes.current[String(q.number)] = questionHash(q.text);
    setAnswers((prev) => ({ ...prev, [String(q.number)]: value }));
    dirty.current = true;
    setSaveState('saving');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), SAVE_DELAY);
    setConfirming(false);
  };

  const start = async () => {
    const d = await startDraft(client.db, course.id, item.id, new Date());
    setDraft(d);
    setAnswers({});
    setDropped([]);
    answeredHashes.current = {};
    setSaveState('idle');
    requestAnimationFrame(() => document.getElementById('q-1')?.scrollIntoView({ block: 'start' }));
  };

  // The course file can change while the test is open (the app checks every few seconds).
  // Answers to questions that changed are cleared, as they are when a saved draft is reopened.
  const firstQuestions = useRef(item.assessment);
  useEffect(() => {
    if (firstQuestions.current === item.assessment) return;
    firstQuestions.current = item.assessment;
    const r = reconcileDraft({ answers: latest.current.answers, hashes: answeredHashes.current }, questions);
    if (!r.dropped.length) return;
    setAnswers(r.answers);
    setDropped((prev) => [...new Set([...prev, ...r.dropped])].sort((a, b) => a - b));
    dirty.current = true;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), SAVE_DELAY);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.assessment]);

  const blanks = questions.filter((q) => isBlankAnswer(answers[String(q.number)])).map((q) => q.number);

  const submit = async () => {
    if (!draft || submitting) return;
    if (blanks.length && !confirming) {
      setConfirming(true);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await flush();
      const all: Record<string, AnswerValue> = {};
      for (const q of questions) {
        const a = answers[String(q.number)];
        all[String(q.number)] = isBlankAnswer(a) ? null : (a ?? null);
      }
      await client.record(course.id, 'attempt_submitted', {
        attemptId: draft.attemptId,
        itemId: item.id,
        itemType: item.type as 'homework' | 'project' | 'test' | 'final',
        answers: all,
        questions,
      });
      await discardDraft(client.db, course.id, item.id);
      navigate(attemptPath(course.id, item.id, draft.attemptId), { replace: true });
    } catch (e) {
      setSubmitting(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const discard = async () => {
    if (!window.confirm('Discard your answers to this attempt? This cannot be undone.')) return;
    window.clearTimeout(timer.current);
    dirty.current = false;
    await discardDraft(client.db, course.id, item.id);
    setDraft(null);
    setAnswers({});
    setSaveState('idle');
  };

  const head = (
    <>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/">Courses</Link> <span aria-hidden="true">/</span> <Link href={coursePath(course.id)}>{course.title}</Link>
      </nav>
      <p className="article-kicker">
        {typeLabel(item.type)} · Module {item.moduleNumber}
      </p>
      <h1 className="page-title">{item.title}</h1>
    </>
  );

  if (item.status === 'missing') {
    return (
      <main id="main" className="page page-narrow">
        {head}
        <Notice kind="error" title="The file for this item is missing.">
          <p>
            The course plan points to <code>{item.file}</code>, but there is no matching file in the folder <code>{course.id}</code>.
          </p>
        </Notice>
      </main>
    );
  }
  if (item.status === 'review' || !item.assessment || questions.length === 0) {
    const issues = item.issues.filter((i) => i.severity === 'error');
    return (
      <main id="main" className="page page-narrow">
        {head}
        <Notice kind="error" title="This file needs fixing before it can be taken.">
          {issues.length > 0 ? (
            <ul>
              {issues.slice(0, 12).map((i, n) => (
                <li key={n}>{issueText(i)}</li>
              ))}
            </ul>
          ) : (
            <p>No questions could be read from it.</p>
          )}
          <p>Fix the file in the course folder (this page updates by itself), or turn it into a working test on the review screen.</p>
          {item.fileName && (
            <p>
              <Link className="button" href={reviewPath(course.id, item.id)}>
                Review this test
              </Link>
            </p>
          )}
        </Notice>
      </main>
    );
  }
  if (draft === undefined) {
    return (
      <main id="main" className="page page-narrow">
        <Loading />
      </main>
    );
  }

  const practice = !isHomework && grade.attempts.length > 0;
  const rule = isHomework
    ? 'Your best attempt counts toward your grade. You can try it as often as you like.'
    : 'Your first attempt counts toward your grade. Later attempts are practice.';

  if (!draft) {
    return (
      <main id="main" className="page page-narrow">
        {head}
        {item.originalNewer && (
          <Notice kind="warn" title="The original file was changed after this test was reviewed.">
            <p>
              The test below is the reviewed copy. <Link href={reviewPath(course.id, item.id)}>Review it again</Link> to pick up the changes.
            </p>
          </Notice>
        )}
        <div className="card test-intro">
          <dl className="facts">
            <div>
              <dt>Questions</dt>
              <dd>{questions.length}</dd>
            </div>
            <div>
              <dt>Points</dt>
              <dd>{totalPoints}</dd>
            </div>
            <div>
              <dt>Time</dt>
              <dd>about {item.minutes} min</dd>
            </div>
          </dl>
          <p>{rule}</p>
          <p className="meta">Answers and explanations appear after you submit. Your answers are saved on this device as you go.</p>
          <button type="button" className="button" onClick={() => void start()}>
            {grade.attempts.length === 0 ? `Start ${typeLabel(item.type).toLowerCase()}` : practice ? 'Start a practice retake' : 'Try again'}
          </button>
        </div>
        <AttemptHistory course={course} item={item} grade={grade} />
        {item.originalFile && (
          <p className="meta reviewed-note">
            Reviewed from <code>{item.originalFile}</code>. <Link href={reviewPath(course.id, item.id)}>Open the review screen</Link>
          </p>
        )}
      </main>
    );
  }

  return (
    <main id="main" className="page page-narrow test-page">
      {head}
      {practice && (
        <Notice kind="info" title="Practice retake">
          <p>Your first attempt already counts toward your grade; this one is for practice.</p>
        </Notice>
      )}
      {dropped.length > 0 && (
        <Notice kind="warn" title="The test file changed since you started.">
          <p>Your answers to {dropped.length === 1 ? 'question' : 'questions'} {dropped.join(', ')} were cleared because those questions changed.</p>
        </Notice>
      )}
      <ol className="question-list">
        {questions.map((q) => (
          <li key={q.number} id={`q-${q.number}`} className="card question">
            <QuestionInput q={q} value={answers[String(q.number)] ?? null} onChange={(v) => setAnswer(q, v)} />
          </li>
        ))}
      </ol>

      <div className="submit-bar">
        {error && (
          <Notice kind="error" title="Your answers were not submitted.">
            <p>{error}</p>
          </Notice>
        )}
        {confirming && blanks.length > 0 && (
          <div className="notice notice-warn" role="alert">
            <span className="notice-icon" aria-hidden="true">
              !
            </span>
            <div>
              <p>
                <strong>{plural(blanks.length, 'question')} {blanks.length === 1 ? 'is' : 'are'} blank</strong> (
                {blanks.map((n, i) => (
                  <span key={n}>
                    {i > 0 && ', '}
                    <a href={`#q-${n}`}>{n}</a>
                  </span>
                ))}
                ). Blank answers score 0.
              </p>
              <p>
                <button type="button" className="button" onClick={() => void submit()} disabled={submitting}>
                  Submit anyway
                </button>{' '}
                <button type="button" className="button button-secondary" onClick={() => setConfirming(false)}>
                  Keep working
                </button>
              </p>
            </div>
          </div>
        )}
        <div className="submit-row">
          {!confirming && (
            <button type="button" className="button" onClick={() => void submit()} disabled={submitting}>
              {submitting ? 'Submitting…' : 'Submit answers'}
            </button>
          )}
          <span className="save-state" data-state={saveState} role="status" aria-live="polite">
            {saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Saved on this device' : saveState === 'error' ? 'Couldn’t save on this device' : ''}
          </span>
          <span className="spacer" />
          <button type="button" className="button button-quiet" onClick={() => void discard()}>
            Discard answers
          </button>
        </div>
      </div>
    </main>
  );
}

function Points({ q }: { q: Question }) {
  return (
    <span className="question-points">
      {q.points} {q.points === 1 ? 'point' : 'points'}
    </span>
  );
}

export function QuestionHead({ q, children }: { q: Question; children?: React.ReactNode }) {
  return (
    <div className="question-head">
      <span className="question-number">Question {q.number}</span>
      <Points q={q} />
      {children}
    </div>
  );
}

function QuestionInput({ q, value, onChange }: { q: Question; value: AnswerValue; onChange: (v: AnswerValue) => void }) {
  const id = `q${q.number}`;
  const labelId = `${id}-text`;
  const text = (
    <div id={labelId} className="question-text">
      <Rich text={q.text} />
    </div>
  );

  if (q.type === 'choice' || q.type === 'truefalse') {
    const options =
      q.type === 'choice' ? q.options.map((o) => ({ key: o.letter, label: o.text, value: o.letter as AnswerValue })) : [
        { key: 'T', label: 'True', value: true as AnswerValue },
        { key: 'F', label: 'False', value: false as AnswerValue },
      ];
    return (
      <fieldset className="question-fieldset" aria-labelledby={labelId}>
        <QuestionHead q={q} />
        {text}
        <div className="options">
          {options.map((o) => (
            <label key={o.key} className="option" data-checked={value === o.value}>
              <input type="radio" name={id} checked={value === o.value} onChange={() => onChange(o.value)} />
              {q.type === 'choice' && <span className="option-letter">{o.key}</span>}
              <span className="option-text">
                <Rich text={o.label} inline />
              </span>
            </label>
          ))}
        </div>
        {value !== null && (
          <button type="button" className="link-button clear-answer" onClick={() => onChange(null)}>
            Clear answer
          </button>
        )}
      </fieldset>
    );
  }

  if (q.type === 'multiple') {
    const picked = Array.isArray(value) ? value : [];
    return (
      <fieldset className="question-fieldset" aria-labelledby={labelId}>
        <QuestionHead q={q} />
        {text}
        <p className="meta">Select all that apply.</p>
        <div className="options">
          {q.options.map((o) => {
            const on = picked.includes(o.letter);
            return (
              <label key={o.letter} className="option" data-checked={on}>
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => onChange(on ? picked.filter((l) => l !== o.letter) : [...picked, o.letter].sort())}
                />
                <span className="option-letter">{o.letter}</span>
                <span className="option-text">
                  <Rich text={o.text} inline />
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
    );
  }

  const str = typeof value === 'string' ? value : '';

  if (q.type === 'number') {
    const parsed = str.trim() ? parseNumber(str) : null;
    return (
      <div className="question-fieldset">
        <QuestionHead q={q} />
        {text}
        <label className="field">
          <span className="field-label">Your answer (a number)</span>
          <input
            type="text"
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            value={str}
            onChange={(e) => onChange(e.target.value)}
            aria-describedby={`${id}-hint`}
          />
        </label>
        <p id={`${id}-hint`} className="field-hint" data-kind={parsed && !parsed.ok ? 'warn' : undefined}>
          {parsed ? (parsed.ok ? `Read as ${parsed.value.toLocaleString(undefined, { maximumSignificantDigits: 12 })}` : `Can’t read this as a number: ${parsed.message}.`) : 'Fractions like 3/4 and forms like 1.5e-3 work.'}
        </p>
      </div>
    );
  }

  if (q.type === 'short') {
    return (
      <div className="question-fieldset">
        <QuestionHead q={q} />
        {text}
        <label className="field">
          <span className="field-label">Your answer</span>
          <input type="text" autoComplete="off" value={str} onChange={(e) => onChange(e.target.value)} />
        </label>
      </div>
    );
  }

  return (
    <div className="question-fieldset">
      <QuestionHead q={q} />
      {text}
      <label className="field">
        <span className="field-label">Your answer</span>
        <textarea rows={9} value={str} onChange={(e) => onChange(e.target.value)} />
      </label>
      <p className="field-hint">Math between $ signs is shown below as you type.</p>
      {str.includes('$') && (
        <div className="math-preview" aria-label="Preview">
          <MathText text={str} />
        </div>
      )}
    </div>
  );
}

export function AttemptHistory({ course, item, grade, current }: { course: Course; item: CourseItem; grade: ReturnType<typeof itemGrade>; current?: string }) {
  if (grade.attempts.length === 0) return null;
  return (
    <section className="section" aria-labelledby="history-title">
      <h2 className="section-title" id="history-title">
        Attempts
      </h2>
      <ol className="attempt-list">
        {grade.attempts.map((a, i) => {
          const s = a.score;
          const result = s.pending ? 'Waiting for grading' : s.percent === null ? 'No graded questions' : formatGrade(s.percent);
          return (
            <li key={a.attempt.attemptId} className="attempt-row" aria-current={a.attempt.attemptId === current ? 'true' : undefined}>
              <Link href={attemptPath(course.id, item.id, a.attempt.attemptId)}>Attempt {i + 1}</Link>
              <span className="meta">{shortDate(a.attempt.at)}</span>
              <span className="attempt-score">{result}</span>
              {a.counting && <span className="tag tag-accent">Counts</span>}
              {a.practice && <span className="tag">Practice</span>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
