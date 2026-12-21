import { useEffect, useMemo, useState } from 'react';
import {
  applyCorrection,
  attemptCode,
  countsBestAttempt,
  buildGradingPrompt,
  formatGrade,
  itemGrade,
  parseGradingReply,
  promptQuestions,
  questionHash,
  type AnswerValue,
  type Attempt,
  type GradingReply,
  type QuestionSnapshot,
  type ScoredQuestion,
} from '@lyceum/core';
import { useApp } from '../app-state';
import { MathText, Rich } from '../components/RichText';
import { Loading, Notice } from '../components/States';
import { typeLabel } from '../items';
import { Link, coursePath, itemPath } from '../router';
import { NotFound } from './NotFound';
import { AttemptHistory, QuestionHead } from './TestPage';

type Client = ReturnType<typeof useApp>['client'];

export const fmt = (n: number) => String(Math.round(n * 100) / 100);

const STATUS: Record<ScoredQuestion['status'], string> = {
  correct: 'Correct',
  partial: 'Partly correct',
  wrong: 'Incorrect',
  blank: 'Blank',
  pending: 'Waiting for grading',
  voided: 'Removed from grade',
};

export function ResultsPage({ courseId, itemId, attemptId }: { courseId: string; itemId: string; attemptId: string }) {
  const { state, courses, client } = useApp();
  const course = courses?.find((c) => c.id === courseId);
  const cs = state?.courses[courseId];
  const grade = useMemo(() => itemGrade(cs, itemId), [cs, itemId]);
  const scored = grade.attempts.find((a) => a.attempt.attemptId === attemptId);
  // Right after submitting, the attempt may take a moment to arrive from the device database.
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setWaited(true), 2000);
    return () => window.clearTimeout(t);
  }, []);
  const item = course?.items.find((it) => it.id === itemId);

  useEffect(() => {
    document.title = `Results: ${item?.title ?? itemId} · Lyceum`;
  }, [item, itemId]);

  if (!courses || !state) return <main id="main" className="page"><Loading /></main>;
  if (!scored) return waited ? <NotFound what="attempt" /> : <main id="main" className="page"><Loading label="Opening your results…" /></main>;

  const { attempt, score } = scored;
  const index = grade.attempts.indexOf(scored);
  const title = item?.title ?? itemId;

  return (
    <main id="main" className="page page-narrow results-page">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/">Courses</Link> <span aria-hidden="true">/</span>{' '}
        {course ? <Link href={coursePath(course.id)}>{course.title}</Link> : <span>{courseId}</span>}
      </nav>
      <p className="article-kicker">
        {typeLabel(attempt.itemType)} · Attempt {index + 1} · {new Date(attempt.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
      </p>
      <h1 className="page-title">{title}</h1>

      <div className="card score-card">
        <div>
          <div className="score-big">{score.pending ? 'Waiting for grading' : score.percent === null ? 'Not graded' : formatGrade(score.percent)}</div>
          <div className="meta">
            {fmt(score.earned)} of {fmt(score.possible)} points
            {score.pending && ' so far'}
          </div>
        </div>
        <div className="score-tags">
          {scored.counting && <span className="tag tag-accent">Counts toward your grade</span>}
          {!scored.counting && !countsBestAttempt(attempt.itemType) && !scored.practice && score.pending && (
            <span className="tag tag-accent">Counts once graded</span>
          )}
          {scored.practice && <span className="tag">Practice</span>}
          {!scored.counting && !scored.practice && countsBestAttempt(attempt.itemType) && grade.counting && <span className="tag">Not your best attempt</span>}
        </div>
      </div>
      {!course && <Notice kind="warn" title="This course is no longer in the courses folder.">These results are kept.</Notice>}
      {course && !item && <Notice kind="warn" title="This item is no longer in the course plan.">These results are kept.</Notice>}

      {course && <WrittenGrading courseId={course.id} attempt={attempt} questions={score.questions} client={client} />}

      <section className="section" aria-labelledby="answers-title">
        <h2 className="section-title" id="answers-title">
          Your answers
        </h2>
        <ol className="question-list">
          {score.questions.map((q) => (
            <li key={q.number} className="card question result" data-status={q.status} id={`q-${q.number}`}>
              <ResultQuestion courseId={courseId} attempt={attempt} q={q} client={client} />
            </li>
          ))}
        </ol>
      </section>

      {course && item && (
        <>
          <div className="result-actions">
            <Link className="button" href={itemPath(course.id, item.id)}>
              {countsBestAttempt(attempt.itemType) ? 'Try again' : 'Practice retake'}
            </Link>
            <Link className="button button-secondary" href={coursePath(course.id)}>
              Back to the course
            </Link>
          </div>
          <AttemptHistory course={course} item={item} grade={grade} current={attempt.attemptId} />
        </>
      )}
    </main>
  );
}

function answerText(q: QuestionSnapshot, a: AnswerValue): string | null {
  if (a === null || a === undefined || (typeof a === 'string' && !a.trim()) || (Array.isArray(a) && !a.length)) return null;
  if (typeof a === 'boolean') return a ? 'True' : 'False';
  if (Array.isArray(a)) return a.join(', ');
  if (q.type === 'choice') return a;
  return a;
}

function optionLine(q: QuestionSnapshot, letter: string) {
  const o = 'options' in q ? q.options.find((x) => x.letter === letter) : undefined;
  return (
    <li key={letter}>
      <span className="option-letter">{letter}</span> {o ? <Rich text={o.text} inline /> : null}
    </li>
  );
}

function YourAnswer({ q, a }: { q: QuestionSnapshot; a: AnswerValue }) {
  const text = answerText(q, a);
  if (text === null) return <p className="meta">No answer.</p>;
  if (q.type === 'choice' && typeof a === 'string') return <ul className="answer-options">{optionLine(q, a)}</ul>;
  if (q.type === 'multiple' && Array.isArray(a)) return <ul className="answer-options">{a.map((l) => optionLine(q, l))}</ul>;
  if (q.type === 'written')
    return (
      <div className="written-answer">
        <MathText text={text} />
      </div>
    );
  return <p>{text}</p>;
}

function CorrectAnswer({ q }: { q: QuestionSnapshot }) {
  switch (q.type) {
    case 'choice':
      return <ul className="answer-options">{optionLine(q, q.answer)}</ul>;
    case 'multiple':
      return <ul className="answer-options">{q.answer.map((l) => optionLine(q, l))}</ul>;
    case 'truefalse':
      return <p>{q.answer ? 'True' : 'False'}</p>;
    case 'number':
      return (
        <p>
          {q.answer}
          {q.tolerance !== null ? ` (± ${q.tolerance})` : ''}
        </p>
      );
    case 'short':
      return <p>{q.accept.join(' or ')}</p>;
    case 'written':
      return <Rich text={q.modelAnswer || '(none given)'} />;
  }
}

/** The answer key in file syntax, as the correction box expects it. */
function keyText(q: QuestionSnapshot): string {
  switch (q.type) {
    case 'choice':
      return q.answer;
    case 'multiple':
      return q.answer.join(', ');
    case 'truefalse':
      return q.answer ? 'true' : 'false';
    case 'number':
      return String(q.answer);
    case 'short':
      return q.accept.join(' | ');
    case 'written':
      return '';
  }
}

const KEY_HINT: Record<QuestionSnapshot['type'], string> = {
  choice: 'The letter of the correct option, e.g. B.',
  multiple: 'The letters of all correct options, e.g. A, C.',
  truefalse: 'true or false.',
  number: 'The correct number.',
  short: 'Accepted answers separated by |, e.g. Bayes rule | Bayes theorem.',
  written: '',
};

function ResultQuestion({ courseId, attempt, q, client }: { courseId: string; attempt: Attempt; q: ScoredQuestion; client: Client }) {
  const changed = JSON.stringify(q.question) !== JSON.stringify(q.original);
  return (
    <>
      <QuestionHead q={q.original}>
        <span className="status-badge" data-status={q.status}>
          {STATUS[q.status]}
        </span>
        {q.status !== 'voided' && (
          <span className="question-score">
            {fmt(q.earned)} / {fmt(q.possible)}
          </span>
        )}
      </QuestionHead>
      <div className="question-text">
        <Rich text={q.original.text} />
      </div>
      <div className="result-grid">
        <div>
          <h3 className="mini-title">Your answer</h3>
          <YourAnswer q={q.original} a={q.answer} />
          {q.note && <p className="field-hint" data-kind="warn">{q.note}</p>}
        </div>
        <div>
          <h3 className="mini-title">{q.original.type === 'written' ? 'Model answer' : 'Correct answer'}</h3>
          <CorrectAnswer q={q.question} />
          {changed && (
            <p className="meta">
              You corrected the answer key. The file says: <span className="code-inline">{keyText(q.original)}</span>
            </p>
          )}
        </div>
      </div>
      {q.original.type === 'written' && (
        <>
          {q.original.rubric && (
            <details className="rubric">
              <summary>Rubric</summary>
              <Rich text={q.original.rubric} />
            </details>
          )}
          {q.grade && (
            <div className="feedback">
              <h3 className="mini-title">Feedback {q.grade.source === 'llm' ? '(from the grading chat)' : '(entered by you)'}</h3>
              {q.grade.feedback ? <Rich text={q.grade.feedback} /> : <p className="meta">No feedback.</p>}
            </div>
          )}
          {q.status !== 'voided' && q.status !== 'blank' && <ManualGrade courseId={courseId} attempt={attempt} q={q} client={client} />}
        </>
      )}
      {q.original.explanation && (
        <div className="explanation">
          <h3 className="mini-title">Explanation</h3>
          <Rich text={q.original.explanation} />
        </div>
      )}
      <SomethingWrong courseId={courseId} attempt={attempt} q={q} client={client} changed={changed} />
    </>
  );
}

function ManualGrade({ courseId, attempt, q, client }: { courseId: string; attempt: Attempt; q: ScoredQuestion; client: Client }) {
  const [open, setOpen] = useState(false);
  const [score, setScore] = useState(q.grade ? String(q.grade.score) : '');
  const [feedback, setFeedback] = useState(q.grade?.feedback ?? '');
  const [error, setError] = useState<string | null>(null);
  const max = q.original.points;
  const save = async () => {
    const n = Number(score);
    if (score.trim() === '' || !Number.isFinite(n)) return setError('Enter a number.');
    if (n < 0 || n > max) return setError(`Enter a score from 0 to ${max}.`);
    await client.record(courseId, 'written_graded', { attemptId: attempt.attemptId, question: q.number, score: n, feedback: feedback.trim(), source: 'manual' });
    setOpen(false);
    setError(null);
  };
  if (!open)
    return (
      <button type="button" className="link-button" onClick={() => setOpen(true)}>
        {q.grade ? 'Change the score' : 'Enter a score yourself'}
      </button>
    );
  return (
    <form
      className="inline-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label className="field field-short">
        <span className="field-label">Score (0 to {max})</span>
        <input type="text" inputMode="decimal" value={score} onChange={(e) => setScore(e.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">Feedback (optional)</span>
        <textarea rows={3} value={feedback} onChange={(e) => setFeedback(e.target.value)} />
      </label>
      {error && <p className="field-hint" data-kind="warn" role="alert">{error}</p>}
      <p>
        <button type="submit" className="button">
          Save score
        </button>{' '}
        <button type="button" className="button button-quiet" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </p>
    </form>
  );
}

function SomethingWrong({ courseId, attempt, q, client, changed }: { courseId: string; attempt: Attempt; q: ScoredQuestion; client: Client; changed: boolean }) {
  const [key, setKey] = useState(keyText(q.question));
  const [tolerance, setTolerance] = useState(q.question.type === 'number' && q.question.tolerance !== null ? String(q.question.tolerance) : '');
  const [error, setError] = useState<string | null>(null);
  const isWritten = q.original.type === 'written';
  const record = (correction: { action: 'void' } | { action: 'answer'; answer: string; tolerance?: string }) =>
    client.record(courseId, 'question_corrected', { itemId: attempt.itemId, question: q.number, hash: questionHash(q.original.text), correction });

  const saveKey = async () => {
    const correction = { action: 'answer' as const, answer: key.trim(), ...(q.original.type === 'number' && tolerance.trim() ? { tolerance: tolerance.trim() } : {}) };
    if (!correction.answer || applyCorrection(q.original, correction).kind !== 'answer') {
      return setError(`That doesn't fit this question. ${KEY_HINT[q.original.type]}`);
    }
    setError(null);
    await record(correction);
  };

  if (q.status === 'voided') {
    return (
      <div className="something-wrong">
        <p className="meta">
          You removed this question from the grade.
          {!isWritten && (
            <>
              {' '}
              <button type="button" className="link-button" onClick={() => void record({ action: 'answer', answer: keyText(q.original) })}>
                Put it back with the file's answer
              </button>
            </>
          )}
        </p>
      </div>
    );
  }

  return (
    <details className="something-wrong">
      <summary>Something wrong?</summary>
      <p className="meta">A change here applies to this question in every attempt, past and future, and grades update.</p>
      {!isWritten && (
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            void saveKey();
          }}
        >
          <label className="field field-short">
            <span className="field-label">Correct the answer</span>
            <input type="text" value={key} onChange={(e) => setKey(e.target.value)} aria-describedby={`key-hint-${q.number}`} />
          </label>
          {q.original.type === 'number' && (
            <label className="field field-short">
              <span className="field-label">Tolerance (optional)</span>
              <input type="text" inputMode="decimal" value={tolerance} onChange={(e) => setTolerance(e.target.value)} />
            </label>
          )}
          <p className="field-hint" id={`key-hint-${q.number}`}>
            {KEY_HINT[q.original.type]}
          </p>
          {error && <p className="field-hint" data-kind="warn" role="alert">{error}</p>}
          <p>
            <button type="submit" className="button button-secondary">
              Save the corrected answer
            </button>
            {changed && (
              <>
                {' '}
                <button type="button" className="button button-quiet" onClick={() => void record({ action: 'answer', answer: keyText(q.original) })}>
                  Go back to the file's answer
                </button>
              </>
            )}
          </p>
        </form>
      )}
      <p>
        <button type="button" className="button button-quiet danger" onClick={() => void record({ action: 'void' })}>
          Remove from grade
        </button>
      </p>
    </details>
  );
}

function WrittenGrading({ courseId, attempt, questions, client }: { courseId: string; attempt: Attempt; questions: ScoredQuestion[]; client: Client }) {
  const voided = new Set(questions.filter((q) => q.status === 'voided').map((q) => q.number));
  const toGrade = promptQuestions(attempt, voided);
  const code = attemptCode(attempt.attemptId);
  const prompt = useMemo(() => buildGradingPrompt(attempt, toGrade), [attempt, toGrade.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const [copied, setCopied] = useState<'no' | 'yes' | 'failed'>('no');
  const [reply, setReply] = useState('');
  const [parsed, setParsed] = useState<GradingReply | null>(null);
  const [saved, setSaved] = useState(0);
  if (toGrade.length === 0) return null;
  const waiting = questions.filter((q) => q.status === 'pending').length;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied('yes');
    } catch {
      setCopied('failed');
    }
  };
  const read = () => {
    setSaved(0);
    setParsed(parseGradingReply(reply, { code, questions: toGrade.map((q) => ({ number: q.number, max: q.points })) }));
  };
  const save = async () => {
    if (!parsed) return;
    for (const g of parsed.grades) {
      await client.record(courseId, 'written_graded', { attemptId: attempt.attemptId, question: g.question, score: g.score, feedback: g.feedback, source: 'llm' });
    }
    setSaved(parsed.grades.length);
    setParsed(null);
    setReply('');
  };

  return (
    <section className="card grading" aria-labelledby="grading-title">
      <h2 className="grading-title" id="grading-title">
        {waiting ? `Grade your written ${waiting === 1 ? 'answer' : 'answers'}` : 'Written answers'}
      </h2>
      <p className="meta">
        {waiting
          ? `${waiting} written ${waiting === 1 ? 'answer is' : 'answers are'} waiting. This attempt counts once they are graded.`
          : 'All written answers are graded. You can grade them again; the latest grade is used.'}{' '}
        Attempt code <span className="code-inline">{code}</span>.
      </p>
      <ol className="steps">
        <li>
          <p>Copy the grading prompt and paste it into any chat assistant.</p>
          <p>
            <button type="button" className="button button-secondary" onClick={() => void copy()}>
              Copy grading prompt
            </button>{' '}
            <span role="status" className="meta">
              {copied === 'yes' ? 'Copied.' : copied === 'failed' ? 'Copying was blocked; select the text below and copy it.' : ''}
            </span>
          </p>
          <details open={copied === 'failed' || undefined}>
            <summary>Show the prompt</summary>
            <textarea className="prompt-box" readOnly rows={10} value={prompt} aria-label="Grading prompt" onFocus={(e) => e.currentTarget.select()} />
          </details>
        </li>
        <li>
          <label className="field">
            <span>Paste the whole reply here.</span>
            <textarea rows={6} value={reply} onChange={(e) => setReply(e.target.value)} aria-label="Grading reply" />
          </label>
          <p>
            <button type="button" className="button button-secondary" onClick={read} disabled={!reply.trim()}>
              Read grades
            </button>
          </p>
        </li>
      </ol>
      {saved > 0 && (
        <p role="status" className="meta">
          Saved {saved} {saved === 1 ? 'grade' : 'grades'}.
        </p>
      )}
      {parsed && (
        <div className="grade-preview" role="region" aria-label="Grades found in the reply">
          {parsed.errors.length > 0 && (
            <Notice kind="error" title={parsed.grades.length ? 'Some grades could not be used.' : 'No grades could be used.'}>
              <ul>
                {parsed.errors.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </Notice>
          )}
          {parsed.warnings.length > 0 && (
            <Notice kind="warn">
              <ul>
                {parsed.warnings.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </Notice>
          )}
          {parsed.grades.length > 0 && (
            <>
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Question</th>
                    <th scope="col">Score</th>
                    <th scope="col">Feedback</th>
                  </tr>
                </thead>
                <tbody>
                  {parsed.grades.map((g) => (
                    <tr key={g.question}>
                      <td>{g.question}</td>
                      <td>
                        {fmt(g.score)} / {toGrade.find((q) => q.number === g.question)?.points}
                      </td>
                      <td>{g.feedback}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p>
                <button type="button" className="button" onClick={() => void save()}>
                  Save {parsed.grades.length} {parsed.grades.length === 1 ? 'grade' : 'grades'}
                </button>{' '}
                <button type="button" className="button button-quiet" onClick={() => setParsed(null)}>
                  Cancel
                </button>
              </p>
            </>
          )}
        </div>
      )}
    </section>
  );
}

