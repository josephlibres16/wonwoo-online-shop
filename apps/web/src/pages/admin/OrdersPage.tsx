import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ADMIN_ORDER_TABS,
  formatPeso,
  type AdminOrderRow,
  type AdminOrderTab,
} from '@wonwoo/shared';
import {
  LoadState,
  PageHeader,
  Pager,
  Panel,
  PillTabs,
  useQueryState,
} from '../../components/admin/kit';
import { OrderStatusBadge, TextField } from '../../components/ui';
import { timeAgo } from '../../features/admin-payments/format';
import { getAdminOrders } from '../../lib/adminShop';
import { useAsync } from '../../lib/useAsync';

// Orders (feature-spec §20): status tabs, search, pages. The row opens the order.

export const ORDER_TAB_LABELS: Record<AdminOrderTab, string> = {
  all: 'All',
  awaiting_payment: 'Awaiting payment',
  under_review: 'Under review',
  receipt_rejected: 'Receipt rejected',
  processing: 'Processing',
  arrived_ph: 'Arrived in PH',
  packed: 'Packed',
  shipped: 'Shipped',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
};

const isTab = (v: string | null): v is AdminOrderTab =>
  (ADMIN_ORDER_TABS as readonly string[]).includes(v ?? '');

export function OrdersPage() {
  const { params, update } = useQueryState();
  const navigate = useNavigate();
  const tab: AdminOrderTab = isTab(params.get('tab'))
    ? (params.get('tab') as AdminOrderTab)
    : 'all';
  const q = params.get('q') ?? '';
  const page = Math.max(1, Number(params.get('page')) || 1);

  // The search box updates the URL after a short pause.
  const [search, setSearch] = useState(q);
  useEffect(() => {
    if (search.trim() === q) return;
    const timer = window.setTimeout(() => update({ q: search.trim(), page: null }, true), 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const orders = useAsync(() => getAdminOrders(tab, q, page), `${tab}|${q}|${page}`);
  const open = (row: AdminOrderRow) => navigate(`/admin/orders/${row.id}`);

  return (
    <>
      <PageHeader title="Orders" subtitle="Every order, with its payment, shipping and history." />
      <Panel>
        <PillTabs
          label="Order status"
          value={tab}
          onChange={(t) => update({ tab: t === 'all' ? null : t, page: null })}
          tabs={ADMIN_ORDER_TABS.map((t) => ({ value: t, label: ORDER_TAB_LABELS[t] }))}
        />
        <div className="mt-3 max-w-md">
          <TextField
            id="order-search"
            label="Search"
            type="search"
            placeholder="Order number, customer, email or tracking number"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="mt-4">
          <LoadState
            loading={orders.loading}
            error={orders.error}
            onRetry={orders.reload}
            ready={!!orders.data}
          >
            {orders.data && orders.data.rows.length === 0 ? (
              <p className="py-12 text-center text-sm text-muted">
                {q ? 'No orders match your search.' : 'No orders here yet.'}
              </p>
            ) : orders.data ? (
              <div className={orders.loading ? 'opacity-60' : undefined}>
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="text-xs font-bold uppercase tracking-wider text-muted">
                        <th className="px-3 py-2">Order</th>
                        <th className="px-3 py-2">Customer</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2 text-right">Total</th>
                        <th className="px-3 py-2 text-right">Paid</th>
                        <th className="px-3 py-2 text-right">Placed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {orders.data.rows.map((row) => (
                        <tr
                          key={row.id}
                          onClick={() => open(row)}
                          className="cursor-pointer border-t border-line hover:bg-page"
                        >
                          <td className="whitespace-nowrap px-3 py-3 font-extrabold">
                            <Link
                              to={`/admin/orders/${row.id}`}
                              onClick={(e) => e.stopPropagation()}
                              className="hover:underline"
                            >
                              #{row.orderNumber}
                            </Link>
                            <span className="ml-2 text-xs font-semibold text-muted">
                              {row.kind === 'preorder' ? (row.batchName ?? 'Pre-order') : 'On-hand'}
                            </span>
                          </td>
                          <td
                            className="max-w-48 truncate px-3 py-3"
                            title={row.customerEmail ?? ''}
                          >
                            {row.customerName ?? row.customerEmail}
                          </td>
                          <td className="px-3 py-3">
                            <OrderStatusBadge status={row.status} />
                          </td>
                          <td className="px-3 py-3 text-right font-bold">
                            {formatPeso(row.totalCentavos)}
                          </td>
                          <td className="px-3 py-3 text-right">{formatPeso(row.paidCentavos)}</td>
                          <td className="whitespace-nowrap px-3 py-3 text-right text-muted">
                            {timeAgo(row.placedAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <ul className="space-y-2 md:hidden">
                  {orders.data.rows.map((row) => (
                    <li key={row.id}>
                      <Link
                        to={`/admin/orders/${row.id}`}
                        className="block rounded-lg border border-line p-3 hover:bg-page"
                      >
                        <span className="flex items-center justify-between gap-2">
                          <span className="font-extrabold">#{row.orderNumber}</span>
                          <OrderStatusBadge status={row.status} />
                        </span>
                        <span className="mt-1 block truncate text-sm">
                          {row.customerName ?? row.customerEmail}
                        </span>
                        <span className="mt-1 flex justify-between text-sm text-muted">
                          <span>{formatPeso(row.totalCentavos)}</span>
                          <span>{timeAgo(row.placedAt)}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
                <Pager
                  page={orders.data.page}
                  pageSize={orders.data.pageSize}
                  total={orders.data.total}
                  onPage={(p) => update({ page: p === 1 ? null : String(p) })}
                />
              </div>
            ) : null}
          </LoadState>
        </div>
      </Panel>
    </>
  );
}
