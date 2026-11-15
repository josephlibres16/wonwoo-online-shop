import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { formatPeso, type AdminOrderDetail } from '@wonwoo/shared';
import { useAdminContext } from '../../components/admin/context';
import {
  centavosToPesoInput,
  ErrorLine,
  LoadState,
  PageHeader,
  Panel,
  pesoInputToCentavos,
  useAction,
} from '../../components/admin/kit';
import {
  Badge,
  Button,
  OrderStatusBadge,
  SelectField,
  TextAreaField,
  TextField,
  useToast,
} from '../../components/ui';
import { manilaDate } from '../../lib/dates';
import { reinstateOrder } from '../../lib/admin';
import { getCouriers } from '../../lib/checkout';
import {
  addOrderNote,
  cancelAdminOrder,
  getAdminOrder,
  refundOrder,
  setOrderStatus,
} from '../../lib/adminShop';
import { useAsync } from '../../lib/useAsync';

// One order for staff (feature-spec §20): items, payments, timeline, notes, address, balance and the
// actions the state machine allows. Every change goes through the API, which calls the database
// function that enforces §5 and records the audit row, so a stale button just gets a clear refusal.

const STEP_LABEL: Record<string, string> = {
  arrived_ph: 'Mark arrived in PH',
  packed: 'Mark packed',
  shipped: 'Mark shipped',
  delivered: 'Mark delivered',
};

const STATUS_LABEL: Record<string, string> = {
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

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1 text-sm">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right font-semibold">{children}</dd>
    </div>
  );
}

type Setter = (detail: AdminOrderDetail) => void;

function StatusActions({ detail, onChange }: { detail: AdminOrderDetail; onChange: Setter }) {
  const { order } = detail;
  const toast = useToast();
  const { busy, error, run } = useAction();
  const couriers = useAsync(getCouriers, 'couriers');
  const [note, setNote] = useState('');
  const [courierId, setCourierId] = useState(order.courierId ?? '');
  const [tracking, setTracking] = useState(order.trackingNumber ?? '');
  const next = detail.nextStatuses;
  if (next.length === 0) return null;

  const move = (to: string) => async (e?: FormEvent) => {
    e?.preventDefault();
    const updated = await run(() =>
      setOrderStatus(order.id, {
        to_status: to,
        note: note.trim() || undefined,
        ...(to === 'shipped'
          ? { courier_id: courierId || undefined, tracking_number: tracking.trim() }
          : {}),
      }),
    );
    if (updated) {
      setNote('');
      onChange(updated);
      toast(`Order is now ${STATUS_LABEL[updated.order.status]?.toLowerCase()}`);
    }
  };

  return (
    <Panel title="Update status">
      {next.map((to) => (
        <form key={to} onSubmit={move(to)} className="space-y-3">
          {to === 'shipped' && (
            <>
              <SelectField
                id="ship-courier"
                label="Courier"
                value={courierId}
                onChange={(e) => setCourierId(e.target.value)}
              >
                <option value="">{order.courierName ?? 'Choose the courier'}</option>
                {couriers.data?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </SelectField>
              <TextField
                id="ship-tracking"
                label="Tracking number"
                required
                value={tracking}
                onChange={(e) => setTracking(e.target.value)}
                hint="Required. The customer is emailed the courier and tracking number."
              />
            </>
          )}
          <TextField
            id={`note-${to}`}
            label="Note for the timeline (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
          />
          <Button type="submit" busy={busy} fullWidth>
            {STEP_LABEL[to] ?? `Mark ${to}`}
          </Button>
        </form>
      ))}
      <div className="mt-3">
        <ErrorLine message={error} />
      </div>
    </Panel>
  );
}

function CancelAction({ detail, onChange }: { detail: AdminOrderDetail; onChange: Setter }) {
  const { busy, error, run } = useAction();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  if (!detail.canCancel) return null;
  const partPaid = detail.order.paidCentavos > 0;
  return (
    <Panel title="Cancel order">
      {!open ? (
        <Button variant="secondary" fullWidth onClick={() => setOpen(true)}>
          Cancel this order…
        </Button>
      ) : (
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const updated = await run(() =>
              cancelAdminOrder(detail.order.id, reason.trim() || undefined),
            );
            if (updated) onChange(updated);
          }}
        >
          <p className="text-sm text-muted">
            Stock and POB slots are released and the customer is emailed.
            {partPaid &&
              ` ${formatPeso(detail.order.paidCentavos)} was already paid: record a refund afterwards.`}
          </p>
          <TextField
            id="cancel-reason"
            label="Reason (shown to the customer)"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
          />
          <div className="flex gap-2">
            <Button type="submit" variant="danger" busy={busy}>
              Cancel order
            </Button>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Keep it
            </Button>
          </div>
          <ErrorLine message={error} />
        </form>
      )}
    </Panel>
  );
}

