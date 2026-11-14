import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { AdminProduct } from '@wonwoo/shared';
import { LoadState, PageHeader, Panel } from '../../components/admin/kit';
import { Badge, ButtonLink, useToast } from '../../components/ui';
import { ImagesPanel, PobPanel } from '../../features/admin-products/PobAndImages';
import { ProductForm } from '../../features/admin-products/ProductForm';
import { VariantsPanel } from '../../features/admin-products/VariantsPanel';
import { getAdminProduct, getProductOptions } from '../../lib/adminShop';
import { useAsync } from '../../lib/useAsync';

// Product editor (feature-spec §21, §22): details, versions with stock, POB and pictures. A new
// product is created from the details first; versions, POB and pictures appear once it exists.

const STATUS_TONE = { published: 'green', draft: 'amber', hidden: 'grey' } as const;

export function ProductEditorPage() {
  const { id } = useParams();
  const isNew = !id;
  const navigate = useNavigate();
  const toast = useToast();
  const options = useAsync(getProductOptions, 'options');
  const loaded = useAsync(() => (id ? getAdminProduct(id) : Promise.resolve(null)), id ?? 'new');
  // The newest copy returned by a save, until the route's own data is reloaded.
  const [saved, setSaved] = useState<AdminProduct | null>(null);
  const product = id ? (saved && saved.id === id ? saved : (loaded.data ?? null)) : null;

  const failure = options.error ?? loaded.error;
  const reload = () => {
    options.reload();
    loaded.reload();
  };

  return (
    <>
      <PageHeader
        title={isNew ? 'New product' : (product?.name ?? 'Product')}
        subtitle={
          product && (
            <span className="inline-flex flex-wrap items-center gap-2">
              <Badge tone={STATUS_TONE[product.status]}>{product.status}</Badge>
              <span>/products/{product.slug}</span>
            </span>
          )
        }
        actions={
          <>
            {product?.status === 'published' && (
              <ButtonLink to={`/products/${product.slug}`} variant="secondary" target="_blank">
                View in shop
              </ButtonLink>
            )}
            <Link to="/admin/products" className="text-sm font-bold text-primary hover:underline">
              ← All products
            </Link>
          </>
        }
      />
      <LoadState
        loading={options.loading || loaded.loading}
        error={failure}
        onRetry={reload}
        ready={!!options.data && (isNew || !!product)}
        rows={6}
      >
        {options.data && (isNew || product) && (
          <div className="space-y-5">
            <ProductForm
              key={product ? `${product.id}-${product.status}-${product.type}` : 'new'}
              product={product}
              options={options.data}
              onSaved={(p) => {
                setSaved(p);
                if (isNew) {
                  toast('Product created. Add its versions next.');
                  navigate(`/admin/products/${p.id}`, { replace: true });
                } else toast('Details saved');
              }}
            />
            {product ? (
              <>
                <VariantsPanel product={product} onChange={setSaved} />
                {(product.type === 'preorder' || product.pob) && (
                  <PobPanel key={product.pob?.totalSlots} product={product} onChange={setSaved} />
                )}
                <ImagesPanel product={product} onChange={setSaved} />
              </>
            ) : (
              <Panel>
                <p className="text-sm text-muted">
                  After you create the product you can add versions, stock, POB and pictures.
                </p>
              </Panel>
            )}
          </div>
        )}
      </LoadState>
    </>
  );
}
