// The learner's calendar. Pacing works on local dates written YYYY-MM-DD; these convert
// to and from them without ever going through UTC (which would shift evening sessions).

const pad = (n: number) => String(n).padStart(2, '0');

export function localDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The local date on which an event happened. */
export const toLocalDate = (iso: string) => localDate(new Date(iso));

/** "Mon, Dec 14". The year is added when it differs from `today`'s. */
export function formatDay(date: string, today?: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const withYear = today !== undefined && today.slice(0, 4) !== date.slice(0, 4);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {}),
  });
}

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
/** Monday first, as the form shows them. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
