import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatPeso, type AdminProductRow, type ProductStatus } from '@wonwoo/shared';
import {
  LoadState,
  PageHeader,
  Pager,
  Panel,
  PillTabs,
  useQueryState,
} from '../../components/admin/kit';
import { Badge, ButtonLink, TextField } from '../../components/ui';
import { getAdminProducts } from '../../lib/adminShop';
import { manilaDate } from '../../lib/dates';
import { useAsync } from '../../lib/useAsync';

// Products (feature-spec §21): a list with status tabs and search; the row opens the editor.
// Products are never deleted: "hidden" is the archive.

type Tab = ProductStatus | 'all';
const TABS: { value: Tab; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'published', label: 'Published' },
  { value: 'draft', label: 'Draft' },
  { value: 'hidden', label: 'Hidden' },
];
const STATUS_TONE = { published: 'green', draft: 'amber', hidden: 'grey' } as const;

function Thumb({ row }: { row: AdminProductRow }) {
  return row.imageUrl ? (
    <img src={row.imageUrl} alt="" className="size-12 rounded-lg object-cover" loading="lazy" />
  ) : (
    <span className="grid size-12 place-items-center rounded-lg bg-page text-xs text-muted">
      none
    </span>
  );
}

export function ProductsPage() {
  const { params, update } = useQueryState();
  const tab = (TABS.find((t) => t.value === params.get('status'))?.value ?? 'all') as Tab;
  const q = params.get('q') ?? '';
  const page = Math.max(1, Number(params.get('page')) || 1);

  const [search, setSearch] = useState(q);
  useEffect(() => {
    if (search.trim() === q) return;
    const timer = window.setTimeout(() => update({ q: search.trim(), page: null }, true), 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const products = useAsync(() => getAdminProducts(tab, q, page), `${tab}|${q}|${page}`);

  return (
    <>
      <PageHeader
        title="Products"
        subtitle="Add products and versions, set stock and POB, and upload pictures."
        actions={<ButtonLink to="/admin/products/new">Add product</ButtonLink>}
      />
      <Panel>
        <PillTabs
          label="Product status"
          value={tab}
          onChange={(t) => update({ status: t === 'all' ? null : t, page: null })}
          tabs={TABS}
        />
        <div className="mt-3 max-w-md">
          <TextField
            id="product-search"
            label="Search"
            type="search"
            placeholder="Name"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="mt-4">
          <LoadState
            loading={products.loading}
            error={products.error}
            onRetry={products.reload}
            ready={!!products.data}
          >
            {products.data && products.data.rows.length === 0 ? (
              <p className="py-12 text-center text-sm text-muted">
                {q ? 'No products match your search.' : 'No products here yet.'}
              </p>
            ) : products.data ? (
              <div className={products.loading ? 'opacity-60' : undefined}>
                <ul className="divide-y divide-line">
                  {products.data.rows.map((row) => (
                    <li key={row.id}>
                      <Link
                        to={`/admin/products/${row.id}`}
                        className="flex items-center gap-3 px-1 py-3 hover:bg-page"
                      >
                        <Thumb row={row} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-bold">{row.name}</span>
                          <span className="block truncate text-sm text-muted">
                            {[
                              row.artistName,
                              row.categoryName,
                              row.type === 'preorder' ? (row.batchName ?? 'Pre-order') : 'On-hand',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </span>
                        <span className="hidden text-right text-sm sm:block">
                          <span className="block font-bold">
                            {row.fromPriceCentavos === null
                              ? 'No versions'
                              : `from ${formatPeso(row.fromPriceCentavos)}`}
                          </span>
                          <span className="block text-muted">
                            {row.variantCount} version{row.variantCount === 1 ? '' : 's'} ·{' '}
                            {manilaDate(row.updatedAt, false)}
                          </span>
                        </span>
                        <Badge tone={STATUS_TONE[row.status]}>{row.status}</Badge>
                      </Link>
                    </li>
                  ))}
                </ul>
                <Pager
                  page={products.data.page}
                  pageSize={products.data.pageSize}
                  total={products.data.total}
                  onPage={(p) => update({ page: p === 1 ? null : String(p) })}
                />
              </div>
            ) : null}
          </LoadState>
        </div>
      </Panel>
    </>
  );
}
