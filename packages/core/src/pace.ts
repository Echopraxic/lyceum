import type { Course } from './course';
import type { Baseline } from './events';
import { isDone } from './progress';
import type { CourseState } from './reducer';

// Pacing (guide section 5). All calendar work is on local dates written YYYY-MM-DD, turned into
// whole day numbers, so time zones and daylight saving cannot shift anything. "Today" is passed in.

const DAY_MS = 86_400_000;

/** Days since 1970-01-01. */
export function dayNumber(date: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

export function dateOfDay(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

export const addDays = (date: string, n: number) => dateOfDay(dayNumber(date) + n);
/** Positive when `to` is later than `from`. */
export const daysBetween = (from: string, to: string) => dayNumber(to) - dayNumber(from);
/** 0 = Sunday ... 6 = Saturday. 1970-01-01 was a Thursday. */
export const weekdayOf = (date: string) => (((dayNumber(date) + 4) % 7) + 7) % 7;

export interface PaceSettings {
  startDate: string | null;
  weekdays: readonly number[];
  minutesPerDay: number;
}

export interface WorkItem {
  id: string;
  minutes: number;
}

export interface DayPlan {
  date: string;
  minutes: number;
  items: Array<{ itemId: string; minutes: number }>;
}

export interface Schedule {
  /** Due date per item: the day its last minute lands. In course order. */
  items: Array<{ itemId: string; due: string }>;
  /** Only days with work. */
  days: DayPlan[];
  /** Null when there is nothing to do, or the pace can't finish the work. */
  finish: string | null;
}

/** About 30 years of calendar days: a pace needing more than this has no finish date. */
const MAX_DAYS = 11_000;

/**
 * Walk study days from the later of today and the start date, filling each with the chosen
 * minutes in order. `usedToday` is time already spent today, taken from today's capacity.
 */
export function schedule(items: readonly WorkItem[], pace: PaceSettings, today: string, usedToday = 0): Schedule {
  const result: Schedule = { items: [], days: [], finish: null };
  const study = new Set(pace.weekdays);
  if (!items.length || !study.size || !(pace.minutesPerDay > 0)) return result;

  const todayNo = dayNumber(today);
  const first = Math.max(todayNo, pace.startDate ? dayNumber(pace.startDate) : todayNo);
  let index = 0;
  let remaining = Math.max(1, items[0]!.minutes);
  for (let day = first; day < first + MAX_DAYS && index < items.length; day++) {
    const date = dateOfDay(day);
    if (!study.has(weekdayOf(date))) continue;
    let capacity = pace.minutesPerDay - (day === todayNo ? Math.max(0, usedToday) : 0);
    if (capacity <= 0) continue;
    const plan: DayPlan = { date, minutes: 0, items: [] };
    while (capacity > 0 && index < items.length) {
      const take = Math.min(capacity, remaining);
      plan.items.push({ itemId: items[index]!.id, minutes: take });
      plan.minutes += take;
      capacity -= take;
      remaining -= take;
      if (remaining <= 0) {
        result.items.push({ itemId: items[index]!.id, due: date });
        index++;
        remaining = Math.max(1, items[index]?.minutes ?? 0);
      }
    }
    result.days.push(plan);
  }
  if (index === items.length) result.finish = result.items[result.items.length - 1]!.due;
  return result;
}

/** Turn a UTC event time into the learner's local date. Supplied by the app. */
export type ToLocalDate = (iso: string) => string;

const tracked = (course: Course) => course.items.filter((it) => it.type !== null);

/** Unfinished items in course order. */
export function remainingWork(course: Course, cs: CourseState | undefined): WorkItem[] {
  return tracked(course)
    .filter((it) => !isDone(cs, it.id))
    .map((it) => ({ id: it.id, minutes: it.minutes }));
}

/** Estimated minutes of the items finished today: they come out of today's time. */
export function minutesDoneOn(course: Course, cs: CourseState | undefined, date: string, toLocal: ToLocalDate): number {
  return tracked(course)
    .filter((it) => isDone(cs, it.id) && cs?.completedAt[it.id] && toLocal(cs.completedAt[it.id]!) === date)
    .reduce((sum, it) => sum + it.minutes, 0);
}

/** The schedule for a course under a given pace, from today. */
export function planSchedule(course: Course, cs: CourseState | undefined, pace: PaceSettings, today: string, toLocal: ToLocalDate): Schedule {
  return schedule(remainingWork(course, cs), pace, today, minutesDoneOn(course, cs, today, toLocal));
}

/** The schedule under the course's own pace, or null without one. */
export function courseSchedule(course: Course, cs: CourseState | undefined, today: string, toLocal: ToLocalDate): Schedule | null {
  return cs?.pace ? planSchedule(course, cs, cs.pace, today, toLocal) : null;
}

/** The frozen target recorded when a pace is set or reset. Items already done are left out. */
export function makeBaseline(course: Course, cs: CourseState | undefined, pace: PaceSettings, today: string, toLocal: ToLocalDate): Baseline {
  const s = planSchedule(course, cs, pace, today, toLocal);
  return { items: s.items, finish: s.finish };
}

export type PaceStatus =
  | { kind: 'finished' | 'none'; days: 0 }
  /** `days` is the distance from the target, in either direction for on-track. */
  | { kind: 'on-track' | 'ahead' | 'behind'; days: number };

/** Within this many days of the target counts as on track. */
const TOLERANCE_DAYS = 2;

export function paceStatus(target: string | null, finish: string | null, remaining: number): PaceStatus {
  if (remaining === 0) return { kind: 'finished', days: 0 };
  if (!target || !finish) return { kind: 'none', days: 0 };
  const late = daysBetween(target, finish);
  if (Math.abs(late) <= TOLERANCE_DAYS) return { kind: 'on-track', days: Math.abs(late) };
  return { kind: late > 0 ? 'behind' : 'ahead', days: Math.abs(late) };
}

/** The longest study day a pace can have. */
export const MAX_MINUTES_PER_DAY = 600;

export interface Recommendation {
  /** New minutes per study day that reaches the target, or null. */
  minutes: number | null;
  /** One weekday to add that reaches the target, or null. */
  weekday: number | null;
}

/**
 * The smallest change that gets back to the target date: more minutes (steps of 5, at most
 * double and never over the daily limit), or one more study day (the one that finishes earliest, Monday first on ties).
 */
export function recommend(items: readonly WorkItem[], pace: PaceSettings, today: string, usedToday: number, target: string): Recommendation {
  const reaches = (p: PaceSettings) => {
    const finish = schedule(items, p, today, usedToday).finish;
    return finish !== null && finish <= target ? finish : null;
  };
  let minutes: number | null = null;
  const max = Math.min(pace.minutesPerDay * 2, MAX_MINUTES_PER_DAY);
  for (let m = pace.minutesPerDay + 5; max > pace.minutesPerDay && m <= max + 4; m += 5) {
    const candidate = Math.min(m, max);
    if (reaches({ ...pace, minutesPerDay: candidate })) {
      minutes = candidate;
      break;
    }
  }
  let weekday: number | null = null;
  let best: string | null = null;
  for (const d of [1, 2, 3, 4, 5, 6, 0]) {
    if (pace.weekdays.includes(d)) continue;
    const finish = reaches({ ...pace, weekdays: [...pace.weekdays, d] });
    if (finish && (best === null || finish < best)) {
      best = finish;
      weekday = d;
    }
  }
  return { minutes, weekday };
}

export interface PaceReport {
  schedule: Schedule;
  status: PaceStatus;
  /** Projected finish at the current pace. */
  finish: string | null;
  /** The finish date frozen when the pace was set. */
  target: string | null;
  /** Only when behind. */
  recommendation: Recommendation | null;
}

export function paceReport(course: Course, cs: CourseState | undefined, today: string, toLocal: ToLocalDate): PaceReport | null {
  if (!cs?.pace) return null;
  const remaining = remainingWork(course, cs);
  const used = minutesDoneOn(course, cs, today, toLocal);
  const s = schedule(remaining, cs.pace, today, used);
  const target = cs.baseline?.finish ?? null;
  const status = paceStatus(target, s.finish, remaining.length);
  return {
    schedule: s,
    status,
    finish: s.finish,
    target,
    recommendation: status.kind === 'behind' && target ? recommend(remaining, cs.pace, today, used, target) : null,
  };
}

export interface TodayPlan {
  /** Unfinished items whose target date has passed, oldest first. */
  overdue: Array<{ itemId: string; due: string }>;
  /** What the schedule puts on today, apart from overdue items. */
  today: Array<{ itemId: string; minutes: number }>;
  /** Minutes planned today, overdue work included. */
  minutes: number;
  /** Work was finished today and nothing more is planned for it. */
  doneForToday: boolean;
  /** When nothing is listed: the next item and the day it is due. */
  next: { itemId: string; due: string } | null;
  finished: boolean;
}

export function todayPlan(course: Course, cs: CourseState | undefined, today: string, toLocal: ToLocalDate): TodayPlan | null {
  const s = courseSchedule(course, cs, today, toLocal);
  if (!s) return null;
  const remaining = remainingWork(course, cs);
  const targets = new Map(cs!.baseline?.items.map((i) => [i.itemId, i.due]));
  const overdue = remaining
    .filter((it) => (targets.get(it.id) ?? today) < today)
    .map((it) => ({ itemId: it.id, due: targets.get(it.id)! }));
  const late = new Set(overdue.map((o) => o.itemId));
  const day = s.days.find((d) => d.date === today);
  const planned = (day?.items ?? []).filter((i) => !late.has(i.itemId));
  const nothing = !overdue.length && !planned.length;
  return {
    overdue,
    today: planned,
    minutes: day?.minutes ?? 0,
    doneForToday: !day && minutesDoneOn(course, cs, today, toLocal) > 0 && cs!.pace!.weekdays.includes(weekdayOf(today)),
    next: nothing ? (s.items[0] ?? null) : null,
    finished: remaining.length === 0,
  };
}

/** Minutes planned on each weekday (index 0 = Sunday) across several paces. */
export function weekdayLoad(paces: readonly PaceSettings[]): number[] {
  const load = [0, 0, 0, 0, 0, 0, 0];
  for (const p of paces) for (const d of p.weekdays) load[d]! += p.minutesPerDay;
  return load;
}
