import {
  IDEMPOTENCY_KEY_HEADER,
  adminArtistSchema,
  adminArtistsSchema,
  adminBankAccountSchema,
  adminBankAccountsSchema,
  adminBannerSchema,
  adminBannersSchema,
  adminBatchSchema,
  adminBatchesSchema,
  adminCategoriesSchema,
  adminCategorySchema,
  adminCourierSchema,
  adminCouriersSchema,
  adminOrderDetailSchema,
  adminOrderListSchema,
  adminPagesSchema,
  adminProductListSchema,
  adminProductOptionsSchema,
  adminProductSchema,
  adminSettingsSchema,
  markBatchArrivedResultSchema,
  mediaUploadSchema,
  pageSchema,
  publicSiteSchema,
  staffListSchema,
  staffMemberSchema,
  type AdminOrderTab,
  type CreateArtistInput,
  type CreateBankAccountInput,
  type CreateBannerInput,
  type CreateBatchInput,
  type CreateCategoryInput,
  type CreateCourierInput,
  type CreateProductInput,
  type CreateVariantInput,
  type ProductStatus,
  type SetPobInput,
  type SetStockInput,
  type SettingsFields,
  type UpdateArtistInput,
  type UpdateBankAccountInput,
  type UpdateBannerInput,
  type UpdateBatchInput,
  type UpdateCategoryInput,
  type UpdateCourierInput,
  type UpdatePageInput,
  type UpdateProductInput,
  type UpdateVariantInput,
} from '@wonwoo/shared';
import { ApiError, apiFetch, apiSend, publicFetch } from './api';
import { UploadError, storageUrl } from './orders';

// Admin shop (phase 9): orders, products, batches, content, settings, staff. The API checks the role
// on every call; these only fetch and parse.

const enc = encodeURIComponent;

/** A message for a failed admin call: the API's own, or the first field problem. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const first = Array.isArray(error.details)
      ? (error.details[0] as { message?: string } | undefined)
      : undefined;
    return error.code === 'validation_error' && first?.message ? first.message : error.message;
  }
  return error instanceof Error ? error.message : 'Something went wrong';
}

// Orders ---------------------------------------------------------------------------------------------

export async function getAdminOrders(tab: AdminOrderTab, q: string, page: number) {
  const params = new URLSearchParams({ tab, page: String(page) });
  if (q.trim()) params.set('q', q.trim());
  return adminOrderListSchema.parse(await apiFetch(`/admin/orders?${params}`));
}

export async function getAdminOrder(id: string) {
  return adminOrderDetailSchema.parse(await apiFetch(`/admin/orders/${enc(id)}`));
}

const orderAction = async (
  id: string,
  action: string,
  body: unknown,
  headers?: Record<string, string>,
) =>
  adminOrderDetailSchema.parse(
    await apiSend('POST', `/admin/orders/${enc(id)}/${action}`, body, headers),
  );

export const setOrderStatus = (
  id: string,
  body: { to_status: string; note?: string; courier_id?: string; tracking_number?: string },
) => orderAction(id, 'status', body);
export const cancelAdminOrder = (id: string, reason?: string) =>
  orderAction(id, 'cancel', { reason });
export const refundOrder = (
  id: string,
  body: { amount_centavos: number; method: string; reference_number?: string; reason: string },
  /** One key per refund form: sending the same form twice records one refund. */
  idempotencyKey: string,
) => orderAction(id, 'refunds', body, { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey });
export const addOrderNote = (id: string, body: string) => orderAction(id, 'notes', { body });

// Products -------------------------------------------------------------------------------------------

export async function getAdminProducts(status: ProductStatus | 'all', q: string, page: number) {
  const params = new URLSearchParams({ status, page: String(page) });
  if (q.trim()) params.set('q', q.trim());
  return adminProductListSchema.parse(await apiFetch(`/admin/products?${params}`));
}

export async function getProductOptions() {
  return adminProductOptionsSchema.parse(await apiFetch('/admin/product-options'));
}

const parseProduct = (data: unknown) => adminProductSchema.parse(data);

export const getAdminProduct = async (id: string) =>
  parseProduct(await apiFetch(`/admin/products/${enc(id)}`));
export const createProduct = async (body: CreateProductInput) =>
  parseProduct(await apiSend('POST', '/admin/products', body));
export const updateProduct = async (id: string, body: UpdateProductInput) =>
  parseProduct(await apiSend('PATCH', `/admin/products/${enc(id)}`, body));
export const createVariant = async (productId: string, body: CreateVariantInput) =>
  parseProduct(await apiSend('POST', `/admin/products/${enc(productId)}/variants`, body));
export const updateVariant = async (id: string, body: UpdateVariantInput) =>
  parseProduct(await apiSend('PATCH', `/admin/variants/${enc(id)}`, body));
export const setVariantStock = async (id: string, body: SetStockInput) =>
  parseProduct(await apiSend('PUT', `/admin/variants/${enc(id)}/stock`, body));
export const setPob = async (productId: string, body: SetPobInput) =>
  parseProduct(await apiSend('PUT', `/admin/products/${enc(productId)}/pob`, body));
export const deleteProductImage = async (id: string) =>
  parseProduct(await apiSend('DELETE', `/admin/images/${enc(id)}`));
export const attachProductImage = async (productId: string, uploadId: string, alt?: string) =>
  parseProduct(
    await apiSend('POST', `/admin/products/${enc(productId)}/images`, { upload_id: uploadId, alt }),
  );

