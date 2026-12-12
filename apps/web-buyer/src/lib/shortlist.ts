'use client';

import type { BuyerCard } from '@kalakar/contracts/buyer';
import { useSyncExternalStore } from 'react';

/**
 * The shortlist (README §9): kept on this device only, as the design has it. Keeping it on the
 * server for a signed-in buyer needs a data model first (decision 0070, request R-0024).
 */
const KEY = 'kalakar.shortlist';
const EVENT = 'kalakar:store';

export type Kept = Pick<
  BuyerCard,
  'listing' | 'slug' | 'title' | 'maker' | 'priceRupees' | 'availability' | 'soldAt' | 'picture'
>;

function load(): Kept[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed: unknown = raw === null ? [] : JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Kept[]) : [];
  } catch {
    return [];
  }
}

let cache: Kept[] | null = null;
let cacheRaw: string | null = null;

function snapshot(): Kept[] {
  const raw = typeof window === 'undefined' ? null : window.localStorage.getItem(KEY);
  if (cache === null || raw !== cacheRaw) {
    cacheRaw = raw;
    cache = load();
  }
  return cache;
}

const EMPTY: Kept[] = [];

function subscribe(change: () => void): () => void {
  window.addEventListener(EVENT, change);
  window.addEventListener('storage', change);
  return () => {
    window.removeEventListener(EVENT, change);
    window.removeEventListener('storage', change);
  };
}

export function useShortlist(): Kept[] {
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY);
}

export function toggleKept(card: Kept): void {
  const list = load();
  const next = list.some(({ listing }) => listing === card.listing)
    ? list.filter(({ listing }) => listing !== card.listing)
    : [
        ...list,
        {
          listing: card.listing,
          slug: card.slug,
          title: card.title,
          maker: card.maker,
          priceRupees: card.priceRupees,
          availability: card.availability,
          soldAt: card.soldAt,
          picture: card.picture,
        },
      ];
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // A full or refused store keeps the list as it was.
  }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: 'shortlist' }));
}

/** Opens the shortlist drawer from anywhere on the page (the header listens). */
export function openShortlist(): void {
  window.dispatchEvent(new CustomEvent('kalakar:open', { detail: 'shortlist' }));
}
