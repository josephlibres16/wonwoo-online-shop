import { randomBytes, randomUUID } from 'node:crypto';
import { Router, type Request } from 'express';
import { z } from 'zod';
import {
  adminArtistsSchema,
  adminBatchSchema,
  adminBatchesSchema,
  adminCategoriesSchema,
  adminCategorySchema,
  createArtistInputSchema,
  createBatchInputSchema,
  createCategoryInputSchema,
  markBatchArrivedResultSchema,
  mediaUploadInputSchema,
  mediaUploadSchema,
  updateArtistInputSchema,
  updateBatchInputSchema,
  updateCategoryInputSchema,
  type AdminArtist,
  type AdminBatch,
  type AdminCategory,
} from '@wonwoo/shared';
import { serviceClient } from '../../db/serviceClient.js';
import { userClient } from '../../db/userClient.js';
import { throwIfDbError } from '../../lib/dbErrors.js';
import { createMediaUpload, removeStoredPicture, storeUploadedPicture } from '../../lib/media.js';
import { parseRequest } from '../../lib/parseRequest.js';
import { getAuth } from '../../middleware/auth.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { limits, rateLimit } from '../../middleware/rateLimit.js';
import { mediaUrl } from '../catalog/mappers.js';
import { uuidParam } from './util.js';

// Pre-order batches, artists and categories (feature-spec §22, §26; phase 9). Reads run as the
// caller; plain edits are service-client writes that set `updated_by` (audited by trigger); nothing
// is deleted: artists and categories are deactivated, and a batch's arrival is `mark_batch_arrived`.
export const adminCatalogRouter = Router();

const batchNotFound = () => new HttpError(404, 'not_found', 'Batch not found');
const artistNotFound = () => new HttpError(404, 'not_found', 'Artist not found');
const categoryNotFound = () => new HttpError(404, 'not_found', 'Category not found');

const slugify = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'item';

/** Only the keys that were sent: a PATCH changes nothing else. */
function sent(input: Record<string, unknown>, drop: string[] = []): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) if (v !== undefined && !drop.includes(k)) out[k] = v;
  return out;
}

/** Inserts a row with a slug from its name, adding a short suffix when the slug is taken. */
async function insertWithSlug(
  table: 'artists' | 'categories',
  fields: Record<string, unknown>,
  name: string,
  requestedSlug: string | undefined,
): Promise<string> {
  const base = requestedSlug ?? slugify(name);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const slug = attempt === 0 ? base : `${base}-${randomBytes(2).toString('hex')}`;
    const { data, error } = await serviceClient()
      .from(table)
      .insert({ ...fields, name, slug })
      .select('id')
      .single();
    if (error?.code === '23505') {
      if (requestedSlug) throw new HttpError(409, 'slug_taken', 'That link name is already used');
      continue;
    }
    throwIfDbError(error);
    return (data as { id: string }).id;
  }
  throw new HttpError(409, 'slug_taken', 'Could not make a unique link for this name');
}

// --- batches -----------------------------------------------------------------------------------

const batchRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  cutoff_at: z.string(),
  eta_text: z.string().nullable(),
  status: z.enum(['open', 'closed', 'ordered', 'arrived']),
  arrived_at: z.string().nullable(),
});

async function loadBatches(req: Request, onlyId?: string): Promise<AdminBatch[]> {
  const db = userClient(req);
  let batchQuery = db
    .from('preorder_batches')
    .select('id, name, cutoff_at, eta_text, status, arrived_at')
    .order('cutoff_at', { ascending: false });
  if (onlyId) batchQuery = batchQuery.eq('id', onlyId);
  const [batchRes, productsRes, ordersRes] = await Promise.all([
    batchQuery,
    db.from('products').select('batch_id').not('batch_id', 'is', null),
    db.from('orders').select('batch_id').eq('status', 'processing').not('batch_id', 'is', null),
  ]);
  throwIfDbError(batchRes.error ?? productsRes.error ?? ordersRes.error);
  const tally = (rows: { batch_id: string | null }[] | null) => {
    const counts = new Map<string, number>();
    for (const r of rows ?? [])
      if (r.batch_id) counts.set(r.batch_id, (counts.get(r.batch_id) ?? 0) + 1);
    return counts;
  };
  const products = tally(productsRes.data);
  const processing = tally(ordersRes.data);
  return z
    .array(batchRowSchema)
    .parse(batchRes.data)
    .map((b) =>
      adminBatchSchema.parse({
        id: b.id,
        name: b.name,
        cutoffAt: b.cutoff_at,
        etaText: b.eta_text,
        status: b.status,
        arrivedAt: b.arrived_at,
        productCount: products.get(b.id) ?? 0,
        processingOrders: processing.get(b.id) ?? 0,
      }),
    );
}

