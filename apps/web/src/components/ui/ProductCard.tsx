import { Link } from 'react-router-dom';
import { formatPeso } from '@wonwoo/shared';
import { ProductBadge, type ProductBadgeKind } from './Badge';
import { ProgressBar } from './ProgressBar';
import { cn } from './cn';

export interface ProductCardProps {
  href: string;
  artist: string;
  name: string;
  /** Lowest variant price, integer centavos. */
  priceCentavos: number;
  imageUrl?: string;
  imageAlt?: string;
  badges?: ProductBadgeKind[];
  /** Best-seller rank shown as a dark "#1" chip. */
  rank?: number;
  /** POB claimed / total; shows the "82% claimed" bar. */
  pob?: { claimed: number; total: number };
  soldOut?: boolean;
  /** Versions have different prices: show "from ₱…". */
  fromPrice?: boolean;
}

/** Product tile used on the home page, catalog and search. Matches the Concept D cards. */
export function ProductCard({
  href,
  artist,
  name,
  priceCentavos,
  imageUrl,
  imageAlt,
  badges = [],
  rank,
  pob,
  soldOut,
  fromPrice,
}: ProductCardProps) {
  const shown: ProductBadgeKind[] = soldOut ? ['soldout'] : badges;
  return (
    <Link
      to={href}
      className={cn(
        'group block rounded-card border border-line bg-white p-3 shadow-card transition-shadow hover:shadow-md',
        soldOut && 'opacity-80',
      )}
    >
      <div className="relative aspect-square overflow-hidden rounded-xl bg-primary-soft">
        {imageUrl ? (
          <img
            src={imageUrl}
            alt={imageAlt ?? name}
            loading="lazy"
            className="size-full object-cover transition-transform group-hover:scale-105"
          />
        ) : (
          <div className="grid size-full place-items-center text-xs font-bold uppercase tracking-widest text-primary/50">
            No image
          </div>
        )}
        {rank !== undefined && (
          <span className="absolute left-2 top-2 rounded-md bg-ink px-1.5 py-0.5 text-xs font-bold text-white">
            #{rank}
          </span>
        )}
        {shown.length > 0 && (
          <div className="absolute bottom-2 left-2 flex flex-wrap gap-1">
            {shown.map((kind) => (
              <ProductBadge key={kind} kind={kind} />
            ))}
          </div>
        )}
      </div>
      <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-muted">{artist}</p>
      <h3 className="line-clamp-2 font-semibold leading-snug">{name}</h3>
      <p className="mt-1 text-lg font-extrabold text-primary">
        {fromPrice && <span className="mr-1 text-xs font-semibold text-muted">from</span>}
        {formatPeso(priceCentavos)}
      </p>
      {pob && pob.total > 0 && (
        <div className="mt-2">
          <ProgressBar
            value={pob.claimed}
            max={pob.total}
            label={`${pob.claimed} of ${pob.total} POB claimed`}
          />
          <p className="mt-1 text-xs text-muted">
            {Math.round((pob.claimed / pob.total) * 100)}% of POB claimed
          </p>
        </div>
      )}
    </Link>
  );
}
