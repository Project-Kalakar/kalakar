import { Button, Notice } from '@kalakar/ui';
import { useEffect, useState, type ReactNode } from 'react';
import { errorMessage } from './api.js';
import { useForm } from './forms.js';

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
  hourCycle: 'h23',
  timeZone: 'Asia/Kolkata',
});

export function formatDateTime(instant: string): string {
  return dates.format(new Date(instant)) + ' IST';
}

export function labelOf(code: string): string {
  return code.replaceAll('_', ' ');
}

/** One personal value, read when asked for (decision 0032). It is kept nowhere but on the page. */
export function Reveal({
  label,
  read,
  stepUp,
}: {
  readonly label: string;
  readonly read: () => Promise<string | null>;
  readonly stepUp: () => void;
}) {
  const [shown, setShown] = useState<{ value: string; at: string } | null>();
  const form = useForm(async () => {
    const text = await read();
    setShown(
      text === null
        ? null
        : {
            value: text,
            at: new Date().toLocaleTimeString('en-GB', {
              hour: '2-digit',
              minute: '2-digit',
              timeZone: 'Asia/Kolkata',
            }),
          },
    );
  }, stepUp);
  if (shown === null) return <span className="erased">Erased</span>;
  if (shown !== undefined)
    return (
      <span className="revealed">
        <span>{shown.value}</span>
        <small>shown {shown.at} IST · recorded</small>
        <button
          type="button"
          onClick={() => {
            setShown(undefined);
          }}
        >
          Hide
        </button>
      </span>
    );
  return (
    <form onSubmit={form.submit} className="inline-flex flex-wrap items-center gap-2">
      <button
        type="submit"
        disabled={form.busy}
        className="reveal"
        title="Requires verification. Each showing is recorded."
      >
        <span aria-hidden="true">•••</span>
        {label}
      </button>
      {form.feedback !== undefined && (
        <span role="alert" className="text-xs text-refusal">
          {form.feedback}
        </span>
      )}
    </form>
  );
}
