import { Button, Notice } from '@kalakar/ui';
import { useEffect, useState, type ReactNode } from 'react';
import { errorMessage } from './api.js';

type Result<T> =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly data: T }
  | { readonly kind: 'error'; readonly message: string };

export function usePanel<T>(load: () => Promise<T>) {
  const [result, setResult] = useState<Result<T>>({ kind: 'loading' });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let gone = false;
    void load()
      .then((data) => {
        if (!gone) setResult({ kind: 'ready', data });
      })
      .catch((error: unknown) => {
        if (!gone) setResult({ kind: 'error', message: errorMessage(error) });
      });
    return () => {
      gone = true;
    };
  }, [load, revision]);
  const reload = () => {
    setRevision((current) => current + 1);
  };
  return { result, reload };
}

export function PanelResult<T>({
  data,
  render,
  retry,
}: {
  readonly data: Result<T>;
  readonly render: (data: T) => ReactNode;
  readonly retry: () => void;
}) {
  switch (data.kind) {
    case 'loading':
      return (
        <p aria-busy="true" className="text-sm">
          Loading…
        </p>
      );
    case 'error':
      return (
        <div className="grid justify-items-start gap-3">
          <Notice error>{data.message}</Notice>
          <Button variant="secondary" onClick={retry}>
            Try again
          </Button>
        </div>
      );
    case 'ready':
      return render(data.data);
  }
}

const dates = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Kolkata',
});

export function formatDateTime(instant: string): string {
  return dates.format(new Date(instant)) + ' IST';
}

export function labelOf(code: string): string {
  return code.replaceAll('_', ' ');
}
