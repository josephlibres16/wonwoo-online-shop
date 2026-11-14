import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ADMIN_PAYMENT_TABS, type AdminPaymentDetail, type AdminPaymentTab } from '@wonwoo/shared';
import { useAdminContext } from '../../components/admin/context';
import { Button, Icon, cn } from '../../components/ui';
import { PaymentDetail } from '../../features/admin-payments/PaymentDetail';
import { PaymentQueue } from '../../features/admin-payments/PaymentQueue';
import { StatCards } from '../../features/admin-payments/StatCards';
import { ApiError } from '../../lib/api';
import { getPaymentDetail, getPaymentQueue } from '../../lib/admin';
import { useAsync } from '../../lib/useAsync';

// Payment verification (feature-spec §19; docs/design/admin-payment-verification.webp). Tab, search,
// page and the selected payment live in the URL, so a link or a reload opens the same view.

const isTab = (v: string | null): v is AdminPaymentTab =>
  (ADMIN_PAYMENT_TABS as readonly string[]).includes(v ?? '');

const wide = () => window.matchMedia('(min-width: 1024px)').matches;

export function PaymentsPage() {
  const { stats, reloadStats } = useAdminContext();
  const [params, setParams] = useSearchParams();
  const tab: AdminPaymentTab = isTab(params.get('tab'))
    ? (params.get('tab') as AdminPaymentTab)
    : 'pending';
  const q = params.get('q') ?? '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const selectedId = params.get('id');

  const update = (changes: Record<string, string | null>, replace = false) =>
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
    );

  // Search box: typed text updates the URL after a short pause.
  const [search, setSearch] = useState(q);
  useEffect(() => {
    if (search.trim() === q) return;
    const timer = window.setTimeout(() => update({ q: search.trim(), page: null }, true), 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const queue = useAsync(() => getPaymentQueue(tab, q, page), `${tab}|${q}|${page}`);
  const detail = useAsync(
    () => (selectedId ? getPaymentDetail(selectedId) : Promise.resolve(null)),
    selectedId ?? '',
  );

  // On a wide screen, open the first receipt so the panel is never empty (as in the mockup).
  const firstId = queue.data?.rows[0]?.id;
  useEffect(() => {
    if (!selectedId && firstId && wide()) update({ id: firstId }, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstId, selectedId]);

  // Keep the last shown detail while the next one loads, so the panel does not flash.
  // (Adjusting state while rendering, not in an effect: react.dev "you might not need an effect".)
  const [shown, setShown] = useState<AdminPaymentDetail | null>(null);
  if (detail.data !== undefined && detail.data !== shown) setShown(detail.data);
  const current = detail.data !== undefined ? detail.data : shown;

  function afterReview(next: AdminPaymentDetail) {
    reloadStats();
    queue.reload();
    // Auto-jump to the next receipt waiting in this list (fast review); otherwise stay on it.
    const rows = queue.data?.rows ?? [];
    const at = rows.findIndex((r) => r.id === next.payment.id);
    const following =
      rows.slice(at + 1).find((r) => r.status === 'pending') ??
      rows.slice(0, Math.max(at, 0)).find((r) => r.status === 'pending');
    if ((tab === 'pending' || tab === 'flagged') && following) update({ id: following.id });
    else {
      setShown(next);
      detail.reload();
    }
  }

  const notFound = detail.error instanceof ApiError && detail.error.status === 404;

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold sm:text-4xl">Payment verification</h1>
          <p className="mt-1 text-muted">
            Check each bank-transfer receipt against the order before it moves to processing.
          </p>
        </div>
        <label className="relative w-full sm:w-80">
          <span className="sr-only">Search payments</span>
          <Icon
            name="search"
            size={18}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search order, name, ref. no…"
            className="w-full rounded-xl border border-line bg-white py-2.5 pl-10 pr-3 outline-none focus:border-primary focus:ring-2 focus:ring-primary/30"
          />
        </label>
      </header>

      <StatCards stats={stats} />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-start">
        <div className={cn(selectedId && 'hidden lg:block')}>
          <PaymentQueue
            tab={tab}
            onTab={(t) => update({ tab: t, page: null, id: null })}
            stats={stats}
            queue={queue.data}
            loading={queue.loading}
            error={queue.error}
            onRetry={queue.reload}
            selectedId={selectedId}
            onSelect={(id) => update({ id })}
            page={page}
            onPage={(p) => update({ page: String(p), id: null })}
            searching={!!q}
          />
        </div>

        <div className={cn(!selectedId && 'hidden lg:block', 'lg:sticky lg:top-6')}>
          {!selectedId ? (
            <div className="rounded-card border border-dashed border-line bg-white px-6 py-16 text-center text-sm text-muted">
              Choose a receipt from the queue to check it.
            </div>
          ) : detail.error && !notFound ? (
            <div className="rounded-card border border-line bg-white p-6 text-center">
              <p className="text-sm text-bad">This payment could not load.</p>
              <Button variant="secondary" size="sm" className="mt-3" onClick={detail.reload}>
                Try again
              </Button>
            </div>
          ) : notFound ? (
            <div className="rounded-card border border-line bg-white p-6 text-center text-sm text-muted">
              Payment not found.{' '}
              <button className="font-bold text-primary" onClick={() => update({ id: null })}>
                Back to the queue
              </button>
            </div>
          ) : current && current.payment.id === selectedId ? (
            <div className={cn(detail.loading && 'opacity-70 transition-opacity')}>
              <PaymentDetail
                key={current.payment.id}
                detail={current}
                onReviewed={afterReview}
                onReload={() => {
                  detail.reload();
                  queue.reload();
                  reloadStats();
                }}
                onBack={() => update({ id: null })}
              />
            </div>
          ) : (
            <div className="min-h-96 animate-pulse rounded-card bg-white" aria-busy="true" />
          )}
        </div>
      </div>
    </div>
  );
}
