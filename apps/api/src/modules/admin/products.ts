import { randomBytes, randomUUID } from 'node:crypto';
import { Router, type Request } from 'express';
import { z } from 'zod';
import {
  ADMIN_PRODUCTS_PAGE_SIZE,
  adminProductListQuerySchema,
  adminProductListSchema,
  adminProductOptionsSchema,
  adminProductSchema,
  attachImageInputSchema,
  availabilitySchema,
  createProductInputSchema,
  createVariantInputSchema,
  mediaUploadInputSchema,
  mediaUploadSchema,
  setPobInputSchema,
  setStockInputSchema,
  updateProductInputSchema,
  updateVariantInputSchema,
  type AdminProduct,
} from '@wonwoo/shared';
import { serviceClient } from '../../db/serviceClient.js';
import { userClient } from '../../db/userClient.js';
import { throwIfDbError } from '../../lib/dbErrors.js';
import { createMediaUpload, removeStoredPicture, storeUploadedPicture } from '../../lib/media.js';
import { parseRequest } from '../../lib/parseRequest.js';
import { getAuth } from '../../middleware/auth.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { limits, rateLimit } from '../../middleware/rateLimit.js';
import { mediaUrl, toOne } from '../catalog/mappers.js';
import { conflictIf23505, likeFilter, uuidParam } from './util.js';

// Products, versions, stock, POB and pictures (feature-spec §21, §22; architecture §9 Staff; phase 9).
//
// Reads run as the caller (staff see drafts and hidden products through RLS). Stock goes through
// `set_stock`; everything else is a plain service-client write that sets `updated_by`, so the audit
// trigger credits the staff member. Products are never deleted: "archive" sets status to hidden.
export const adminProductsRouter = Router();

const productNotFound = () => new HttpError(404, 'not_found', 'Product not found');
const variantNotFound = () => new HttpError(404, 'not_found', 'Version not found');
const imageNotFound = () => new HttpError(404, 'not_found', 'Picture not found');

const slugify = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'product';

// --- options for the form ----------------------------------------------------------------------

adminProductsRouter.get('/admin/product-options', async (req, res) => {
  const db = userClient(req);
  const [artists, categories, batches] = await Promise.all([
    db.from('artists').select('id, name, is_active').order('name'),
    db.from('categories').select('id, name, is_active').order('sort'),
    db.from('preorder_batches').select('id, name, status').order('cutoff_at', { ascending: false }),
  ]);
  throwIfDbError(artists.error ?? categories.error ?? batches.error);
  res.json(
    adminProductOptionsSchema.parse({
      artists: (artists.data ?? []).map((a) => ({ id: a.id, name: a.name, isActive: a.is_active })),
      categories: (categories.data ?? []).map((c) => ({
        id: c.id,
        name: c.name,
        isActive: c.is_active,
      })),
      batches: batches.data ?? [],
    }),
  );
});

// --- list --------------------------------------------------------------------------------------

const listRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  type: z.enum(['onhand', 'preorder']),
  status: z.enum(['draft', 'published', 'hidden']),
  publish_at: z.string().nullable(),
  updated_at: z.string(),
  artist: toOne(z.object({ name: z.string() })),
  category: toOne(z.object({ name: z.string() })),
  batch: toOne(z.object({ name: z.string() })),
  variants: z.array(z.object({ price_centavos: z.number().int(), is_active: z.boolean() })),
  images: z.array(z.object({ path: z.string(), sort: z.number().int() })),
});

adminProductsRouter.get('/admin/products', async (req, res) => {
  const query = parseRequest(adminProductListQuerySchema, req.query);
  const from = (query.page - 1) * ADMIN_PRODUCTS_PAGE_SIZE;
  let builder = userClient(req)
    .from('products')
    .select(
      'id, name, slug, type, status, publish_at, updated_at, artist:artists(name), ' +
        'category:categories(name), batch:preorder_batches(name), ' +
        'variants:product_variants(price_centavos, is_active), images:product_images(path, sort)',
      { count: 'exact' },
    )
    .order('updated_at', { ascending: false })
    .order('id', { ascending: true })
    .range(from, from + ADMIN_PRODUCTS_PAGE_SIZE - 1);
  if (query.status !== 'all') builder = builder.eq('status', query.status);
  const filter = query.q ? likeFilter(query.q, ['name', 'slug']) : null;
  if (filter) builder = builder.or(filter);

  const { data, error, count } = await builder;
  if (error && error.code !== 'PGRST103') throw error;
  const rows = error ? [] : z.array(listRowSchema).parse(data);
  res.json(
    adminProductListSchema.parse({
      rows: rows.map((r) => {
        const active = r.variants.filter((v) => v.is_active);
        const first = [...r.images].sort((a, b) => a.sort - b.sort)[0];
        return {
          id: r.id,
          name: r.name,
          slug: r.slug,
          type: r.type,
          status: r.status,
          artistName: r.artist?.name ?? null,
          categoryName: r.category?.name ?? null,
          batchName: r.batch?.name ?? null,
          variantCount: r.variants.length,
          fromPriceCentavos: active.length
            ? Math.min(...active.map((v) => v.price_centavos))
            : null,
          imageUrl: mediaUrl(first?.path ?? null),
          publishAt: r.publish_at,
          updatedAt: r.updated_at,
        };
      }),
      page: query.page,
      pageSize: ADMIN_PRODUCTS_PAGE_SIZE,
      total: count ?? 0,
    }),
  );
});