function RefundAction({ detail, onChange }: { detail: AdminOrderDetail; onChange: Setter }) {
  const { busy, error, run } = useAction();
  const [open, setOpen] = useState(false);
  const { order } = detail;
  const refundable = order.paidCentavos - order.refundedCentavos;
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('GCash');
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  // One key per refund: a double click or a retry after a network error records it once. A new key
  // only after the refund went through.
  const [refundKey, setRefundKey] = useState(() => crypto.randomUUID());
  if (!detail.canRefund) return null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const centavos = pesoInputToCentavos(amount);
    if (!centavos) return setLocalError('Enter the amount you refunded, e.g. 450 or 450.50');
    setLocalError(null);
    const updated = await run(() =>
      refundOrder(
        order.id,
        {
          amount_centavos: centavos,
          method: method.trim(),
          reference_number: reference.trim() || undefined,
          reason: reason.trim(),
        },
        refundKey,
      ),
    );
    if (updated) {
      setRefundKey(crypto.randomUUID());
      setOpen(false);
      setAmount('');
      setReason('');
      setReference('');
      onChange(updated);
    }
  };

  return (
    <Panel title="Refund">
      <p className="text-sm text-muted">
        Up to {formatPeso(refundable)} can still be refunded. Refunding all of what was paid on a
        paid order refunds the order; a smaller amount (an overpayment) leaves its status alone.
      </p>
      {!open ? (
        <Button variant="secondary" fullWidth className="mt-3" onClick={() => setOpen(true)}>
          Record a refund…
        </Button>
      ) : (
        <form className="mt-3 space-y-3" onSubmit={submit}>
          <TextField
            id="refund-amount"
            label="Amount (₱)"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder={centavosToPesoInput(refundable)}
            error={localError ?? undefined}
          />
          <TextField
            id="refund-method"
            label="Sent by"
            value={method}
            onChange={(e) => setMethod(e.target.value)}
            hint="GCash, bank transfer…"
          />
          <TextField
            id="refund-ref"
            label="Reference number (optional)"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
          <TextField
            id="refund-reason"
            label="Reason"
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
          />
          <div className="flex gap-2">
            <Button type="submit" busy={busy}>
              Record refund
            </Button>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Close
            </Button>
          </div>
          <ErrorLine message={error} />
        </form>
      )}
    </Panel>
  );
}

function ReinstateAction({ detail, onChange }: { detail: AdminOrderDetail; onChange: Setter }) {
  const { busy, error, run } = useAction();
  if (!detail.canReinstate) return null;
  return (
    <Panel title="Reinstate">
      <p className="text-sm text-muted">
        Bring this cancelled order back if the stock can be held again (a late receipt, A6).
      </p>
      <Button
        className="mt-3"
        fullWidth
        busy={busy}
        onClick={async () => {
          const done = await run(async () => {
            await reinstateOrder(detail.order.id);
            return getAdminOrder(detail.order.id);
          });
          if (done) onChange(done);
        }}
      >
        Reinstate order
      </Button>
      <div className="mt-3">
        <ErrorLine message={error} />
      </div>
    </Panel>
  );
}

