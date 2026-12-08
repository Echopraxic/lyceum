import { useState } from 'react';
import {
  MAX_MINUTES_PER_DAY,
  daysBetween,
  makeBaseline,
  planSchedule,
  remainingWork,
  weekdayLoad,
  type Course,
  type CourseState,
  type PaceReport,
  type PaceSettings,
  type PaceStatus,
} from '@lyceum/core';
import { useApp } from '../app-state';
import { WEEKDAY_NAMES, WEEK_ORDER, formatDay, toLocalDate } from '../dates';

const DEFAULT_DAYS = [1, 3, 5];
const DEFAULT_MINUTES = 45;
const MIN_MINUTES = 5;

const short = (d: number) => WEEKDAY_NAMES[d]!.slice(0, 3);
export const dayList = (days: readonly number[]) => WEEK_ORDER.filter((d) => days.includes(d)).map(short).join(', ');

export function statusText(s: PaceStatus): string | null {
  const days = `${s.days} ${s.days === 1 ? 'day' : 'days'}`;
  switch (s.kind) {
    case 'on-track':
      return 'On track';
    case 'ahead':
      return `Ahead by ${days}`;
    case 'behind':
      return `Behind by ${days}`;
    case 'finished':
      return 'Finished';
    case 'none':
      return null;
  }
}

export function StatusBadge({ status }: { status: PaceStatus }) {
  const text = statusText(status);
  return text ? (
    <span className="pace-badge" data-kind={status.kind}>
      {text}
    </span>
  ) : null;
}

/** Paces of the other courses that still have work, for the combined load. */
function useOtherPaces(courseId: string): PaceSettings[] {
  const { courses, state } = useApp();
  return (courses ?? []).flatMap((c) => {
    const cs = state?.courses[c.id];
    return c.id !== courseId && cs?.pace && !cs.archived && remainingWork(c, cs).length ? [cs.pace] : [];
  });
}

