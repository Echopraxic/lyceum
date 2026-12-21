import { useEffect, useMemo } from 'react';
import {
  countsBestAttempt,
  courseGrade,
  shownCategories,
  courseProgress,
  formatGrade,
  isDone,
  paceReport,
  type Category,
  type Course,
  type CourseGrade,
  type CourseItem,
  type CourseState,
  type ItemGrade,
  type Issue,
} from '@lyceum/core';
import { useApp } from '../app-state';
import { PacePanel } from '../components/PacePanel';
import { Loading, Notice, ProgressBar } from '../components/States';
import { isAssessment, isTracked, itemProblem, typeLabel } from '../items';
import { Link, addPath, attemptPath, coursePath, gradesPath, itemPath } from '../router';
import { DownloadPanel } from '../components/DownloadPanel';
import { NotFound } from './NotFound';
import { formatDay, toLocalDate } from '../dates';
import { useToday } from '../use-today';

export { itemProblem };

export function issueText(i: Issue): string {
  const where = [i.file, i.line ? `line ${i.line}` : '', i.question ? `question ${i.question}` : ''].filter(Boolean).join(', ');
  return `${where}: ${i.message}`;
}

const CATEGORY_LABEL: Record<Category, string> = { homework: 'Homework', tests: 'Tests', projects: 'Projects', final: 'Final exam' };

export function gradeLabel(g: ItemGrade | undefined): string | null {
  if (!g || g.state === 'none') return null;
  if (g.state === 'pending') return 'Waiting for grading';
  if (g.state === 'ungraded') return 'Not graded';
  return formatGrade(g.counting!.score.percent!);
}

export function useCourseGrade(course: Course | undefined, cs: CourseState | undefined): CourseGrade | null {
  return useMemo(() => (course ? courseGrade(course.items, cs, course.plan.weights) : null), [course, cs]);
}

function PlanIssues({ course }: { course: Course }) {
  const errors = course.planIssues.filter((i) => i.severity === 'error');
  const warnings = course.planIssues.filter((i) => i.severity === 'warning');
  if (!errors.length && !warnings.length) return null;
  return (
    <Notice kind={errors.length ? 'error' : 'warn'} title={errors.length ? 'The course plan has problems' : 'Notes about the course plan'}>
      <ul>
        {[...errors, ...warnings].slice(0, 12).map((i, n) => (
          <li key={n}>{issueText(i)}</li>
        ))}
      </ul>
      <p>Fix the file in the course folder; this page updates by itself.</p>
    </Notice>
  );
}

export function CoursePage({ courseId, view }: { courseId: string; view: 'items' | 'grades' }) {
  const { state, courses } = useApp();
  const course = courses?.find((c) => c.id === courseId);
  const cs = state?.courses[courseId];
  const grade = useCourseGrade(course, cs);
  const today = useToday();
  const report = useMemo(() => (course ? paceReport(course, cs, today, toLocalDate) : null), [course, cs, today]);
  const suggested = useMemo(() => new Map(report?.schedule.items.map((i) => [i.itemId, i.due])), [report]);

  useEffect(() => {
    document.title = course ? `${view === 'grades' ? 'Grades: ' : ''}${course.title} · Lyceum` : 'Lyceum';
  }, [course, view]);

  if (!courses || !state) return <main id="main" className="page"><Loading /></main>;
  if (!course) return <NotFound what="course" />;

  const p = courseProgress(course, cs, isTracked);

  return (
    <main id="main" className="page">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/">Courses</Link>
      </nav>
      <div className="course-head">
        <div>
          <h1 className="page-title">{course.title}</h1>
          {course.plan.description && <p className="page-lede">{course.plan.description}</p>}
        </div>
        <div className="course-head-side">
          {grade?.percent != null && (
            <p className="course-grade">
              <span className="meta">Grade</span> {formatGrade(grade.percent)}
            </p>
          )}
          <ProgressBar done={p.done} total={p.total} noun="item" />
          <Link className="button button-secondary course-paste" href={addPath(course.id)}>
            Paste files
          </Link>
          <DownloadPanel courseId={course.id} />
        </div>
      </div>

      <nav className="tabs" aria-label="Course sections">
        <Link href={coursePath(course.id)} aria-current={view === 'items' ? 'page' : undefined}>
          Modules
        </Link>
        <Link href={gradesPath(course.id)} aria-current={view === 'grades' ? 'page' : undefined}>
          Grades
        </Link>
      </nav>

      <PlanIssues course={course} />

      {view === 'grades' ? (
        <Gradebook course={course} grade={grade!} />
      ) : (
        <>
          <PacePanel course={course} cs={cs} report={report} today={today} />
          <Modules course={course} cs={cs} grade={grade!} suggested={suggested} today={today} />
        </>
      )}
    </main>
  );
}

interface Dates {
  suggested: Map<string, string>;
  today: string;
}

