import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  formatPeso,
  pesosToCentavos,
  type AdminPaymentDetail,
  type OrderStatusValue,
} from '@wonwoo/shared';
import {
  Badge,
  Button,
  Icon,
  Notice,
  OrderStatusBadge,
  TextAreaField,
  TextField,
  cn,
  useToast,
  type Tone,
} from '../../components/ui';
import { ApiError } from '../../lib/api';
import { approvePayment, rejectPayment, reinstateOrder } from '../../lib/admin';
import { manilaDate } from '../../lib/dates';
import { ReceiptViewer } from './ReceiptViewer';
import { centavosToInput } from './format';

const paymentBadge = {
  pending: { tone: 'amber', label: 'Pending review' },
  approved: { tone: 'green', label: 'Approved' },
  rejected: { tone: 'red', label: 'Rejected' },
} as const;

const REASON_ID = 'reject-reason';

/** A transfer date (YYYY-MM-DD, PH date) for display. */
const transferDate = (d: string) => manilaDate(`${d}T12:00:00+08:00`, false);

const toneText: Record<'green' | 'amber' | 'red' | 'blue' | 'grey', string> = {
  green: 'text-ok',
  amber: 'text-warn',
  red: 'text-bad',
  blue: 'text-info',
  grey: 'text-wait',
};

function Row({
  label,
  children,
  strong,
}: {
  label: string;
  children: ReactNode;
  strong?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-line py-2 last:border-0">
      <dt className="shrink-0 whitespace-nowrap text-sm text-muted">{label}</dt>
      <dd className={cn('text-right', strong ? 'font-extrabold' : 'font-semibold')}>{children}</dd>
    </div>
  );
}

/** A link that opens another payment in this panel. */
function PaymentLink({ paymentId, orderNumber }: { paymentId: string; orderNumber: string }) {
  return (
    <Link to={`/admin/payments?tab=all&id=${paymentId}`} className="font-bold underline">
      #{orderNumber}
    </Link>
  );
}

interface CheckLine {
  tone: keyof typeof toneText;
  text: ReactNode;
}

/** Every auto-check, one line each, in the status colours (CLAUDE.md design notes). */
function checkLines(d: AdminPaymentDetail): CheckLine[] {
  const c = d.checks;
  const lines: CheckLine[] = [];
  const diff = c.amountDiffCentavos;
  // Pending payments are judged together with the order's other pending payments (phase 9).
  const pendingCount =
    d.payment.status === 'pending'
      ? d.order.payments.filter((p) => p.status === 'pending').length
      : 0;
  const together = pendingCount > 1 ? ' (all pending payments together)' : '';
  if (diff === null) lines.push({ tone: 'grey', text: 'Amount not checked' });
  else if (diff === 0)
    lines.push({ tone: 'green', text: `Amount matches the balance due${together}` });
  else if (diff < 0)
    lines.push({ tone: 'red', text: `${formatPeso(-diff)} short of the balance due${together}` });
  else
    lines.push({ tone: 'blue', text: `${formatPeso(diff)} more than the balance due${together}` });

  lines.push(
    c.referenceReused
      ? {
          tone: 'amber',
          text: (
            <>
              Ref. no. used before on <PaymentLink {...c.referenceReused} />
            </>
          ),
        }
      : { tone: 'green', text: 'Ref. no. not used before' },
  );

  if (!c.duplicateReceipt) lines.push({ tone: 'green', text: 'Receipt not seen before' });
  else if (c.duplicateReceipt.kind === 'exact')
    lines.push({
      tone: 'red',
      text: (
        <>
          Same receipt file as <PaymentLink {...c.duplicateReceipt} />
        </>
      ),
    });
  else
    lines.push({
      tone: 'amber',
      text: (
        <>
          Looks like the receipt on <PaymentLink {...c.duplicateReceipt} /> (crop or re-screenshot?)
        </>
      ),
    });

  if (c.isLate)
    lines.push({
      tone: 'amber',
      text:
        d.order.status === 'cancelled'
          ? 'Uploaded after the deadline — order already cancelled'
          : 'Uploaded after the payment deadline',
    });
  return lines;
}

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'already_reviewed')
      return 'Someone else reviewed this payment first. Showing the latest.';
    return err.message;
  }
  return 'Something went wrong. Try again.';
}

/** Typing in a field must not trigger the A / R shortcuts. */
function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  );
}

interface Props {
  detail: AdminPaymentDetail;
  /** After approve or reject: the payment as it is now. */
  onReviewed: (detail: AdminPaymentDetail) => void;
  /** Reload this payment (someone else changed it). */
  onReload: () => void;
  onBack: () => void;
}

