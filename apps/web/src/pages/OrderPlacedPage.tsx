import { Link, useParams } from 'react-router-dom';
import { formatPeso, type BankAccount, type PlacedOrder } from '@wonwoo/shared';
import { LoadError } from '../components/layout/ErrorNotice';
import {
  ButtonLink,
  Card,
  Countdown,
  EmptyState,
  Notice,
  OrderStatusBadge,
  Skeleton,
} from '../components/ui';
import { CopyButton } from '../features/checkout/CopyButton';
import { Stepper } from '../features/checkout/Stepper';
import { ApiError } from '../lib/api';
import { getBankAccounts, getCheckout } from '../lib/checkout';
import { manilaDate } from '../lib/dates';
import { useAsync } from '../lib/useAsync';

/** Pesos as typed into a banking app: "2420.00". */
const plainAmount = (centavos: number) =>
  `${Math.trunc(centavos / 100)}.${String(centavos % 100).padStart(2, '0')}`;

function BankAccounts({ accounts }: { accounts: BankAccount[] }) {
  if (accounts.length === 0) {
    return (
      <Notice tone="warning">
        Payment accounts are not set up yet. Contact the shop before you transfer.
      </Notice>
    );
  }
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
      {accounts.map((a) => (
        <li key={a.id} className="rounded-xl border-2 border-line bg-white p-4">
          <p className="text-lg font-extrabold">{a.bankName}</p>
          <p className="mt-1 text-xs text-muted">Account name</p>
          <p className="font-bold">{a.accountName}</p>
          <p className="mt-1 text-xs text-muted">Account no.</p>
          <p className="font-bold tracking-wider">
            {a.accountNumber}
            <CopyButton value={a.accountNumber.replace(/\s/g, '')} label="Account number" />
          </p>
          {a.instructions && <p className="mt-2 text-xs text-muted">{a.instructions}</p>}
        </li>
      ))}
    </ul>
  );
}

function OrderCard({ order, several }: { order: PlacedOrder; several: boolean }) {
  const poblessItems = order.items.filter((i) => i.hasPob && i.pobQty < i.qty);
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.15em] text-muted">
            {order.kind === 'preorder'
              ? `Pre-order${order.batch ? ` · ${order.batch.name}` : ''}`
              : 'On-hand'}
          </p>
          <h2 className="text-2xl font-extrabold">{order.orderNumber}</h2>
        </div>
        <OrderStatusBadge status={order.status} />
      </div>

      <ul className="mt-4 divide-y divide-line border-y border-line">
        {order.items.map((item) => (
          <li key={item.variantId} className="flex justify-between gap-3 py-2 text-sm">
            <span>
              <span className="font-bold">{item.productName}</span>
              {item.variantName && ` — ${item.variantName}`} × {item.qty}
              {item.hasPob && (
                <span className="block text-xs font-semibold text-primary">
                  {item.pobQty >= item.qty
                    ? 'POB included'
                    : item.pobQty > 0
                      ? `${item.pobQty} of ${item.qty} come with the POB (slots ran out)`
                      : 'POB slots ran out: no POB with this item'}
                </span>
              )}
            </span>
            <span className="font-semibold">{formatPeso(item.unitPriceCentavos * item.qty)}</span>
          </li>
        ))}
      </ul>

      <dl className="mt-3 space-y-1 text-sm">
        <div className="flex justify-between">
          <dt className="text-muted">Subtotal</dt>
          <dd>{formatPeso(order.subtotalCentavos)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted">
            Shipping{order.courierName ? ` (${order.courierName})` : ''}
          </dt>
          <dd>{formatPeso(order.shippingFeeCentavos)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted">Packaging</dt>
          <dd>{formatPeso(order.packagingFeeCentavos)}</dd>
        </div>
      </dl>

      <div className="mt-4 rounded-xl bg-primary-soft p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="font-extrabold">Amount to transfer</p>
          <p className="text-3xl font-extrabold text-primary">
            {formatPeso(order.balanceCentavos)}
            <CopyButton value={plainAmount(order.balanceCentavos)} label="Amount" />
          </p>
        </div>
        {order.paymentDueAt && order.status === 'awaiting_payment' && (
          <p className="mt-1 text-sm">
            Pay by <strong>{manilaDate(order.paymentDueAt, true)}</strong> (PH time) ·{' '}
            <Countdown
              until={new Date(order.paymentDueAt)}
              suffix=" left"
              ended={<strong className="text-bad">past due</strong>}
            />
          </p>
        )}
        {several && (
          <p className="mt-1 text-xs text-muted">
            Send this order&apos;s amount as its own transfer and upload its own receipt.
          </p>
        )}
      </div>

      {poblessItems.length > 0 && (
        <p className="mt-3 text-sm text-warn">
          POB slots ran out for part of this order. The order still goes through without them.
        </p>
      )}

      <p className="mt-3 text-sm text-muted">
        Ship to {order.shippingAddress.recipient_name} · {order.shippingAddress.mobile} ·{' '}
        {order.shippingAddress.line}
      </p>

      <div className="mt-4 flex flex-wrap gap-3">
        <ButtonLink
          to={`/account/orders/${order.orderNumber}?upload=1`}
          className="grow whitespace-nowrap sm:grow-0"
        >
          Upload receipt
        </ButtonLink>
        <ButtonLink
          to={`/account/orders/${order.orderNumber}`}
          variant="secondary"
          className="grow whitespace-nowrap sm:grow-0"
        >
          View order
        </ButtonLink>
      </div>
    </Card>
  );
}

