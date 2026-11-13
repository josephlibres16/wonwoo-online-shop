import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { catalogSortSchema, type CatalogSort } from '@wonwoo/shared';
import { LoadError } from '../../components/layout/ErrorNotice';
import { Button, Checkbox, EmptyState, SelectField, TextField, cn } from '../../components/ui';
import { getArtists, getCategories, getProducts } from '../../lib/catalog';
import { useAsync } from '../../lib/useAsync';
import { ProductGrid, ProductGridSkeleton } from './CatalogCard';

const sortLabels: Record<CatalogSort, string> = {
  newest: 'Newest',
  cutoff: 'Cut-off soonest',
  best: 'Best selling',
  price_asc: 'Price: low to high',
  price_desc: 'Price: high to low',
};

const typeOptions = [
  { value: '', label: 'All' },
  { value: 'preorder', label: 'Pre-order' },
  { value: 'onhand', label: 'On-hand' },
];

const pesosToCentavos = (v: string) => (v.trim() === '' ? '' : String(Math.round(Number(v) * 100)));
const centavosToPesos = (v: string | null) => (v ? String(Math.round(Number(v) / 100)) : '');

/**
 * Product grid with filters, sort and pagination, driven by the URL (so links and the back button
 * work). Used by /catalog and, with a search text, by /search.
 */
