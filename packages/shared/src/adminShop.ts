import { z } from 'zod';
import { emailSchema, userRoleSchema } from './auth.js';
import { availabilitySchema, productTypeSchema } from './catalog.js';
import { orderStatusSchema } from './checkout.js';
import { centavosSchema } from './money.js';
import { orderDetailSchema } from './payments.js';

// Admin shop (feature-spec §20-§22, §26; architecture §9 Staff and Owner; phase 9).
// Money is integer centavos everywhere; the web converts pesos with `pesosToCentavos` in the form.
// Request bodies are snake_case like the rest of the API; responses are camelCase.

const MAX_CENTAVOS = 100_000_000;
const moneyInput = z
  .number()
  .int('Enter the amount in centavos')
  .min(0, 'Amount cannot be negative')
  .max(MAX_CENTAVOS, 'Check the amount');
const uuid = z.uuid();
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));
const isoDate = z.iso.datetime({ offset: true });

// Orders ---------------------------------------------------------------------------------------------

export const ADMIN_ORDER_TABS = ['all', ...orderStatusSchema.options] as const;
export const adminOrderTabSchema = z.enum(ADMIN_ORDER_TABS);
export type AdminOrderTab = z.infer<typeof adminOrderTabSchema>;

export const ADMIN_ORDERS_PAGE_SIZE = 20;

