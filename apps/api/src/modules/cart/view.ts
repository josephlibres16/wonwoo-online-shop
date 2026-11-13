import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import {
  BLOCKING_CART_ISSUES,
  cartViewSchema,
  type CartBatch,
  type CartGroup,
  type CartIssue,
  type CartLine,
  type CartLineInput,
  type CartView,
} from '@wonwoo/shared';
import { mediaUrl, toOne } from '../catalog/mappers.js';

// Builds the cart as the shopper will see it: product details, warnings, and the split into orders.
// Reads run as the caller (RLS: published products only; the caller's own orders). It never reads
// stock numbers, only `availability`. This is display only: place_order makes the real decision.

const VARIANT_SELECT =
  'id, name, price_centavos, availability, is_active, ' +
  'product:products(id, slug, name, type, status, publish_at, opens_at, per_customer_limit, ' +
  'artist:artists(name), batch:preorder_batches(id, name, cutoff_at, eta_text, status), ' +
  'images:product_images(path, sort), pob:pob_offers(is_active))';

const variantRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  price_centavos: z.number().int(),
  availability: z.enum(['in_stock', 'low_stock', 'sold_out']),
  is_active: z.boolean(),
  product: toOne(
    z.object({
      id: z.string(),
      slug: z.string(),
      name: z.string(),
      type: z.enum(['onhand', 'preorder']),
      status: z.string(),
      publish_at: z.string().nullable(),
      opens_at: z.string().nullable(),
      per_customer_limit: z.number().int().nullable(),
      artist: toOne(z.object({ name: z.string() })),
      batch: toOne(
        z.object({
          id: z.string(),
          name: z.string(),
          cutoff_at: z.string(),
          eta_text: z.string().nullable(),
          status: z.string(),
        }),
      ),
      images: z.array(z.object({ path: z.string(), sort: z.number() })),
      pob: toOne(z.object({ is_active: z.boolean() })),
    }),
  ),
});

const orderedRowSchema = z.object({ product_id: z.string(), qty: z.number().int() });

/** The caller's own account cart lines, oldest first. */
export async function loadAccountLines(db: SupabaseClient, userId: string) {
  const { data, error } = await db
    .from('cart_items')
    .select('variant_id, qty')
    .eq('user_id', userId)
    .order('created_at')
    .order('variant_id');
  if (error) throw error;
  return (data ?? []).map((r) => ({ variantId: r.variant_id as string, qty: r.qty as number }));
}

/** Units per product in the user's orders that are not cancelled or refunded (A9). */
async function loadAlreadyOrdered(db: SupabaseClient, userId: string, productIds: string[]) {
  const result = new Map<string, number>();
  if (productIds.length === 0) return result;
  // The user filter matters: staff can read every order, but limits count only their own.
  const { data, error } = await db
    .from('order_items')
    .select('product_id, qty, order:orders!inner(user_id, status)')
    .in('product_id', productIds)
    .eq('order.user_id', userId)
    .not('order.status', 'in', '(cancelled,refunded)');
  if (error) throw error;
  for (const raw of data ?? []) {
    const r = orderedRowSchema.parse(raw);
    result.set(r.product_id, (result.get(r.product_id) ?? 0) + r.qty);
  }
  return result;
}

const toBatch = (b: {
  id: string;
  name: string;
  cutoff_at: string;
  eta_text: string | null;
}): CartBatch => ({ id: b.id, name: b.name, cutoffAt: b.cutoff_at, etaText: b.eta_text });

/**
 * @param userId null for a guest cart (no earlier orders to count).
 */
