import { describe, expect, it } from 'vitest';
import type { Course, CourseItem } from './course';
import type { EventEnvelope } from './events';
import {
  addDays,
  courseSchedule,
  dayNumber,
  daysBetween,
  makeBaseline,
  paceReport,
  recommend,
  schedule,
  todayPlan,
  weekdayLoad,
  weekdayOf,
  type PaceSettings,
} from './pace';
import { reduce } from './reducer';

// 2026-12-07 is a Monday.
const MON = '2026-12-07';
const mwf: PaceSettings = { startDate: MON, weekdays: [1, 3, 5], minutesPerDay: 45 };
const items = (...minutes: number[]) => minutes.map((m, i) => ({ id: `i${i + 1}`, minutes: m }));
const dues = (s: ReturnType<typeof schedule>) => s.items.map((i) => i.due);

describe('calendar arithmetic', () => {
  it('knows weekdays (0 = Sunday)', () => {
    expect(weekdayOf('1970-01-01')).toBe(4);
    expect(weekdayOf(MON)).toBe(1);
    expect(weekdayOf('2026-12-13')).toBe(0);
    expect(weekdayOf('2024-02-29')).toBe(4);
  });
  it('adds days across months, years and leap days', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(daysBetween('2026-03-07', '2026-03-09')).toBe(2);
    expect(daysBetween('2026-03-09', '2026-03-07')).toBe(-2);
    expect(dayNumber('1970-01-02')).toBe(1);
  });
});

describe('schedule', () => {
  it('fills study days in course order', () => {
    const s = schedule(items(45, 45, 45), mwf, MON);
    expect(dues(s)).toEqual([MON, '2026-12-09', '2026-12-11']);
    expect(s.finish).toBe('2026-12-11');
  });

  it('puts several short items on one day and spills a long one', () => {
    const s = schedule(items(20, 20, 20), mwf, MON);
    expect(dues(s)).toEqual([MON, MON, '2026-12-09']);
    expect(s.days[0]).toEqual({ date: MON, minutes: 45, items: [{ itemId: 'i1', minutes: 20 }, { itemId: 'i2', minutes: 20 }, { itemId: 'i3', minutes: 5 }] });
    expect(s.days[1]).toEqual({ date: '2026-12-09', minutes: 15, items: [{ itemId: 'i3', minutes: 15 }] });
  });

  it('an item longer than a day is due when its last minute lands', () => {
    const s = schedule(items(100, 10), mwf, MON);
    expect(dues(s)).toEqual(['2026-12-11', '2026-12-11']);
    expect(s.days.map((d) => d.minutes)).toEqual([45, 45, 20]);
  });

  it('handles one study day a week', () => {
    const s = schedule(items(45, 45, 45), { startDate: MON, weekdays: [6], minutesPerDay: 45 }, MON);
    expect(dues(s)).toEqual(['2026-12-12', '2026-12-19', '2026-12-26']);
  });

  it('waits for a future start date', () => {
    const s = schedule(items(45), { ...mwf, startDate: '2027-01-04' }, MON);
    expect(dues(s)).toEqual(['2027-01-04']);
  });

  it('starts from today once the start date has passed', () => {
    expect(dues(schedule(items(45), mwf, '2026-12-15'))).toEqual(['2026-12-16']);
    expect(dues(schedule(items(45), { ...mwf, startDate: null }, '2026-12-15'))).toEqual(['2026-12-16']);
  });

  it('crosses daylight-saving changes without skipping or repeating a date', () => {
    const daily: PaceSettings = { startDate: '2026-03-06', weekdays: [0, 1, 2, 3, 4, 5, 6], minutesPerDay: 10 };
    expect(dues(schedule(items(10, 10, 10, 10, 10), daily, '2026-03-06'))).toEqual(['2026-03-06', '2026-03-07', '2026-03-08', '2026-03-09', '2026-03-10']);
    expect(dues(schedule(items(10, 10, 10), { ...daily, startDate: '2026-10-31' }, '2026-10-31'))).toEqual(['2026-10-31', '2026-11-01', '2026-11-02']);
  });

  it('counts minutes already used today', () => {
    expect(dues(schedule(items(45), mwf, MON, 45))).toEqual(['2026-12-09']);
    expect(dues(schedule(items(45), mwf, MON, 500))).toEqual(['2026-12-09']);
    expect(dues(schedule(items(20), mwf, MON, 25))).toEqual([MON]);
    // Used minutes only apply to today, not to a later first study day.
    expect(dues(schedule(items(45), mwf, '2026-12-08', 45))).toEqual(['2026-12-09']);
  });

  it('has nothing to do with no items, and copes with unusable paces', () => {
    expect(schedule([], mwf, MON)).toMatchObject({ items: [], days: [], finish: null });
    expect(schedule(items(45), { ...mwf, weekdays: [] }, MON).finish).toBeNull();
    expect(schedule(items(45), { ...mwf, minutesPerDay: 0 }, MON).finish).toBeNull();
    expect(schedule(items(1e9), { ...mwf, minutesPerDay: 1 }, MON).finish).toBeNull();
  });
});