adminCatalogRouter.get('/admin/batches', async (req, res) => {
  res.json(adminBatchesSchema.parse({ batches: await loadBatches(req) }));
});

adminCatalogRouter.post('/admin/batches', async (req, res) => {
  const input = parseRequest(createBatchInputSchema, req.body);
  const { data, error } = await serviceClient()
    .from('preorder_batches')
    .insert({
      name: input.name,
      cutoff_at: input.cutoff_at,
      eta_text: input.eta_text,
      status: input.status ?? 'open',
      updated_by: getAuth(req).userId,
    })
    .select('id')
    .single();
  throwIfDbError(error);
  const [batch] = await loadBatches(req, (data as { id: string }).id);
  res.status(201).json(batch);
});

adminCatalogRouter.patch('/admin/batches/:id', async (req, res) => {
  const batchId = uuidParam(req, batchNotFound);
  const input = parseRequest(updateBatchInputSchema, req.body);
  const [current] = await loadBatches(req, batchId);
  if (!current) throw batchNotFound();
  if (current.status === 'arrived' && input.status !== undefined)
    throw new HttpError(409, 'batch_arrived', 'This batch has already arrived');

  const { error } = await serviceClient()
    .from('preorder_batches')
    .update({ ...sent(input), updated_by: getAuth(req).userId })
    .eq('id', batchId);
  throwIfDbError(error);
  const [batch] = await loadBatches(req, batchId);
  res.json(batch);
});

// "Arrived in PH" for a whole batch: every processing order moves, with an event and an email each.
adminCatalogRouter.post('/admin/batches/:id/arrived', async (req, res) => {
  const batchId = uuidParam(req, batchNotFound);
  const { data, error } = await serviceClient().rpc('mark_batch_arrived', {
    p_staff_id: getAuth(req).userId,
    p_batch_id: batchId,
  });
  throwIfDbError(error);
  const result = z.object({ batch_id: z.string(), orders_moved: z.number().int() }).parse(data);
  res.json(
    markBatchArrivedResultSchema.parse({
      batchId: result.batch_id,
      ordersMoved: result.orders_moved,
    }),
  );
});

// --- artists -----------------------------------------------------------------------------------

const artistRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  image_path: z.string().nullable(),
  sort: z.number().int(),
  is_active: z.boolean(),
});
const toArtist = (r: z.infer<typeof artistRowSchema>): AdminArtist => ({
  id: r.id,
  name: r.name,
  slug: r.slug,
  imageUrl: mediaUrl(r.image_path),
  sort: r.sort,
  isActive: r.is_active,
});

async function loadArtist(req: Request, id: string): Promise<AdminArtist | null> {
  const { data, error } = await userClient(req)
    .from('artists')
    .select('id, name, slug, image_path, sort, is_active')
    .eq('id', id)
    .maybeSingle();
  throwIfDbError(error);
  return data ? toArtist(artistRowSchema.parse(data)) : null;
}

adminCatalogRouter.get('/admin/artists', async (req, res) => {
  const { data, error } = await userClient(req)
    .from('artists')
    .select('id, name, slug, image_path, sort, is_active')
    .order('sort')
    .order('name');
  throwIfDbError(error);
  res.json(
    adminArtistsSchema.parse({ artists: z.array(artistRowSchema).parse(data).map(toArtist) }),
  );
});

/** Attaches (or, with null, removes) an artist's picture; the old files go once the new one is saved. */
async function applyArtistImage(req: Request, artistId: string, uploadId: string | null) {
  const staffId = getAuth(req).userId;
  const { data } = await userClient(req)
    .from('artists')
    .select('image_path')
    .eq('id', artistId)
    .single();
  const old = (data?.image_path as string | null) ?? null;
  const path = uploadId
    ? await storeUploadedPicture(staffId, uploadId, `artists/${artistId}/${randomUUID()}`)
    : null;
  const { error } = await serviceClient()
    .from('artists')
    .update({ image_path: path, updated_by: staffId })
    .eq('id', artistId);
  if (error) {
    await removeStoredPicture(path);
    throwIfDbError(error);
  }
  await removeStoredPicture(old);
}

