import { isUuidV7 } from '@kalakar/ids';
import { z } from 'zod';
import { defineEvent } from './define.js';

/**
 * DM-03 §11: what the ledger did. A payout's events are keyed by the payout; a posting's by whatever
 * it records. None carries a bank account, or the bank's reference, which a person types.
 */
export const PAYOUT_TOPIC = 'kalakar.money.payout.v1';

const ref = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[0-7][0-9A-HJKMNP-TV-Z]{25}$`));
const uuid = z.string().refine(isUuidV7);
const paise = z.string().regex(/^(0|[1-9][0-9]*)$/);
const day = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/);
const instant = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$/);

const whose = {
  artisan_ref: ref('artisan'),
  piece_ref: ref('piece'),
  order_ref: z.string().regex(/^(order|corpord)_[0-7][0-9A-HJKMNP-TV-Z]{25}$/),
  currency_code: z.literal('INR'),
};

/** A delivered piece's maker will be paid by this day: the message that money is coming. */
export const PayoutScheduled = defineEvent({
  topic: PAYOUT_TOPIC,
  eventType: 'PayoutScheduled',
  eventVersion: 1,
  aggregateType: 'payout',
  payload: { ...whose, amount_minor: paise, due_on: day },
});

/** The bank transferred it. What was advanced earlier is already taken off `net_minor`. */
export const PayoutReleased = defineEvent({
  topic: PAYOUT_TOPIC,
  eventType: 'PayoutReleased',
  eventVersion: 1,
  aggregateType: 'payout',
  payload: {
    ...whose,
    gross_minor: paise,
    advance_netted_minor: paise,
    net_minor: paise,
    released_at: instant,
  },
});

/** The transfer failed. The class says whether to call the maker or to try again. */
export const PayoutFailed = defineEvent({
  topic: PAYOUT_TOPIC,
  eventType: 'PayoutFailed',
  eventVersion: 1,
  aggregateType: 'payout',
  payload: {
    ...whose,
    amount_minor: paise,
    attempt_no: z.int().min(1),
    failure_class: z.enum([
      'bad_beneficiary',
      'rail_declined',
      'rail_unavailable',
      'insufficient_float',
      'compliance_hold',
    ]),
  },
});

/** The reserve will not cover the next fourteen days. Keyed by the first payout it falls short of. */
export const ReserveShortfallForecast = defineEvent({
  topic: PAYOUT_TOPIC,
  eventType: 'ReserveShortfallForecast',
  eventVersion: 1,
  aggregateType: 'payout',
  payload: {
    as_of: day,
    balance_minor: paise,
    due_minor: paise,
    coverage_bp: z.int().min(0),
    first_short_on: day,
  },
});

/** Something was entered in the books. Not its lines: the ledger is the ledger (DM-03 §11). */
export const PostingRecorded = defineEvent({
  topic: PAYOUT_TOPIC,
  eventType: 'PostingRecorded',
  eventVersion: 1,
  aggregateType: 'posting',
  payload: {
    posting_ref: uuid,
    posting_seq: z.string().regex(/^[1-9][0-9]*$/),
    source_event_ref: uuid,
    source_event_type: z.string().regex(/^[A-Z][A-Za-z]+$/),
    total_minor: paise,
    currency_code: z.literal('INR'),
    business_date: day,
  },
});
