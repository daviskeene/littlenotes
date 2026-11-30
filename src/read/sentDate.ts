/**
 * The date on a closed note, in the reader's language, for
 * `copy.reader.closedSentDate`: "today" or "yesterday" when it is that
 * recent (in the reader's own calendar, not 24-hour windows), the weekday and
 * date within the current year ("Saturday, November 29"), and the date with
 * its year otherwise ("November 29, 2025"). A send time ahead of the reader's
 * clock, which a skewed clock can produce, reads as today.
 */
export function formatSentDate(sentAt: number, now: number = Date.now(), locale?: string | string[]): string {
  const sent = new Date(sentAt);
  const today = new Date(now);
  const days = calendarDaysBetween(sent, today);
  if (days <= 1) {
    const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    return relative.format(-Math.max(0, days), 'day');
  }
  const sameYear = sent.getFullYear() === today.getFullYear();
  const format = new Intl.DateTimeFormat(
    locale,
    sameYear ? { weekday: 'long', month: 'long', day: 'numeric' } : { year: 'numeric', month: 'long', day: 'numeric' },
  );
  return format.format(sent);
}

/** Whole calendar days from `from` to `to` in local time; negative when `from` is later. */
function calendarDaysBetween(from: Date, to: Date): number {
  const start = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const end = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((end - start) / 86_400_000);
}