// ---------- With a course and events ----------

function item(id: string, minutes: number): CourseItem {
  return { id, title: id, type: 'reading', minutes, file: id, moduleNumber: 1, fileName: `${id}.txt`, status: 'ready', issues: [] };
}
const course = (...minutes: number[]): Course => ({
  id: 'c',
  title: 'C',
  plan: { title: 'C', description: '', level: '', weights: { homework: 40, tests: 40, final: 20 }, modules: [] },
  planFile: null,
  planIssues: [],
  items: minutes.map((m, i) => item(`i${i + 1}`, m)),
});
let n = 0;
function ev(type: string, payload: unknown, at: string): EventEnvelope {
  n++;
  return { id: `e${String(n).padStart(4, '0')}`, deviceId: 'd', courseId: 'c', at, type, payload } as EventEnvelope;
}
// Tests treat the UTC date as the local date; the web app passes a real conversion.
const local = (iso: string) => iso.slice(0, 10);
const at = (date: string, time = '12:00:00') => `${date}T${time}Z`;
const done = (id: string, date: string) => ev('item_completed', { itemId: id }, at(date));

function started(c: Course, events: EventEnvelope[] = [], pace: PaceSettings = mwf, today = MON) {
  const before = reduce(events).courses.c;
  const baseline = makeBaseline(c, before, pace, today, local);
  return ev('course_started', { startDate: pace.startDate ?? today, weekdays: pace.weekdays, minutesPerDay: pace.minutesPerDay, baseline }, at(today, '00:00:00'));
}

const six = course(45, 45, 45, 45, 45, 45); // Mon 7, Wed 9, Fri 11, Mon 14, Wed 16, Fri 18

describe('paceReport', () => {
  it('is null without a pace', () => {
    expect(paceReport(six, undefined, MON, local)).toBeNull();
  });

  it('starts on track', () => {
    const cs = reduce([started(six)]).courses.c;
    expect(paceReport(six, cs, MON, local)).toMatchObject({ status: { kind: 'on-track' }, finish: '2026-12-18', target: '2026-12-18' });
  });

  it('a missed week is behind by a week', () => {
    const cs = reduce([started(six)]).courses.c;
    expect(paceReport(six, cs, '2026-12-14', local)).toMatchObject({ status: { kind: 'behind', days: 7 }, finish: '2026-12-25' });
  });

  it('finishing early is ahead, and finishing everything says so', () => {
    const events = [started(six), done('i1', MON), done('i2', MON), done('i3', MON), done('i4', MON)];
    const r = paceReport(six, reduce(events).courses.c, '2026-12-09', local);
    expect(r).toMatchObject({ status: { kind: 'ahead', days: 7 }, finish: '2026-12-11' });
    const all = [...events, done('i5', '2026-12-09'), done('i6', '2026-12-09')];
    expect(paceReport(six, reduce(all).courses.c, '2026-12-09', local)).toMatchObject({ status: { kind: 'finished' }, finish: null });
  });

  it('is on track within 2 days either way', () => {
    const daily: PaceSettings = { startDate: MON, weekdays: [0, 1, 2, 3, 4, 5, 6], minutesPerDay: 45 };
    const cs = reduce([started(six, [], daily)]).courses.c;
    expect(paceReport(six, cs, '2026-12-09', local)!.status).toEqual({ kind: 'on-track', days: 2 });
    expect(paceReport(six, cs, '2026-12-10', local)!.status).toEqual({ kind: 'behind', days: 3 });
  });

  it('finishing the day’s work keeps you on track', () => {
    const events = [started(six), done('i1', MON)];
    expect(paceReport(six, reduce(events).courses.c, MON, local)).toMatchObject({ status: { kind: 'on-track', days: 0 }, finish: '2026-12-18' });
  });

  it('a reopened item counts again', () => {
    const events = [started(six), done('i1', MON), ev('item_reopened', { itemId: 'i1' }, at(MON, '13:00:00'))];
    const r = paceReport(six, reduce(events).courses.c, MON, local)!;
    expect(r.schedule.items.map((i) => i.itemId)).toContain('i1');
  });

  it('items added to the plan later push the finish out', () => {
    const cs = reduce([started(six)]).courses.c;
    const bigger = course(45, 45, 45, 45, 45, 45, 45, 45);
    expect(paceReport(bigger, cs, MON, local)).toMatchObject({ status: { kind: 'behind', days: 5 }, finish: '2026-12-23' });
  });

  it('skips items already done when the pace was set', () => {
    const before = [done('i1', '2026-12-01'), done('i2', '2026-12-01')];
    const cs = reduce([...before, started(six, before)]).courses.c;
    expect(cs!.baseline!.items.map((i) => i.itemId)).toEqual(['i3', 'i4', 'i5', 'i6']);
    expect(cs!.baseline!.finish).toBe('2026-12-14');
  });

  it('a plain pace change keeps the target; a rebaseline replaces it', () => {
    const change = (extra: object) => ev('pace_changed', { weekdays: [1, 3, 5], minutesPerDay: 90, ...extra }, at(MON, '01:00:00'));
    const kept = reduce([started(six), change({})]).courses.c;
    expect(paceReport(six, kept, MON, local)).toMatchObject({ target: '2026-12-18', finish: '2026-12-11', status: { kind: 'ahead', days: 7 } });
    const baseline = makeBaseline(six, kept, { ...mwf, minutesPerDay: 90 }, MON, local);
    const reset = reduce([started(six), change({ rebaseline: true, baseline })]).courses.c;
    expect(paceReport(six, reset, MON, local)).toMatchObject({ target: '2026-12-11', status: { kind: 'on-track' } });
  });
});

