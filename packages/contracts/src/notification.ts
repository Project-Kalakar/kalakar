import type { Caller } from '@kalakar/permissions';
import { contract } from './registry.js';

/** One thing a person was told, as their in-app centre shows it (DM-16 §07). */
export interface InboxItem {
  /** `notif_…` */
  readonly notification: string;
  readonly category: string;
  /** The words of the in-app template the message was queued under, its parameters filled in. */
  readonly text: string;
  readonly locale: 'en_IN' | 'hi_IN';
  readonly createdAt: Date;
  readonly readAt: Date | null;
  readonly isSynthetic: boolean;
}

export interface InboxPage {
  /** Newest first. */
  readonly items: readonly InboxItem[];
  /** Messages not yet read, among all of the person's. */
  readonly unread: number;
  /** Pass as `before` for the next, older page; null on the last. */
  readonly next: string | null;
}

/**
 * SVC-15's in-app centre (task 2.39): what a signed-in person was told, whether or not any external
 * channel reached them. A person sees only their own.
 */
export interface NotificationInboxContract {
  readonly inbox: (
    caller: Caller,
    page?: { readonly before?: string; readonly limit?: number },
  ) => Promise<InboxPage>;
  /** Marks one of the caller's own messages read; reading it again changes nothing. */
  readonly markRead: (caller: Caller, notification: string) => Promise<void>;
}

export const NOTIFICATION_INBOX = contract<NotificationInboxContract>('notification.inbox');

/** A contact point never to be marketed to again, as a digest under the suppression pepper. */
export interface SuppressedContact {
  readonly kind: 'phone' | 'email';
  /** HMAC-SHA-256 of the normalised contact point: 32 bytes. */
  readonly digest: Buffer;
}

/**
 * DM-16 §06: the vault's synchronous command at an erasure, before it destroys the key. Running it
 * again for a contact already recorded changes nothing, so the vault can retry it.
 */
export interface SuppressionContract {
  readonly recordErasure: (request: {
    /** `dsar_…`, the rights request being carried out. */
    readonly requestRef: string;
    readonly contacts: readonly SuppressedContact[];
  }) => Promise<void>;
}

export const NOTIFICATION_SUPPRESSION = contract<SuppressionContract>('notification.suppression');
