import { useEffect, useState } from 'react';
import { courseGrade, courseProgress, formatGrade, nextUnfinished, type Course } from '@lyceum/core';
import { useApp } from '../app-state';
import { isTracked, typeLabel } from '../items';
import { EmptyState, Loading, Notice, ProgressBar } from '../components/States';
import { Link, coursePath, itemPath } from '../router';

function useCoursesDir(): string | null {
  const [dir, setDir] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    fetch('/api/info')
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { coursesDir?: string } | null) => alive && setDir(j?.coursesDir ?? null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return dir;
}

function problemCount(course: Course): number {
  const errs = course.planIssues.filter((i) => i.severity === 'error').length;
  return errs + course.items.filter((it) => isTracked(it) && it.status !== 'ready').length;
}

export function Dashboard() {
  const { state, courses, status } = useApp();
  const dir = useCoursesDir();

  useEffect(() => {
    document.title = 'Lyceum';
  }, []);

  let body;
  if (!courses || !state) {
    body = <Loading label="Loading your courses…" />;
  } else if (courses.length === 0) {
    body =
      status.state === 'offline' && !status.lastSynced ? (
        <Notice kind="error" title="The Lyceum server isn't reachable.">
          <p>Start it on your computer with <code>npm start</code>, then reload this page.</p>
        </Notice>
      ) : (
        <EmptyState title="No courses yet">
          <p>Put a course folder in the courses folder and it will appear here within a few seconds.</p>
          {dir && (
            <p>
              Courses folder:
              <br />
              <code className="path">{dir}</code>
            </p>
          )}
        </EmptyState>
      );
  } else {
    const active = courses.filter((c) => !state.courses[c.id]?.archived);
    const next = active
      .map((c) => ({ course: c, item: nextUnfinished(c, state.courses[c.id], isTracked) }))
      .filter((n) => n.item);
    body = (
      <>
        <section className="section" aria-labelledby="next-up-title">
          <h2 className="section-title" id="next-up-title">
            Next up
          </h2>
          {next.length === 0 ? (
            <p className="meta">Everything is done in every course.</p>
          ) : (
            <div className="next-up">
              {next.map(({ course, item }) => (
                <div className="card next-up-row" key={course.id}>
                  <div className="next-up-text">
                    <div className="next-up-course">{course.title}</div>
                    <div className="next-up-title">{item!.title}</div>
                    <div className="meta">
                      Module {item!.moduleNumber} · {typeLabel(item!.type)} · about {item!.minutes} min
                    </div>
                  </div>
                  <Link className="button" href={itemPath(course.id, item!.id)}>
                    {state.courses[course.id]?.positions[item!.id] ? 'Continue' : item!.type === 'reading' ? 'Start' : 'Open'}
                    <span className="visually-hidden"> {item!.title}</span>
                  </Link>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="section" aria-labelledby="courses-title">
          <h2 className="section-title" id="courses-title">
            Your courses
          </h2>
          <div className="course-grid">
            {courses.map((c) => {
              const p = courseProgress(c, state.courses[c.id], isTracked);
              const g = courseGrade(c.items, state.courses[c.id], c.plan.weights).percent;
              const problems = problemCount(c);
              return (
                <article className="card course-card" key={c.id}>
                  {c.plan.level && <div className="level">{c.plan.level}</div>}
                  <h3>
                    <Link href={coursePath(c.id)}>{c.title}</Link>
                  </h3>
                  {c.plan.description && <p className="description">{c.plan.description}</p>}
                  <div className="card-footer">
                    {g !== null && (
                      <p className="course-card-grade">
                        <span className="meta">Grade</span> {formatGrade(g)}
                      </p>
                    )}
                    <ProgressBar done={p.done} total={p.total} noun="item" />
                    {problems > 0 && (
                      <p className="item-status" data-kind="problem">
                        {problems} problem{problems === 1 ? '' : 's'} to fix
                      </p>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      </>
    );
  }

  return (
    <main id="main" className="page">
      <h1 className="page-title">Your courses</h1>
      {body}
    </main>
  );
}
