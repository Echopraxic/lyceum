import { useEffect } from 'react';
import { courseProgress, isDone, type Course, type CourseItem, type Issue } from '@lyceum/core';
import { isVisibleItem, useApp } from '../app-state';
import { Loading, Notice, ProgressBar } from '../components/States';
import { Link, itemPath } from '../router';
import { NotFound } from './NotFound';

export function issueText(i: Issue): string {
  const where = [i.file, i.line ? `line ${i.line}` : '', i.question ? `question ${i.question}` : ''].filter(Boolean).join(', ');
  return `${where}: ${i.message}`;
}

export function itemProblem(item: CourseItem): string | null {
  if (item.status === 'missing') return 'File missing';
  if (item.status === 'review') return 'Needs fixing';
  return null;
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

export function CoursePage({ courseId }: { courseId: string }) {
  const { state, courses } = useApp();
  const course = courses?.find((c) => c.id === courseId);

  useEffect(() => {
    document.title = course ? `${course.title} · Lyceum` : 'Lyceum';
  }, [course]);

  if (!courses || !state) return <main id="main" className="page"><Loading /></main>;
  if (!course) return <NotFound what="course" />;

  const cs = state.courses[course.id];
  const p = courseProgress(course, cs, isVisibleItem);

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
        <ProgressBar done={p.done} total={p.total} noun="reading" />
      </div>

      <PlanIssues course={course} />

      {course.plan.modules.map((m) => {
        const items = course.items.filter((it) => it.moduleNumber === m.number && isVisibleItem(it));
        return (
          <section className="module" key={m.number} aria-labelledby={`module-${m.number}`}>
            <div className="module-head">
              <span className="module-number">Module {m.number}</span>
              <h2 id={`module-${m.number}`}>{m.title}</h2>
            </div>
            {m.goal && <p className="module-goal">{m.goal}</p>}
            {items.length === 0 ? (
              <p className="meta">No readings in this module.</p>
            ) : (
              <ul className="item-list">
                {items.map((it) => {
                  const done = isDone(cs, it.id);
                  const problem = itemProblem(it);
                  return (
                    <li className="item-row" key={it.id}>
                      <span className="item-mark" data-done={done} aria-hidden="true">
                        {done && '✓'}
                      </span>
                      <div className="item-main">
                        <Link className="item-title" href={itemPath(course.id, it.id)}>
                          {it.title}
                        </Link>
                        <div className="meta">
                          Reading · about {it.minutes} min{it.readingFormat === 'pdf' ? ' · PDF' : ''}
                        </div>
                      </div>
                      {problem ? (
                        <span className="item-status" data-kind="problem">
                          {problem}
                        </span>
                      ) : done ? (
                        <span className="item-status" data-kind="done">
                          Done
                        </span>
                      ) : cs?.positions[it.id] ? (
                        <span className="item-status">In progress</span>
                      ) : (
                        <span className="visually-hidden">Not started</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
    </main>
  );
}
