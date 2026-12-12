/**
 * How far ahead the calendar reaches. DM-08 §15 item 4 names a rolling twenty-six weeks as the obvious
 * answer and leaves it to operations; it is the furthest date a promise can be quoted (decision
 * 0072, to be confirmed).
 */
export const HORIZON_WEEKS = 26;

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS = 86_400_000;

/** An instant's India calendar day (DM-00 §07), `YYYY-MM-DD`. */
export function indiaDay(instant: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(instant);
}

/** A day that exists: 30 February does not. */
export function isDay(text: string): boolean {
  if (!DAY.test(text)) return false;
  const day = new Date(`${text}T00:00:00.000Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(text);
}

/** A calendar day some days on. */
export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + days * MS).toISOString().slice(0, 10);
}

const isoWeekday = (day: string) => new Date(`${day}T00:00:00.000Z`).getUTCDay() || 7;

/**
 * The departures still to be made: the cluster's weekday (ISO, Monday = 1) from today to the
 * horizon, beginning the week after the last one already there, so that a changed weekday never
 * gives one week two departures.
 */
export function departureDays(today: string, last: string | null, weekday: number): string[] {
  const end = addDays(today, HORIZON_WEEKS * 7);
  const next = last === null ? today : addDays(last, 8 - isoWeekday(last));
  const first = next > today ? next : today;
  const days: string[] = [];
  for (let day = first; day <= end; day = addDays(day, 1)) {
    if (isoWeekday(day) === weekday) days.push(day);
  }
  return days;
}
