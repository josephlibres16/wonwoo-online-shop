import {
  formatPeso,
  type AdminPaymentQueue,
  type AdminPaymentRow,
  type AdminPaymentStats,
  type AdminPaymentTab,
} from '@wonwoo/shared';
import { Badge, Button, Skeleton, cn } from '../../components/ui';
import { queueChip, timeAgo } from './format';

const TABS: { tab: AdminPaymentTab; label: string; count?: (s: AdminPaymentStats) => number }[] = [
  { tab: 'pending', label: 'Pending', count: (s) => s.pendingCount },
  { tab: 'flagged', label: 'Flagged', count: (s) => s.flaggedCount },
  { tab: 'approved', label: 'Approved' },
  { tab: 'rejected', label: 'Rejected' },
  { tab: 'all', label: 'All' },
];

const statusBadge = {
  pending: { tone: 'amber', label: 'Pending' },
  approved: { tone: 'green', label: 'Approved' },
  rejected: { tone: 'red', label: 'Rejected' },
} as const;

/** Pending rows show when they came in; reviewed rows show when they were reviewed. */
const when = (row: AdminPaymentRow) => timeAgo(row.reviewedAt ?? row.createdAt);

interface Props {
  tab: AdminPaymentTab;
  onTab: (tab: AdminPaymentTab) => void;
  stats: AdminPaymentStats | undefined;
  queue: AdminPaymentQueue | undefined;
  loading: boolean;
  error: Error | undefined;
  onRetry: () => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  page: number;
  onPage: (page: number) => void;
  searching: boolean;
}

export function PaymentQueue(props: Props) {
  const { tab, onTab, stats, queue, loading, error, onRetry, selectedId, onSelect } = props;
  const pages = queue ? Math.max(1, Math.ceil(queue.total / queue.pageSize)) : 1;

  return (
    <section
      aria-label="Payment queue"
      className="@container rounded-card border border-line bg-white p-3 shadow-card sm:p-5"
    >
      <div role="tablist" aria-label="Queue" className="flex gap-2 overflow-x-auto pb-1">
        {TABS.map((t) => {
          const count = stats && t.count ? t.count(stats) : undefined;
          const active = t.tab === tab;
          return (
            <button
              key={t.tab}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onTab(t.tab)}
              className={cn(
                'shrink-0 rounded-full border px-4 py-1.5 text-sm font-bold transition-colors',
                active
                  ? 'border-ink bg-ink text-white'
                  : 'border-line bg-white text-ink hover:bg-page',
              )}
            >
              {t.label}
              {count !== undefined && ` (${count})`}
            </button>
          );
        })}
      </div>

      {error ? (
        <div className="py-10 text-center">
          <p className="text-sm text-bad">The queue could not load.</p>
          <Button variant="secondary" size="sm" className="mt-3" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : !queue && loading ? (
        <div className="mt-4 space-y-2" aria-busy="true">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-12" />
          ))}
        </div>
      ) : queue && queue.rows.length === 0 ? (
        <p className="py-12 text-center text-sm text-muted">
          {props.searching
            ? 'No payments match your search.'
            : tab === 'pending'
              ? 'No receipts waiting. All caught up!'
              : tab === 'flagged'
                ? 'Nothing flagged right now.'
                : 'No payments here yet.'}
        </p>
      ) : queue ? (
        <div className={cn('mt-3', loading && 'opacity-60')}>
          {/* Wide: a table, as in the mockup. Narrow: one card per payment. */}
          <table className="hidden w-full text-left text-sm @lg:table">
            <thead>
              <tr className="text-xs font-bold uppercase tracking-wider text-muted">
                <th className="px-3 py-2">Order</th>
                <th className="px-3 py-2">Customer</th>
                <th className="hidden px-3 py-2 @2xl:table-cell">Bank</th>
                <th className="px-3 py-2 text-right">Amount</th>
                <th className="px-3 py-2">Auto-check</th>
                <th className="px-3 py-2 text-right">When</th>
              </tr>
            </thead>
            <tbody>
              {queue.rows.map((row) => {
                const chip = queueChip(row.checks);
                const selected = row.id === selectedId;
                return (
                  <tr
                    key={row.id}
                    onClick={() => onSelect(row.id)}
                    className={cn(
                      'cursor-pointer border-t border-line transition-colors',
                      selected ? 'bg-primary-soft outline-2 outline-primary' : 'hover:bg-page',
                    )}
                  >
                    <td className="whitespace-nowrap px-3 py-3 font-extrabold">
                      <button
                        type="button"
                        className="text-left"
                        aria-current={selected || undefined}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelect(row.id);
                        }}
                      >
                        #{row.orderNumber}
                      </button>
                    </td>
                    <td className="max-w-40 truncate px-3 py-3" title={row.customerEmail ?? ''}>
                      {row.customerName ?? row.customerEmail ?? '—'}
                    </td>
                    <td className="hidden px-3 py-3 @2xl:table-cell">{row.bankName}</td>
                    <td className="px-3 py-3 text-right font-semibold">
                      {formatPeso(row.declaredAmountCentavos)}
                    </td>
                    <td className="px-3 py-3">
                      {row.status === 'pending' ? (
                        <Badge
                          tone={chip.tone}
                          className="whitespace-nowrap normal-case! tracking-normal!"
                        >
                          {chip.label}
                        </Badge>
                      ) : (
                        <Badge tone={statusBadge[row.status].tone}>
                          {statusBadge[row.status].label}
                        </Badge>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right text-muted">
                      {when(row)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <ul className="space-y-2 @lg:hidden">
            {queue.rows.map((row) => {
              const chip = queueChip(row.checks);
              const selected = row.id === selectedId;
              return (
                <li key={row.id}>
                  <button
                    type="button"
                    aria-current={selected || undefined}
                    onClick={() => onSelect(row.id)}
                    className={cn(
                      'w-full rounded-lg border p-3 text-left transition-colors',
                      selected ? 'border-primary bg-primary-soft' : 'border-line hover:bg-page',
                    )}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-extrabold">#{row.orderNumber}</span>
                      <span className="text-xs text-muted">{when(row)}</span>
                    </div>
                    <div className="mt-0.5 flex items-baseline justify-between gap-2 text-sm">
                      <span className="truncate">
                        {row.customerName ?? row.customerEmail ?? '—'} · {row.bankName}
                      </span>
                      <span className="font-semibold">
                        {formatPeso(row.declaredAmountCentavos)}
                      </span>
                    </div>
                    <div className="mt-2">
                      {row.status === 'pending' ? (
                        <Badge
                          tone={chip.tone}
                          className="whitespace-nowrap normal-case! tracking-normal!"
                        >
                          {chip.label}
                        </Badge>
                      ) : (
                        <Badge tone={statusBadge[row.status].tone}>
                          {statusBadge[row.status].label}
                        </Badge>
                      )}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>

          {pages > 1 && (
            <div className="mt-4 flex items-center justify-between text-sm">
              <Button
                variant="ghost"
                size="sm"
                disabled={props.page <= 1}
                onClick={() => props.onPage(props.page - 1)}
              >
                ← Previous
              </Button>
              <span className="text-muted">
                Page {props.page} of {pages} · {queue.total} payments
              </span>
              <Button
                variant="ghost"
                size="sm"
                disabled={props.page >= pages}
                onClick={() => props.onPage(props.page + 1)}
              >
                Next →
              </Button>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
