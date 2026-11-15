import { useState } from 'react';
import { formatPeso, type Payment } from '@wonwoo/shared';
import { Badge, type Tone } from '../../components/ui';
import { ApiError } from '../../lib/api';
import { manilaDate } from '../../lib/dates';
import { getReceiptLink, storageUrl } from '../../lib/orders';

const statusBadge: Record<Payment['status'], { tone: Tone; label: string }> = {
  pending: { tone: 'amber', label: 'Under review' },
  approved: { tone: 'green', label: 'Verified' },
  rejected: { tone: 'red', label: 'Rejected' },
};

/** A transfer date (YYYY-MM-DD, PH date) for display. */
const transferDate = (d: string) => manilaDate(`${d}T12:00:00+08:00`, false);

function ViewReceipt({ paymentId }: { paymentId: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function open() {
    // Open the tab inside the click, so a popup blocker allows it; point it at the link once signed.
    const tab = window.open('about:blank', '_blank');
    setBusy(true);
    setError(null);
    try {
      const link = await getReceiptLink(paymentId);
      if (tab) {
        tab.opener = null;
        tab.location.href = storageUrl(link.signedPath);
      } else {
        window.location.href = storageUrl(link.signedPath);
      }
    } catch (err) {
      tab?.close();
      setError(
        err instanceof ApiError && err.status === 410
          ? 'This receipt file was deleted after the retention period.'
          : err instanceof ApiError && err.status === 404
            ? 'Receipt not found.'
            : 'The receipt could not open. Try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <span>
      <button
        type="button"
        onClick={() => void open()}
        disabled={busy}
        className="text-sm font-bold text-primary hover:underline disabled:opacity-60"
      >
        {busy ? 'Opening…' : 'View receipt'}
      </button>
      {error && <span className="ml-2 text-xs text-bad">{error}</span>}
    </span>
  );
}

/** Spec §14: uploaded receipts and their status. Rejected ones show the shop's reason. */
export function PaymentList({ payments }: { payments: Payment[] }) {
  if (payments.length === 0) {
    return <p className="text-sm text-muted">No receipts uploaded yet.</p>;
  }
  return (
    <ul className="divide-y divide-line">
      {payments.map((p, i) => {
        const badge = statusBadge[p.status];
        return (
          <li key={p.id} className="py-3 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold">
                Payment {i + 1} · {formatPeso(p.declaredAmountCentavos)}
              </p>
              <Badge tone={badge.tone}>{badge.label}</Badge>
            </div>
            <p className="mt-1 text-sm text-muted">
              {p.bankName} · Ref. {p.referenceNumber} · sent {transferDate(p.transferredOn)} ·
              uploaded {manilaDate(p.createdAt, true)}
            </p>
            {p.status === 'approved' &&
              p.approvedAmountCentavos !== null &&
              p.approvedAmountCentavos !== p.declaredAmountCentavos && (
                <p className="mt-1 text-sm">
                  Received: <strong>{formatPeso(p.approvedAmountCentavos)}</strong>
                </p>
              )}
            {p.status === 'rejected' && p.rejectReason && (
              <p className="mt-1 rounded-lg bg-bad-tint px-3 py-2 text-sm text-bad">
                <strong>Reason:</strong> {p.rejectReason}
              </p>
            )}
            {p.isLate && p.status === 'pending' && (
              <p className="mt-1 text-xs text-warn">
                Sent after the order was cancelled. We&apos;ll check whether it can be reinstated.
              </p>
            )}
            <div className="mt-1">
              <ViewReceipt paymentId={p.id} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