export const adminOrderListQuerySchema = z.object({
  tab: adminOrderTabSchema.default('all'),
  /** Order number, customer name or email, tracking number. */
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
export type AdminOrderListQuery = z.infer<typeof adminOrderListQuerySchema>;

export const adminOrderRowSchema = z.object({
  id: z.string(),
  orderNumber: z.string(),
  kind: productTypeSchema,
  status: orderStatusSchema,
  totalCentavos: centavosSchema,
  paidCentavos: centavosSchema,
  refundedCentavos: centavosSchema,
  customerName: z.string().nullable(),
  customerEmail: z.string().nullable(),
  batchName: z.string().nullable(),
  itemCount: z.number().int(),
  courierName: z.string().nullable(),
  trackingNumber: z.string().nullable(),
  placedAt: z.string(),
});
export type AdminOrderRow = z.infer<typeof adminOrderRowSchema>;

export const adminOrderListSchema = z.object({
  rows: z.array(adminOrderRowSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
});
export type AdminOrderList = z.infer<typeof adminOrderListSchema>;

export const orderEventSchema = z.object({
  id: z.string(),
  fromStatus: orderStatusSchema.nullable(),
  toStatus: orderStatusSchema,
  actorName: z.string().nullable(),
  note: z.string().nullable(),
  createdAt: z.string(),
});
export type OrderEvent = z.infer<typeof orderEventSchema>;

export const orderNoteSchema = z.object({
  id: z.string(),
  authorName: z.string().nullable(),
  body: z.string(),
  createdAt: z.string(),
});
export type OrderNote = z.infer<typeof orderNoteSchema>;

export const refundSchema = z.object({
  id: z.string(),
  amountCentavos: centavosSchema,
  method: z.string(),
  referenceNumber: z.string().nullable(),
  reason: z.string(),
  createdByName: z.string().nullable(),
  createdAt: z.string(),
});
export type Refund = z.infer<typeof refundSchema>;

/** GET /admin/orders/:id */
export const adminOrderDetailSchema = z.object({
  order: orderDetailSchema.extend({
    cancelledAt: z.string().nullable(),
    cancelReason: z.string().nullable(),
    refundedCentavos: centavosSchema,
    courierId: z.string().nullable(),
    trackingNumber: z.string().nullable(),
    shippedAt: z.string().nullable(),
    deliveredAt: z.string().nullable(),
    customerNote: z.string().nullable(),
  }),
  customer: z.object({
    id: z.string(),
    name: z.string().nullable(),
    email: z.string().nullable(),
    mobile: z.string().nullable(),
  }),
  events: z.array(orderEventSchema),
  notes: z.array(orderNoteSchema),
  refunds: z.array(refundSchema),
  /** Fulfilment steps the state machine allows next (§5); the database still decides. */
  nextStatuses: z.array(orderStatusSchema),
  canCancel: z.boolean(),
  canRefund: z.boolean(),
  canReinstate: z.boolean(),
});
export type AdminOrderDetail = z.infer<typeof adminOrderDetailSchema>;

/** POST /admin/orders/:id/status. The database function rejects anything not in the §5 table. */
export const setOrderStatusInputSchema = z
  .object({
    to_status: orderStatusSchema,
    note: optionalText(500),
    courier_id: uuid.nullish(),
    tracking_number: z.string().trim().max(100).nullish(),
  })
  .superRefine((v, ctx) => {
    if (v.to_status === 'shipped' && !v.tracking_number) {
      ctx.addIssue({
        code: 'custom',
        path: ['tracking_number'],
        message: 'Enter the tracking number to mark the order as shipped',
      });
    }
  });
export type SetOrderStatusInput = z.infer<typeof setOrderStatusInputSchema>;

export const cancelOrderInputSchema = z.object({ reason: optionalText(500) });
export type CancelOrderInput = z.infer<typeof cancelOrderInputSchema>;

/** POST /admin/orders/:id/refunds. A refund of everything paid refunds the order (A2). */
export const recordRefundInputSchema = z.object({
  amount_centavos: z.number().int().positive('Enter the amount refunded').max(MAX_CENTAVOS),
  method: z.string().trim().min(2, 'Say how it was sent, e.g. GCash').max(60),
  reference_number: optionalText(100),
  reason: z.string().trim().min(3, 'Give a reason').max(500),
});
export type RecordRefundInput = z.infer<typeof recordRefundInputSchema>;

export const addOrderNoteInputSchema = z.object({
  body: z.string().trim().min(1, 'Write a note').max(1000),
});
export type AddOrderNoteInput = z.infer<typeof addOrderNoteInputSchema>;

// Products -------------------------------------------------------------------------------------------

export const productStatusSchema = z.enum(['draft', 'published', 'hidden']);
export type ProductStatus = z.infer<typeof productStatusSchema>;

export const ADMIN_PRODUCTS_PAGE_SIZE = 20;

export const adminProductListQuerySchema = z.object({
  status: z.enum(['all', ...productStatusSchema.options]).default('all'),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
export type AdminProductListQuery = z.infer<typeof adminProductListQuerySchema>;

export const adminProductRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  type: productTypeSchema,
  status: productStatusSchema,
  artistName: z.string().nullable(),
  categoryName: z.string().nullable(),
  batchName: z.string().nullable(),
  variantCount: z.number().int(),
  fromPriceCentavos: centavosSchema.nullable(),
  imageUrl: z.string().nullable(),
  publishAt: z.string().nullable(),
  updatedAt: z.string(),
});
export type AdminProductRow = z.infer<typeof adminProductRowSchema>;

export const adminProductListSchema = z.object({
  rows: z.array(adminProductRowSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
});
export type AdminProductList = z.infer<typeof adminProductListSchema>;

export const adminVariantSchema = z.object({
  id: z.string(),
  name: z.string(),
  sku: z.string(),
  priceCentavos: centavosSchema,
  sort: z.number().int(),
  isActive: z.boolean(),
  availability: availabilitySchema,
  /** null = no cap (pre-orders). */
  stockTotal: z.number().int().nullable(),
  stockReserved: z.number().int(),
  lowStockThreshold: z.number().int(),
});
export type AdminVariant = z.infer<typeof adminVariantSchema>;

export const adminProductImageSchema = z.object({
  id: z.string(),
  url: z.string(),
  alt: z.string().nullable(),
  sort: z.number().int(),
});
export type AdminProductImage = z.infer<typeof adminProductImageSchema>;

export const adminPobSchema = z.object({
  description: z.string(),
  totalSlots: z.number().int(),
  claimedSlots: z.number().int(),
  isActive: z.boolean(),
});
export type AdminPob = z.infer<typeof adminPobSchema>;

export const adminProductSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  inclusions: z.string().nullable(),
  shippingNotes: z.string().nullable(),
  type: productTypeSchema,
  status: productStatusSchema,
  artistId: z.string().nullable(),
  categoryId: z.string().nullable(),
  batchId: z.string().nullable(),
  perCustomerLimit: z.number().int().nullable(),
  publishAt: z.string().nullable(),
  opensAt: z.string().nullable(),
  tags: z.array(z.string()),
  isLimited: z.boolean(),
  countsTowardCharts: z.boolean(),
  releaseDate: z.string().nullable(),
  /** Orders already reference this product: its type can no longer change. */
  hasOrders: z.boolean(),
  variants: z.array(adminVariantSchema),
  pob: adminPobSchema.nullable(),
  images: z.array(adminProductImageSchema),
});
export type AdminProduct = z.infer<typeof adminProductSchema>;

/** POST /admin/products and PATCH /admin/products/:id (every field optional on PATCH). */
export const productFieldsSchema = z.object({
  name: z.string().trim().min(2, 'Enter a name').max(200),
  description: optionalText(5000),
  inclusions: optionalText(2000),
  shipping_notes: optionalText(2000),
  type: productTypeSchema,
  status: productStatusSchema,
  artist_id: uuid.nullish().transform((v) => v ?? null),
  category_id: uuid.nullish().transform((v) => v ?? null),
  batch_id: uuid.nullish().transform((v) => v ?? null),
  per_customer_limit: z
    .number()
    .int()
    .min(1, 'At least 1')
    .max(1000)
    .nullish()
    .transform((v) => v ?? null),
  publish_at: isoDate.nullish().transform((v) => v ?? null),
  opens_at: isoDate.nullish().transform((v) => v ?? null),
  tags: z
    .array(z.string().trim().min(1).max(40))
    .max(30)
    .transform((tags) => [...new Set(tags)]),
  is_limited: z.boolean(),
  counts_toward_charts: z.boolean(),
  release_date: z.iso
    .date()
    .nullish()
    .transform((v) => v ?? null),
});
// No `.default()` anywhere in these field schemas: inside `.partial()` (PATCH) a default would
// silently reset a field that was not sent. The API fills the create-time defaults itself.
export const createProductInputSchema = productFieldsSchema
  .partial({ tags: true, is_limited: true, counts_toward_charts: true })
  .refine((v) => v.type === 'onhand' || v.batch_id !== null, {
    path: ['batch_id'],
    message: 'A pre-order needs a batch',
  });
export const updateProductInputSchema = productFieldsSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' });
export type CreateProductInput = z.input<typeof createProductInputSchema>;
export type UpdateProductInput = z.input<typeof updateProductInputSchema>;

export const createVariantInputSchema = z.object({
  name: z.string().trim().min(1, 'Name the version').max(100),
  sku: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9._-]{1,39}$/, 'Use letters, digits, dot, dash or underscore'),
  price_centavos: moneyInput,
  sort: z.number().int().min(0).max(1000).optional(),
  /** Starting stock; null or missing = no cap yet (pre-orders) or 0 for on-hand, set by the API. */
  stock_total: z.number().int().min(0).max(1_000_000).nullish(),
});
export type CreateVariantInput = z.input<typeof createVariantInputSchema>;