export function PaymentDetail({ detail, onReviewed, onReload, onBack }: Props) {
  const toast = useToast();
  const { payment, order, customer } = detail;
  const pending = payment.status === 'pending';
  const canReview = pending && !detail.isOwnOrder;

  // A1: approve for the amount actually received. Default: the balance due (or what was declared
  // when nothing is owed, e.g. a late payment on a cancelled order).
  const suggested =
    order.balanceCentavos > 0 ? order.balanceCentavos : payment.declaredAmountCentavos;
  const [amountText, setAmountText] = useState(centavosToInput(suggested));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<'approve' | 'reject' | 'reinstate' | null>(null);
  const [error, setError] = useState<string | null>(null);

  let amount: number | null = null;
  try {
    amount = pesosToCentavos(amountText);
  } catch {
    amount = null;
  }
  const amountError =
    amount === null || amount <= 0 ? 'Enter the amount received, e.g. 1570 or 1570.50' : undefined;
  const reasonOk = reason.trim().length >= 3;

  async function run(kind: 'approve' | 'reject') {
    if (busy) return;
    setBusy(kind);
    setError(null);
    try {
      const next =
        kind === 'approve'
          ? await approvePayment(payment.id, amount!)
          : await rejectPayment(payment.id, reason.trim());
      toast(
        kind === 'approve'
          ? `Approved ${formatPeso(amount!)} on #${order.orderNumber}`
          : `Rejected the receipt on #${order.orderNumber}`,
        'success',
      );
      onReviewed(next);
    } catch (err) {
      setError(errorMessage(err));
      if (err instanceof ApiError && err.code === 'already_reviewed') onReload();
    } finally {
      setBusy(null);
    }
  }

  async function reinstate() {
    if (busy) return;
    setBusy('reinstate');
    setError(null);
    try {
      const result = await reinstateOrder(order.id);
      toast(`Order #${order.orderNumber} is back (${result.status.replace('_', ' ')})`, 'success');
      onReload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  // Fast review (feature-spec §19): A approves, R jumps to the reason box.
  // The listener is added once and calls the latest handler, updated after every render.
  const shortcut = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    shortcut.current = (e: KeyboardEvent) => {
      if (!canReview || busy || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      if (e.key === 'a' || e.key === 'A') {
        if (!amountError) {
          e.preventDefault();
          void run('approve');
        }
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        document.getElementById(REASON_ID)?.focus();
      }
    };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => shortcut.current(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const badge = paymentBadge[payment.status];
  const otherPayments = order.payments.filter((p) => p.id !== payment.id);

  return (
    <article
      aria-label={`Payment for order ${order.orderNumber}`}
      className="rounded-card border-2 border-primary bg-white p-4 shadow-card sm:p-6"
    >
      <button
        type="button"
        onClick={onBack}
        className="mb-3 text-sm font-bold text-primary lg:hidden"
      >
        ← Back to queue
      </button>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-2xl font-extrabold">#{order.orderNumber}</h2>
          <p className="truncate text-sm text-muted">
            {customer.name ?? customer.email ?? 'Deleted account'}
            {customer.mobile && ` · ${customer.mobile}`}
          </p>
          {customer.name && customer.email && (
            <p className="truncate text-xs text-muted">{customer.email}</p>
          )}
        </div>
        <div className="flex flex-col items-end gap-1">
          <Badge tone={badge.tone as Tone} className="normal-case! tracking-normal!">
            {badge.label}
          </Badge>
          <OrderStatusBadge status={order.status as OrderStatusValue} />
        </div>
      </header>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <ReceiptViewer key={payment.id} paymentId={payment.id} />
        <div>
          <dl>
            <Row label="Order total">{formatPeso(order.totalCentavos)}</Row>
            {order.paidCentavos > 0 && (
              <Row label="Already approved">{formatPeso(order.paidCentavos)}</Row>
            )}
            <Row label="Balance due" strong>
              {formatPeso(order.balanceCentavos)}
            </Row>
            <Row label="Declared amount" strong>
              {formatPeso(payment.declaredAmountCentavos)}
            </Row>
            <Row label="Bank">{payment.bankName}</Row>
            <Row label="Reference no.">
              <span className="break-words">{payment.referenceNumber}</span>
            </Row>
            <Row label="Transfer date">{transferDate(payment.transferredOn)}</Row>
            <Row label="Uploaded">{manilaDate(payment.createdAt, true)}</Row>
          </dl>
        </div>
      </div>

      <ul
        className={cn(
          'mt-4 space-y-1 rounded-lg p-3 text-sm',
          detail.checks.isFlagged ? 'bg-warn-tint' : 'bg-ok-tint',
        )}
        aria-label="Auto-checks"
      >
        {checkLines(detail).map((line, i) => (
          <li key={i} className={cn('flex gap-2', toneText[line.tone])}>
            <Icon
              name={line.tone === 'green' ? 'check' : 'alert'}
              size={16}
              className="mt-0.5 shrink-0"
            />
            <span>{line.text}</span>
          </li>
        ))}
      </ul>

      <div className="mt-3 rounded-lg bg-page p-3 text-sm">
        <p>
          <span className="font-bold">Items: </span>
          {order.items.map((i) => `${i.productName} — ${i.variantName} × ${i.qty}`).join(', ')}
        </p>
        {order.batch && (
          <p className="mt-1 text-muted">
            Pre-order: {order.batch.name}
            {order.batch.etaText && ` · ETA ${order.batch.etaText}`}
          </p>
        )}
      </div>

      {otherPayments.length > 0 && (
        <div className="mt-3 text-sm">
          <p className="font-bold">Other payments on this order</p>
          <ul className="mt-1 space-y-1">
            {otherPayments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2">
                <Link to={`/admin/payments?tab=all&id=${p.id}`} className="underline">
                  {formatPeso(p.approvedAmountCentavos ?? p.declaredAmountCentavos)} · {p.bankName}{' '}
                  · {manilaDate(p.createdAt, true)}
                </Link>
                <Badge tone={paymentBadge[p.status].tone as Tone}>
                  {paymentBadge[p.status].label}
                </Badge>
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && (
        <div className="mt-4">
          <Notice tone="error">{error}</Notice>
        </div>
      )}

      {detail.canReinstate && (
        <div className="mt-4 rounded-lg border border-warn/30 bg-warn-tint p-3 text-sm text-warn">
          <p>
            This order was cancelled for non-payment and the receipt came late. Bring it back if the
            stock can still be held, or approve the payment and record a refund.
          </p>
          <Button
            variant="dark"
            size="sm"
            className="mt-2"
            busy={busy === 'reinstate'}
            onClick={() => void reinstate()}
          >
            Reinstate order
          </Button>
        </div>
      )}

      {pending && detail.isOwnOrder && (
        <div className="mt-4">
          <Notice tone="warning">
            This is your own order. Another staff member has to review it.
          </Notice>
        </div>
      )}

      {canReview && (
        <form
          className="mt-5 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!amountError) void run('approve');
          }}
        >
          <div>
            <TextField
              id="approved-amount"
              label="Amount received (₱)"
              inputMode="decimal"
              autoComplete="off"
              value={amountText}
              onChange={(e) => setAmountText(e.target.value)}
              error={amountError}
              hint="Approve for what actually arrived. A short amount leaves a balance due."
            />
            {amount !== null && amount > 0 && amount !== payment.declaredAmountCentavos && (
              <p className="mt-1 text-sm text-warn">
                The customer declared {formatPeso(payment.declaredAmountCentavos)}.{' '}
                <button
                  type="button"
                  className="font-bold underline"
                  onClick={() => setAmountText(centavosToInput(payment.declaredAmountCentavos))}
                >
                  Use {formatPeso(payment.declaredAmountCentavos)}
                </button>
              </p>
            )}
            {amount !== null && amount > 0 && amount < order.balanceCentavos && (
              <p className="mt-1 text-sm text-muted">
                {formatPeso(order.balanceCentavos - amount)} will still be due; the customer gets a
                new deadline.
              </p>
            )}
          </div>

          <TextAreaField
            id={REASON_ID}
            label="Note to customer (shown if rejected)"
            placeholder="e.g. The screenshot is cut off — please upload the full receipt"
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
            className="min-h-16"
          />

          <div className="grid gap-3 sm:grid-cols-2">
            <Button
              type="submit"
              size="md"
              className="whitespace-nowrap bg-ok! hover:bg-ok/90!"
              disabled={!!amountError || !!busy}
              busy={busy === 'approve'}
            >
              <Icon name="check" size={20} /> Approve payment
            </Button>
            <Button
              size="md"
              variant="secondary"
              className="whitespace-nowrap border-2 border-bad! text-bad! hover:bg-bad-tint!"
              disabled={!reasonOk || !!busy}
              busy={busy === 'reject'}
              title={reasonOk ? undefined : 'Write the reason for the customer first'}
              onClick={() => void run('reject')}
            >
              Reject receipt
            </Button>
          </div>
          <p className="text-center text-xs text-muted">
            Approving emails the customer and moves the order to <b>Processing</b> once it is paid
            in full. Reject only fake, unreadable or duplicate receipts. Every action is logged with
            your name and time. Shortcuts: <kbd className="font-bold">A</kbd> approve,{' '}
            <kbd className="font-bold">R</kbd> reason.
          </p>
        </form>
      )}

      {!pending && (
        <div
          className={cn(
            'mt-5 rounded-lg p-3 text-sm',
            payment.status === 'approved' ? 'bg-ok-tint text-ok' : 'bg-bad-tint text-bad',
          )}
        >
          <p className="font-bold">
            {payment.status === 'approved'
              ? `Approved for ${formatPeso(payment.approvedAmountCentavos ?? 0)}`
              : 'Rejected'}
            {payment.reviewedByName && ` by ${payment.reviewedByName}`}
            {payment.reviewedAt && ` · ${manilaDate(payment.reviewedAt, true)}`}
          </p>
          {payment.rejectReason && <p className="mt-1">Reason given: “{payment.rejectReason}”</p>}
        </div>
      )}
    </article>
  );
}
