import { useSearchParams } from 'react-router-dom';
import {
  ORDER_FILTERS,
  ORDER_FILTER_LABELS,
  orderFilterSchema,
  type OrderFilter,
} from '@wonwoo/shared';
import { LoadError } from '../../components/layout/ErrorNotice';
import { Button, ButtonLink, EmptyState, Skeleton, cn } from '../../components/ui';
import { OrderCard } from '../../features/account/OrderCard';
import { getOrders } from '../../lib/account';
import { useAsync } from '../../lib/useAsync';

/** Spec §13: My orders, with status tabs. The tab and page live in the URL so Back works. */
export function OrdersPage() {
  const [params, setParams] = useSearchParams();
  const parsed = orderFilterSchema.safeParse(params.get('status') ?? 'all');
  const status: OrderFilter = parsed.success ? parsed.data : 'all';
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);
  const list = useAsync(() => getOrders(status, page), `orders:${status}:${page}`);

  const go = (next: { status?: OrderFilter; page?: number }) => {
    const query = new URLSearchParams();
    const s = next.status ?? status;
    if (s !== 'all') query.set('status', s);
    if ((next.page ?? 1) > 1) query.set('page', String(next.page));
    setParams(query);
  };

  const counts = list.data?.counts;
  return (
    <div>
      <title>My orders — Wonwoo Online Shop</title>
      <h1 className="text-3xl font-extrabold">My orders</h1>

      <div
        role="tablist"
        aria-label="Filter orders"
        className="mt-4 flex gap-2 overflow-x-auto pb-1"
      >
        {ORDER_FILTERS.map((f) => (
          <button
            key={f}
            type="button"
            role="tab"
            aria-selected={f === status}
            onClick={() => go({ status: f })}
            className={cn(
              'whitespace-nowrap rounded-full border px-3 py-1.5 text-sm font-bold',
              f === status
                ? 'border-ink bg-ink text-white'
                : 'border-line bg-white text-ink hover:border-primary',
            )}
          >
            {ORDER_FILTER_LABELS[f]}
            {counts && <span className="ml-1 opacity-70">({counts[f]})</span>}
          </button>
        ))}
      </div>

      <div className="mt-4 space-y-3" aria-live="polite">
        {list.loading && !list.data ? (
          <div className="space-y-3" aria-busy="true">
            <Skeleton className="h-36 w-full" />
            <Skeleton className="h-36 w-full" />
          </div>
        ) : list.error ? (
          <LoadError onRetry={list.reload} />
        ) : list.data && list.data.orders.length === 0 ? (
          <EmptyState
            title={status === 'all' ? 'No orders yet' : 'No orders here'}
            action={<ButtonLink to="/catalog">Start shopping</ButtonLink>}
          >
            {status === 'all'
              ? 'When you place an order it shows up here, with its payment status and tracking.'
              : 'Orders with this status will show up here.'}
          </EmptyState>
        ) : (
          list.data?.orders.map((o) => <OrderCard key={o.id} order={o} />)
        )}
      </div>

      {list.data && list.data.pageCount > 1 && (
        <div className="mt-4 flex items-center justify-between">
          <Button
            variant="secondary"
            size="sm"
            disabled={page <= 1}
            onClick={() => go({ page: page - 1 })}
          >
            Previous
          </Button>
          <span className="text-sm text-muted">
            Page {list.data.page} of {list.data.pageCount}
          </span>
          <Button
            variant="secondary"
            size="sm"
            disabled={page >= list.data.pageCount}
            onClick={() => go({ page: page + 1 })}
          >
            Next
          </Button>
        </div>
      )}
    </div>
  );
}