export const updateVariantInputSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    sku: createVariantInputSchema.shape.sku,
    price_centavos: moneyInput,
    sort: z.number().int().min(0).max(1000),
    is_active: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' });
export type UpdateVariantInput = z.input<typeof updateVariantInputSchema>;

/** PUT /admin/variants/:id/stock: set_stock refuses a total below what orders already hold. */
export const setStockInputSchema = z.object({
  stock_total: z.number().int().min(0).max(1_000_000).nullable(),
  low_stock_threshold: z.number().int().min(0).max(100_000).optional(),
});
export type SetStockInput = z.infer<typeof setStockInputSchema>;

export const setPobInputSchema = z.object({
  description: z.string().trim().min(2, 'Describe the POB').max(500),
  total_slots: z.number().int().min(0).max(1_000_000),
  is_active: z.boolean().default(true),
});
export type SetPobInput = z.input<typeof setPobInputSchema>;

/** Product, artist and banner pictures (media bucket): JPEG or PNG, up to 10 MB. */
export const MEDIA_MAX_BYTES = 10 * 1024 * 1024;
export const mediaContentTypeSchema = z.enum(['image/jpeg', 'image/png']);
export const mediaUploadInputSchema = z.object({
  content_type: mediaContentTypeSchema,
  size_bytes: z.number().int().positive().max(MEDIA_MAX_BYTES, 'Pictures can be up to 10 MB'),
});
export type MediaUploadInput = z.infer<typeof mediaUploadInputSchema>;
export const mediaUploadSchema = z.object({ uploadId: z.string(), signedPath: z.string() });
export type MediaUpload = z.infer<typeof mediaUploadSchema>;
export const attachImageInputSchema = z.object({
  upload_id: uuid,
  alt: optionalText(200),
});
export type AttachImageInput = z.input<typeof attachImageInputSchema>;

