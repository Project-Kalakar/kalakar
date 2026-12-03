import { useState, type SubmitEvent } from 'react';
import { errorMessage } from './api.js';

export function useForm(work: (data: FormData) => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string>();
  function submit(event: SubmitEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = event.currentTarget;
    if (busy || !form.reportValidity()) return;
    const data = new FormData(form);
    setBusy(true);
    setFeedback(undefined);
    void work(data)
      .catch((error: unknown) => {
        setFeedback(errorMessage(error));
      })
      .finally(() => {
        setBusy(false);
      });
  }
  return { busy, feedback, submit };
}

export function value(data: FormData, name: string): string {
  const text = data.get(name);
  return typeof text === 'string' ? text : '';
}
