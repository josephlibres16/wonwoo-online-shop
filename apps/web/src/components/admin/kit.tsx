import { useCallback, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { pesosToCentavos } from '@wonwoo/shared';
import { errorMessage } from '../../lib/adminShop';
import { Button, Notice, Skeleton, cn } from '../ui';

// Small building blocks shared by the phase 9 admin pages (orders, products, batches, settings), so
// each page reads as its own content and the look stays one thing.

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-extrabold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** A white rounded card section with an optional heading. */
export function Panel({
  title,
  actions,
  children,
  className,
}: {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn('rounded-card border border-line bg-white p-4 shadow-card sm:p-5', className)}
    >
      {(title || actions) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="text-lg font-extrabold">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

/** Pill tabs, the same look as the payment queue (active = near-black). */
export function PillTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
}: {
  tabs: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-2 overflow-x-auto pb-1">
      {tabs.map((t) => {
        const active = t.value === value;
        return (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(t.value)}
            className={cn(
              'shrink-0 rounded-full border px-4 py-1.5 text-sm font-bold transition-colors',
              active
                ? 'border-ink bg-ink text-white'
                : 'border-line bg-white text-ink hover:bg-page',
            )}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

export function Pager({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <div className="mt-4 flex items-center justify-between text-sm">
      <span className="text-muted">
        Page {page} of {pages} · {total} total
      </span>
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
        >
          Next
        </Button>
      </div>
    </div>
  );
}

/** Loading skeleton, error with retry, or the children once there is data. */
export function LoadState({
  loading,
  error,
  onRetry,
  ready,
  rows = 5,
  children,
}: {
  loading: boolean;
  error: Error | undefined;
  onRetry: () => void;
  ready: boolean;
  rows?: number;
  children: ReactNode;
}) {
  if (error)
    return (
      <div className="py-10 text-center">
        <p className="text-sm text-bad">{errorMessage(error)}</p>
        <Button variant="secondary" size="sm" className="mt-3" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  if (!ready && loading)
    return (
      <div className="space-y-2" aria-busy="true">
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} className="h-12" />
        ))}
      </div>
    );
  return <>{children}</>;
}

/** Runs a save or other action: `busy` while it runs and a message from the API if it fails. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await action();
    } catch (e) {
      setError(errorMessage(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run, clear: () => setError(null) };
}

export function ErrorLine({ message }: { message: string | null }) {
  return message ? <Notice tone="error">{message}</Notice> : null;
}

/** Page, tab and search state kept in the URL, so a link or reload opens the same view. */
export function useQueryState() {
  const [params, setParams] = useSearchParams();
  const update = useCallback(
    (changes: Record<string, string | null>, replace = false) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(changes)) {
            if (v === null || v === '') next.delete(k);
            else next.set(k, v);
          }
          return next;
        },
        { replace },
      ),
    [setParams],
  );
  return { params, update };
}

// Pesos at the form edge only; everything stored and sent is integer centavos. -------------------

/** 129900 -> "1299", 129950 -> "1299.50" (for an input's value). */
export function centavosToPesoInput(centavos: number): string {
  const whole = Math.trunc(centavos / 100);
  const cents = centavos % 100;
  return cents === 0 ? String(whole) : `${whole}.${String(cents).padStart(2, '0')}`;
}

/** "1,299.50" or "₱1299" -> centavos, or null when it is not a valid amount. */
export function pesoInputToCentavos(input: string): number | null {
  const cleaned = input.replace(/[₱,\s]/g, '');
  if (!cleaned) return null;
  try {
    return pesosToCentavos(cleaned);
  } catch {
    return null;
  }
}

/** A `datetime-local` value (Manila wall time) from an ISO instant, and back. */
export function isoToManilaInput(iso: string | null): string {
  if (!iso) return '';
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
  return parts.replace(' ', 'T');
}

export function manilaInputToIso(value: string): string | null {
  if (!value) return null;
  // Manila is UTC+8 all year (no daylight saving).
  return new Date(`${value}:00+08:00`).toISOString();
}