// --- detail ------------------------------------------------------------------------------------

const stockSchema = z.object({
  stock_total: z.number().int().nullable(),
  stock_reserved: z.number().int(),
  low_stock_threshold: z.number().int(),
});
const detailRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  inclusions: z.string().nullable(),
  shipping_notes: z.string().nullable(),
  type: z.enum(['onhand', 'preorder']),
  status: z.enum(['draft', 'published', 'hidden']),
  artist_id: z.string().nullable(),
  category_id: z.string().nullable(),
  batch_id: z.string().nullable(),
  per_customer_limit: z.number().int().nullable(),
  publish_at: z.string().nullable(),
  opens_at: z.string().nullable(),
  tags: z.array(z.string()),
  is_limited: z.boolean(),
  counts_toward_charts: z.boolean(),
  release_date: z.string().nullable(),
  variants: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      sku: z.string(),
      price_centavos: z.number().int(),
      sort: z.number().int(),
      is_active: z.boolean(),
      availability: availabilitySchema,
      stock: toOne(stockSchema),
    }),
  ),
  pob: toOne(
    z.object({
      description: z.string(),
      total_slots: z.number().int(),
      claimed_slots: z.number().int(),
      is_active: z.boolean(),
    }),
  ),
  images: z.array(
    z.object({
      id: z.string(),
      path: z.string(),
      alt: z.string().nullable(),
      sort: z.number().int(),
    }),
  ),
});

async function loadProduct(req: Request, productId: string): Promise<AdminProduct | null> {
  const db = userClient(req);
  const { data, error } = await db
    .from('products')
    .select(
      'id, name, slug, description, inclusions, shipping_notes, type, status, artist_id, category_id, ' +
        'batch_id, per_customer_limit, publish_at, opens_at, tags, is_limited, counts_toward_charts, ' +
        'release_date, variants:product_variants(id, name, sku, price_centavos, sort, is_active, ' +
        'availability, stock:variant_stock(stock_total, stock_reserved, low_stock_threshold)), ' +
        'pob:pob_offers(description, total_slots, claimed_slots, is_active), ' +
        'images:product_images(id, path, alt, sort)',
    )
    .eq('id', productId)
    .maybeSingle();
  throwIfDbError(error);
  if (!data) return null;
  const p = detailRowSchema.parse(data);

  const { count, error: countError } = await db
    .from('order_items')
    .select('id', { count: 'exact', head: true })
    .eq('product_id', productId);
  throwIfDbError(countError);

  return adminProductSchema.parse({
    id: p.id,
    name: p.name,
    slug: p.slug,
    description: p.description,
    inclusions: p.inclusions,
    shippingNotes: p.shipping_notes,
    type: p.type,
    status: p.status,
    artistId: p.artist_id,
    categoryId: p.category_id,
    batchId: p.batch_id,
    perCustomerLimit: p.per_customer_limit,
    publishAt: p.publish_at,
    opensAt: p.opens_at,
    tags: p.tags,
    isLimited: p.is_limited,
    countsTowardCharts: p.counts_toward_charts,
    releaseDate: p.release_date,
    hasOrders: (count ?? 0) > 0,
    variants: [...p.variants]
      .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
      .map((v) => ({
        id: v.id,
        name: v.name,
        sku: v.sku,
        priceCentavos: v.price_centavos,
        sort: v.sort,
        isActive: v.is_active,
        availability: v.availability,
        stockTotal: v.stock?.stock_total ?? null,
        stockReserved: v.stock?.stock_reserved ?? 0,
        lowStockThreshold: v.stock?.low_stock_threshold ?? 5,
      })),
    pob: p.pob
      ? {
          description: p.pob.description,
          totalSlots: p.pob.total_slots,
          claimedSlots: p.pob.claimed_slots,
          isActive: p.pob.is_active,
        }
      : null,
    images: [...p.images]
      .sort((a, b) => a.sort - b.sort)
      .map((i) => ({ id: i.id, url: mediaUrl(i.path) ?? '', alt: i.alt, sort: i.sort })),
  });
}

