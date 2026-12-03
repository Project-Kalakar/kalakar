import { isDisplayId, isUuid, fromDisplayId, toDisplayId, type Id } from '@kalakar/ids';

/** The key behind a `user_…`, or null for anything else: a caller's text is never trusted to be one. */
export function toUserId(ref: string): Id<'user'> | null {
  return isDisplayId('user', ref) ? fromDisplayId('user', ref) : null;
}

export const userRef = (userId: string): string => toDisplayId('user', userId as Id<'user'>);

export function uuidOrNull(text: string): string | null {
  return isUuid(text) ? text : null;
}
