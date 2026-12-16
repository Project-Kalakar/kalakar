import { STEP_UP_MINUTES } from '@kalakar/permissions';

// Decision 0024 gives each figure and its source.
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const ACCESS_TOKEN_MS = 15 * MINUTE;
export const STAFF_SESSION_MS = 8 * HOUR;
export const STEP_UP_MS = STEP_UP_MINUTES * MINUTE;
export const INVITATION_MS = 48 * HOUR;
export const WRONG_TRIES = 5;
export const LOCK_MS = 15 * MINUTE;
export const PASSWORD_LENGTH = 12;
export const APPROVAL_MS = 24 * HOUR;

// Decision 0050, the founder's: a buyer away 30 days signs in again, and always within 90.
const DAY = 24 * HOUR;
export const BUYER_REFRESH_MS = 30 * DAY;
export const BUYER_SESSION_MS = 90 * DAY;
/** How long a sign-in with Google may take, from leaving the site to coming back. */
export const GOOGLE_START_MS = 10 * MINUTE;