// Batches, artists, categories --------------------------------------------------------------------------

export const batchStatusSchema = z.enum(['open', 'closed', 'ordered', 'arrived']);

export const adminBatchSchema = z.object({
  id: z.string(),
  name: z.string(),
  cutoffAt: z.string(),
  etaText: z.string().nullable(),
  status: batchStatusSchema,
  arrivedAt: z.string().nullable(),
  productCount: z.number().int(),
  /** Orders in this batch that arrive with it (status processing). */
  processingOrders: z.number().int(),
});
export type AdminBatch = z.infer<typeof adminBatchSchema>;
export const adminBatchesSchema = z.object({ batches: z.array(adminBatchSchema) });

export const batchFieldsSchema = z.object({
  name: z.string().trim().min(2).max(100),
  cutoff_at: isoDate,
  eta_text: optionalText(100),
  /** `arrived` is set only by mark-arrived. */
  status: z.enum(['open', 'closed', 'ordered']),
});
export const createBatchInputSchema = batchFieldsSchema.partial({ status: true });
export const updateBatchInputSchema = batchFieldsSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' });
export type CreateBatchInput = z.input<typeof createBatchInputSchema>;
export type UpdateBatchInput = z.input<typeof updateBatchInputSchema>;

export const markBatchArrivedResultSchema = z.object({
  batchId: z.string(),
  ordersMoved: z.number().int(),
});

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lowercase letters, digits and dashes')
  .max(80);

export const adminArtistSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  imageUrl: z.string().nullable(),
  sort: z.number().int(),
  isActive: z.boolean(),
});
export type AdminArtist = z.infer<typeof adminArtistSchema>;
export const adminArtistsSchema = z.object({ artists: z.array(adminArtistSchema) });

export const artistFieldsSchema = z.object({
  name: z.string().trim().min(1).max(100),
  slug: slugSchema.optional(),
  sort: z.number().int().min(0).max(10_000),
  is_active: z.boolean(),
  /** An upload id from POST /admin/artists/:id/image-uploads; null removes the picture. */
  image_upload_id: uuid.nullish(),
});
export const createArtistInputSchema = artistFieldsSchema.partial({ sort: true, is_active: true });
export const updateArtistInputSchema = artistFieldsSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' });
export type CreateArtistInput = z.input<typeof createArtistInputSchema>;
export type UpdateArtistInput = z.input<typeof updateArtistInputSchema>;

export const adminCategorySchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  sort: z.number().int(),
  isActive: z.boolean(),
});
export type AdminCategory = z.infer<typeof adminCategorySchema>;
export const adminCategoriesSchema = z.object({ categories: z.array(adminCategorySchema) });

export const categoryFieldsSchema = z.object({
  name: z.string().trim().min(1).max(100),
  slug: slugSchema.optional(),
  sort: z.number().int().min(0).max(10_000),
  is_active: z.boolean(),
});
export const createCategoryInputSchema = categoryFieldsSchema.partial({
  sort: true,
  is_active: true,
});
export const updateCategoryInputSchema = categoryFieldsSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' });
export type CreateCategoryInput = z.input<typeof createCategoryInputSchema>;
export type UpdateCategoryInput = z.input<typeof updateCategoryInputSchema>;

