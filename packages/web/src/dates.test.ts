import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formatDay, localDate, toLocalDate } from './dates';

const original = process.env.TZ;
beforeAll(() => {
  process.env.TZ = 'America/Detroit';
});
afterAll(() => {
  if (original === undefined) delete process.env.TZ;
  else process.env.TZ = original;
});

describe('local dates in a US time zone', () => {
  it('an evening event belongs to that day, not the UTC day', () => {
    // 11 pm on Dec 7 in Detroit is 4 am Dec 8 UTC.
    expect(toLocalDate('2026-12-08T04:00:00Z')).toBe('2026-12-07');
    expect(localDate(new Date(2026, 11, 7, 23, 59))).toBe('2026-12-07');
  });

  it('formats a date without moving it back a day', () => {
    const text = formatDay('2026-12-07');
    expect(text).toContain('7');
    expect(text).not.toContain('6');
  });

  it('adds the year only when it differs from today', () => {
    expect(formatDay('2027-01-04', '2026-12-07')).toContain('2027');
    expect(formatDay('2026-12-14', '2026-12-07')).not.toContain('2026');
  });

  it('works on both sides of a daylight-saving change', () => {
    expect(toLocalDate('2026-03-08T04:30:00Z')).toBe('2026-03-07');
    expect(toLocalDate('2026-11-02T04:30:00Z')).toBe('2026-11-01');
  });
});
