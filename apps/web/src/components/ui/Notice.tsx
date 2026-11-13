import type { ReactNode } from 'react';
import { cn } from './cn';

const styles = {
  error: 'border-bad/30 bg-bad-tint text-bad',
  success: 'border-ok/30 bg-ok-tint text-ok',
  warning: 'border-warn/30 bg-warn-tint text-warn',
  info: 'border-line bg-white text-muted',
};

/** Inline message. Errors are announced to screen readers; others are polite status text. */
export function Notice({ tone, children }: { tone: keyof typeof styles; children: ReactNode }) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn('rounded-lg border px-3 py-2 text-sm', styles[tone])}
    >
      {children}
    </div>
  );
}