/** Small lists the product form needs: artists, categories and open batches, including inactive ones. */
export const adminProductOptionsSchema = z.object({
  artists: z.array(z.object({ id: z.string(), name: z.string(), isActive: z.boolean() })),
  categories: z.array(z.object({ id: z.string(), name: z.string(), isActive: z.boolean() })),
  batches: z.array(z.object({ id: z.string(), name: z.string(), status: batchStatusSchema })),
});
export type AdminProductOptions = z.infer<typeof adminProductOptionsSchema>;

// Settings (owner only) ---------------------------------------------------------------------------------

const urlOrEmpty = z
  .string()
  .trim()
  .max(300)
  .refine((v) => v === '' || /^https:\/\/\S+$/.test(v), 'Use a full link starting with https://');

/** One schema per settings key: the key list is closed and every value is typed (architecture §4). */
export const settingsFieldsSchema = z.object({
  payment_deadline_hours: z.number().int().min(1).max(720),
  reminder_hours_before: z.number().int().min(1).max(168),
  packaging_fee_centavos: moneyInput,
  announcement: z.string().trim().max(200),
  store_closed: z.boolean(),
  late_upload_days: z.number().int().min(0).max(60),
  /** A receipt file is deleted this many days after its order is delivered, cancelled or refunded. */
  receipt_retention_days: z.number().int().min(30).max(3650),
  staff_alert_email: z
    .string()
    .trim()
    .toLowerCase()
    .max(200)
    .refine((v) => v === '' || z.email().safeParse(v).success, 'Enter a valid email'),
  contact_email: z
    .string()
    .trim()
    .toLowerCase()
    .max(200)
    .refine((v) => v === '' || z.email().safeParse(v).success, 'Enter a valid email'),
  messenger_url: urlOrEmpty,
  facebook_url: urlOrEmpty,
  instagram_url: urlOrEmpty,
  x_url: urlOrEmpty,
});
export type SettingsFields = z.infer<typeof settingsFieldsSchema>;
export const SETTINGS_KEYS = Object.keys(settingsFieldsSchema.shape) as (keyof SettingsFields)[];

/** PUT /admin/settings: any subset of keys. */
export const updateSettingsInputSchema = settingsFieldsSchema
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' });
export type UpdateSettingsInput = z.input<typeof updateSettingsInputSchema>;
export const adminSettingsSchema = settingsFieldsSchema;

/** GET /site: what the customer layout needs, public settings only. */
export const publicSiteSchema = z.object({
  announcement: z.string(),
  storeClosed: z.boolean(),
  contactEmail: z.string(),
  messengerUrl: z.string(),
  facebookUrl: z.string(),
  instagramUrl: z.string(),
  xUrl: z.string(),
});
export type PublicSite = z.infer<typeof publicSiteSchema>;

export const pageSchema = z.object({ slug: z.string(), title: z.string(), bodyMd: z.string() });
export type InfoPage = z.infer<typeof pageSchema>;
export const adminPagesSchema = z.object({ pages: z.array(pageSchema) });
export const INFO_PAGE_SLUGS = [
  'how-to-pay',
  'shipping',
  'faqs',
  'terms',
  'privacy',
  'contact',
] as const;
export const updatePageInputSchema = z.object({
  title: z.string().trim().min(1).max(100),
  body_md: z.string().max(20_000),
});
export type UpdatePageInput = z.infer<typeof updatePageInputSchema>;

// Bank accounts, couriers, banners ----------------------------------------------------------------------

export const adminBankAccountSchema = z.object({
  id: z.string(),
  kind: z.enum(['bank', 'ewallet']),
  bankName: z.string(),
  accountName: z.string(),
  accountNumber: z.string(),
  instructions: z.string().nullable(),
  isActive: z.boolean(),
  sort: z.number().int(),
});
export type AdminBankAccount = z.infer<typeof adminBankAccountSchema>;
export const adminBankAccountsSchema = z.object({ bankAccounts: z.array(adminBankAccountSchema) });