export async function buildCartView(
  db: SupabaseClient,
  inputs: CartLineInput[],
  userId: string | null,
): Promise<CartView> {
  const ids = [...new Set(inputs.map((l) => l.variantId))];
  const rows = new Map<string, z.infer<typeof variantRowSchema>>();
  if (ids.length > 0) {
    const { data, error } = await db.from('product_variants').select(VARIANT_SELECT).in('id', ids);
    if (error) throw error;
    for (const raw of data ?? []) {
      const row = variantRowSchema.parse(raw);
      rows.set(row.id, row);
    }
  }

  const productIds = [
    ...new Set([...rows.values()].flatMap((r) => (r.product ? [r.product.id] : []))),
  ];
  const ordered = userId
    ? await loadAlreadyOrdered(db, userId, productIds)
    : new Map<string, number>();

  // Units of each product across the whole cart (the limit is per product, not per version).
  const cartQtyByProduct = new Map<string, number>();
  for (const l of inputs) {
    const pid = rows.get(l.variantId)?.product?.id;
    if (pid) cartQtyByProduct.set(pid, (cartQtyByProduct.get(pid) ?? 0) + l.qty);
  }

  const now = Date.now();
  const lines: CartLine[] = inputs.map((input) => {
    const row = rows.get(input.variantId);
    const p = row?.product;
    if (!row || !p) {
      // Not visible any more (unpublished, hidden, deleted): shown so the shopper can remove it.
      return {
        variantId: input.variantId,
        productId: '',
        slug: '',
        productName: 'Item no longer available',
        variantName: '',
        artistName: null,
        imageUrl: null,
        type: 'onhand',
        batch: null,
        unitPriceCentavos: 0,
        qty: input.qty,
        lineTotalCentavos: 0,
        perCustomerLimit: null,
        alreadyOrdered: 0,
        hasPob: false,
        issues: ['unavailable'],
      };
    }

    const issues: CartIssue[] = [];
    const published =
      p.status === 'published' && (!p.publish_at || new Date(p.publish_at).getTime() <= now);
    if (!row.is_active || !published) issues.push('unavailable');
    if (p.opens_at && new Date(p.opens_at).getTime() > now) issues.push('not_open');
    if (
      p.type === 'preorder' &&
      (!p.batch || p.batch.status !== 'open' || new Date(p.batch.cutoff_at).getTime() <= now)
    ) {
      issues.push('past_cutoff');
    }
    if (row.availability === 'sold_out') issues.push('sold_out');
    const already = ordered.get(p.id) ?? 0;
    if (
      p.per_customer_limit !== null &&
      already + (cartQtyByProduct.get(p.id) ?? 0) > p.per_customer_limit
    ) {
      issues.push('over_limit');
    }
    if (row.availability === 'low_stock') issues.push('low_stock');

    const image = [...p.images].sort((a, b) => a.sort - b.sort)[0];
    return {
      variantId: row.id,
      productId: p.id,
      slug: p.slug,
      productName: p.name,
      variantName: row.name,
      artistName: p.artist?.name ?? null,
      imageUrl: mediaUrl(image?.path ?? null),
      type: p.type,
      batch: p.type === 'preorder' && p.batch ? toBatch(p.batch) : null,
      unitPriceCentavos: row.price_centavos,
      qty: input.qty,
      lineTotalCentavos: row.price_centavos * input.qty,
      perCustomerLimit: p.per_customer_limit,
      alreadyOrdered: already,
      hasPob: !!p.pob?.is_active,
      issues,
    };
  });

  // Same split as place_order: one order for on-hand items, one per pre-order batch.
  const groups = new Map<string, CartGroup>();
  for (const line of lines) {
    if (line.issues.includes('unavailable')) continue;
    const key = line.type === 'preorder' && line.batch ? `batch:${line.batch.id}` : 'onhand';
    const group = groups.get(key) ?? {
      key,
      kind: line.type === 'preorder' && line.batch ? 'preorder' : 'onhand',
      batch: line.type === 'preorder' ? line.batch : null,
      variantIds: [],
      subtotalCentavos: 0,
    };
    group.variantIds.push(line.variantId);
    group.subtotalCentavos += line.lineTotalCentavos;
    groups.set(key, group);
  }
  const sortedGroups = [...groups.values()].sort((a, b) =>
    a.kind !== b.kind
      ? a.kind === 'onhand'
        ? -1
        : 1
      : (a.batch?.cutoffAt ?? '').localeCompare(b.batch?.cutoffAt ?? ''),
  );

  return cartViewSchema.parse({
    lines,
    groups: sortedGroups,
    subtotalCentavos: lines.reduce((sum, l) => sum + l.lineTotalCentavos, 0),
    itemCount: lines.reduce((sum, l) => sum + l.qty, 0),
    canCheckout:
      lines.length > 0 &&
      lines.every((l) => !l.issues.some((i) => BLOCKING_CART_ISSUES.includes(i))),
  });
}
