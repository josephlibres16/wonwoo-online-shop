import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Banner, ProductCard } from '@wonwoo/shared';
import { LoadError } from '../components/layout/ErrorNotice';
import { useNavCategories } from '../components/layout/nav';
import { ButtonLink, Card, Countdown, EmptyState, Icon, cn } from '../components/ui';
import { useAuth } from '../features/auth/context';
import { ProductGrid, ProductGridSkeleton } from '../features/catalog/CatalogCard';
import { getCategories, getHome, getProducts } from '../lib/catalog';
import { useAsync } from '../lib/useAsync';

const trust = [
  { icon: 'check', title: 'Official merch', text: 'Authorized sources only' },
  { icon: 'bag', title: 'Bank transfer', text: 'Receipt verified by staff' },
  { icon: 'star', title: 'Pre-order benefits', text: 'While slots last' },
  { icon: 'truck', title: 'Nationwide delivery', text: 'Tracked shipping' },
] as const;

const artistTints = ['bg-primary-tint', 'bg-[#ece6fb]', 'bg-info-tint', 'bg-[#fdeedc]'];

/** Hero: the admin's banners (rotating) or, until there are any, the default pre-order banner. */
function Hero({ banners }: { banners: Banner[] }) {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (banners.length < 2) return;
    const id = setInterval(() => setIndex((i) => (i + 1) % banners.length), 6000);
    return () => clearInterval(id);
  }, [banners.length]);

  const banner = banners.length > 0 ? banners[index % banners.length] : undefined;
  const art = banner && (
    <img src={banner.imageUrl} alt={banner.alt ?? ''} className="size-full object-cover" />
  );

  return (
    <div className="relative min-h-56 overflow-hidden rounded-card bg-ink text-white shadow-card md:min-h-72">
      {banner ? (
        banner.linkUrl ? (
          <Link to={banner.linkUrl} className="block size-full">
            {art}
          </Link>
        ) : (
          art
        )
      ) : (
        <div className="flex size-full flex-col items-start justify-center gap-3 p-6 md:p-10">
          <span className="rounded-md bg-[#ffc933] px-2 py-1 text-xs font-extrabold uppercase text-ink">
            Pre-order week
          </span>
          <h1 className="text-3xl font-extrabold leading-tight md:text-5xl">
            Comeback season is here.
          </h1>
          <p className="max-w-md text-white/80">
            Secure your albums before cut-off and get the pre-order benefit photocard.
          </p>
          <ButtonLink to="/catalog?type=preorder" size="lg">
            Shop pre-orders
          </ButtonLink>
        </div>
      )}
      {banners.length > 1 && (
        <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-1.5">
          {banners.map((b, i) => (
            <button
              key={b.id}
              type="button"
              aria-label={`Show banner ${i + 1}`}
              aria-current={i === index}
              onClick={() => setIndex(i)}
              className={cn(
                'h-1.5 rounded-full',
                i === index ? 'w-6 bg-white' : 'w-1.5 bg-white/60',
              )}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** Best sellers with category tabs. "All" uses the home response; a tab asks the catalog route. */
function BestSellers({ initial }: { initial: ProductCard[] }) {
  const [tab, setTab] = useState('');
  const { data: categories } = useAsync(getCategories, 'categories');
  const tabs = [{ name: 'All', slug: '' }, ...(categories ?? [])];

  const { data, loading, error, reload } = useAsync(
    () =>
      tab
        ? getProducts(new URLSearchParams({ sort: 'best', category: tab })).then((r) =>
            r.items.slice(0, 6),
          )
        : Promise.resolve(initial),
    `best-${tab}`,
  );

  return (
    <section aria-labelledby="best-heading">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="best-heading" className="text-2xl font-extrabold">
          Best sellers
        </h2>
        <div className="flex flex-wrap gap-2">
          {tabs.map((t) => (
            <button
              key={t.slug}
              type="button"
              aria-pressed={tab === t.slug}
              onClick={() => setTab(t.slug)}
              className={cn(
                'rounded-full border px-4 py-1.5 text-sm font-semibold',
                tab === t.slug
                  ? 'border-ink bg-ink text-white'
                  : 'border-line bg-white hover:border-primary',
              )}
            >
              {t.name}
            </button>
          ))}
        </div>
      </div>
      {error ? (
        <LoadError onRetry={reload} />
      ) : loading ? (
        <ProductGridSkeleton />
      ) : data && data.length > 0 ? (
        <ProductGrid products={data} ranked />
      ) : (
        <EmptyState title="Nothing here yet">
          New items in this category are coming soon.
        </EmptyState>
      )}
    </section>
  );
}

export function HomePage() {
  const { status } = useAuth();
  const navItems = useNavCategories();
  const { data, loading, error, reload } = useAsync(getHome, 'home');

  if (error) return <LoadError onRetry={reload} />;
  const closing = data?.closingSoon ?? [];
  const soonest = closing[0]?.cutoffAt ? new Date(closing[0].cutoffAt) : null;

  return (
    <div className="flex flex-col gap-6">
      <title>Wonwoo Online Shop — K-pop merch, pre-orders and on-hand</title>
      <div className="grid gap-4 lg:grid-cols-[14rem_1fr_16rem]">
        <nav
          aria-label="Shop by category"
          className="hidden rounded-card bg-white p-2 shadow-card lg:block"
        >
          <ul>
            {navItems.map((c, i) => (
              <li key={c.to}>
                <Link
                  to={c.to}
                  className={cn(
                    'flex items-center justify-between rounded-lg px-3 py-2.5 text-sm font-semibold hover:bg-primary-soft',
                    i === 0 && 'bg-primary-soft text-primary',
                  )}
                >
                  {c.label}
                  <Icon name="chevronRight" size={14} className="text-muted" />
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <Hero banners={data?.banners ?? []} />

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 lg:content-start">
          {status !== 'signedIn' && (
            <div className="rounded-card bg-primary-tint p-5">
              <h2 className="text-lg font-extrabold">New here?</h2>
              <p className="mt-1 text-sm">Create an account to track orders and payment status.</p>
              <ButtonLink to="/signup" size="sm" className="mt-3">
                Sign up
              </ButtonLink>
            </div>
          )}
          <Card className="p-5">
            <h2 className="text-lg font-extrabold">How to pay</h2>
            <ol className="mt-2 space-y-1 text-sm text-muted">
              <li>1 · Check out</li>
              <li>2 · Bank transfer exact amount</li>
              <li>3 · Upload receipt + ref. no.</li>
              <li>4 · We verify within 24h</li>
            </ol>
          </Card>
        </div>
      </div>

      <ul className="grid grid-cols-1 gap-4 rounded-card bg-white p-4 shadow-card sm:grid-cols-2 lg:grid-cols-4">
        {trust.map((t) => (
          <li key={t.title} className="flex items-center gap-3">
            <Icon name={t.icon} size={22} className="shrink-0 text-primary" />
            <div>
              <p className="font-bold leading-tight">{t.title}</p>
              <p className="text-sm text-muted">{t.text}</p>
            </div>
          </li>
        ))}
      </ul>

      {(loading || closing.length > 0) && (
        <section
          aria-labelledby="cutoff-heading"
          className="rounded-card bg-white p-4 shadow-card md:p-5"
        >
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <h2
              id="cutoff-heading"
              className="flex items-center gap-1 text-xl font-extrabold uppercase text-primary md:text-2xl"
            >
              <Icon name="bolt" size={22} className="text-[#e0a800]" />
              Pre-order cut-off soon
            </h2>
            {soonest && <Countdown until={soonest} variant="clock" />}
            <Link
              to="/catalog?type=preorder&sort=cutoff"
              className="ml-auto text-sm font-bold text-primary"
            >
              See all ›
            </Link>
          </div>
          {loading ? <ProductGridSkeleton /> : <ProductGrid products={closing} />}
        </section>
      )}

      <section
        aria-labelledby="artists-heading"
        className="rounded-card bg-white p-4 shadow-card md:p-5"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 id="artists-heading" className="text-2xl font-extrabold">
            Shop by artist
          </h2>
          <Link to="/catalog" className="text-sm font-bold text-primary">
            All products ›
          </Link>
        </div>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
          {(data?.artists ?? []).map((a, i) => (
            <li key={a.id}>
              <Link
                to={`/catalog?artist=${encodeURIComponent(a.slug)}`}
                className="flex flex-col items-center gap-2 rounded-xl border border-line p-3 text-center font-bold hover:border-primary"
              >
                {a.imageUrl ? (
                  <img src={a.imageUrl} alt="" className="size-16 rounded-full object-cover" />
                ) : (
                  <span
                    aria-hidden
                    className={cn(
                      'grid size-16 place-items-center rounded-full text-2xl font-extrabold',
                      artistTints[i % artistTints.length],
                    )}
                  >
                    {a.name.charAt(0)}
                  </span>
                )}
                <span className="text-sm">{a.name}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {loading ? <ProductGridSkeleton /> : <BestSellers initial={data?.bestSellers ?? []} />}
    </div>
  );
}
