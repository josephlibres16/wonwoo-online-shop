import { z } from 'zod';
import { centavosSchema } from './money.js';

// Public catalog contracts (architecture §9, phase 5). Money is integer centavos. Stock numbers never
// appear here: a version only has `availability`.

export const productTypeSchema = z.enum(['onhand', 'preorder']);
export type ProductType = z.infer<typeof productTypeSchema>;

export const availabilitySchema = z.enum(['in_stock', 'low_stock', 'sold_out']);
export type Availability = z.infer<typeof availabilitySchema>;

/**
 * Whether the product can be ordered right now:
 * `scheduled` = opens_at is still in the future, `closed` = pre-order cut-off passed or batch closed,
 * `sold_out` = every version is sold out, `open` = orderable.
 */
export const productStateSchema = z.enum(['open', 'scheduled', 'closed', 'sold_out']);
export type ProductState = z.infer<typeof productStateSchema>;

export const categorySchema = z.object({ id: z.string(), name: z.string(), slug: z.string() });
export type Category = z.infer<typeof categorySchema>;

export const artistSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  imageUrl: z.string().nullable(),
});
export type Artist = z.infer<typeof artistSchema>;

export const pobProgressSchema = z.object({
  claimed: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});
export type PobProgress = z.infer<typeof pobProgressSchema>;

/** One product tile (home, catalog, search). */
export const productCardSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  type: productTypeSchema,
  state: productStateSchema,
  artist: z.object({ name: z.string(), slug: z.string() }).nullable(),
  category: z.object({ name: z.string(), slug: z.string() }).nullable(),
  /** Lowest active version price. */
  priceCentavos: centavosSchema,
  /** True when versions have different prices, so the card can say "from ₱…". */
  hasPriceRange: z.boolean(),
  imageUrl: z.string().nullable(),
  imageAlt: z.string().nullable(),
  isLimited: z.boolean(),
  countsTowardCharts: z.boolean(),
  pob: pobProgressSchema.nullable(),
  /** Pre-order batch cut-off (ISO), pre-orders only. */
  cutoffAt: z.string().nullable(),
  opensAt: z.string().nullable(),
});
export type ProductCard = z.infer<typeof productCardSchema>;

export const catalogSortSchema = z.enum(['newest', 'cutoff', 'best', 'price_asc', 'price_desc']);
export type CatalogSort = z.infer<typeof catalogSortSchema>;

export const CATALOG_PAGE_SIZE = 12;

const slugParam = z
  .string()
  .trim()
  .regex(/^[a-z0-9-]{1,80}$/);

/** Query string for GET /products (also used by the search page, with `q`). */
export const catalogQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  type: productTypeSchema.optional(),
  category: slugParam.optional(),
  artist: slugParam.optional(),
  sort: catalogSortSchema.optional(),
  in_stock: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  min_price: z.coerce.number().int().nonnegative().max(100_000_000).optional(),
  max_price: z.coerce.number().int().nonnegative().max(100_000_000).optional(),
  page: z.coerce.number().int().min(1).max(500).default(1),
});
export type CatalogQuery = z.infer<typeof catalogQuerySchema>;

export const catalogResponseSchema = z.object({
  items: z.array(productCardSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  totalPages: z.number().int(),
});
export type CatalogResponse = z.infer<typeof catalogResponseSchema>;

export const categoriesResponseSchema = z.object({ categories: z.array(categorySchema) });
export const artistsResponseSchema = z.object({ artists: z.array(artistSchema) });

export const bannerSchema = z.object({
  id: z.string(),
  imageUrl: z.string(),
  linkUrl: z.string().nullable(),
  alt: z.string().nullable(),
});
export type Banner = z.infer<typeof bannerSchema>;

export const homeResponseSchema = z.object({
  banners: z.array(bannerSchema),
  /** Open pre-orders by cut-off, soonest first. */
  closingSoon: z.array(productCardSchema),
  artists: z.array(artistSchema),
  bestSellers: z.array(productCardSchema),
});
export type HomeResponse = z.infer<typeof homeResponseSchema>;

export const suggestQuerySchema = z.object({ q: z.string().trim().min(1).max(100) });

export const suggestResponseSchema = z.object({
  artists: z.array(z.object({ name: z.string(), slug: z.string() })),
  products: z.array(
    z.object({
      name: z.string(),
      slug: z.string(),
      artistName: z.string().nullable(),
      priceCentavos: centavosSchema,
      imageUrl: z.string().nullable(),
    }),
  ),
});
export type SuggestResponse = z.infer<typeof suggestResponseSchema>;

export const productVariantSchema = z.object({
  id: z.string(),
  name: z.string(),
  priceCentavos: centavosSchema,
  availability: availabilitySchema,
});
export type ProductVariant = z.infer<typeof productVariantSchema>;

export const productDetailSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  type: productTypeSchema,
  state: productStateSchema,
  description: z.string().nullable(),
  inclusions: z.string().nullable(),
  shippingNotes: z.string().nullable(),
  tags: z.array(z.string()),
  isLimited: z.boolean(),
  countsTowardCharts: z.boolean(),
  releaseDate: z.string().nullable(),
  /** "Limit N per customer" counts all the customer's non-cancelled orders; enforced at checkout. */
  perCustomerLimit: z.number().int().positive().nullable(),
  opensAt: z.string().nullable(),
  artist: z.object({ name: z.string(), slug: z.string() }).nullable(),
  category: z.object({ name: z.string(), slug: z.string() }).nullable(),
  batch: z
    .object({ name: z.string(), cutoffAt: z.string(), etaText: z.string().nullable() })
    .nullable(),
  pob: z
    .object({ description: z.string(), claimed: z.number().int(), total: z.number().int() })
    .nullable(),
  images: z.array(z.object({ id: z.string(), url: z.string(), alt: z.string().nullable() })),
  variants: z.array(productVariantSchema),
});
export type ProductDetail = z.infer<typeof productDetailSchema>;