async function productOr404(req: Request, productId: string): Promise<AdminProduct> {
  const product = await loadProduct(req, productId);
  if (!product) throw productNotFound();
  return product;
}

adminProductsRouter.get('/admin/products/:id', async (req, res) => {
  res.json(await productOr404(req, uuidParam(req, productNotFound)));
});

// --- create and update -------------------------------------------------------------------------

/** Request keys to table columns; `undefined` (not sent) is left out so a PATCH changes only what was sent. */
function productColumns(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) if (v !== undefined) out[k] = v;
  return out;
}

adminProductsRouter.post('/admin/products', async (req, res) => {
  const input = parseRequest(createProductInputSchema, req.body);
  const db = serviceClient();
  const base = slugify(input.name);
  let created: { id: string } | null = null;
  // Slugs are unique: a clash gets a short random suffix (a few tries, then give up).
  for (let attempt = 0; attempt < 5 && !created; attempt += 1) {
    const slug = attempt === 0 ? base : `${base}-${randomBytes(2).toString('hex')}`;
    const { data, error } = await db
      .from('products')
      .insert({
        ...productColumns(input),
        tags: input.tags ?? [],
        is_limited: input.is_limited ?? false,
        counts_toward_charts: input.counts_toward_charts ?? false,
        slug,
        updated_by: getAuth(req).userId,
      })
      .select('id')
      .single();
    if (error?.code === '23505') continue;
    if (error?.code === '23503')
      throw new HttpError(400, 'invalid_reference', 'The artist, category or batch does not exist');
    throwIfDbError(error);
    created = data as { id: string };
  }
  if (!created)
    throw new HttpError(409, 'slug_taken', 'Could not make a unique link for this name');
  res.status(201).json(await productOr404(req, created.id));
});

adminProductsRouter.patch('/admin/products/:id', async (req, res) => {
  const productId = uuidParam(req, productNotFound);
  const input = parseRequest(updateProductInputSchema, req.body);
  const current = await productOr404(req, productId);

  // The pre-order rule (a batch is required) and the type lock once orders exist.
  const nextType = input.type ?? current.type;
  const nextBatch = input.batch_id === undefined ? current.batchId : input.batch_id;
  if (nextType === 'preorder' && !nextBatch)
    throw new HttpError(400, 'validation_error', 'A pre-order needs a batch', [
      { path: 'batch_id', message: 'A pre-order needs a batch' },
    ]);
  if (input.type && input.type !== current.type && current.hasOrders)
    throw new HttpError(
      409,
      'type_locked',
      'Orders already exist for this product; its type cannot change',
    );

  const { error } = await serviceClient()
    .from('products')
    .update({ ...productColumns(input), updated_by: getAuth(req).userId })
    .eq('id', productId);
  if (error?.code === '23503')
    throw new HttpError(400, 'invalid_reference', 'The artist, category or batch does not exist');
  throwIfDbError(error);
  res.json(await productOr404(req, productId));
});

// --- versions and stock ------------------------------------------------------------------------

adminProductsRouter.post('/admin/products/:id/variants', async (req, res) => {
  const productId = uuidParam(req, productNotFound);
  const input = parseRequest(createVariantInputSchema, req.body);
  const product = await productOr404(req, productId);
  const staffId = getAuth(req).userId;
  const db = serviceClient();

  const { data, error } = await db
    .from('product_variants')
    .insert({
      product_id: productId,
      name: input.name,
      sku: input.sku,
      price_centavos: input.price_centavos,
      sort: input.sort ?? product.variants.length,
      updated_by: staffId,
    })
    .select('id')
    .single();
  conflictIf23505(error, 'sku_taken', 'That SKU is already used by another version');
  throwIfDbError(error);

  // A new version starts at stock 0 (sold out) from the trigger. A pre-order is uncapped until
  // staff say otherwise (spec-review: stock may be empty on a pre-order version).
  const variantId = (data as { id: string }).id;
  const startStock =
    input.stock_total !== undefined ? input.stock_total : product.type === 'preorder' ? null : 0;
  if (startStock !== 0) {
    const { error: stockError } = await db.rpc('set_stock', {
      p_staff_id: staffId,
      p_variant_id: variantId,
      p_stock_total: startStock,
      p_low_stock_threshold: null,
    });
    throwIfDbError(stockError);
  }
  res.status(201).json(await productOr404(req, productId));
});

adminProductsRouter.patch('/admin/variants/:id', async (req, res) => {
  const variantId = uuidParam(req, variantNotFound);
  const input = parseRequest(updateVariantInputSchema, req.body);
  const { data: existing, error: lookupError } = await userClient(req)
    .from('product_variants')
    .select('product_id')
    .eq('id', variantId)
    .maybeSingle();
  throwIfDbError(lookupError);
  if (!existing) throw variantNotFound();

  const { error } = await serviceClient()
    .from('product_variants')
    .update({ ...productColumns(input), updated_by: getAuth(req).userId })
    .eq('id', variantId);
  conflictIf23505(error, 'sku_taken', 'That SKU is already used by another version');
  throwIfDbError(error);
  res.json(await productOr404(req, existing.product_id as string));
});

