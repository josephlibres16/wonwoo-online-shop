import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  CATALOG_PAGE_SIZE,
  artistsResponseSchema,
  catalogQuerySchema,
  catalogResponseSchema,
  categoriesResponseSchema,
  homeResponseSchema,
  productDetailSchema,
  suggestQuerySchema,
  suggestResponseSchema,
  type CatalogSort,
} from '@wonwoo/shared';
import { userClient } from '../../db/userClient.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { parseRequest } from '../../lib/parseRequest.js';
import { CARD_COLUMNS, mediaUrl, productState, toCard, toTsQuery } from './mappers.js';

export const catalogRouter = Router();

// Catalog data is the same for everyone (we always filter to published products, even for staff),
// so anonymous requests can be cached at the CDN (architecture §9). Requests with a login are not.
const publicCache: RequestHandler = (req, res, next) => {
  res.setHeader('Vary', 'Authorization');
  res.setHeader(
    'Cache-Control',
    req.headers.authorization ? 'private, no-store' : 'public, s-maxage=30, stale-while-revalidate=300',
  );
  next();
};
catalogRouter.use(publicCache);

/** "Published and its publish time has passed": the same rule as the RLS policy, applied again so
 * a staff member browsing the shop sees what customers see. */
const visible = () => `publish_at.is.null,publish_at.lte.${new Date().toISOString()}`;

function artistImage(path: string | null) {
  return mediaUrl(path);
}

catalogRouter.get('/categories', async (req, res) => {
  const { data, error } = await userClient(req)
    .from('categories')
    .select('id, name, slug')
    .eq('is_active', true)
    .order('sort');
  if (error) throw error;
  res.json(categoriesResponseSchema.parse({ categories: data }));
});

async function loadArtists(req: Request) {
  const { data, error } = await userClient(req)
    .from('artists')
    .select('id, name, slug, image_path')
    .eq('is_active', true)
    .order('sort');
  if (error) throw error;
  return (data ?? []).map((a) => ({
    id: a.id as string,
    name: a.name as string,
    slug: a.slug as string,
    imageUrl: artistImage(a.image_path as string | null),
  }));
}

catalogRouter.get('/artists', async (req, res) => {
  res.json(artistsResponseSchema.parse({ artists: await loadArtists(req) }));
});

