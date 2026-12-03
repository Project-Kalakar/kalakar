import { useId, type ComponentProps, type ReactNode } from 'react';

type ButtonProps = ComponentProps<'button'> & {
  readonly variant?: 'primary' | 'secondary' | 'danger';
};

const buttonStyle = {
  primary: 'bg-[#263e33] text-white hover:bg-[#345443] border-transparent',
  secondary: 'bg-white text-[#263e33] hover:bg-[#f4f6f3] border-[#d4dad3]',
  danger: 'bg-white text-[#9b392d] hover:bg-[#fff0eb] border-[#e4c9c5]',
};

export function Button({ variant = 'primary', type = 'button', className, ...props }: ButtonProps) {
  return (
    <button
      {...props}
      type={type}
      className={[
        'inline-flex min-h-10 items-center justify-center rounded-md border px-4 py-2 text-sm font-semibold',
        'transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-wait disabled:opacity-55',
        buttonStyle[variant],
        className,
      ]
        .filter(Boolean)
        .join(' ')}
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
        <p id={id + '-hint'} className="text-xs text-[#57665d]">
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
      className={
        error
          ? 'rounded-md border border-[#ebc4bd] bg-[#fdf0ed] px-3 py-2.5 text-sm text-[#862b20]'
          : 'rounded-md border border-[#ccd7ca] bg-[#eef3ed] px-3 py-2.5 text-sm text-[#304838]'
      }
      role={error ? 'alert' : 'status'}
    >
      {children}
    </div>
  );
}