export function PacePanel({ course, cs, report, today }: { course: Course; cs: CourseState | undefined; report: PaceReport | null; today: string }) {
  const { client } = useApp();
  const [editing, setEditing] = useState(false);
  const remaining = remainingWork(course, cs).length;
  const pace = cs?.pace;

  if (editing) {
    return <PaceForm course={course} cs={cs} today={today} onClose={() => setEditing(false)} />;
  }

  if (!pace || !report) {
    if (remaining === 0) return null;
    return (
      <section className="card pace-panel pace-empty" aria-label="Pace">
        <p>Set study days and minutes to get a finish date and a suggested date for each item.</p>
        <button type="button" className="button button-secondary" onClick={() => setEditing(true)}>
          Set a pace
        </button>
      </section>
    );
  }

  const rec = report.recommendation;
  const move = (next: PaceSettings, rebaseline: boolean) =>
    client.record(course.id, 'pace_changed', {
      weekdays: [...next.weekdays],
      minutesPerDay: next.minutesPerDay,
      ...(rebaseline ? { rebaseline: true, baseline: makeBaseline(course, cs, next, today, toLocalDate) } : {}),
    });
  const startsLater = pace.startDate !== null && daysBetween(today, pace.startDate) > 0;

  return (
    <section className="card pace-panel" aria-label="Pace">
      <div className="pace-summary">
        <div>
          <p className="pace-line">
            <StatusBadge status={report.status} />
            {report.finish && (
              <span>
                Finish <strong>{formatDay(report.finish, today)}</strong>
              </span>
            )}
          </p>
          <p className="meta">
            {dayList(pace.weekdays)} · {pace.minutesPerDay} min a day
            {startsLater && ` · starts ${formatDay(pace.startDate!, today)}`}
            {report.target && report.finish && report.target !== report.finish && ` · target ${formatDay(report.target, today)}`}
          </p>
        </div>
        <button type="button" className="button button-quiet" onClick={() => setEditing(true)}>
          Change pace
        </button>
      </div>

      {rec && report.target && (
        <div className="pace-options">
          <p>
            {rec.minutes === null && rec.weekday === null
              ? `No single small change reaches ${formatDay(report.target, today)}.`
              : `To finish by ${formatDay(report.target, today)}:`}
          </p>
          <div className="pace-buttons">
            {rec.minutes !== null && (
              <button type="button" className="button button-secondary" onClick={() => void move({ ...pace, minutesPerDay: rec.minutes! }, false)}>
                Study {rec.minutes} min a day
              </button>
            )}
            {rec.weekday !== null && (
              <button
                type="button"
                className="button button-secondary"
                onClick={() => void move({ ...pace, weekdays: [...pace.weekdays, rec.weekday!].sort((a, b) => a - b) }, false)}
              >
                Also study on {WEEKDAY_NAMES[rec.weekday]}s
              </button>
            )}
            <button type="button" className="button button-quiet" onClick={() => void move(pace, true)}>
              Keep my pace and move the finish date
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function PaceForm({ course, cs, today, onClose }: { course: Course; cs: CourseState | undefined; today: string; onClose: () => void }) {
  const { client } = useApp();
  const current = cs?.pace;
  const others = useOtherPaces(course.id);
  // The start date can be changed until the course has started.
  const askStart = !current || (current.startDate !== null && current.startDate > today);
  const [startDate, setStartDate] = useState(current?.startDate ?? today);
  const [weekdays, setWeekdays] = useState<number[]>(current ? [...current.weekdays] : DEFAULT_DAYS);
  const [minutesText, setMinutesText] = useState(String(current?.minutesPerDay ?? DEFAULT_MINUTES));
  const [resetTarget, setResetTarget] = useState(false);
  const [saving, setSaving] = useState(false);

  const minutes = Number(minutesText);
  const minutesOk = Number.isInteger(minutes) && minutes >= MIN_MINUTES && minutes <= MAX_MINUTES_PER_DAY;
  const startOk = /^\d{4}-\d{2}-\d{2}$/.test(startDate);
  const valid = minutesOk && weekdays.length > 0 && startOk;

  const next: PaceSettings = { startDate: askStart ? startDate : (current?.startDate ?? null), weekdays, minutesPerDay: minutes };
  const preview = valid ? planSchedule(course, cs, next, today, toLocalDate) : null;
  const load = weekdayLoad(others);
  const shared = WEEK_ORDER.filter((d) => weekdays.includes(d) && load[d]! > 0);
  const startChanged = !!current && askStart && startDate !== current.startDate;

  const save = async () => {
    if (!valid || saving) return;
    setSaving(true);
    const days = [...weekdays].sort((a, b) => a - b);
    if (!current || startChanged) {
      await client.record(course.id, 'course_started', {
        startDate,
        weekdays: days,
        minutesPerDay: minutes,
        baseline: makeBaseline(course, cs, next, today, toLocalDate),
      });
    } else {
      await client.record(course.id, 'pace_changed', {
        weekdays: days,
        minutesPerDay: minutes,
        ...(resetTarget ? { rebaseline: true, baseline: makeBaseline(course, cs, next, today, toLocalDate) } : {}),
      });
    }
    onClose();
  };

  return (
    <form
      className="card pace-panel pace-form"
      aria-label={current ? 'Change pace' : 'Set a pace'}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h2>{current ? 'Change pace' : 'Set a pace'}</h2>
      {askStart && (
        <label className="field field-short">
          <span className="field-label">Start date</span>
          <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} autoFocus required />
        </label>
      )}
      <fieldset className="weekdays">
        <legend className="field-label">Study days</legend>
        {WEEK_ORDER.map((d) => (
          <label key={d} className="weekday" data-checked={weekdays.includes(d)}>
            <input
              type="checkbox"
              checked={weekdays.includes(d)}
              onChange={() => setWeekdays((w) => (w.includes(d) ? w.filter((x) => x !== d) : [...w, d]))}
            />
            <span aria-hidden="true">{short(d)}</span>
            <span className="visually-hidden">{WEEKDAY_NAMES[d]}</span>
          </label>
        ))}
      </fieldset>
      <label className="field field-short">
        <span className="field-label">Minutes per study day</span>
        <input type="number" min={MIN_MINUTES} max={MAX_MINUTES_PER_DAY} step={5} value={minutesText} onChange={(e) => setMinutesText(e.target.value)} />
      </label>

      <div className="pace-preview" role="status" aria-live="polite">
        {!weekdays.length ? (
          <p>Choose at least one study day.</p>
        ) : !minutesOk ? (
          <p>
            Enter whole minutes from {MIN_MINUTES} to {MAX_MINUTES_PER_DAY}.
          </p>
        ) : preview?.finish ? (
          <p>
            You would finish on <strong>{formatDay(preview.finish, today)}</strong>, after {preview.days.length} study{' '}
            {preview.days.length === 1 ? 'day' : 'days'}.
          </p>
        ) : (
          <p>This pace gives no finish date.</p>
        )}
        {valid && shared.length > 0 && (
          <p className="meta">
            With your other {others.length === 1 ? 'course' : 'courses'}, that is{' '}
            {shared.map((d) => `${load[d]! + minutes} min on ${WEEKDAY_NAMES[d]}s`).join(', ')}.
          </p>
        )}
      </div>

      {current && !startChanged && (
        <label className="check-line">
          <input type="checkbox" checked={resetTarget} onChange={(e) => setResetTarget(e.target.checked)} />
          <span>Make the new finish date my target (otherwise the original target stays)</span>
        </label>
      )}

      <div className="pace-buttons">
        <button type="submit" className="button" disabled={!valid || saving}>
          {current ? 'Save pace' : 'Start pace'}
        </button>
        <button type="button" className="button button-quiet" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}