export const bankAccountFieldsSchema = z.object({
  kind: z.enum(['bank', 'ewallet']),
  bank_name: z.string().trim().min(1).max(100),
  account_name: z.string().trim().min(1).max(100),
  account_number: z.string().trim().min(1).max(60),
  instructions: optionalText(500),
  is_active: z.boolean(),
  sort: z.number().int().min(0).max(10_000),
});
export const createBankAccountInputSchema = bankAccountFieldsSchema.partial({
  is_active: true,
  sort: true,
});
export const updateBankAccountInputSchema = bankAccountFieldsSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' });
export type CreateBankAccountInput = z.input<typeof createBankAccountInputSchema>;
export type UpdateBankAccountInput = z.input<typeof updateBankAccountInputSchema>;

export const adminCourierSchema = z.object({
  id: z.string(),
  name: z.string(),
  feeCentavos: centavosSchema,
  isActive: z.boolean(),
  sort: z.number().int(),
});
export type AdminCourier = z.infer<typeof adminCourierSchema>;
export const adminCouriersSchema = z.object({ couriers: z.array(adminCourierSchema) });

export const courierFieldsSchema = z.object({
  name: z.string().trim().min(1).max(100),
  fee_centavos: moneyInput,
  is_active: z.boolean(),
  sort: z.number().int().min(0).max(10_000),
});
export const createCourierInputSchema = courierFieldsSchema.partial({
  is_active: true,
  sort: true,
});
export const updateCourierInputSchema = courierFieldsSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' });
export type CreateCourierInput = z.input<typeof createCourierInputSchema>;
export type UpdateCourierInput = z.input<typeof updateCourierInputSchema>;

export const adminBannerSchema = z.object({
  id: z.string(),
  imageUrl: z.string().nullable(),
  linkUrl: z.string().nullable(),
  alt: z.string().nullable(),
  sort: z.number().int(),
  isActive: z.boolean(),
});
export type AdminBanner = z.infer<typeof adminBannerSchema>;
export const adminBannersSchema = z.object({ banners: z.array(adminBannerSchema) });

const linkSchema = z
  .string()
  .trim()
  .max(300)
  .refine(
    (v) => v === '' || /^(https:\/\/|\/)\S*$/.test(v),
    'Use a link starting with https:// or /',
  )
  .nullish()
  .transform((v) => v || null);

export const bannerFieldsSchema = z.object({
  link_url: linkSchema,
  alt: optionalText(200),
  sort: z.number().int().min(0).max(10_000),
  is_active: z.boolean(),
});
/** A banner is created from an uploaded picture. */
export const createBannerInputSchema = bannerFieldsSchema
  .partial({ sort: true, is_active: true, link_url: true, alt: true })
  .extend({ image_upload_id: uuid });
export const updateBannerInputSchema = bannerFieldsSchema
  .partial()
  .extend({ image_upload_id: uuid.optional() })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' });
export type CreateBannerInput = z.input<typeof createBannerInputSchema>;
export type UpdateBannerInput = z.input<typeof updateBannerInputSchema>;

// Staff accounts (owner only) --------------------------------------------------------------------------

export const staffMemberSchema = z.object({
  id: z.string(),
  email: z.string().nullable(),
  fullName: z.string().nullable(),
  role: userRoleSchema,
  isBlocked: z.boolean(),
});
export type StaffMember = z.infer<typeof staffMemberSchema>;
export const staffListSchema = z.object({ staff: z.array(staffMemberSchema) });

/** POST /admin/staff: promote an existing account by its email. */
export const addStaffInputSchema = z.object({ email: emailSchema });
export const setStaffRoleInputSchema = z.object({ role: z.enum(['customer', 'staff']) });
export const setStaffBlockedInputSchema = z.object({ blocked: z.boolean() });
export type SetStaffRoleInput = z.infer<typeof setStaffRoleInputSchema>;
