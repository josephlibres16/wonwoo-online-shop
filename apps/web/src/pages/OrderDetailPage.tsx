import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { formatPeso, type CustomerOrder, type OrderDetail } from '@wonwoo/shared';
import { LoadError } from '../components/layout/ErrorNotice';
import {
  Button,
  ButtonLink,
  Card,
  Countdown,
  EmptyState,
  Notice,
  OrderStatusBadge,
  Skeleton,
  useToast,
} from '../components/ui';
import { OrderTimeline } from '../features/account/OrderTimeline';
import { Stepper } from '../features/checkout/Stepper';
import { PaymentList } from '../features/payments/PaymentList';
import { ReceiptUploadForm } from '../features/payments/ReceiptUploadForm';
import { ApiError } from '../lib/api';
import { getBankAccounts } from '../lib/checkout';
import { manilaDate } from '../lib/dates';
import { cancelOrder, markReceived } from '../lib/account';
import { getOrder } from '../lib/orders';
import { useAsync } from '../lib/useAsync';

/** What the customer should know about the payment right now. */
function PaymentStatus({ order }: { order: OrderDetail }) {
  const rejected = [...order.payments].reverse().find((p) => p.status === 'rejected');
  switch (order.status) {
    case 'awaiting_payment':
      return order.paidCentavos > 0 ? (
        <Notice tone="warning">
          We received {formatPeso(order.paidCentavos)}. Please send the balance of{' '}
          <strong>{formatPeso(order.balanceCentavos)}</strong> and upload its receipt.
        </Notice>
      ) : null;
    case 'under_review':
      return (
        <Notice tone="warning">
          We&apos;re checking your payment, usually within 24 hours. The payment deadline is paused
          meanwhile.
        </Notice>
      );
    case 'receipt_rejected':
      return (
        <Notice tone="error">
          Your receipt was not accepted{rejected?.rejectReason ? `: ${rejected.rejectReason}` : '.'}{' '}
          Upload a new receipt before the deadline.
        </Notice>
      );
    case 'cancelled':
      return order.lateUpload ? null : <Notice tone="info">This order was cancelled.</Notice>;
    default:
      return null;
  }
}

