import type { ButtonHTMLAttributes } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { cn } from './cn';

type Variant = 'primary' | 'secondary' | 'dark' | 'ghost' | 'danger';
type Size = 'sm' | 'md' | 'lg';

const base =
  'inline-flex items-center justify-center gap-2 rounded-lg font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-60';

const variants: Record<Variant, string> = {
  primary: 'bg-primary text-white hover:bg-primary-dark',
  secondary: 'border border-primary bg-white text-primary hover:bg-primary-soft',
  dark: 'bg-ink text-white hover:bg-black',
  ghost: 'text-ink hover:bg-black/5',
  danger: 'bg-bad text-white hover:opacity-90',
};

const sizes: Record<Size, string> = {
  sm: 'px-3 py-1.5 text-sm',
  md: 'px-4 py-2.5',
  lg: 'px-6 py-3 text-lg',
};

interface Common {
  variant?: Variant;
  size?: Size;
  fullWidth?: boolean;
}

function classes({ variant = 'primary', size = 'md', fullWidth }: Common, extra?: string) {
  return cn(base, variants[variant], sizes[size], fullWidth && 'w-full', extra);
}

export function Button({
  variant,
  size,
  fullWidth,
  busy,
  className,
  children,
  disabled,
  type = 'button',
  ...props
}: Common & { busy?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type={type}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={classes({ variant, size, fullWidth }, className)}
      {...props}
    >
      {busy ? 'Please wait…' : children}
    </button>
  );
}

/** A router link that looks like a button. */
export function ButtonLink({ variant, size, fullWidth, className, ...props }: Common & LinkProps) {
  return <Link className={classes({ variant, size, fullWidth }, className)} {...props} />;
}
