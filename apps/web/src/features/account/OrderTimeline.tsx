import type { CustomerOrderEvent } from '@wonwoo/shared';
import { manilaDate } from '../../lib/dates';
import { cn } from '../../components/ui';

// The customer timeline (spec §14), built from order_events: one row per step the order took.

function label(e: CustomerOrderEvent): string {
  if (e.fromStatus === null) return 'Order placed';
  switch (e.toStatus) {
    case 'under_review':
      return 'Receipt uploaded';
    case 'receipt_rejected':
      return 'Receipt not accepted';
    case 'awaiting_payment':
      return 'Payment received, balance still due';
    case 'processing':
      return 'Payment verified';
    case 'arrived_ph':
      return 'Arrived at the PH warehouse';
    case 'packed':
      return 'Packed';
    case 'shipped':
      return 'Shipped';
    case 'delivered':
      return 'Delivered';
    case 'cancelled':
      return 'Order cancelled';
    case 'refunded':
      return 'Order refunded';
  }
}

/** Notes the system writes itself add nothing next to the label. */
const BOILERPLATE = new Set(['Order placed', 'Receipt uploaded', 'Batch arrived in PH']);

export function OrderTimeline({ events }: { events: CustomerOrderEvent[] }) {
  return (
    <ol className="mt-3 space-y-0">
      {events.map((e, i) => {
        const last = i === events.length - 1;
        const note = e.note && !BOILERPLATE.has(e.note) ? e.note : null;
        const bad = e.toStatus === 'receipt_rejected' || e.toStatus === 'cancelled';
        return (
          <li key={`${e.createdAt}:${i}`} className="relative flex gap-3 pb-4 last:pb-0">
            {!last && (
              <span aria-hidden className="absolute left-[7px] top-4 h-full w-px bg-line" />
            )}
            <span
              aria-hidden
              className={cn(
                'relative mt-1 h-[15px] w-[15px] shrink-0 rounded-full border-2',
                last
                  ? bad
                    ? 'border-bad bg-bad'
                    : 'border-primary bg-primary'
                  : 'border-line bg-white',
              )}
            />
            <div className="min-w-0 text-sm">
              <p className={cn('font-bold', last && 'text-ink')}>{label(e)}</p>
              <p className="text-xs text-muted">{manilaDate(e.createdAt, true)}</p>
              {note && <p className="mt-0.5 text-muted">{note}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
