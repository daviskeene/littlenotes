import { describe, expect, it } from 'vitest';
import { formatWhen } from './when';

/** A local time, so the tests mean the same calendar days in any time zone. */
function at(month: number, day: number, hour = 12, minute = 0, year = 2026): number {
  return new Date(year, month - 1, day, hour, minute).getTime();
}

const now = at(11, 30, 15, 0);

describe('formatWhen', () => {
  it('says now for the last minute and for a clock slightly ahead', () => {
    expect(formatWhen(now - 20_000, now, 'en-US')).toBe('now');
    expect(formatWhen(now + 90_000, now, 'en-US')).toBe('now');
  });

  it('counts minutes, then hours within the same day', () => {
    expect(formatWhen(now - 60_000, now, 'en-US')).toBe('1 minute ago');
    expect(formatWhen(now - 45 * 60_000, now, 'en-US')).toBe('45 minutes ago');
    expect(formatWhen(at(11, 30, 13, 0), now, 'en-US')).toBe('2 hours ago');
    expect(formatWhen(at(11, 30, 0, 5), now, 'en-US')).toBe('14 hours ago');
  });

  it('uses calendar days for yesterday and the rest of the week', () => {
    expect(formatWhen(at(11, 29, 23, 30), at(11, 30, 0, 45), 'en-US')).toBe('yesterday');
    expect(formatWhen(at(11, 29, 9), now, 'en-US')).toBe('yesterday');
    expect(formatWhen(at(11, 27, 9), now, 'en-US')).toBe('3 days ago');
    expect(formatWhen(at(11, 24, 9), now, 'en-US')).toBe('6 days ago');
  });

  it('gives a short date from a week on, with the year only when it differs', () => {
    expect(formatWhen(at(11, 23, 9), now, 'en-US')).toBe('Nov 23');
    expect(formatWhen(at(11, 9), now, 'en-US')).toBe('Nov 9');
    expect(formatWhen(at(12, 24, 12, 0, 2025), now, 'en-US')).toBe('Dec 24, 2025');
  });

  it('follows the locale', () => {
    expect(formatWhen(at(11, 9), now, 'en-GB')).toBe('9 Nov');
    expect(formatWhen(at(11, 29, 9), now, 'fr')).toBe('hier');
  });
});
