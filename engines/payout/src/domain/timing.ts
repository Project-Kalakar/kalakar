import { PayoutEngineError } from './errors.js';

/** What ENG-05 reads of a `payout.timing` version (DM-18 §04, §10). */
export interface PayoutTiming {
  /** One to seven: seven is a ceiling no version may exceed. */
  readonly daysAfterDelivery: number;
  /** `HH:MM`, India's wall clock. */
  readonly releaseTimeIst: string;
}

const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const DAY_MS = 86_400_000;

export function timingOf(body: unknown): PayoutTiming {
  if (typeof body !== 'object' || body === null) throw new PayoutEngineError('PAYOUT.BAD_TIMING');
  const { days_after_delivery: days, release_time_ist: time } = body as Record<string, unknown>;
  if (
    typeof days !== 'number' ||
    !Number.isInteger(days) ||
    days < 1 ||
    days > 7 ||
    typeof time !== 'string' ||
    !TIME.test(time)
  ) {
    throw new PayoutEngineError('PAYOUT.BAD_TIMING');
  }
  return { daysAfterDelivery: days, releaseTimeIst: time };
}

/** An instant's India calendar day (DM-00 §07), `YYYY-MM-DD`. */
export function indiaDay(instant: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(instant);
}

function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * The seven-day promise for one piece (DM-18 §10): the India day it arrived plus the version's days,
 * at the version's release time in India. India keeps one offset all year.
 */
export function promiseOf(
  deliveredAt: Date,
  timing: PayoutTiming,
): { readonly dueOn: string; readonly dueAt: Date } {
  const dueOn = addDays(indiaDay(deliveredAt), timing.daysAfterDelivery);
  return { dueOn, dueAt: new Date(`${dueOn}T${timing.releaseTimeIst}:00.000+05:30`) };
}