adminCatalogRouter.post('/admin/artists', async (req, res) => {
  const input = parseRequest(createArtistInputSchema, req.body);
  const id = await insertWithSlug(
    'artists',
    { sort: input.sort ?? 0, is_active: input.is_active ?? true, updated_by: getAuth(req).userId },
    input.name,
    input.slug,
  );
  if (input.image_upload_id) await applyArtistImage(req, id, input.image_upload_id);
  res.status(201).json(await loadArtist(req, id));
});

adminCatalogRouter.patch('/admin/artists/:id', async (req, res) => {
  const artistId = uuidParam(req, artistNotFound);
  const input = parseRequest(updateArtistInputSchema, req.body);
  if (!(await loadArtist(req, artistId))) throw artistNotFound();
  const columns = sent(input, ['image_upload_id']);
  if (Object.keys(columns).length > 0) {
    const { error } = await serviceClient()
      .from('artists')
      .update({ ...columns, updated_by: getAuth(req).userId })
      .eq('id', artistId);
    if (error?.code === '23505')
      throw new HttpError(409, 'slug_taken', 'That link name is already used');
    throwIfDbError(error);
  }
  if (input.image_upload_id !== undefined)
    await applyArtistImage(req, artistId, input.image_upload_id);
  res.json(await loadArtist(req, artistId));
});

adminCatalogRouter.post(
  '/admin/artists/:id/image-uploads',
  rateLimit(limits.mediaUpload),
  async (req, res) => {
    const artistId = uuidParam(req, artistNotFound);
    parseRequest(mediaUploadInputSchema, req.body);
    if (!(await loadArtist(req, artistId))) throw artistNotFound();
    res.status(201).json(mediaUploadSchema.parse(await createMediaUpload(getAuth(req).userId)));
  },
);

// --- categories --------------------------------------------------------------------------------

const categoryRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  sort: z.number().int(),
  is_active: z.boolean(),
});
const toCategory = (r: z.infer<typeof categoryRowSchema>): AdminCategory => ({
  id: r.id,
  name: r.name,
  slug: r.slug,
  sort: r.sort,
  isActive: r.is_active,
});

async function loadCategory(req: Request, id: string): Promise<AdminCategory | null> {
  const { data, error } = await userClient(req)
    .from('categories')
    .select('id, name, slug, sort, is_active')
    .eq('id', id)
    .maybeSingle();
  throwIfDbError(error);
  return data ? toCategory(categoryRowSchema.parse(data)) : null;
}

adminCatalogRouter.get('/admin/categories', async (req, res) => {
  const { data, error } = await userClient(req)
    .from('categories')
    .select('id, name, slug, sort, is_active')
    .order('sort')
    .order('name');
  throwIfDbError(error);
  res.json(
    adminCategoriesSchema.parse({
      categories: z.array(categoryRowSchema).parse(data).map(toCategory),
    }),
  );
});

adminCatalogRouter.post('/admin/categories', async (req, res) => {
  const input = parseRequest(createCategoryInputSchema, req.body);
  const id = await insertWithSlug(
    'categories',
    { sort: input.sort ?? 0, is_active: input.is_active ?? true, updated_by: getAuth(req).userId },
    input.name,
    input.slug,
  );
  res.status(201).json(adminCategorySchema.parse(await loadCategory(req, id)));
});

adminCatalogRouter.patch('/admin/categories/:id', async (req, res) => {
  const categoryId = uuidParam(req, categoryNotFound);
  const input = parseRequest(updateCategoryInputSchema, req.body);
  if (!(await loadCategory(req, categoryId))) throw categoryNotFound();
  const { error } = await serviceClient()
    .from('categories')
    .update({ ...sent(input), updated_by: getAuth(req).userId })
    .eq('id', categoryId);
  if (error?.code === '23505')
    throw new HttpError(409, 'slug_taken', 'That link name is already used');
  throwIfDbError(error);
  res.json(await loadCategory(req, categoryId));
});
