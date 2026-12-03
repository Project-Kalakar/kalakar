/** India calendar arithmetic: a fixed +05:30, no daylight saving (DM-00 §07). */
const OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/** A month, counted so that arithmetic is plain: year * 12 + (month - 1). */
export type Month = number;

export function monthOf(at: Date): Month {
  const local = new Date(at.getTime() + OFFSET_MS);
  return local.getUTCFullYear() * 12 + local.getUTCMonth();
}

/** The instant a month begins in India. */
export function monthStart(month: Month): Date {
  return new Date(Date.UTC(Math.floor(month / 12), month % 12, 1) - OFFSET_MS);
}

/** `YYYY-MM-01`, as the schemas' month functions take it. */
export function firstDay(month: Month): string {
  return `${monthText(month)}-01`;
}

export function monthText(month: Month): string {
  const year = Math.floor(month / 12).toString();
  return `${year}-${((month % 12) + 1).toString().padStart(2, '0')}`;
}

/** Days from an instant's India date to the last day of its month: 0 on the last day. */
export function daysToMonthEnd(at: Date): number {
  const local = new Date(at.getTime() + OFFSET_MS);
  const last = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 0));
  return last.getUTCDate() - local.getUTCDate();
}

/** The next instant, after `now`, at which India clocks show hour:minute. */
export function nextDaily(now: Date, hour: number, minute: number): Date {
  const local = new Date(now.getTime() + OFFSET_MS);
  const today = Date.UTC(
    local.getUTCFullYear(),
    local.getUTCMonth(),
    local.getUTCDate(),
    hour,
    minute,
  );
  const at = today - OFFSET_MS;
  return new Date(at > now.getTime() ? at : at + 24 * 60 * 60 * 1000);
}
