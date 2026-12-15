import type { Personal } from '@kalakar/privacy';
import type { AttemptFailure, Channel, Locale } from './store.js';

/** One message for a provider to send, under its idempotency key (DM-16 §08). */
export interface OutgoingMessage {
  /** The send key: the same on every retry, so the provider sends once. */
  readonly sendKey: string;
  readonly to: Personal;
  readonly templateKey: string;
  readonly templateVersion: number;
  readonly locale: Locale;
  /** The template's words with its parameters filled in. */
  readonly text: string;
  readonly params: readonly { readonly name: string; readonly value: string }[];
  readonly isSynthetic: boolean;
}

/**
 * What a provider said. A timeout is not a failure (DM-16 §08): it may have been sent, so it is tried
 * again under the same key, and the provider's own deduplication decides. Throwing means the same.
 */
export type ProviderAnswer =
  | { readonly kind: 'accepted'; readonly providerMessageId: string }
  | {
      readonly kind: 'refused';
      readonly code: Extract<
        AttemptFailure,
        'NOTIFY.PROVIDER_REJECTED' | 'NOTIFY.UNDELIVERABLE' | 'NOTIFY.WINDOW_CLOSED'
      >;
    }
  | { readonly kind: 'transient' };

/** WhatsApp, SMS or e-mail (tasks 2.33 to 2.35). None exists yet: each waits for its account. */
export interface ChannelProvider {
  readonly send: (message: OutgoingMessage) => Promise<ProviderAnswer>;
}

/**
 * The vault, read for one send: the contact point and its suppression digest in one answer, held in
 * memory for the call and never written (DM-16 §06). How a machine may read it is request R-0009;
 * until it is settled no reader exists, and nothing is sent. Throwing means the vault could not be
 * reached: the attempt waits and is tried again.
 */
export interface ContactReader {
  readonly read: (request: {
    readonly principalId: string;
    readonly kind: 'phone' | 'email';
    /** `notif_…`, the reason the vault logs. */
    readonly notification: string;
    readonly isSynthetic: boolean;
  }) => Promise<
    | { readonly kind: 'value'; readonly value: Personal; readonly digest: Buffer }
    | { readonly kind: 'withheld' }
  >;
}

export const contactKindOf = (channel: Channel): 'phone' | 'email' =>
  channel === 'email' ? 'email' : 'phone';
