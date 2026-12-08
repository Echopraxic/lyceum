import { nextUnfinished, todayPlan, type Course, type CourseItem, type State, type TodayPlan } from '@lyceum/core';
import { formatDay, toLocalDate } from '../dates';
import { isTracked, typeLabel } from '../items';
import { Link, coursePath, itemPath } from '../router';

/** Older items listed per course before summarising the rest. */
const MAX_EARLIER = 3;

function Row({ course, item, state, detail, showCourse }: { course: Course; item: CourseItem; state: State; detail: string; showCourse: boolean }) {
  const started = state.courses[course.id]?.positions[item.id];
  return (
    <div className="next-up-row">
      <div className="next-up-text">
        {showCourse && <div className="next-up-course">{course.title}</div>}
        <div className="next-up-title">{item.title}</div>
        <div className="meta">
          {typeLabel(item.type)} · {detail}
        </div>
      </div>
      <Link className="button" href={itemPath(course.id, item.id)}>
        {started ? 'Continue' : item.type === 'reading' ? 'Start' : 'Open'}
        <span className="visually-hidden"> {item.title}</span>
      </Link>
    </div>
  );
}

function PacedCourse({ course, plan, state, today }: { course: Course; plan: TodayPlan; state: State; today: string }) {
  const find = (id: string) => course.items.find((it) => it.id === id)!;
  const earlier = plan.overdue.slice(0, MAX_EARLIER);
  const hidden = plan.overdue.length - earlier.length;
  const next = plan.next ? find(plan.next.itemId) : null;
  const message = plan.doneForToday ? 'Done for today.' : next ? 'Nothing planned today.' : null;

  return (
    <section className="card next-up-course-card" aria-label={course.title}>
      <h3 className="next-up-heading">
        <Link href={coursePath(course.id)}>{course.title}</Link>
        {plan.minutes > 0 && <span className="meta">{plan.minutes} min today</span>}
      </h3>
      {earlier.map((o) => (
        <Row key={o.itemId} course={course} item={find(o.itemId)} state={state} showCourse={false} detail={`planned for ${formatDay(o.due, today)}`} />
      ))}
      {hidden > 0 && (
        <p className="meta next-up-note">
          {hidden} more planned earlier. <Link href={coursePath(course.id)}>See the course</Link>
        </p>
      )}
      {plan.today.map((t) => {
        const item = find(t.itemId);
        const detail = t.minutes < item.minutes ? `${t.minutes} of about ${item.minutes} min today` : `about ${item.minutes} min`;
        return <Row key={t.itemId} course={course} item={item} state={state} showCourse={false} detail={detail} />;
      })}
      {message && <p className="next-up-note">{message}</p>}
      {next && <Row course={course} item={next} state={state} showCourse={false} detail={`next, due ${formatDay(plan.next!.due, today)}`} />}
    </section>
  );
}

/** Today's plan for paced courses; the next unfinished item for the others. */
export function NextUp({ courses, state, today }: { courses: Course[]; state: State; today: string }) {
  const active = courses.filter((c) => !state.courses[c.id]?.archived);
  const paced: Array<{ course: Course; plan: TodayPlan }> = [];
  const unpaced: Array<{ course: Course; item: CourseItem }> = [];
  for (const course of active) {
    const cs = state.courses[course.id];
    const plan = todayPlan(course, cs, today, toLocalDate);
    if (plan) {
      if (!plan.finished) paced.push({ course, plan });
    } else {
      const item = nextUnfinished(course, cs, isTracked);
      if (item) unpaced.push({ course, item });
    }
  }
  const total = paced.reduce((sum, p) => sum + p.plan.minutes, 0);

  return (
    <section className="section" aria-labelledby="next-up-title">
      <div className="next-up-head">
        <h2 className="section-title" id="next-up-title">
          Next up
        </h2>
        {total > 0 && (
          <p className="meta next-up-total">
            {formatDay(today)} · {total} min planned today
            {paced.filter((p) => p.plan.minutes > 0).length > 1 && ' across your courses'}
          </p>
        )}
      </div>
      {paced.length + unpaced.length === 0 ? (
        <p className="meta">Everything is done in every course.</p>
      ) : (
        <div className="next-up">
          {paced.map((p) => (
            <PacedCourse key={p.course.id} course={p.course} plan={p.plan} state={state} today={today} />
          ))}
          {unpaced.map(({ course, item }) => (
            <div className="card" key={course.id}>
              <Row course={course} item={item} state={state} showCourse detail={`Module ${item.moduleNumber} · about ${item.minutes} min`} />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
