import { Link } from 'react-router-dom';
import { formatPeso, type OrderSummary } from '@wonwoo/shared';
import { ButtonLink, Card, OrderStatusBadge } from '../../components/ui';
import { manilaDate } from '../../lib/dates';

/** One short sentence on where the order stands, in plain words. */
export function statusMessage(o: OrderSummary): string {
  switch (o.status) {
    case 'awaiting_payment':
      return o.partPaid
        ? `We received ${formatPeso(o.paidCentavos)}. ${formatPeso(o.balanceCentavos)} still to pay.`
        : o.paymentDueAt
          ? `Pay by ${manilaDate(o.paymentDueAt, true)} and upload your receipt.`
          : 'Pay and upload your receipt.';
    case 'under_review':
      return "We're checking your payment, usually within 24 hours.";
    case 'receipt_rejected':
      return o.rejectReason
        ? `Receipt not accepted: ${o.rejectReason}`
        : 'Your receipt was not accepted. Please upload a new one.';
    case 'processing':
      return o.kind === 'preorder'
        ? `Payment verified. ${o.batch?.etaText ? `Expected ${o.batch.etaText}.` : 'Waiting for the batch to arrive.'}`
        : 'Payment verified. We are getting your order ready.';
    case 'arrived_ph':
      return 'Arrived in the Philippines. We are packing it next.';
    case 'packed':
      return 'Packed. It ships soon.';
    case 'shipped':
      return o.trackingNumber
        ? `On its way with ${o.courierName ?? 'the courier'} · tracking ${o.trackingNumber}`
        : 'On its way.';
    case 'delivered':
      return 'Delivered. Thank you for shopping with us!';
    case 'cancelled':
      return 'This order was cancelled.';
    case 'refunded':
      return 'This order was refunded.';
  }
}

function action(o: OrderSummary) {
  const detail = `/account/orders/${o.orderNumber}`;
  if (o.canPay && (o.status === 'awaiting_payment' || o.status === 'receipt_rejected')) {
    const label =
      o.status === 'receipt_rejected'
        ? 'Re-upload receipt'
        : o.partPaid
          ? 'Pay balance'
          : 'Pay & upload receipt';
    return { to: `${detail}?upload=1`, label, primary: true };
  }
  if (o.canPay) return { to: `${detail}?upload=1`, label: 'Pay balance', primary: true };
  if (o.status === 'shipped') return { to: detail, label: 'Track parcel', primary: true };
  return { to: detail, label: 'View order', primary: false };
}

export function OrderCard({ order }: { order: OrderSummary }) {
  const main = action(order);
  const shown = order.items.slice(0, 3);
  const more = order.items.length - shown.length;
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <Link
            to={`/account/orders/${order.orderNumber}`}
            className="text-lg font-extrabold hover:text-primary"
          >
            {order.orderNumber}
          </Link>
          <p className="text-xs text-muted">
            Placed {manilaDate(order.placedAt, false)} ·{' '}
            {order.kind === 'preorder' ? 'Pre-order' : 'On-hand'}
          </p>
        </div>
        <OrderStatusBadge status={order.status} />
      </div>

      <ul className="mt-3 space-y-1 text-sm">
        {shown.map((i, idx) => (
          <li key={idx} className="flex justify-between gap-3">
            <span className="min-w-0 truncate">
              <span className="font-semibold">{i.productName}</span>
              {i.variantName && <span className="text-muted"> — {i.variantName}</span>}
            </span>
            <span className="shrink-0 text-muted">×{i.qty}</span>
          </li>
        ))}
        {more > 0 && <li className="text-muted">+ {more} more</li>}
      </ul>

      <p
        className={
          order.status === 'receipt_rejected' ? 'mt-3 text-sm text-bad' : 'mt-3 text-sm text-muted'
        }
      >
        {statusMessage(order)}
      </p>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
        <p className="text-sm">
          Total <strong className="text-lg text-primary">{formatPeso(order.totalCentavos)}</strong>
        </p>
        <ButtonLink to={main.to} variant={main.primary ? 'primary' : 'secondary'} size="sm">
          {main.label}
        </ButtonLink>
      </div>
    </Card>
  );
}