adminProductsRouter.put('/admin/variants/:id/stock', async (req, res) => {
  const variantId = uuidParam(req, variantNotFound);
  const input = parseRequest(setStockInputSchema, req.body);
  const { data: existing, error: lookupError } = await userClient(req)
    .from('product_variants')
    .select('product_id')
    .eq('id', variantId)
    .maybeSingle();
  throwIfDbError(lookupError);
  if (!existing) throw variantNotFound();

  // set_stock locks the stock row and refuses a total below what orders already hold.
  const { error } = await serviceClient().rpc('set_stock', {
    p_staff_id: getAuth(req).userId,
    p_variant_id: variantId,
    p_stock_total: input.stock_total,
    p_low_stock_threshold: input.low_stock_threshold ?? null,
  });
  throwIfDbError(error);
  res.json(await productOr404(req, existing.product_id as string));
});

// --- POB ---------------------------------------------------------------------------------------

adminProductsRouter.put('/admin/products/:id/pob', async (req, res) => {
  const productId = uuidParam(req, productNotFound);
  const input = parseRequest(setPobInputSchema, req.body);
  const product = await productOr404(req, productId);
  const staffId = getAuth(req).userId;
  const db = serviceClient();

  if (product.pob && input.total_slots < product.pob.claimedSlots)
    throw new HttpError(
      409,
      'slots_below_claimed',
      `${product.pob.claimedSlots} slots are already claimed; the total cannot go below that`,
      { claimed_slots: product.pob.claimedSlots },
    );
  const { error } = product.pob
    ? await db
        .from('pob_offers')
        .update({
          description: input.description,
          total_slots: input.total_slots,
          is_active: input.is_active,
          updated_by: staffId,
        })
        .eq('product_id', productId)
    : await db.from('pob_offers').insert({
        product_id: productId,
        description: input.description,
        total_slots: input.total_slots,
        is_active: input.is_active,
        updated_by: staffId,
      });
  // pob_offers_claimed_range: a parallel claim between the check above and the update.
  if (error?.code === '23514')
    throw new HttpError(
      409,
      'slots_below_claimed',
      'Some slots are already claimed; the total cannot go below that',
    );
  throwIfDbError(error);
  res.json(await productOr404(req, productId));
});

// --- pictures ----------------------------------------------------------------------------------

adminProductsRouter.post(
  '/admin/products/:id/image-uploads',
  rateLimit(limits.mediaUpload),
  async (req, res) => {
    const productId = uuidParam(req, productNotFound);
    parseRequest(mediaUploadInputSchema, req.body);
    await productOr404(req, productId);
    res.status(201).json(mediaUploadSchema.parse(await createMediaUpload(getAuth(req).userId)));
  },
);

adminProductsRouter.post('/admin/products/:id/images', async (req, res) => {
  const productId = uuidParam(req, productNotFound);
  const input = parseRequest(attachImageInputSchema, req.body);
  const product = await productOr404(req, productId);
  const staffId = getAuth(req).userId;

  const imageId = randomUUID();
  const path = await storeUploadedPicture(
    staffId,
    input.upload_id,
    `products/${productId}/${imageId}`,
  );
  const { error } = await serviceClient()
    .from('product_images')
    .insert({
      id: imageId,
      product_id: productId,
      path,
      alt: input.alt ?? product.name,
      sort: product.images.length,
      updated_by: staffId,
    });
  if (error) {
    await removeStoredPicture(path); // no row, so no orphaned files
    throwIfDbError(error);
  }
  res.status(201).json(await productOr404(req, productId));
});

// Product pictures are the one thing staff may really delete (there is nothing to keep): the row and
// its three files go; the audit trigger records the delete.
adminProductsRouter.delete('/admin/images/:id', async (req, res) => {
  const imageId = uuidParam(req, imageNotFound);
  const { data, error: lookupError } = await userClient(req)
    .from('product_images')
    .select('id, product_id, path')
    .eq('id', imageId)
    .maybeSingle();
  throwIfDbError(lookupError);
  if (!data) throw imageNotFound();
  const db = serviceClient();
  // Credit the delete to the staff member (the audit trigger reads updated_by from the old row).
  await db
    .from('product_images')
    .update({ updated_by: getAuth(req).userId })
    .eq('id', imageId);
  const { error } = await db.from('product_images').delete().eq('id', imageId);
  throwIfDbError(error);
  await removeStoredPicture(data.path as string);
  res.json(await productOr404(req, data.product_id as string));
});
