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
