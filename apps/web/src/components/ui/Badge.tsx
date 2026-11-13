import type { ReactNode } from 'react';
import { cn } from './cn';

export type Tone =
  'pink' | 'pinkSolid' | 'green' | 'amber' | 'red' | 'blue' | 'grey' | 'dark' | 'yellow';

const tones: Record<Tone, string> = {
  pink: 'bg-primary-tint text-primary-dark',
  pinkSolid: 'bg-primary text-white',
  green: 'bg-ok-tint text-ok',
  amber: 'bg-warn-tint text-warn',
  red: 'bg-bad-tint text-bad',
  blue: 'bg-info-tint text-info',
  grey: 'bg-wait-tint text-wait',
  dark: 'bg-ink text-white',
  yellow: 'bg-[#ffc933] text-ink',
};

export function Badge({
  tone = 'grey',
  className,
  children,
}: {
  tone?: Tone;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-md px-2 py-0.5 text-xs font-bold uppercase tracking-wide',
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Product badges (feature-spec: PRE-ORDER, ON-HAND, LIMITED, SOLD OUT, + POB, COUNTS TOWARD CHARTS). */
export type ProductBadgeKind =
  'preorder' | 'onhand' | 'limited' | 'soldout' | 'pob' | 'charts' | 'scheduled' | 'closed';

const productBadges: Record<ProductBadgeKind, { tone: Tone; label: string }> = {
  preorder: { tone: 'pinkSolid', label: 'Pre-order' },
  onhand: { tone: 'green', label: 'On-hand' },
  limited: { tone: 'amber', label: 'Limited' },
  soldout: { tone: 'grey', label: 'Sold out' },
  pob: { tone: 'pink', label: '+ POB photocard' },
  charts: { tone: 'green', label: 'Counts toward charts' },
  scheduled: { tone: 'dark', label: 'Opens soon' },
  closed: { tone: 'grey', label: 'Closed' },
};

export function ProductBadge({ kind }: { kind: ProductBadgeKind }) {
  const { tone, label } = productBadges[kind];
  return <Badge tone={tone}>{label}</Badge>;
}

/** Order status → colour and label. Colours follow the mockups; the status list is architecture §4/§5. */
export type OrderStatus =
  | 'awaiting_payment'
  | 'under_review'
  | 'receipt_rejected'
  | 'processing'
  | 'arrived_ph'
  | 'packed'
  | 'shipped'
  | 'delivered'
  | 'cancelled'
  | 'refunded';

const orderStatuses: Record<OrderStatus, { tone: Tone; label: string }> = {
  awaiting_payment: { tone: 'grey', label: 'Awaiting payment' },
  under_review: { tone: 'amber', label: 'Under review' },
  receipt_rejected: { tone: 'red', label: 'Receipt rejected' },
  processing: { tone: 'green', label: 'Payment verified' },
  arrived_ph: { tone: 'blue', label: 'Arrived in PH' },
  packed: { tone: 'blue', label: 'Packed' },
  shipped: { tone: 'blue', label: 'Shipped' },
  delivered: { tone: 'green', label: 'Delivered' },
  cancelled: { tone: 'grey', label: 'Cancelled' },
  refunded: { tone: 'grey', label: 'Refunded' },
};

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const { tone, label } = orderStatuses[status];
  return <Badge tone={tone}>{label}</Badge>;
}
