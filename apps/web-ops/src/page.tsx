import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { problemOf } from './api.js';
import { short } from './kh.js';
import type { TableState } from './parts.js';

// What every page's frame is in the design: the main column, its header, and a section title.

export function Main({
  label,
  gap = 'var(--sec-gap)',
  children,
}: {
  readonly label: string;
  readonly gap?: string;
  readonly children: ReactNode;
}) {
  return (
    <main
      data-screen-label={label}
      style={{
        flex: '1',
        minWidth: '0',
        maxWidth: 'var(--content-max)',
        boxSizing: 'border-box',
        padding: 'var(--pad)',
        display: 'flex',
        flexDirection: 'column',
        gap,
      }}
    >
      {children}
    </main>
  );
}

export function Head({
  kicker,
  title,
  aside,
  titleSize = 'clamp(26px,3vw,34px)',
}: {
  readonly kicker: ReactNode;
  readonly title: ReactNode;
  readonly aside?: ReactNode;
  readonly titleSize?: string;
}) {
  return (
    <header
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'flex-end',
        justifyContent: 'space-between',
        gap: '8px 20px',
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', minWidth: '0' }}>
        <span
          style={{
            font: '500 10.5px/1.3 var(--font-code)',
            letterSpacing: '.12em',
            textTransform: 'uppercase',
            color: 'var(--text-3)',
          }}
        >
          {kicker}
        </span>
        <h1
          style={{
            margin: '0',
            font: `500 ${titleSize}/1.05 var(--font-display)`,
            fontVariationSettings: 'var(--display-axes)',
          }}
        >
          {title}
        </h1>
      </div>
      {aside}
    </header>
  );
}

export function SectionTitle({ children }: { readonly children: ReactNode }) {
  return <h2 style={{ margin: '0', font: '600 16px/1.3 var(--font-body)' }}>{children}</h2>;
}

/** A small label above a value, as the design writes them (mono, upper case, spaced). */
export const kickerStyle = {
  font: '500 10.5px/1.2 var(--font-code)',
  letterSpacing: '.1em',
  textTransform: 'uppercase' as const,
  color: 'var(--text-3)',
};

export interface Loaded<T> {
  readonly data: T | null;
  readonly state: TableState;
  readonly code: string;
  readonly refNo: string;
  readonly reload: () => void;
}

/**
 * Reads something for a page, and reads it again on `reload` or when `keys` change. The table's
 * states come from it: loading, error with its code and reference, empty, or ready.
 */
export function useLoad<T>(
  read: () => Promise<T>,
  keys: readonly unknown[],
  isEmpty: (data: T) => boolean = (data) => Array.isArray(data) && data.length === 0,
): Loaded<T> {
  const [data, setData] = useState<T | null>(null);
  const [state, setState] = useState<TableState>('loading');
  const [failure, setFailure] = useState({ code: '', refNo: '' });
  const [revision, setRevision] = useState(0);
  const reader = useRef(read);
  reader.current = read;
  const empty = useRef(isEmpty);
  empty.current = isEmpty;
  useEffect(() => {
    let live = true;
    reader
      .current()
      .then((found) => {
        if (!live) return;
        setData(found);
        setState(empty.current(found) ? 'empty' : 'ready');
      })
      .catch((error: unknown) => {
        if (!live) return;
        const said = problemOf(error);
        setFailure({ code: said.code, refNo: short(said.ref) });
        setState('error');
      });
    return () => {
      live = false;
    };
    // The keys are the caller's: what it reads depends on them and nothing else.
  }, [...keys, revision]);
  const reload = useCallback(() => {
    setRevision((n) => n + 1);
  }, []);
  return { data, state, ...failure, reload };
}
