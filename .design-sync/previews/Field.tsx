import { Button, Field } from '@kalakar/ui';

export function Basic() {
  return (
    <div className="max-w-sm">
      <Field name="village" label="Village" required maxLength={150} />
    </div>
  );
}

export function WithHint() {
  return (
    <div className="max-w-sm">
      <Field
        name="reasonCode"
        label="Reason for rejecting"
        hint="A reason code, such as AREA.REASON"
        required
      />
    </div>
  );
}

export function Kinds() {
  return (
    <div className="grid max-w-sm gap-3">
      <Field
        name="years"
        label="Years in the craft"
        type="number"
        min={0}
        max={90}
        defaultValue={12}
      />
      <Field name="occurredAt" label="Decided at (IST)" type="datetime-local" hint="Empty: now" />
    </div>
  );
}

export function InAForm() {
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <Field name="village" label="Village" required maxLength={150} />
      <Button type="submit">Approve as artisan</Button>
    </form>
  );
}
