const MS = 86_400_000;

/** An instant's India calendar day (DM-00 §07), `YYYY-MM-DD`. */
export function indiaDay(instant: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(instant);
}

/** A calendar day some days on, or back. */
export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + days * MS).toISOString().slice(0, 10);
}

/** Blueprint §11: a maker is paid seven days after the object arrived. */
export const PAID_AFTER_DAYS = 7;
/** Blueprint §15: coverage looks fourteen days ahead. */
export const COVERAGE_DAYS = 14;