/** Pictures: step 1, a one-time signed upload link. `path` is the route that issues it. */
async function requestMediaUpload(path: string, file: File) {
  return mediaUploadSchema.parse(
    await apiSend('POST', path, { content_type: file.type, size_bytes: file.size }),
  );
}

/** Step 2: the picture straight to Storage (no file passes through the API). */
function uploadMediaFile(
  signedPath: string,
  file: File,
  onProgress: (fraction: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', storageUrl(signedPath));
    xhr.setRequestHeader('Content-Type', file.type);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new UploadError('The upload was refused. Use a JPG or PNG up to 10 MB.'));
    };
    xhr.onerror = () => reject(new UploadError('The upload failed. Check your connection.'));
    xhr.send(file);
  });
}

/** Steps 1 and 2, then `attach` (step 3: the API checks, resizes and saves the picture). */
export async function uploadPicture<T>(
  issuePath: string,
  file: File,
  onProgress: (fraction: number) => void,
  attach: (uploadId: string) => Promise<T>,
): Promise<T> {
  const { uploadId, signedPath } = await requestMediaUpload(issuePath, file);
  await uploadMediaFile(signedPath, file, onProgress);
  return attach(uploadId);
}

// Batches, artists, categories ---------------------------------------------------------------------

export const getBatches = async () =>
  adminBatchesSchema.parse(await apiFetch('/admin/batches')).batches;
export const createBatch = async (body: CreateBatchInput) =>
  adminBatchSchema.parse(await apiSend('POST', '/admin/batches', body));
export const updateBatch = async (id: string, body: UpdateBatchInput) =>
  adminBatchSchema.parse(await apiSend('PATCH', `/admin/batches/${enc(id)}`, body));
export const markBatchArrived = async (id: string) =>
  markBatchArrivedResultSchema.parse(
    await apiSend('POST', `/admin/batches/${enc(id)}/arrived`, {}),
  );

export const getArtists = async () =>
  adminArtistsSchema.parse(await apiFetch('/admin/artists')).artists;
export const createArtist = async (body: CreateArtistInput) =>
  adminArtistSchema.parse(await apiSend('POST', '/admin/artists', body));
export const updateArtist = async (id: string, body: UpdateArtistInput) =>
  adminArtistSchema.parse(await apiSend('PATCH', `/admin/artists/${enc(id)}`, body));
export const getCategories = async () =>
  adminCategoriesSchema.parse(await apiFetch('/admin/categories')).categories;
export const createCategory = async (body: CreateCategoryInput) =>
  adminCategorySchema.parse(await apiSend('POST', '/admin/categories', body));
export const updateCategory = async (id: string, body: UpdateCategoryInput) =>
  adminCategorySchema.parse(await apiSend('PATCH', `/admin/categories/${enc(id)}`, body));

// Owner: settings, accounts, couriers, banners, pages, staff -------------------------------------------

export const getSettings = async () => adminSettingsSchema.parse(await apiFetch('/admin/settings'));
export const saveSettings = async (body: Partial<SettingsFields>) =>
  adminSettingsSchema.parse(await apiSend('PUT', '/admin/settings', body));

export const getBankAccounts = async () =>
  adminBankAccountsSchema.parse(await apiFetch('/admin/bank-accounts')).bankAccounts;
export const createBankAccount = async (body: CreateBankAccountInput) =>
  adminBankAccountSchema.parse(await apiSend('POST', '/admin/bank-accounts', body));
export const updateBankAccount = async (id: string, body: UpdateBankAccountInput) =>
  adminBankAccountSchema.parse(await apiSend('PATCH', `/admin/bank-accounts/${enc(id)}`, body));

export const getCouriers = async () =>
  adminCouriersSchema.parse(await apiFetch('/admin/couriers')).couriers;
export const createCourier = async (body: CreateCourierInput) =>
  adminCourierSchema.parse(await apiSend('POST', '/admin/couriers', body));
export const updateCourier = async (id: string, body: UpdateCourierInput) =>
  adminCourierSchema.parse(await apiSend('PATCH', `/admin/couriers/${enc(id)}`, body));

export const getBanners = async () =>
  adminBannersSchema.parse(await apiFetch('/admin/banners')).banners;
export const createBanner = async (body: CreateBannerInput) =>
  adminBannerSchema.parse(await apiSend('POST', '/admin/banners', body));
export const updateBanner = async (id: string, body: UpdateBannerInput) =>
  adminBannerSchema.parse(await apiSend('PATCH', `/admin/banners/${enc(id)}`, body));

export const getPages = async () => adminPagesSchema.parse(await apiFetch('/admin/pages')).pages;
export const savePage = async (slug: string, body: UpdatePageInput) =>
  pageSchema.parse(await apiSend('PUT', `/admin/pages/${enc(slug)}`, body));

export const getStaff = async () => staffListSchema.parse(await apiFetch('/admin/staff')).staff;
export const addStaff = async (email: string) =>
  staffMemberSchema.parse(await apiSend('POST', '/admin/staff', { email }));
export const setStaffRole = async (id: string, role: 'customer' | 'staff') =>
  staffMemberSchema.parse(await apiSend('PATCH', `/admin/staff/${enc(id)}`, { role }));
export const setStaffBlocked = async (id: string, blocked: boolean) =>
  staffMemberSchema.parse(await apiSend('POST', `/admin/staff/${enc(id)}/block`, { blocked }));

// Public site ------------------------------------------------------------------------------------------

export const getPublicSite = async () => publicSiteSchema.parse(await publicFetch('/site'));
export const getInfoPage = async (slug: string) =>
  pageSchema.parse(await publicFetch(`/pages/${enc(slug)}`));