describe('recommend', () => {
  const left = items(45, 45, 45, 45, 45, 45);

  it('offers the smallest extra minutes in steps of 5, and an extra day', () => {
    // From Mon 14 with the old target Fri 18: three study days for 270 minutes needs 90.
    const r = recommend(left, mwf, '2026-12-14', 0, '2026-12-18');
    expect(r.minutes).toBe(90);
    // Adding one day (Tue or Thu) gives only 4 x 45 = 180, not enough.
    expect(r.weekday).toBeNull();
  });

  it('finds a day when one day is enough', () => {
    const r = recommend(items(45, 45, 45, 45), mwf, '2026-12-14', 0, '2026-12-18');
    expect(r.minutes).toBe(60);
    expect(r.weekday).toBe(2); // Tuesday: Mon, Tue, Wed, Fri
  });

  it('never more than doubles the minutes', () => {
    const r = recommend(items(45, 45, 45, 45, 45, 45, 45, 45, 45, 45), mwf, '2026-12-14', 0, '2026-12-18');
    expect(r).toEqual({ minutes: null, weekday: null });
  });

  it('offers nothing when the target has already passed', () => {
    expect(recommend(left, mwf, '2026-12-21', 0, '2026-12-18')).toEqual({ minutes: null, weekday: null });
  });
});

describe('todayPlan', () => {
  it('lists what the schedule puts on today', () => {
    const c = course(20, 20, 45);
    const cs = reduce([started(c)]).courses.c;
    const p = todayPlan(c, cs, MON, local)!;
    expect(p.today).toEqual([
      { itemId: 'i1', minutes: 20 },
      { itemId: 'i2', minutes: 20 },
      { itemId: 'i3', minutes: 5 },
    ]);
    expect(p.overdue).toEqual([]);
    expect(p.minutes).toBe(45);
    expect(p.next).toBeNull();
  });

  it('after the day’s work: done for today, with what comes next', () => {
    const cs = reduce([started(six), done('i1', MON)]).courses.c;
    const p = todayPlan(six, cs, MON, local)!;
    expect(p).toMatchObject({ today: [], overdue: [], doneForToday: true, minutes: 0, next: { itemId: 'i2', due: '2026-12-09' } });
  });

  it('on a day off, shows the next item with its date', () => {
    const cs = reduce([started(six)]).courses.c;
    const p = todayPlan(six, cs, MON, local)!;
    expect(p.today.map((i) => i.itemId)).toEqual(['i1']);
    const off = todayPlan(six, reduce([started(six), done('i1', MON)]).courses.c, '2026-12-08', local)!;
    expect(off).toMatchObject({ today: [], doneForToday: false, next: { itemId: 'i2', due: '2026-12-09' } });
  });

  it('overdue items are measured against the target dates', () => {
    const cs = reduce([started(six)]).courses.c;
    const p = todayPlan(six, cs, '2026-12-14', local)!;
    expect(p.overdue).toEqual([
      { itemId: 'i1', due: MON },
      { itemId: 'i2', due: '2026-12-09' },
      { itemId: 'i3', due: '2026-12-11' },
    ]);
    // Today's time goes to the oldest item, which is listed once, as overdue.
    expect(p.today).toEqual([]);
    expect(p.minutes).toBe(45);
    expect(p.next).toBeNull();
  });

  it('knows when everything is finished', () => {
    const c = course(45);
    const cs = reduce([started(c), done('i1', MON)]).courses.c;
    expect(todayPlan(c, cs, MON, local)).toMatchObject({ finished: true, today: [], next: null });
  });
});

describe('courseSchedule and weekdayLoad', () => {
  it('is null without a pace', () => {
    expect(courseSchedule(six, undefined, MON, local)).toBeNull();
  });

  it('adds up minutes per weekday across paces', () => {
    expect(weekdayLoad([mwf, { startDate: MON, weekdays: [1, 2], minutesPerDay: 30 }])).toEqual([0, 75, 30, 45, 0, 45, 0]);
  });
});

describe('suggested minutes stay within what the form allows', () => {
  const pace = { startDate: null, weekdays: [1], minutesPerDay: 400 };

  it('never suggests more than 600 minutes a day', () => {
    // 700 minutes due this Monday would need a 700-minute day.
    expect(recommend([{ id: 'a', minutes: 700 }], pace, '2026-12-07', 0, '2026-12-07').minutes).toBeNull();
    expect(recommend([{ id: 'a', minutes: 600 }], pace, '2026-12-07', 0, '2026-12-07').minutes).toBe(600);
  });
});