function Summary({ order }: { order: OrderDetail }) {
  const approved = order.paidCentavos;
  return (
    <Card>
      <h2 className="text-xl font-extrabold">Order summary</h2>
      <ul className="mt-3 divide-y divide-line border-y border-line">
        {order.items.map((item) => (
          <li key={item.variantId} className="flex justify-between gap-3 py-2 text-sm">
            <span>
              <span className="font-bold">{item.productName}</span>
              {item.variantName && ` — ${item.variantName}`}
              <span className="block text-muted">Qty {item.qty}</span>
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
        <div className="flex justify-between pt-1 text-base font-extrabold">
          <dt>Order total</dt>
          <dd>{formatPeso(order.totalCentavos)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted">Paid (verified)</dt>
          <dd className="text-ok">{formatPeso(approved)}</dd>
        </div>
        {order.pendingCentavos > 0 && (
          <div className="flex justify-between">
            <dt className="text-muted">Under review</dt>
            <dd className="text-warn">{formatPeso(order.pendingCentavos)}</dd>
          </div>
        )}
      </dl>
      <div className="mt-3 rounded-xl bg-primary-soft p-3">
        <div className="flex items-baseline justify-between gap-2">
          <p className="font-extrabold">Balance due</p>
          <p className="text-2xl font-extrabold text-primary">
            {formatPeso(order.balanceCentavos)}
          </p>
        </div>
        {order.pendingCentavos > 0 && order.balanceCentavos > 0 && (
          <p className="mt-1 text-xs text-muted">
            {order.pendingCentavos >= order.balanceCentavos
              ? 'Covered by the payment under review once we verify it.'
              : `${formatPeso(order.balanceCentavos - order.pendingCentavos)} still to send after the payment under review.`}
          </p>
        )}
      </div>
      {order.paymentDueAt && order.balanceCentavos > 0 && (
        <p className="mt-2 text-sm">
          Pay by <strong>{manilaDate(order.paymentDueAt, true)}</strong> (PH time) ·{' '}
          <Countdown
            until={new Date(order.paymentDueAt)}
            suffix=" left"
            ended={<strong className="text-bad">past due</strong>}
          />
        </p>
      )}
      <p className="mt-3 text-sm text-muted">
        Ship to {order.shippingAddress.recipient_name} · {order.shippingAddress.mobile} ·{' '}
        {order.shippingAddress.line}
      </p>
    </Card>
  );
}

/**
 * Spec §9 and §14 (phase 7 part): one order with its payments, balance due and the receipt upload.
 * `?upload=1` (from the order-placed page) shows the checkout steps and scrolls to the form.
 * Phase 10 added the timeline, cancel and "Order received".
 */
export function OrderDetailPage() {
  const { orderNumber = '' } = useParams();
  const [params] = useSearchParams();
  const fromCheckout = params.get('upload') === '1';
  const toast = useToast();
  const loaded = useAsync(() => getOrder(orderNumber), `order:${orderNumber}`);
  const banks = useAsync(getBankAccounts, 'bank-accounts');
  // The order returned by a successful submit, until the next load.
  const [fresh, setFresh] = useState<CustomerOrder | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [acting, setActing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [justPaid, setJustPaid] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const formRef = useRef<HTMLDivElement>(null);

  const order = fresh && fresh.orderNumber === orderNumber ? fresh : loaded.data;

  useEffect(() => {
    if (fromCheckout && loaded.data?.canPay) {
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [fromCheckout, loaded.data]);

  async function act(run: (id: string) => Promise<CustomerOrder>, done: string) {
    if (!order || acting) return;
    setActing(true);
    setActionError(null);
    try {
      setFresh(await run(order.id));
      setConfirming(false);
      toast(done);
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : 'That did not work. Check your connection and try again.',
      );
      if (err instanceof ApiError && err.status === 409) loaded.reload();
    } finally {
      setActing(false);
    }
  }

  if (!order && loaded.loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (loaded.error instanceof ApiError && loaded.error.status === 404) {
    return (
      <EmptyState
        title="We couldn't find that order"
        action={<ButtonLink to="/">Back to the shop</ButtonLink>}
      />
    );
  }
  if (!order) return <LoadError onRetry={loaded.reload} />;

  return (
    <div>
      <Link to="/account/orders" className="mb-3 inline-block text-sm font-bold text-primary">
        ← My orders
      </Link>
      <title>{`Order ${order.orderNumber} — Wonwoo Online Shop`}</title>
      {fromCheckout && (
        <div className="mb-6">
          <Stepper current={order.canPay ? 3 : 4} />
        </div>
      )}

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.15em] text-muted">
            {order.kind === 'preorder'
              ? `Pre-order${order.batch ? ` · ${order.batch.name}` : ''}`
              : 'On-hand'}{' '}
            · placed {manilaDate(order.placedAt, true)}
          </p>
          <h1 className="text-3xl font-extrabold">Order {order.orderNumber}</h1>
        </div>
        <OrderStatusBadge status={order.status} />
      </div>

      <div className="mt-4 space-y-3">
        {justPaid && (
          <Notice tone="success">
            Receipt uploaded. Your order shows <strong>Payment under review</strong> until our team
            verifies it.
          </Notice>
        )}
        <PaymentStatus order={order} />
        {actionError && <Notice tone="error">{actionError}</Notice>}
        {order.status === 'shipped' && (
          <Notice tone="info">
            Shipped with <strong>{order.courierName ?? 'the courier'}</strong>
            {order.trackingNumber && (
              <>
                {' '}
                · tracking number <strong>{order.trackingNumber}</strong>
              </>
            )}
            . Tap &ldquo;Order received&rdquo; once it arrives.
          </Notice>
        )}
      </div>

      <div className="mt-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-4">
          {order.canPay && (
            <div ref={formRef} className="scroll-mt-4">
              {banks.data ? (
                <ReceiptUploadForm
                  key={`${order.id}:${formKey}`}
                  order={order}
                  bankAccounts={banks.data}
                  onSubmitted={(result) => {
                    setFresh(result.order);
                    setJustPaid(true);
                    setFormKey((k) => k + 1);
                    toast('Receipt uploaded');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  onAlreadySubmitted={() => {
                    setFresh(null);
                    setJustPaid(true);
                    setFormKey((k) => k + 1);
                    loaded.reload();
                  }}
                />
              ) : banks.error ? (
                <Notice tone="error">The payment accounts could not load. Reload the page.</Notice>
              ) : (
                <Skeleton className="h-96 w-full" />
              )}
            </div>
          )}

          <Card>
            <h2 className="text-xl font-extrabold">Order timeline</h2>
            <OrderTimeline events={order.events} />
            {order.trackingNumber && order.status !== 'cancelled' && (
              <p className="mt-3 rounded-lg bg-info-tint px-3 py-2 text-sm text-info">
                {order.courierName ?? 'Courier'} · tracking <strong>{order.trackingNumber}</strong>
              </p>
            )}
          </Card>

          <Card>
            <h2 className="text-xl font-extrabold">Payments</h2>
            <div className="mt-3">
              <PaymentList payments={order.payments} />
            </div>
          </Card>
        </div>

        <div className="space-y-4 lg:sticky lg:top-4">
          <Summary order={order} />
          {order.canMarkReceived && (
            <Button
              fullWidth
              busy={acting}
              onClick={() => void act(markReceived, 'Thanks! Marked as received')}
            >
              Order received
            </Button>
          )}
          {order.canCancel &&
            (confirming ? (
              <Card className="space-y-3 border-bad/30">
                <p className="text-sm font-bold">Cancel this order?</p>
                <p className="text-sm text-muted">
                  Your items go back on sale and this cannot be undone. Nothing has been paid yet.
                </p>
                <div className="flex gap-2">
                  <Button
                    variant="danger"
                    size="sm"
                    busy={acting}
                    onClick={() => void act(cancelOrder, 'Order cancelled')}
                  >
                    Yes, cancel order
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={acting}
                    onClick={() => setConfirming(false)}
                  >
                    Keep it
                  </Button>
                </div>
              </Card>
            ) : (
              <Button variant="secondary" fullWidth onClick={() => setConfirming(true)}>
                Cancel order
              </Button>
            ))}
          <div className="flex flex-col gap-2 text-center">
            <Link to="/" className="text-sm font-bold text-primary hover:underline">
              Continue shopping
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