function Notes({ detail, onChange }: { detail: AdminOrderDetail; onChange: Setter }) {
  const { busy, error, run } = useAction();
  const [body, setBody] = useState('');
  return (
    <Panel title="Internal notes">
      <form
        className="space-y-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const updated = await run(() => addOrderNote(detail.order.id, body.trim()));
          if (updated) {
            setBody('');
            onChange(updated);
          }
        }}
      >
        <TextAreaField
          id="order-note"
          label="Add a note (only staff see it)"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={1000}
        />
        <Button type="submit" size="sm" busy={busy} disabled={!body.trim()}>
          Add note
        </Button>
        <ErrorLine message={error} />
      </form>
      {detail.notes.length > 0 && (
        <ul className="mt-4 space-y-3">
          {detail.notes.map((n) => (
            <li key={n.id} className="rounded-lg bg-page p-3 text-sm">
              <p className="whitespace-pre-wrap">{n.body}</p>
              <p className="mt-1 text-xs text-muted">
                {n.authorName ?? 'Staff'} · {manilaDate(n.createdAt, true)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function OrderBody({ detail, onChange }: { detail: AdminOrderDetail; onChange: Setter }) {
  const { order, customer } = detail;
  const balance = order.balanceCentavos;
  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="space-y-5">
        <Panel title="Items">
          <ul className="divide-y divide-line">
            {order.items.map((i) => (
              <li
                key={`${i.variantId}-${i.sku}`}
                className="flex justify-between gap-3 py-2 text-sm"
              >
                <span className="min-w-0">
                  <span className="font-semibold">{i.productName}</span>
                  <span className="block text-muted">
                    {i.variantName} · {i.sku}
                    {i.pobQty > 0 && ` · POB ×${i.pobQty}`}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  {i.qty} × {formatPeso(i.unitPriceCentavos)}
                  <span className="block font-bold">{formatPeso(i.qty * i.unitPriceCentavos)}</span>
                </span>
              </li>
            ))}
          </ul>
          <dl className="mt-3 border-t border-line pt-2">
            <Row label="Subtotal">{formatPeso(order.subtotalCentavos)}</Row>
            <Row label={`Shipping${order.courierName ? ` (${order.courierName})` : ''}`}>
              {formatPeso(order.shippingFeeCentavos)}
            </Row>
            <Row label="Packaging">{formatPeso(order.packagingFeeCentavos)}</Row>
            <Row label="Total">{formatPeso(order.totalCentavos)}</Row>
            <Row label="Paid">{formatPeso(order.paidCentavos)}</Row>
            {order.refundedCentavos > 0 && (
              <Row label="Refunded">{formatPeso(order.refundedCentavos)}</Row>
            )}
            <Row label="Balance due">
              <span className={balance > 0 ? 'text-bad' : 'text-ok'}>{formatPeso(balance)}</span>
            </Row>
          </dl>
        </Panel>

        <Panel title="Payments">
          {order.payments.length === 0 ? (
            <p className="text-sm text-muted">No receipts uploaded yet.</p>
          ) : (
            <ul className="divide-y divide-line">
              {order.payments.map((p) => (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                >
                  <span>
                    <span className="font-bold">{formatPeso(p.declaredAmountCentavos)}</span>
                    {p.approvedAmountCentavos !== null &&
                      p.approvedAmountCentavos !== p.declaredAmountCentavos &&
                      ` (approved ${formatPeso(p.approvedAmountCentavos)})`}
                    <span className="block text-muted">
                      {p.bankName} · ref {p.referenceNumber} · {manilaDate(p.createdAt, true)}
                    </span>
                    {p.rejectReason && <span className="block text-bad">{p.rejectReason}</span>}
                  </span>
                  <span className="flex items-center gap-2">
                    <Badge
                      tone={
                        p.status === 'approved'
                          ? 'green'
                          : p.status === 'rejected'
                            ? 'red'
                            : 'amber'
                      }
                    >
                      {p.status}
                    </Badge>
                    <Link
                      to={`/admin/payments?tab=all&id=${p.id}`}
                      className="font-bold text-primary hover:underline"
                    >
                      Review
                    </Link>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Timeline">
          <ol className="space-y-3">
            {detail.events.map((e) => (
              <li key={e.id} className="text-sm">
                <p className="font-semibold">
                  {STATUS_LABEL[e.toStatus] ?? e.toStatus}
                  <span className="ml-2 font-normal text-muted">
                    {manilaDate(e.createdAt, true)}
                  </span>
                </p>
                <p className="text-muted">
                  {e.actorName ? `by ${e.actorName}` : 'automatic'}
                  {e.note && ` — ${e.note}`}
                </p>
              </li>
            ))}
          </ol>
          {detail.refunds.length > 0 && (
            <>
              <h3 className="mt-4 text-sm font-extrabold">Refunds</h3>
              <ul className="mt-1 space-y-1 text-sm">
                {detail.refunds.map((r) => (
                  <li key={r.id}>
                    <span className="font-bold">{formatPeso(r.amountCentavos)}</span> via {r.method}
                    {r.referenceNumber && ` (ref ${r.referenceNumber})`} — {r.reason}
                    <span className="text-muted">
                      {' '}
                      · {r.createdByName ?? 'staff'}, {manilaDate(r.createdAt, true)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Panel>
      </div>

      <div className="space-y-5">
        <StatusActions key={order.status} detail={detail} onChange={onChange} />
        <CancelAction detail={detail} onChange={onChange} />
        <ReinstateAction detail={detail} onChange={onChange} />
        <RefundAction key={order.refundedCentavos} detail={detail} onChange={onChange} />

        <Panel title="Customer">
          <dl>
            <Row label="Name">{customer.name ?? '—'}</Row>
            <Row label="Email">{customer.email ?? '—'}</Row>
            <Row label="Mobile">{customer.mobile ?? '—'}</Row>
          </dl>
          <h3 className="mt-3 text-sm font-extrabold">Ships to</h3>
          <p className="text-sm">
            {order.shippingAddress.recipient_name} · {order.shippingAddress.mobile}
            <span className="block text-muted">{order.shippingAddress.line}</span>
          </p>
          {order.customerNote && (
            <p className="mt-2 rounded-lg bg-page p-2 text-sm">
              <span className="font-semibold">Customer note:</span> {order.customerNote}
            </p>
          )}
          {order.trackingNumber && (
            <p className="mt-2 text-sm">
              <span className="font-semibold">Tracking:</span> {order.courierName}{' '}
              {order.trackingNumber}
              {order.shippedAt && (
                <span className="text-muted"> · shipped {manilaDate(order.shippedAt, true)}</span>
              )}
            </p>
          )}
          {order.cancelReason && (
            <p className="mt-2 text-sm text-bad">Cancelled: {order.cancelReason}</p>
          )}
        </Panel>

        <Notes detail={detail} onChange={onChange} />
      </div>
    </div>
  );
}

export function AdminOrderDetailPage() {
  const { id = '' } = useParams();
  const { reloadStats } = useAdminContext();
  const order = useAsync(() => getAdminOrder(id), id);
  // Changes come back as the fresh detail; keep it until the next reload.
  const [latest, setLatest] = useState<{ id: string; detail: AdminOrderDetail } | null>(null);
  const detail = latest && latest.id === id ? latest.detail : order.data;

  const onChange: Setter = (d) => {
    setLatest({ id, detail: d });
    reloadStats();
  };

  return (
    <>
      <PageHeader
        title={detail ? `Order #${detail.order.orderNumber}` : 'Order'}
        subtitle={
          detail && (
            <span className="inline-flex flex-wrap items-center gap-2">
              <OrderStatusBadge status={detail.order.status} />
              Placed {manilaDate(detail.order.placedAt, true)}
              {detail.order.kind === 'preorder' && detail.order.batch && (
                <span>· {detail.order.batch.name}</span>
              )}
            </span>
          )
        }
        actions={
          <Link to="/admin/orders" className="text-sm font-bold text-primary hover:underline">
            ← All orders
          </Link>
        }
      />
      <LoadState
        loading={order.loading}
        error={order.error}
        onRetry={order.reload}
        ready={!!detail}
        rows={6}
      >
        {detail && <OrderBody detail={detail} onChange={onChange} />}
      </LoadState>
    </>
  );
}
