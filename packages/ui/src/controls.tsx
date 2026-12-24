import { useId, type ComponentProps, type ReactNode } from 'react';

type ButtonProps = ComponentProps<'button'> & {
  readonly variant?: 'primary' | 'secondary' | 'danger';
};

export function Button({ variant = 'primary', type = 'button', className, ...props }: ButtonProps) {
  return (
    <button
      {...props}
      type={type}
      className={['control', 'control-' + variant, className].filter(Boolean).join(' ')}
    />
  );
}

type FieldProps = ComponentProps<'input'> & {
  readonly label: string;
  readonly hint?: string;
};

export function Field({ label, hint, id: givenId, ...input }: FieldProps) {
  const generated = useId();
  const id = givenId ?? generated;
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <input {...input} id={id} aria-describedby={hint === undefined ? undefined : id + '-hint'} />
      {hint !== undefined && (
        <p id={id + '-hint'} className="text-xs text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

type SelectProps = ComponentProps<'select'> & { readonly label: string };

export function Select({ label, id: givenId, ...props }: SelectProps) {
  const generated = useId();
  const id = givenId ?? generated;
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <select {...props} id={id} />
    </div>
  );
}

export function Notice({
  children,
  error = false,
}: {
  readonly children: ReactNode;
  readonly error?: boolean;
}) {
  return (
    <div
      className={error ? 'notice notice-error' : 'notice notice-ok'}
      role={error ? 'alert' : 'status'}
    >
      {children}
    </div>
  );
}
