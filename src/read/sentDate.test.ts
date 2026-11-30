import { describe, expect, it } from 'vitest';
import { formatSentDate } from './sentDate';

/** Local-time timestamps, so the tests hold in any time zone. */
const at = (year: number, month: number, day: number, hour = 12) => new Date(year, month - 1, day, hour).getTime();
const now = at(2026, 11, 30, 9);

describe('formatSentDate', () => {
  it('says today and yesterday by calendar day, not by 24-hour window', () => {
    expect(formatSentDate(at(2026, 11, 30, 0), now, 'en-US')).toBe('today');
    expect(formatSentDate(at(2026, 11, 29, 23), now, 'en-US')).toBe('yesterday');
    expect(formatSentDate(at(2026, 11, 29, 1), now, 'en-US')).toBe('yesterday');
  });

  it('gives the weekday and date within the current year', () => {
    expect(formatSentDate(at(2026, 11, 28), now, 'en-US')).toBe('Saturday, November 28');
    expect(formatSentDate(at(2026, 1, 2), now, 'en-US')).toBe('Friday, January 2');
  });

  it('gives the year for an older note', () => {
    expect(formatSentDate(at(2025, 12, 31), now, 'en-US')).toBe('December 31, 2025');
  });

  it('reads a time ahead of the clock as today', () => {
    expect(formatSentDate(at(2026, 12, 3), now, 'en-US')).toBe('today');
  });

  it('follows the reader’s language', () => {
    expect(formatSentDate(at(2026, 11, 28), now, 'fr-FR')).toBe('samedi 28 novembre');
    expect(formatSentDate(at(2026, 11, 29), now, 'fr-FR')).toBe('hier');
  });
});
