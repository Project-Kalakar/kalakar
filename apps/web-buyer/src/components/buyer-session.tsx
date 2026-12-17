'use client';

import Link from 'next/link';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';

/** Whether a buyer is signed in, as this browser's own cookies say (decision 0091). */
export type BuyerState =
  | { readonly kind: 'unknown' }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'signed-in'; readonly userRef: string };

interface BuyerSession {
  readonly state: BuyerState;
  readonly signOut: () => Promise<void>;
}

const Context = createContext<BuyerSession>({
  state: { kind: 'unknown' },
  signOut: () => Promise.resolve(),
});

export const useBuyer = (): BuyerSession => useContext(Context);

async function readSession(): Promise<BuyerState> {
  const read = () => fetch('/api/buyer/session', { cache: 'no-store', credentials: 'same-origin' });
  let response = await read();
  // The access cookie lasts fifteen minutes; the refresh cookie, 30 days unused (decision 0050).
  if (response.status === 401) {
    const renewed = await fetch('/api/buyer/auth/refresh', {
      method: 'POST',
      credentials: 'same-origin',
    });
    if (renewed.status === 204) response = await read();
  }
  if (!response.ok) return { kind: 'signed-out' };
  const body: unknown = await response.json().catch(() => null);
  const userRef =
    typeof body === 'object' && body !== null && 'userRef' in body ? body.userRef : null;
  return typeof userRef === 'string' ? { kind: 'signed-in', userRef } : { kind: 'signed-out' };
}

/** Asks once per page load who is signed in, renewing the session if it can. */
export function BuyerSessionProvider({ children }: { readonly children: ReactNode }) {
  const [state, setState] = useState<BuyerState>({ kind: 'unknown' });
  useEffect(() => {
    let live = true;
    void readSession()
      .catch((): BuyerState => ({ kind: 'signed-out' }))
      .then((next) => {
        if (live) setState(next);
      });
    return () => {
      live = false;
    };
  }, []);
  const signOut = useCallback(async () => {
    await fetch('/api/buyer/auth/sign-out', { method: 'POST', credentials: 'same-origin' });
    setState({ kind: 'signed-out' });
  }, []);
  const value = useMemo(() => ({ state, signOut }), [state, signOut]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/**
 * The header's "Sign in", or the signed-in buyer's way to their account. The design shows their
 * first name; no name is asked of Google (decision 0091), so it says "Account".
 */
export function AccountLink({
  style,
  onClick,
}: {
  readonly style: CSSProperties;
  readonly onClick?: () => void;
}) {
  const { state } = useBuyer();
  const signedIn = state.kind === 'signed-in';
  return (
    <Link
      href={signedIn ? '/account' : '/sign-in'}
      {...(onClick === undefined ? {} : { onClick })}
      data-buyer={state.kind}
      style={style}
    >
      {signedIn ? 'Account' : 'Sign in'}
    </Link>
  );
}
