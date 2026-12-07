import { Notice } from '@kalakar/ui';

export function Status() {
  return (
    <div className="max-w-2xl">
      <Notice>Identity verified until 14:30.</Notice>
    </div>
  );
}

export function ErrorAlert() {
  return (
    <div className="max-w-2xl">
      <Notice error>A value is too long or not valid, or a date is in the future</Notice>
    </div>
  );
}

export function EmptyState() {
  return (
    <div className="max-w-2xl">
      <Notice>No verified artisan in this cluster yet.</Notice>
    </div>
  );
}
