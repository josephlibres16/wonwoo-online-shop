import { z } from 'zod';
import type { ProductCard, ProductState } from '@wonwoo/shared';
import { getEnv } from '../../config/env.js';

/** Columns read from the `catalog_products` view (security_invoker: RLS applies to the caller). */
export const CARD_COLUMNS =
  'id, slug, name, type, is_limited, counts_toward_charts, opens_at, artist_slug, artist_name, ' +
  'category_slug, category_name, cutoff_at, batch_status, min_price_centavos, max_price_centavos, ' +
  'in_stock, has_variants, image_path, image_alt, pob_total, pob_claimed';

const rowSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  type: z.enum(['onhand', 'preorder']),
  is_limited: z.boolean(),
  counts_toward_charts: z.boolean(),
  opens_at: z.string().nullable(),
  artist_slug: z.string().nullable(),
  artist_name: z.string().nullable(),
  category_slug: z.string().nullable(),
  category_name: z.string().nullable(),
  cutoff_at: z.string().nullable(),
  batch_status: z.string().nullable(),
  min_price_centavos: z.number().int().nullable(),
  max_price_centavos: z.number().int().nullable(),
  in_stock: z.boolean(),
  has_variants: z.boolean(),
  image_path: z.string().nullable(),
  image_alt: z.string().nullable(),
  pob_total: z.number().int().nullable(),
  pob_claimed: z.number().int().nullable(),
});

/** Public URL of a stored image. Seed images are local paths ("/sample/…") and pass through as-is. */
export function mediaUrl(path: string | null): string | null {
  if (!path) return null;
  if (path.startsWith('/') || /^https?:\/\//.test(path)) return path;
  return `${getEnv().SUPABASE_URL}/storage/v1/object/public/media/${path}`;
}

/** Can this product be ordered now? Matches what `place_order` will enforce; this is display only. */
export function productState(input: {
  type: 'onhand' | 'preorder';
  opensAt: string | null;
  cutoffAt: string | null;
  batchStatus: string | null;
  inStock: boolean;
  hasVariants: boolean;
  now?: Date;
}): ProductState {
  const now = input.now ?? new Date();
  if (input.opensAt && new Date(input.opensAt) > now) return 'scheduled';
  if (
    input.type === 'preorder' &&
    (input.batchStatus !== 'open' || !input.cutoffAt || new Date(input.cutoffAt) <= now)
  ) {
    return 'closed';
  }
  if (!input.hasVariants || !input.inStock) return 'sold_out';
  return 'open';
}

export function toCard(raw: unknown): ProductCard {
  const r = rowSchema.parse(raw);
  const min = r.min_price_centavos ?? 0;
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    type: r.type,
    state: productState({
      type: r.type,
      opensAt: r.opens_at,
      cutoffAt: r.cutoff_at,
      batchStatus: r.batch_status,
      inStock: r.in_stock,
      hasVariants: r.has_variants,
    }),
    artist: r.artist_slug && r.artist_name ? { name: r.artist_name, slug: r.artist_slug } : null,
    category:
      r.category_slug && r.category_name ? { name: r.category_name, slug: r.category_slug } : null,
    priceCentavos: min,
    hasPriceRange: (r.max_price_centavos ?? min) > min,
    imageUrl: mediaUrl(r.image_path),
    imageAlt: r.image_alt,
    isLimited: r.is_limited,
    countsTowardCharts: r.counts_toward_charts,
    pob:
      r.pob_total !== null && r.pob_claimed !== null
        ? { claimed: r.pob_claimed, total: r.pob_total }
        : null,
    cutoffAt: r.type === 'preorder' ? r.cutoff_at : null,
    opensAt: r.opens_at,
  };
}

/**
 * Turns user search text into a safe prefix tsquery for the `simple` config: letters and digits only,
 * every word a prefix, all words required ("sev mini" -> "sev:* & mini:*"). Null when nothing usable.
 */
export function toTsQuery(q: string): string | null {
  const words = q.toLowerCase().match(/[\p{L}\p{N}]+/gu);
  if (!words || words.length === 0) return null;
  return words
    .slice(0, 8)
    .map((w) => `${w}:*`)
    .join(' & ');
}
