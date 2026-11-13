import type {
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';
import { cn } from './cn';

const control =
  'w-full rounded-lg border bg-white px-3 py-2 outline-none focus:border-primary focus:ring-2 focus:ring-primary/30 disabled:bg-page';

interface FieldProps {
  id: string;
  label: string;
  error?: string;
  hint?: string;
}

function Shell({ id, label, error, hint, children }: FieldProps & { children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-semibold">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="mt-1 text-sm text-bad">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="mt-1 text-xs text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function aria({ id, error, hint }: FieldProps) {
  return {
    id,
    'aria-invalid': error ? (true as const) : undefined,
    'aria-describedby': error ? `${id}-error` : hint ? `${id}-hint` : undefined,
  };
}

export function TextField({
  id,
  label,
  error,
  hint,
  className,
  ...props
}: FieldProps & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <Shell id={id} label={label} error={error} hint={hint}>
      <input
        {...aria({ id, label, error, hint })}
        className={cn(control, error ? 'border-bad' : 'border-line', className)}
        {...props}
      />
    </Shell>
  );
}

export function SelectField({
  id,
  label,
  error,
  hint,
  className,
  children,
  ...props
}: FieldProps & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <Shell id={id} label={label} error={error} hint={hint}>
      <select
        {...aria({ id, label, error, hint })}
        className={cn(control, error ? 'border-bad' : 'border-line', className)}
        {...props}
      >
        {children}
      </select>
    </Shell>
  );
}

export function TextAreaField({
  id,
  label,
  error,
  hint,
  className,
  ...props
}: FieldProps & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <Shell id={id} label={label} error={error} hint={hint}>
      <textarea
        {...aria({ id, label, error, hint })}
        className={cn(control, 'min-h-24', error ? 'border-bad' : 'border-line', className)}
        {...props}
      />
    </Shell>
  );
}

export function Checkbox({
  label,
  className,
  ...props
}: { label: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className={cn('flex items-center gap-2 text-sm', className)}>
      <input type="checkbox" className="size-4 accent-[var(--color-primary)]" {...props} />
      {label}
    </label>
  );
}
