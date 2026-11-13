import { useState, type ReactNode } from 'react';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Countdown,
  EmptyState,
  Notice,
  OrderStatusBadge,
  ProductBadge,
  ProductCard,
  ProductCardSkeleton,
  ProgressBar,
  QuantityStepper,
  SelectField,
  TextAreaField,
  TextField,
  useToast,
  type OrderStatus,
  type ProductBadgeKind,
} from '../components/ui';

const statuses: OrderStatus[] = [
  'awaiting_payment',
  'under_review',
  'receipt_rejected',
  'processing',
  'arrived_ph',
  'packed',
  'shipped',
  'delivered',
  'cancelled',
  'refunded',
];
const productBadges: ProductBadgeKind[] = [
  'preorder',
  'onhand',
  'limited',
  'soldout',
  'pob',
  'charts',
];
const swatches = [
  'primary',
  'primary-dark',
  'primary-tint',
  'ink',
  'page',
  'line',
  'muted',
  'ok',
  'warn',
  'bad',
  'info',
  'wait',
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="mb-3 text-xl font-extrabold">{title}</h2>
      {children}
    </section>
  );
}

/** Development-only showcase of the design system at /ui. Not shipped in production builds. */
export function StyleGuidePage() {
  const toast = useToast();
  const [qty, setQty] = useState(1);
  const [cutoff] = useState(() => new Date(Date.now() + (3 * 24 * 60 + 14 * 60 + 22) * 60_000));

  return (
    <div>
      <h1 className="text-3xl font-extrabold">Design system</h1>
      <p className="text-muted">Concept D components. Development only.</p>

      <Section title="Colours">
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
          {swatches.map((name) => (
            <div key={name} className="text-xs">
              <div
                className="h-12 rounded-lg border border-line"
                style={{ background: `var(--color-${name})` }}
              />
              {name}
            </div>
          ))}
        </div>
      </Section>

      <Section title="Buttons">
        <div className="flex flex-wrap items-center gap-3">
          <Button>Pre-order now</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="dark">Search</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Reject</Button>
          <Button disabled>Disabled</Button>
          <Button busy>Busy</Button>
          <Button size="sm">Small</Button>
          <Button size="lg">Large</Button>
        </div>
      </Section>

      <Section title="Badges">
        <div className="flex flex-wrap gap-2">
          {productBadges.map((kind) => (
            <ProductBadge key={kind} kind={kind} />
          ))}
          <Badge tone="yellow">Pre-order week</Badge>
          <Badge tone="dark">#1</Badge>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {statuses.map((s) => (
            <OrderStatusBadge key={s} status={s} />
          ))}
        </div>
      </Section>

      <Section title="Forms">
        <Card className="grid max-w-xl gap-4">
          <TextField id="sg-name" label="Full name" hint="As on your ID." />
          <TextField id="sg-bad" label="Email" defaultValue="nope" error="Enter a valid email." />
          <SelectField id="sg-region" label="Region">
            <option>National Capital Region (NCR)</option>
            <option>Calabarzon</option>
          </SelectField>
          <TextAreaField id="sg-note" label="Note to the shop" />
          <Checkbox label="I agree to the Privacy Policy" />
          <Notice tone="error">Something went wrong.</Notice>
          <Notice tone="success">Receipt uploaded.</Notice>
          <Notice tone="warning">This reference number was used before.</Notice>
          <Notice tone="info">We verify payments within 24 hours.</Notice>
        </Card>
      </Section>

      <Section title="Pre-order box pieces">
        <div className="flex flex-wrap items-center gap-6">
          <Countdown until={cutoff} variant="clock" />
          <Countdown until={cutoff} />
          <QuantityStepper value={qty} onChange={setQty} max={10} />
          <div className="w-64">
            <ProgressBar value={62} max={100} label="62 of 100 claimed" />
          </div>
          <Button onClick={() => toast('Added to cart')}>Show toast</Button>
        </div>
      </Section>

      <Section title="Product cards">
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <ProductCard
            href="#"
            artist="SEVENTEEN"
            name="Mini Album — Random"
            priceCentavos={115000}
            badges={['preorder', 'pob']}
            pob={{ claimed: 82, total: 100 }}
          />
          <ProductCard
            href="#"
            artist="ENHYPEN"
            name="Lightstick v2"
            priceCentavos={295000}
            badges={['onhand', 'limited']}
            rank={1}
          />
          <ProductCard
            href="#"
            artist="TXT"
            name="Studio Album Set"
            priceCentavos={330000}
            soldOut
          />
          <ProductCardSkeleton />
        </div>
      </Section>

      <Section title="Empty state">
        <EmptyState title="Your cart is empty" action={<Button>Browse pre-orders</Button>}>
          Add something you love and it will show up here.
        </EmptyState>
      </Section>
    </div>
  );
}
