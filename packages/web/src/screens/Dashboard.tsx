import { useEffect, useState } from 'react';
import { courseGrade, courseProgress, formatGrade, paceReport, type Course } from '@lyceum/core';
import { useApp } from '../app-state';
import { isTracked } from '../items';
import { NextUp } from '../components/NextUp';
import { StatusBadge } from '../components/PacePanel';
import { formatDay, toLocalDate } from '../dates';
import { useToday } from '../use-today';
import { EmptyState, Loading, Notice, ProgressBar } from '../components/States';
import { Link, addPath, coursePath } from '../router';
import { isThisComputer, useInstall } from '../pwa';
import { appFetch, isNative, nativeInfo } from '../native';

function useCoursesDir(): string | null {
  const [dir, setDir] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    appFetch('/api/info')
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
  const today = useToday();

  useEffect(() => {
    document.title = 'Lyceum';
  }, []);

  let body;
  if (!courses || !state) {
    body = <Loading label="Loading your courses…" />;
  } else if (courses.length === 0) {
    body =
      isNative() && !nativeInfo().paired ? (
        <EmptyState title="Connect to your computer">
          <p>Your courses come from Lyceum on your computer. Pair this phone with it once, then they appear here.</p>
          <p>
            <Link className="button" href="/settings">
              Pair with your computer
            </Link>
          </p>
        </EmptyState>
      ) : isNative() && status.state === 'offline' ? (
        <Notice kind="error" title="Your computer isn't reachable.">
          <p>Start Lyceum on the computer, and connect this phone to the same Wi-Fi. Your courses then appear here.</p>
        </Notice>
      ) : status.state === 'offline' && !status.lastSynced ? (
        <Notice kind="error" title="The Lyceum server isn't reachable.">
          <p>Start it on your computer with <code>npm start</code>, then reload this page.</p>
        </Notice>
      ) : (
        <EmptyState title="No courses yet">
          <p>
            <Link className="button" href={addPath()}>
              Add a course
            </Link>
          </p>
          <p>Paste a course from a chat assistant, or put a course folder in the courses folder and it will appear here within a few seconds.</p>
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
    body = (
      <>
        <NextUp courses={courses} state={state} today={today} />

        <section className="section" aria-labelledby="courses-title">
          <h2 className="section-title" id="courses-title">
            Your courses
          </h2>
          <div className="course-grid">
            {courses.map((c) => {
              const p = courseProgress(c, state.courses[c.id], isTracked);
              const g = courseGrade(c.items, state.courses[c.id], c.plan.weights).percent;
              const problems = problemCount(c);
              const pace = paceReport(c, state.courses[c.id], today, toLocalDate);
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
                    {pace && (
                      <p className="pace-line">
                        <StatusBadge status={pace.status} />
                        {pace.finish && <span className="meta">finish {formatDay(pace.finish, today)}</span>}
                      </p>
                    )}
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
      <InstallHint />
      <h1 className="page-title">Your courses</h1>
      {body}
    </main>
  );
}

/** Until the app is installed on the phone, offer to install it (guide section 9). */
function InstallHint() {
  const { canInstall, install } = useInstall();
  const [hidden, setHidden] = useState(false);
  if (!canInstall || hidden || isThisComputer()) return null;
  return (
    <div className="card install-hint">
      <p>Install Lyceum on this device so it opens offline and keeps your downloaded courses.</p>
      <p className="settings-actions">
        <button type="button" className="button" onClick={() => void install()}>
          Install
        </button>
        <button type="button" className="button button-quiet" onClick={() => setHidden(true)}>
          Not now
        </button>
      </p>
    </div>
  );
}