/** Spec §8 / §10: shown right after "Place order": the orders, amounts, deadline and where to pay. */
export function OrderPlacedPage() {
  const { checkoutId = '' } = useParams();
  const checkout = useAsync(() => getCheckout(checkoutId), `checkout:${checkoutId}`);
  const banks = useAsync(getBankAccounts, 'bank-accounts');

  if (checkout.loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (checkout.error instanceof ApiError && checkout.error.status === 404) {
    return (
      <EmptyState
        title="We couldn't find that order"
        action={<ButtonLink to="/">Back to the shop</ButtonLink>}
      />
    );
  }
  if (!checkout.data) return <LoadError onRetry={checkout.reload} />;

  const { orders, totalCentavos } = checkout.data;
  const several = orders.length > 1;

  return (
    <div>
      <title>Order placed — Wonwoo Online Shop</title>
      <Stepper current={3} />

      <div className="mt-6 rounded-card bg-ok-tint p-5 text-ok">
        <h1 className="text-2xl font-extrabold md:text-3xl">
          {several ? `${orders.length} orders placed` : 'Order placed'}: your items are held
        </h1>
        <p className="mt-1 text-ink">
          Transfer the <strong>exact amount</strong> for each order, then upload your receipt.
          Orders that are not paid by their deadline are cancelled and the items go back on sale.
        </p>
      </div>

      <div className="mt-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-4">
          {orders.map((order) => (
            <OrderCard key={order.id} order={order} several={several} />
          ))}
        </div>

        <div className="space-y-4 lg:sticky lg:top-4">
          <Card>
            <h2 className="text-xl font-extrabold">Pay by bank transfer</h2>
            {several && (
              <p className="mt-1 text-sm text-muted">
                Total for all {orders.length} orders:{' '}
                <strong className="text-ink">{formatPeso(totalCentavos)}</strong>, sent as{' '}
                {orders.length} separate transfers.
              </p>
            )}
            <div className="mt-4">
              {banks.data ? (
                <BankAccounts accounts={banks.data} />
              ) : banks.error ? (
                <Notice tone="error">The payment accounts could not load. Reload the page.</Notice>
              ) : (
                <Skeleton className="h-32 w-full" />
              )}
            </div>
          </Card>

          <Card>
            <h2 className="text-xl font-extrabold">What happens next</h2>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm">
              <li>Transfer the exact amount for each order to any account above.</li>
              <li>Upload a screenshot of the transfer receipt for that order.</li>
              <li>
                Your order shows <strong>Payment under review</strong> while we check it, usually
                within 24 hours.
              </li>
              <li>Once verified we pack and ship it, and email you the tracking number.</li>
            </ol>
            <p className="mt-3 text-sm text-muted">We also sent the details to your email.</p>
            <div className="mt-4 flex flex-col gap-2">
              <ButtonLink to="/account/orders" variant="secondary" fullWidth>
                My orders
              </ButtonLink>
              <Link to="/" className="text-center text-sm font-bold text-primary hover:underline">
                Continue shopping
              </Link>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