function Modules({ course, cs, grade, suggested, today }: { course: Course; cs: CourseState | undefined; grade: CourseGrade } & Dates) {
  return (
    <>
      {course.plan.modules.map((m) => {
        const items = course.items.filter((it) => it.moduleNumber === m.number && isTracked(it));
        return (
          <section className="module" key={m.number} aria-labelledby={`module-${m.number}`}>
            <div className="module-head">
              <span className="module-number">Module {m.number}</span>
              <h2 id={`module-${m.number}`}>{m.title}</h2>
            </div>
            {m.goal && <p className="module-goal">{m.goal}</p>}
            {items.length === 0 ? (
              <p className="meta">Nothing in this module.</p>
            ) : (
              <ul className="item-list">
                {items.map((it) => (
                  <ItemRow key={it.id} course={course} item={it} cs={cs} grade={grade.items[it.id]} due={suggested.get(it.id)} today={today} />
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </>
  );
}

function ItemRow({
  course,
  item,
  cs,
  grade,
  due,
  today,
}: {
  course: Course;
  item: CourseItem;
  cs: CourseState | undefined;
  grade: ItemGrade | undefined;
  due: string | undefined;
  today: string;
}) {
  const done = isDone(cs, item.id);
  const problem = itemProblem(item);
  const g = gradeLabel(grade);
  let status;
  if (problem)
    status = (
      <span className="item-status" data-kind="problem">
        {problem}
      </span>
    );
  else if (g)
    status = (
      <span className="item-status" data-kind={grade?.state === 'graded' ? 'done' : undefined}>
        {g}
      </span>
    );
  else if (done)
    status = (
      <span className="item-status" data-kind="done">
        Done
      </span>
    );
  else if (cs?.positions[item.id]) status = <span className="item-status">In progress</span>;
  else status = <span className="visually-hidden">Not started</span>;
  return (
    <li className="item-row">
      <span className="item-mark" data-done={done} aria-hidden="true">
        {done && '✓'}
      </span>
      <div className="item-main">
        <Link className="item-title" href={itemPath(course.id, item.id)}>
          {item.title}
        </Link>
        <div className="meta">
          {typeLabel(item.type)} · about {item.minutes} min{item.readingFormat === 'pdf' ? ' · PDF' : ''}
          {isAssessment(item) && item.assessment ? ` · ${item.assessment.questions.length} questions` : ''}
          {due && <span className="item-due"> · {due === today ? 'Today' : formatDay(due, today)}</span>}
        </div>
      </div>
      {status}
    </li>
  );
}

function Gradebook({ course, grade }: { course: Course; grade: CourseGrade }) {
  const items = course.items.filter(isAssessment);
  if (items.length === 0) return <p className="meta">This course has no homework, projects, tests or final exam.</p>;
  const shown = shownCategories(course.plan.weights);
  const used = shown.filter((c) => grade.categories[c].percent !== null);
  return (
    <>
      <section className="section card gradebook-summary" aria-labelledby="course-grade-title">
        <h2 className="section-title" id="course-grade-title">
          Course grade
        </h2>
        <p className="score-big">{grade.percent === null ? 'Nothing graded yet' : formatGrade(grade.percent)}</p>
        {grade.pending > 0 && (
          <p className="meta">
            {grade.pending} {grade.pending === 1 ? 'item is' : 'items are'} waiting for written answers to be graded and {grade.pending === 1 ? 'is' : 'are'} not counted yet.
          </p>
        )}
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Category</th>
              <th scope="col">Weight</th>
              <th scope="col">Points</th>
              <th scope="col">Grade</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((c) => {
              const cat = grade.categories[c];
              return (
                <tr key={c}>
                  <th scope="row">{CATEGORY_LABEL[c]}</th>
                  <td>{cat.weight}%</td>
                  <td>{cat.possible ? `${round(cat.earned)} / ${round(cat.possible)}` : '–'}</td>
                  <td>{cat.percent === null ? 'Nothing graded' : formatGrade(cat.percent)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {used.length > 0 && used.length < shown.length && grade.percent !== null && (
          <p className="meta">Categories with nothing graded are left out, and the others are scaled up to fill their weight.</p>
        )}
      </section>

      <section className="section" aria-labelledby="items-grades-title">
        <h2 className="section-title" id="items-grades-title">
          By item
        </h2>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col">Type</th>
                <th scope="col">Counts</th>
                <th scope="col">Grade</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it) => {
                const g = grade.items[it.id];
                const counting = g?.counting;
                return (
                  <tr key={it.id}>
                    <th scope="row">
                      <Link href={itemPath(course.id, it.id)}>{it.title}</Link>
                    </th>
                    <td>{typeLabel(it.type)}</td>
                    <td>{countsBestAttempt(it.type) ? 'Best attempt' : 'First attempt'}</td>
                    <td>
                      {counting ? (
                        <Link href={attemptPath(course.id, it.id, counting.attempt.attemptId)}>{gradeLabel(g)}</Link>
                      ) : g && g.attempts.length > 0 ? (
                        <Link href={attemptPath(course.id, it.id, g.attempts[0]!.attempt.attemptId)}>{gradeLabel(g)}</Link>
                      ) : (
                        <span className="meta">Not taken</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

const round = (n: number) => String(Math.round(n * 100) / 100);