catalogRouter.get('/home', async (req, res) => {
  const db = userClient(req);
  const now = new Date().toISOString();

  const [artists, closing, best, banners] = await Promise.all([
    loadArtists(req),
    db
      .from('catalog_products')
      .select(CARD_COLUMNS)
      .eq('status', 'published')
      .or(visible())
      .eq('type', 'preorder')
      .eq('batch_status', 'open')
      .gt('cutoff_at', now)
      .or(`opens_at.is.null,opens_at.lte.${now}`)
      .order('cutoff_at', { ascending: true })
      .limit(6),
    db
      .from('catalog_products')
      .select(CARD_COLUMNS)
      .eq('status', 'published')
      .or(visible())
      .order('units_sold', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(6),
    db.from('banners').select('id, image_path, link_url, alt').eq('is_active', true).order('sort'),
  ]);
  for (const r of [closing, best, banners]) if (r.error) throw r.error;

  res.json(
    homeResponseSchema.parse({
      banners: (banners.data ?? []).map((b) => ({
        id: b.id,
        imageUrl: mediaUrl(b.image_path as string),
        linkUrl: b.link_url,
        alt: b.alt,
      })),
      closingSoon: (closing.data ?? []).map(toCard),
      artists,
      bestSellers: (best.data ?? []).map(toCard),
    }),
  );
});

const sortColumns: Record<CatalogSort, { column: string; ascending: boolean; nullsFirst?: boolean }> = {
  newest: { column: 'created_at', ascending: false },
  cutoff: { column: 'cutoff_at', ascending: true, nullsFirst: false },
  best: { column: 'units_sold', ascending: false },
  price_asc: { column: 'min_price_centavos', ascending: true },
  price_desc: { column: 'min_price_centavos', ascending: false },
};

catalogRouter.get('/products', async (req, res) => {
  const query = parseRequest(catalogQuerySchema, req.query);
  const { column, ascending, nullsFirst } = sortColumns[query.sort ?? 'newest'];

  let q = userClient(req)
    .from('catalog_products')
    .select(CARD_COLUMNS, { count: 'exact' })
    .eq('status', 'published')
    .or(visible());

  if (query.type) q = q.eq('type', query.type);
  if (query.category) q = q.eq('category_slug', query.category);
  if (query.artist) q = q.eq('artist_slug', query.artist);
  if (query.in_stock) q = q.eq('in_stock', true);
  if (query.min_price !== undefined) q = q.gte('min_price_centavos', query.min_price);
  if (query.max_price !== undefined) q = q.lte('min_price_centavos', query.max_price);
  if (query.q) {
    const tsquery = toTsQuery(query.q);
    // Nothing searchable in the text (only punctuation): no results rather than everything.
    if (!tsquery) {
      res.json(catalogResponseSchema.parse({ items: [], page: 1, pageSize: CATALOG_PAGE_SIZE, total: 0, totalPages: 0 }));
      return;
    }
    q = q.textSearch('search', tsquery, { config: 'simple' });
  }

  const from = (query.page - 1) * CATALOG_PAGE_SIZE;
  const { data, count, error } = await q
    .order(column, { ascending, ...(nullsFirst === undefined ? {} : { nullsFirst }) })
    .order('created_at', { ascending: false })
    .order('id')
    .range(from, from + CATALOG_PAGE_SIZE - 1);
  if (error) throw error;

  const total = count ?? 0;
  res.json(
    catalogResponseSchema.parse({
      items: (data ?? []).map(toCard),
      page: query.page,
      pageSize: CATALOG_PAGE_SIZE,
      total,
      totalPages: Math.ceil(total / CATALOG_PAGE_SIZE),
    }),
  );
});

catalogRouter.get('/search/suggest', async (req, res) => {
  const { q } = parseRequest(suggestQuerySchema, req.query);
  const tsquery = toTsQuery(q);
  if (!tsquery) {
    res.json(suggestResponseSchema.parse({ artists: [], products: [] }));
    return;
  }
  const words = q.match(/[\p{L}\p{N}]+/gu) ?? [];
  const db = userClient(req);
  const [artists, products] = await Promise.all([
    // Every word must appear in the artist's name; the words are letters and digits only.
    words
      .slice(0, 4)
      .reduce(
        (qb, w) => qb.ilike('name', `%${w}%`),
        db.from('artists').select('name, slug').eq('is_active', true),
      )
      .order('sort')
      .limit(4),
    db
      .from('catalog_products')
      .select('name, slug, artist_name, min_price_centavos, image_path')
      .eq('status', 'published')
      .or(visible())
      .textSearch('search', tsquery, { config: 'simple' })
      .order('units_sold', { ascending: false })
      .limit(6),
  ]);
  if (artists.error) throw artists.error;
  if (products.error) throw products.error;

  res.json(
    suggestResponseSchema.parse({
      artists: artists.data,
      products: (products.data ?? []).map((p) => ({
        name: p.name,
        slug: p.slug,
        artistName: p.artist_name,
        priceCentavos: p.min_price_centavos ?? 0,
        imageUrl: mediaUrl(p.image_path as string | null),
      })),
    }),
  );
});

const slugSchema = z.string().regex(/^[a-z0-9-]{1,120}$/);

const DETAIL_SELECT =
  'id, slug, name, description, inclusions, shipping_notes, type, per_customer_limit, opens_at, tags, ' +
  'is_limited, counts_toward_charts, release_date, ' +
  'artist:artists(name, slug), category:categories(name, slug), ' +
  'batch:preorder_batches(name, cutoff_at, eta_text, status), ' +
  'images:product_images(id, path, alt, sort), ' +
  'variants:product_variants(id, name, price_centavos, availability, is_active, sort), ' +
  'pob:pob_offers(description, total_slots, claimed_slots, is_active)';

type Embedded<T> = T | T[] | null;
const one = <T>(v: Embedded<T>): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

catalogRouter.get('/products/:slug', async (req, res) => {
  const slug = slugSchema.safeParse(req.params.slug);
  if (!slug.success) throw new HttpError(404, 'not_found', 'Product not found');

  const { data, error } = await userClient(req)
    .from('products')
    .select(DETAIL_SELECT)
    .eq('slug', slug.data)
    .eq('status', 'published')
    .or(visible())
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, 'not_found', 'Product not found');

  // supabase-js is untyped here, so the row is checked by the response schema below.
  const p = data as unknown as Record<string, any>;
  const batch = one<Record<string, any>>(p.batch);
  const pob = one<Record<string, any>>(p.pob);
  const variants = ((p.variants ?? []) as Record<string, any>[])
    .filter((v) => v.is_active)
    .sort((a, b) => a.sort - b.sort);
  const images = ((p.images ?? []) as Record<string, any>[]).sort((a, b) => a.sort - b.sort);

  res.json(
    productDetailSchema.parse({
      id: p.id,
      slug: p.slug,
      name: p.name,
      type: p.type,
      state: productState({
        type: p.type,
        opensAt: p.opens_at,
        cutoffAt: batch?.cutoff_at ?? null,
        batchStatus: batch?.status ?? null,
        inStock: variants.some((v) => v.availability !== 'sold_out'),
        hasVariants: variants.length > 0,
      }),
      description: p.description,
      inclusions: p.inclusions,
      shippingNotes: p.shipping_notes,
      tags: p.tags ?? [],
      isLimited: p.is_limited,
      countsTowardCharts: p.counts_toward_charts,
      releaseDate: p.release_date,
      perCustomerLimit: p.per_customer_limit,
      opensAt: p.opens_at,
      artist: one(p.artist),
      category: one(p.category),
      batch:
        p.type === 'preorder' && batch
          ? { name: batch.name, cutoffAt: batch.cutoff_at, etaText: batch.eta_text }
          : null,
      pob: pob?.is_active
        ? { description: pob.description, claimed: pob.claimed_slots, total: pob.total_slots }
        : null,
      images: images.map((i) => ({ id: i.id, url: mediaUrl(i.path), alt: i.alt })),
      variants: variants.map((v) => ({
        id: v.id,
        name: v.name,
        priceCentavos: v.price_centavos,
        availability: v.availability,
      })),
    }),
  );
});
