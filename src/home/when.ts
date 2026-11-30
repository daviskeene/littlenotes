const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Midnight at the start of `time`'s local day, so "yesterday" means the calendar day, not 24 hours. */
function startOfDay(time: number): number {
  const date = new Date(time);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/**
 * When something happened, said the way a person would: "now", "5 minutes
 * ago", "2 hours ago", "yesterday", "3 days ago", then a short date such as
 * "Nov 9", with the year once it is not this year. Every word comes from
 * `Intl` in `locale`, so the strings are computed rather than written. A time
 * slightly in the future, from another device's clock, reads as now.
 */
export function formatWhen(then: number, now: number = Date.now(), locale?: string): string {
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'long' });
  const elapsed = Math.max(0, now - then);
  if (elapsed < MINUTE) return relative.format(0, 'second');
  if (elapsed < HOUR) return relative.format(-Math.floor(elapsed / MINUTE), 'minute');

  const days = Math.round((startOfDay(now) - startOfDay(then)) / DAY);
  if (days === 0) return relative.format(-Math.floor(elapsed / HOUR), 'hour');
  if (days < 7) return relative.format(-days, 'day');

  const sameYear = new Date(then).getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(then);
}
