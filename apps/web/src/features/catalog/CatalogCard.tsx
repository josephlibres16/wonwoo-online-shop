import type { ProductCard as ProductCardData } from '@wonwoo/shared';
import { ProductCard, ProductCardSkeleton, type ProductBadgeKind } from '../../components/ui';

/** Badges for a card: type, limited, POB, and the not-orderable states. */
export function cardBadges(p: ProductCardData): ProductBadgeKind[] {
  const badges: ProductBadgeKind[] = [p.type === 'preorder' ? 'preorder' : 'onhand'];
  if (p.isLimited) badges.push('limited');
  if (p.pob && p.pob.total > 0) badges.push('pob');
  if (p.state === 'scheduled') badges.push('scheduled');
  if (p.state === 'closed') badges.push('closed');
  return badges;
}

/** One catalog tile built from the API's card shape. */
export function CatalogCard({ product, rank }: { product: ProductCardData; rank?: number }) {
  return (
    <ProductCard
      href={`/products/${product.slug}`}
      artist={product.artist?.name ?? 'Wonwoo Shop'}
      name={product.name}
      priceCentavos={product.priceCentavos}
      fromPrice={product.hasPriceRange}
      imageUrl={product.imageUrl ?? undefined}
      imageAlt={product.imageAlt ?? undefined}
      badges={cardBadges(product)}
      rank={rank}
      pob={product.state === 'open' && product.pob ? product.pob : undefined}
      soldOut={product.state === 'sold_out'}
    />
  );
}

/** Responsive product grid. */
export function ProductGrid({
  products,
  ranked,
}: {
  products: ProductCardData[];
  ranked?: boolean;
}) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
      {products.map((p, i) => (
        <li key={p.id}>
          <CatalogCard product={p} rank={ranked ? i + 1 : undefined} />
        </li>
      ))}
    </ul>
  );
}

export function ProductGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
      {Array.from({ length: count }, (_, i) => (
        <li key={i}>
          <ProductCardSkeleton />
        </li>
      ))}
    </ul>
  );
}