export function CatalogBrowser({ mode }: { mode: 'catalog' | 'search' }) {
  const [params, setParams] = useSearchParams();
  const q = params.get('q')?.trim() ?? '';
  const type = params.get('type') ?? '';
  const category = params.get('category') ?? '';
  const artist = params.get('artist') ?? '';
  const inStock = params.get('in_stock') === 'true';
  const sortParsed = catalogSortSchema.safeParse(params.get('sort'));
  const sort: CatalogSort = sortParsed.success ? sortParsed.data : 'newest';
  const page = Math.max(1, Number(params.get('page')) || 1);

  const { data: categories } = useAsync(getCategories, 'categories');
  const { data: artists } = useAsync(getArtists, 'artists');

  const apiParams = new URLSearchParams();
  for (const key of [
    'type',
    'category',
    'artist',
    'sort',
    'in_stock',
    'min_price',
    'max_price',
    'page',
    'q',
  ]) {
    const value = params.get(key);
    if (value) apiParams.set(key, value);
  }
  const key = apiParams.toString();
  const { data, loading, error, reload } = useAsync(() => getProducts(apiParams), key);

  /** Changing any filter goes back to page 1. */
  function update(changes: Record<string, string | null>) {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!('page' in changes)) next.delete('page');
    setParams(next);
  }

  const [showFilters, setShowFilters] = useState(false);
  const [minPrice, setMinPrice] = useState(centavosToPesos(params.get('min_price')));
  const [maxPrice, setMaxPrice] = useState(centavosToPesos(params.get('max_price')));
  function applyPrice(e: FormEvent) {
    e.preventDefault();
    update({
      min_price: pesosToCentavos(minPrice) || null,
      max_price: pesosToCentavos(maxPrice) || null,
    });
  }

  const hasFilters = !!(
    type ||
    category ||
    artist ||
    inStock ||
    params.get('min_price') ||
    params.get('max_price')
  );
  const categoryName = categories?.find((c) => c.slug === category)?.name;
  const artistName = artists?.find((a) => a.slug === artist)?.name;
  const title =
    mode === 'search'
      ? q
        ? `Results for “${q}”`
        : 'Search'
      : (artistName ??
        categoryName ??
        (type === 'preorder' ? 'Pre-orders' : type === 'onhand' ? 'On-hand' : 'All products'));

  function clearFilters() {
    const next = new URLSearchParams();
    if (q) next.set('q', q);
    setMinPrice('');
    setMaxPrice('');
    setParams(next);
  }

  const filters = (
    <div className="space-y-5">
      <fieldset>
        <legend className="mb-2 text-sm font-extrabold">Type</legend>
        <div className="flex flex-wrap gap-2">
          {typeOptions.map((o) => (
            <button
              key={o.value}
              type="button"
              aria-pressed={type === o.value}
              onClick={() => update({ type: o.value || null })}
              className={cn(
                'rounded-full border px-3 py-1 text-sm font-semibold',
                type === o.value
                  ? 'border-ink bg-ink text-white'
                  : 'border-line hover:border-primary',
              )}
            >
              {o.label}
            </button>
          ))}
        </div>
      </fieldset>
      <SelectField
        id="f-category"
        label="Category"
        value={category}
        onChange={(e) => update({ category: e.target.value || null })}
      >
        <option value="">All categories</option>
        {(categories ?? []).map((c) => (
          <option key={c.slug} value={c.slug}>
            {c.name}
          </option>
        ))}
      </SelectField>
      <SelectField
        id="f-artist"
        label="Artist"
        value={artist}
        onChange={(e) => update({ artist: e.target.value || null })}
      >
        <option value="">All artists</option>
        {(artists ?? []).map((a) => (
          <option key={a.slug} value={a.slug}>
            {a.name}
          </option>
        ))}
      </SelectField>
      <form onSubmit={applyPrice} className="space-y-2">
        <p className="text-sm font-extrabold">Price (₱)</p>
        <div className="flex gap-2">
          <TextField
            id="f-min"
            label="Min"
            inputMode="numeric"
            value={minPrice}
            onChange={(e) => setMinPrice(e.target.value.replace(/\D/g, ''))}
          />
          <TextField
            id="f-max"
            label="Max"
            inputMode="numeric"
            value={maxPrice}
            onChange={(e) => setMaxPrice(e.target.value.replace(/\D/g, ''))}
          />
        </div>
        <Button type="submit" variant="secondary" size="sm" fullWidth>
          Apply price
        </Button>
      </form>
      <Checkbox
        label="In stock only"
        checked={inStock}
        onChange={(e) => update({ in_stock: e.target.checked ? 'true' : null })}
      />
      {hasFilters && (
        <Button variant="ghost" size="sm" onClick={clearFilters}>
          Clear filters
        </Button>
      )}
    </div>
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[15rem_1fr]">
      <title>{`${title} — Wonwoo Online Shop`}</title>
      <aside aria-label="Filters" className="lg:sticky lg:top-4 lg:self-start">
        <Button
          variant="secondary"
          size="sm"
          fullWidth
          className="lg:hidden"
          aria-expanded={showFilters}
          onClick={() => setShowFilters((v) => !v)}
        >
          {showFilters ? 'Hide filters' : hasFilters ? 'Filters (on)' : 'Filters'}
        </Button>
        <div
          className={cn(
            'mt-3 rounded-card bg-white p-4 shadow-card lg:mt-0 lg:block',
            showFilters ? 'block' : 'hidden',
          )}
        >
          {filters}
        </div>
      </aside>

      <section aria-labelledby="catalog-heading">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 id="catalog-heading" className="text-2xl font-extrabold">
              {title}
            </h1>
            {data && (
              <p className="text-sm text-muted" aria-live="polite">
                {data.total} {data.total === 1 ? 'item' : 'items'}
              </p>
            )}
          </div>
          <SelectField
            id="f-sort"
            label="Sort by"
            value={sort}
            onChange={(e) => update({ sort: e.target.value === 'newest' ? null : e.target.value })}
          >
            {catalogSortSchema.options.map((s) => (
              <option key={s} value={s}>
                {sortLabels[s]}
              </option>
            ))}
          </SelectField>
        </div>

        {error ? (
          <LoadError onRetry={reload} />
        ) : loading ? (
          <ProductGridSkeleton count={8} />
        ) : data && data.items.length > 0 ? (
          <>
            <ProductGrid products={data.items} />
            {data.totalPages > 1 && (
              <nav aria-label="Pages" className="mt-6 flex items-center justify-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => update({ page: String(page - 1) })}
                >
                  ‹ Previous
                </Button>
                <span className="px-2 text-sm font-semibold">
                  Page {data.page} of {data.totalPages}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={page >= data.totalPages}
                  onClick={() => update({ page: String(page + 1) })}
                >
                  Next ›
                </Button>
              </nav>
            )}
          </>
        ) : (
          <EmptyState
            title={mode === 'search' ? 'No results found' : 'No products here yet'}
            action={hasFilters ? <Button onClick={clearFilters}>Clear filters</Button> : undefined}
          >
            {mode === 'search'
              ? 'Check the spelling, try a shorter word, or browse by artist.'
              : 'Try different filters, or check back soon for new drops.'}
          </EmptyState>
        )}

        {mode === 'search' && data && data.items.length === 0 && artists && artists.length > 0 && (
          <div className="mt-6">
            <h2 className="mb-2 font-extrabold">Shop by artist</h2>
            <ul className="flex flex-wrap gap-2">
              {artists.map((a) => (
                <li key={a.slug}>
                  <Link
                    to={`/catalog?artist=${encodeURIComponent(a.slug)}`}
                    className="block rounded-full border border-line bg-white px-4 py-1.5 text-sm font-semibold hover:border-primary"
                  >
                    {a.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}
