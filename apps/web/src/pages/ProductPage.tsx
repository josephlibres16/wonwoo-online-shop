import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { formatPeso, type ProductDetail, type ProductVariant } from '@wonwoo/shared';
import { LoadError } from '../components/layout/ErrorNotice';
import {
  Badge,
  Button,
  Countdown,
  EmptyState,
  ProductBadge,
  ProgressBar,
  QuantityStepper,
  Skeleton,
  cn,
  useToast,
  type ProductBadgeKind,
} from '../components/ui';
import { useCart } from '../features/cart/context';
import { liveProductState } from '../features/catalog/liveState';
import { ApiError } from '../lib/api';
import { getProduct } from '../lib/catalog';
import { useAsync } from '../lib/useAsync';

const manila = (iso: string, withTime: boolean) =>
  new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {}),
  }).format(new Date(iso));

function badgesFor(p: ProductDetail): ProductBadgeKind[] {
  const list: ProductBadgeKind[] = [p.type === 'preorder' ? 'preorder' : 'onhand'];
  if (p.pob) list.push('pob');
  if (p.isLimited) list.push('limited');
  if (p.countsTowardCharts) list.push('charts');
  return list;
}

function Gallery({ product }: { product: ProductDetail }) {
  const [active, setActive] = useState(0);
  const [zoom, setZoom] = useState(false);
  const images = product.images;
  const current = images[Math.min(active, images.length - 1)];
  const badge: ProductBadgeKind =
    product.state === 'sold_out' ? 'soldout' : (badgesFor(product)[0] ?? 'preorder');

  return (
    <div>
      <div className="relative aspect-square overflow-hidden rounded-card bg-primary-tint">
        {current ? (
          <button
            type="button"
            aria-label={zoom ? 'Zoom out' : 'Zoom in'}
            onClick={() => setZoom((z) => !z)}
            className={cn('block size-full', zoom ? 'cursor-zoom-out' : 'cursor-zoom-in')}
          >
            <img
              src={current.url}
              alt={current.alt ?? product.name}
              className={cn(
                'size-full object-cover transition-transform duration-200',
                zoom && 'scale-150',
              )}
            />
          </button>
        ) : (
          <div className="grid size-full place-items-center text-sm font-bold uppercase tracking-widest text-primary/50">
            No image
          </div>
        )}
        <div className="pointer-events-none absolute left-3 top-3">
          <ProductBadge kind={badge} />
        </div>
      </div>
      {images.length > 1 && (
        <ul className="mt-3 grid grid-cols-4 gap-3">
          {images.map((img, i) => (
            <li key={img.id}>
              <button
                type="button"
                aria-label={`Show image ${i + 1}`}
                aria-current={i === active}
                onClick={() => {
                  setActive(i);
                  setZoom(false);
                }}
                className={cn(
                  'block aspect-square w-full overflow-hidden rounded-xl bg-primary-tint ring-2',
                  i === active ? 'ring-primary' : 'ring-transparent hover:ring-primary/40',
                )}
              >
                <img src={img.url} alt="" loading="lazy" className="size-full object-cover" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Pink pre-order box: countdown to the batch cut-off, or the scheduled opening time, or "closed". */
function StatusBox({ product, onEnd }: { product: ProductDetail; onEnd: () => void }) {
  if (product.state === 'scheduled' && product.opensAt) {
    return (
      <div className="rounded-card bg-ink p-4 text-white md:p-5">
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-white/70">Opens in</p>
        <div className="mt-1 flex flex-wrap items-end justify-between gap-2">
          <Countdown
            until={new Date(product.opensAt)}
            ended="Now"
            onEnd={onEnd}
            className="text-3xl"
          />
          <p className="text-sm">Opens {manila(product.opensAt, true)} (PH time)</p>
        </div>
      </div>
    );
  }
  if (product.type !== 'preorder' || !product.batch) return null;
  if (product.state === 'closed') {
    return (
      <div className="rounded-card bg-wait-tint p-4 text-wait md:p-5">
        <p className="font-extrabold">Pre-order closed</p>
        <p className="text-sm">
          The cut-off was {manila(product.batch.cutoffAt, true)}. Watch for the next batch.
        </p>
      </div>
    );
  }
  return (
    <div className="rounded-card bg-primary p-4 text-white md:p-5">
      <p className="text-xs font-bold uppercase tracking-[0.2em] text-white/80">
        Pre-order closes in
      </p>
      <div className="mt-1 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <Countdown until={new Date(product.batch.cutoffAt)} onEnd={onEnd} className="text-3xl" />
        <div className="text-sm sm:text-right">
          <p>Cut-off: {manila(product.batch.cutoffAt, false)}</p>
          {product.batch.etaText && <p>Est. arrival in PH: {product.batch.etaText}</p>}
        </div>
      </div>
    </div>
  );
}

function VersionPicker({
  variants,
  selected,
  onSelect,
}: {
  variants: ProductVariant[];
  selected: string;
  onSelect: (id: string) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-bold">Version</legend>
      <div className="flex flex-wrap gap-2">
        {variants.map((v) => {
          const out = v.availability === 'sold_out';
          const on = v.id === selected;
          return (
            <label
              key={v.id}
              className={cn(
                'relative min-w-24 cursor-pointer rounded-xl border-2 px-4 py-2 text-center has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary',
                on ? 'border-primary bg-primary-soft text-primary' : 'border-line bg-white',
                out && 'cursor-not-allowed opacity-50',
              )}
            >
              <input
                type="radio"
                name="version"
                className="sr-only"
                checked={on}
                disabled={out}
                onChange={() => onSelect(v.id)}
              />
              <span className="block font-bold">{v.name}</span>
              <span className="block text-xs">
                {out ? 'Sold out' : formatPeso(v.priceCentavos)}
              </span>
              {v.availability === 'low_stock' && (
                <span className="absolute -right-1 -top-2 rounded bg-warn-tint px-1 text-[10px] font-bold uppercase text-warn">
                  Few left
                </span>
              )}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

const tabs = ['details', 'inclusions', 'shipping'] as const;
const tabLabels = {
  details: 'Details',
  inclusions: 'Inclusions',
  shipping: 'Shipping & ETA',
} as const;

function Tabs({ product }: { product: ProductDetail }) {
  const [tab, setTab] = useState<(typeof tabs)[number]>('details');
  const content = {
    details: product.description ?? 'No description yet.',
    inclusions: product.inclusions ?? 'Inclusions will be listed here.',
    shipping: [
      product.shippingNotes,
      product.batch?.etaText && `Estimated arrival in the Philippines: ${product.batch.etaText}.`,
      'Shipping fee is added at checkout, based on the courier you choose.',
    ]
      .filter(Boolean)
      .join(' '),
  }[tab];

  return (
    <section className="mt-10">
      <div
        role="tablist"
        aria-label="Product information"
        className="flex gap-6 overflow-x-auto border-b border-line"
      >
        {tabs.map((t) => (
          <button
            key={t}
            id={`tab-${t}`}
            role="tab"
            type="button"
            aria-selected={tab === t}
            aria-controls="tab-panel"
            onClick={() => setTab(t)}
            className={cn(
              '-mb-px whitespace-nowrap border-b-2 py-3 font-bold',
              tab === t ? 'border-primary text-primary' : 'border-transparent hover:text-primary',
            )}
          >
            {tabLabels[t]}
          </button>
        ))}
      </div>
      <div
        id="tab-panel"
        role="tabpanel"
        aria-labelledby={`tab-${tab}`}
        className="mt-4 whitespace-pre-line rounded-card bg-white p-5 shadow-card"
      >
        {content}
      </div>
      <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ['Inclusions', product.inclusions],
          [
            'Release',
            product.releaseDate
              ? `Official release date: ${manila(product.releaseDate, false)}, ${product.releaseDate.slice(0, 4)}`
              : null,
          ],
          [
            'Shipping',
            product.type === 'preorder'
              ? 'From Korea to PH warehouse, then to you'
              : 'Ships from our PH warehouse',
          ],
          [
            'Note',
            product.type === 'preorder'
              ? 'Pre-order items ship together once the batch arrives'
              : null,
          ],
        ]
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k} className="rounded-card border border-line bg-white p-4">
              <dt className="text-xs font-bold uppercase tracking-wide text-muted">{k}</dt>
              <dd className="mt-1 font-semibold">{v}</dd>
            </div>
          ))}
      </dl>
    </section>
  );
}

function ProductView({ product: served }: { product: ProductDetail }) {
  const toast = useToast();
  // Re-checked when a countdown reaches zero, so a drop opens (and a cut-off closes) on time
  // without a reload, even when the server's copy came from the cache before that moment.
  const [now, setNow] = useState(() => Date.now());
  const product = { ...served, state: liveProductState(served, now) };
  const firstAvailable =
    product.variants.find((v) => v.availability !== 'sold_out') ?? product.variants[0];
  const [variantId, setVariantId] = useState(firstAvailable?.id ?? '');
  const [qty, setQty] = useState(1);
  const cart = useCart();
  const [adding, setAdding] = useState(false);
  // Units of this product already in the cart (all versions), shown under the button.
  const inCart = (cart.view?.lines ?? [])
    .filter((l) => l.productId === product.id)
    .reduce((sum, l) => sum + l.qty, 0);

  async function addToCart() {
    if (!variant) return;
    setAdding(true);
    try {
      await cart.add(variant.id, qty);
      toast(
        `Added to cart: ${product.name}${product.variants.length > 1 ? ` (${variant.name})` : ''}`,
      );
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not add to cart', 'error');
    } finally {
      setAdding(false);
    }
  }
  const variant = product.variants.find((v) => v.id === variantId);
  const orderable = product.state === 'open' && !!variant && variant.availability !== 'sold_out';
  const max = Math.min(product.perCustomerLimit ?? 99, 99);
  const verb = product.type === 'preorder' ? 'Pre-order now' : 'Add to cart';

  const label = orderable
    ? verb
    : product.state === 'scheduled'
      ? 'Not open yet'
      : product.state === 'closed'
        ? 'Pre-order closed'
        : 'Sold out';

  const url = typeof window === 'undefined' ? '' : window.location.href;
  const share = (base: string) => `${base}${encodeURIComponent(url)}`;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      toast('Link copied');
    } catch {
      toast('Could not copy the link', 'error');
    }
  }

  const typeCrumb =
    product.type === 'preorder'
      ? { to: '/catalog?type=preorder', label: 'Pre-orders' }
      : { to: '/catalog?type=onhand', label: 'On-hand' };

  return (
    <div>
      <title>{`${product.name} — Wonwoo Online Shop`}</title>
      <meta name="description" content={(product.description ?? product.name).slice(0, 160)} />
      <meta property="og:title" content={product.name} />
      {product.images[0] && <meta property="og:image" content={product.images[0].url} />}

      <nav aria-label="Breadcrumb" className="mb-4 text-sm text-muted">
        <ol className="flex flex-wrap items-center gap-1">
          <li>
            <Link to="/" className="hover:text-primary">
              Home
            </Link>{' '}
            ›
          </li>
          <li>
            <Link to={typeCrumb.to} className="hover:text-primary">
              {typeCrumb.label}
            </Link>{' '}
            ›
          </li>
          {product.artist && (
            <li>
              <Link to={`/catalog?artist=${product.artist.slug}`} className="hover:text-primary">
                {product.artist.name}
              </Link>{' '}
              ›
            </li>
          )}
          <li aria-current="page" className="font-bold text-ink">
            {product.name}
          </li>
        </ol>
      </nav>

      <div className="grid gap-8 lg:grid-cols-2">
        <Gallery product={product} />

        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            {badgesFor(product).map((k) => (
              <ProductBadge key={k} kind={k} />
            ))}
            {product.state === 'sold_out' && <ProductBadge kind="soldout" />}
          </div>
          <div>
            {product.artist && (
              <Link
                to={`/catalog?artist=${product.artist.slug}`}
                className="text-sm font-extrabold uppercase tracking-[0.2em] text-primary"
              >
                {product.artist.name}
              </Link>
            )}
            <h1 className="mt-1 text-3xl font-extrabold leading-tight md:text-4xl">
              {product.name}
            </h1>
          </div>
          <p className="flex items-end gap-3">
            <span className="text-4xl font-extrabold text-primary">
              {variant ? formatPeso(variant.priceCentavos) : '—'}
            </span>
            <span className="pb-1 text-sm text-muted">excl. shipping fee</span>
          </p>

          <StatusBox product={product} onEnd={() => setNow(Date.now())} />

          {product.variants.length > 1 && (
            <VersionPicker
              variants={product.variants}
              selected={variantId}
              onSelect={setVariantId}
            />
          )}

          {product.pob && (
            <div className="rounded-card border border-dashed border-line bg-white p-4">
              <p className="font-extrabold">Pre-order benefit (POB)</p>
              <p className="mt-1 text-sm text-muted">
                {product.pob.description}
                {product.pob.total > 0 && (
                  <>
                    {' '}
                    —{' '}
                    <strong className="text-ink">
                      {product.pob.claimed} of {product.pob.total} claimed
                    </strong>
                    .
                  </>
                )}
              </p>
              {product.pob.total > 0 && (
                <ProgressBar
                  className="mt-3"
                  value={product.pob.claimed}
                  max={product.pob.total}
                  label={`${product.pob.claimed} of ${product.pob.total} POB slots claimed`}
                />
              )}
              {product.pob.claimed >= product.pob.total && (
                <p className="mt-2 text-sm font-bold text-warn">
                  All POB slots are claimed. You can still order without the benefit.
                </p>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <QuantityStepper value={qty} onChange={setQty} max={max} />
            <Button
              size="lg"
              className="min-w-48 flex-1"
              disabled={!orderable}
              busy={adding}
              onClick={addToCart}
            >
              {label}
            </Button>
          </div>
          {product.perCustomerLimit && (
            <p className="-mt-2 text-sm text-muted">
              Limit {product.perCustomerLimit} per customer
            </p>
          )}
          {inCart > 0 && (
            <p className="-mt-2 text-sm">
              <span className="font-semibold text-ok">{inCart} in your cart.</span>{' '}
              <Link to="/cart" className="font-bold text-primary hover:underline">
                View cart
              </Link>
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-3">
            {[
              ['Bank transfer', 'Upload receipt after checkout'],
              [
                product.perCustomerLimit
                  ? `Limit ${product.perCustomerLimit} / customer`
                  : 'Fair share',
                'Counts all your orders',
              ],
              ['Tracked shipping', 'Nationwide delivery'],
            ].map(([t, s]) => (
              <div key={t} className="rounded-xl border border-line bg-white p-3">
                <p className="text-sm font-bold">{t}</p>
                <p className="text-xs text-muted">{s}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold text-muted">Share</span>
            <a
              className="rounded-full border border-line bg-white px-3 py-1 font-semibold hover:border-primary"
              target="_blank"
              rel="noreferrer"
              href={share('https://www.facebook.com/sharer/sharer.php?u=')}
            >
              Facebook
            </a>
            <a
              className="rounded-full border border-line bg-white px-3 py-1 font-semibold hover:border-primary"
              target="_blank"
              rel="noreferrer"
              href={share('https://twitter.com/intent/tweet?url=')}
            >
              X
            </a>
            <button
              type="button"
              onClick={copyLink}
              className="rounded-full border border-line bg-white px-3 py-1 font-semibold hover:border-primary"
            >
              Copy link
            </button>
            {product.tags.slice(0, 3).map((t) => (
              <Badge key={t} tone="grey">
                {t}
              </Badge>
            ))}
          </div>
        </div>
      </div>

      <Tabs product={product} />
    </div>
  );
}

function ProductSkeleton() {
  return (
    <div className="grid gap-8 lg:grid-cols-2" aria-busy="true">
      <Skeleton className="aspect-square w-full" />
      <div className="space-y-4">
        <Skeleton className="h-6 w-1/3" />
        <Skeleton className="h-10 w-3/4" />
        <Skeleton className="h-10 w-1/4" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-14 w-full" />
      </div>
    </div>
  );
}

export function ProductPage() {
  const { slug = '' } = useParams();
  const { data, error, loading, reload } = useAsync(() => getProduct(slug), slug);

  if (loading) return <ProductSkeleton />;
  if (error instanceof ApiError && error.status === 404) {
    return (
      <EmptyState
        title="We couldn't find that product"
        action={
          <Link to="/catalog" className="font-bold text-primary">
            Browse the catalog
          </Link>
        }
      >
        It may have been removed or isn't on sale yet.
      </EmptyState>
    );
  }
  if (error || !data) return <LoadError onRetry={reload} />;
  // Keyed by slug so choices (version, quantity, image) reset when you move to another product.
  return <ProductView key={data.slug} product={data} />;
}
