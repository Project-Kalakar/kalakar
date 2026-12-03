import { useState, type SubmitEvent } from 'react';
import { errorMessage, RequestError } from './api.js';

export function useForm(work: (data: FormData) => Promise<void>, stepUp?: () => void) {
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
        if (error instanceof RequestError && error.problem.code === 'ACCESS.STEP_UP_REQUIRED') {
          stepUp?.();
        }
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
