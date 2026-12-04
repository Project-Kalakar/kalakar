import { newUuidV7 } from '@kalakar/ids';

/** What Media asks of the CDN in front of pub/ (DM-15 §07): to forget a path it may have cached. */
export interface Cdn {
  readonly kind: 'stand-in';
  /** Invalidates every cached file under a prefix; returns the invalidation's ID. */
  readonly invalidate: (prefix: string) => Promise<string>;
}

/**
 * Decision 0040: until hosting (task 1.65) there is no CDN, so nothing is cached to forget. The
 * stand-in returns an invented ID that says so; the module refuses it in production.
 */
export function standInCdn(): Cdn {
  return {
    kind: 'stand-in',
    invalidate: (prefix) => {
      if (!prefix.startsWith('pub/')) return Promise.reject(new Error('not a public prefix'));
      return Promise.resolve('stand-in:' + newUuidV7());
    },
  };
}
