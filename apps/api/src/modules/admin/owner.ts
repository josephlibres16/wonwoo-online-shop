import { randomUUID } from 'node:crypto';
import { Router, type Request } from 'express';
import { z } from 'zod';
import {
  INFO_PAGE_SLUGS,
  SETTINGS_KEYS,
  addStaffInputSchema,
  adminBankAccountSchema,
  adminBankAccountsSchema,
  adminBannerSchema,
  adminBannersSchema,
  adminCourierSchema,
  adminCouriersSchema,
  adminPagesSchema,
  adminSettingsSchema,
  createBankAccountInputSchema,
  createBannerInputSchema,
  createCourierInputSchema,
  mediaUploadInputSchema,
  mediaUploadSchema,
  pageSchema,
  setStaffBlockedInputSchema,
  setStaffRoleInputSchema,
  settingsFieldsSchema,
  staffListSchema,
  staffMemberSchema,
  updateBankAccountInputSchema,
  updateBannerInputSchema,
  updateCourierInputSchema,
  updatePageInputSchema,
  updateSettingsInputSchema,
  userRoleSchema,
  type AdminBankAccount,
  type AdminBanner,
  type AdminCourier,
  type SettingsFields,
} from '@wonwoo/shared';
import { serviceClient } from '../../db/serviceClient.js';
import { userClient } from '../../db/userClient.js';
import { throwIfDbError } from '../../lib/dbErrors.js';
import { createMediaUpload, removeStoredPicture, storeUploadedPicture } from '../../lib/media.js';
import { parseRequest } from '../../lib/parseRequest.js';
import { getAuth, requireRole } from '../../middleware/auth.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { limits, rateLimit } from '../../middleware/rateLimit.js';
import { mediaUrl } from '../catalog/mappers.js';
import { uuidParam } from './util.js';

// Owner-only settings and content (feature-spec §26; architecture §9 Owner only; phase 9): shop
// settings, bank accounts and e-wallets, couriers and fees, banners, info pages, staff accounts.
//
// Reads run as the caller. Plain edits are service-client writes that set `updated_by`, so the audit
// trigger records who changed what (before and after). Nothing here changes stock, money in an order
// or an order's status. Roles and blocking go through database functions (set_staff_role,
// set_user_blocked) that refuse owners editing themselves or other owners.
export const adminOwnerRouter = Router();

adminOwnerRouter.use(
  [
    '/admin/settings',
    '/admin/bank-accounts',
    '/admin/couriers',
    '/admin/banners',
    '/admin/pages',
    '/admin/staff',
  ],
  requireRole('owner'),
);

/** Only the keys that were sent: a PATCH changes nothing else. */
function sent(input: Record<string, unknown>, drop: string[] = []): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) if (v !== undefined && !drop.includes(k)) out[k] = v;
  return out;
}

// --- settings ----------------------------------------------------------------------------------

/** Keys the customer site may read (`settings.is_public`). Everything else stays staff-only. */
export const PUBLIC_SETTING_KEYS = new Set<string>([
  'payment_deadline_hours',
  'packaging_fee_centavos',
  'announcement',
  'store_closed',
  'late_upload_days',
  'contact_email',
  'messenger_url',
  'facebook_url',
  'instagram_url',
  'x_url',
]);

const SETTING_DEFAULTS: SettingsFields = {
  payment_deadline_hours: 24,
  reminder_hours_before: 12,
  packaging_fee_centavos: 0,
  announcement: '',
  store_closed: false,
  late_upload_days: 7,
  receipt_retention_days: 180,
  staff_alert_email: '',
  contact_email: '',
  messenger_url: '',
  facebook_url: '',
  instagram_url: '',
  x_url: '',
};

async function loadSettings(req: Request): Promise<SettingsFields> {
  const { data, error } = await userClient(req).from('settings').select('key, value');
  throwIfDbError(error);
  const values: Record<string, unknown> = { ...SETTING_DEFAULTS };
  for (const row of data ?? []) {
    if ((SETTINGS_KEYS as string[]).includes(row.key as string))
      values[row.key as string] = row.value;
  }
  // A stored value that no longer fits its schema (hand-edited in SQL) falls back to the default
  // for that key instead of breaking the settings page.
  const out: Record<string, unknown> = {};
  for (const key of SETTINGS_KEYS) {
    const field = settingsFieldsSchema.shape[key];
    const parsed = field.safeParse(values[key]);
    out[key] = parsed.success ? parsed.data : SETTING_DEFAULTS[key];
  }
  return adminSettingsSchema.parse(out);
}

adminOwnerRouter.get('/admin/settings', async (req, res) => {
  res.json(await loadSettings(req));
});

adminOwnerRouter.put('/admin/settings', async (req, res) => {
  const input = parseRequest(updateSettingsInputSchema, req.body);
  const staffId = getAuth(req).userId;
  const rows = Object.entries(input)
    .filter(([, v]) => v !== undefined)
    .map(([key, value]) => ({
      key,
      value,
      is_public: PUBLIC_SETTING_KEYS.has(key),
      updated_by: staffId,
    }));
  const { error } = await serviceClient().from('settings').upsert(rows, { onConflict: 'key' });
  throwIfDbError(error);
  res.json(await loadSettings(req));
});

// --- bank accounts -----------------------------------------------------------------------------

const bankRowSchema = z.object({
  id: z.string(),
  kind: z.enum(['bank', 'ewallet']),
  bank_name: z.string(),
  account_name: z.string(),
  account_number: z.string(),
  instructions: z.string().nullable(),
  is_active: z.boolean(),
  sort: z.number().int(),
});
const toBank = (r: z.infer<typeof bankRowSchema>): AdminBankAccount => ({
  id: r.id,
  kind: r.kind,
  bankName: r.bank_name,
  accountName: r.account_name,
  accountNumber: r.account_number,
  instructions: r.instructions,
  isActive: r.is_active,
  sort: r.sort,
});
const BANK_COLUMNS =
  'id, kind, bank_name, account_name, account_number, instructions, is_active, sort';
const bankNotFound = () => new HttpError(404, 'not_found', 'Account not found');

async function loadBank(req: Request, id: string): Promise<AdminBankAccount | null> {
  const { data, error } = await userClient(req)
    .from('bank_accounts')
    .select(BANK_COLUMNS)
    .eq('id', id)
    .maybeSingle();
  throwIfDbError(error);
  return data ? toBank(bankRowSchema.parse(data)) : null;
}

adminOwnerRouter.get('/admin/bank-accounts', async (req, res) => {
  const { data, error } = await userClient(req)
    .from('bank_accounts')
    .select(BANK_COLUMNS)
    .order('sort')
    .order('bank_name');
  throwIfDbError(error);
  res.json(
    adminBankAccountsSchema.parse({ bankAccounts: z.array(bankRowSchema).parse(data).map(toBank) }),
  );
});

adminOwnerRouter.post('/admin/bank-accounts', async (req, res) => {
  const input = parseRequest(createBankAccountInputSchema, req.body);
  const { data, error } = await serviceClient()
    .from('bank_accounts')
    .insert({ ...sent(input), updated_by: getAuth(req).userId })
    .select('id')
    .single();
  throwIfDbError(error);
  res
    .status(201)
    .json(adminBankAccountSchema.parse(await loadBank(req, (data as { id: string }).id)));
});

adminOwnerRouter.patch('/admin/bank-accounts/:id', async (req, res) => {
  const id = uuidParam(req, bankNotFound);
  const input = parseRequest(updateBankAccountInputSchema, req.body);
  if (!(await loadBank(req, id))) throw bankNotFound();
  const { error } = await serviceClient()
    .from('bank_accounts')
    .update({ ...sent(input), updated_by: getAuth(req).userId })
    .eq('id', id);
  throwIfDbError(error);
  res.json(await loadBank(req, id));
});

// --- couriers ----------------------------------------------------------------------------------

const courierRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  fee_centavos: z.number().int(),
  is_active: z.boolean(),
  sort: z.number().int(),
});
const toCourier = (r: z.infer<typeof courierRowSchema>): AdminCourier => ({
  id: r.id,
  name: r.name,
  feeCentavos: r.fee_centavos,
  isActive: r.is_active,
  sort: r.sort,
});
const courierNotFound = () => new HttpError(404, 'not_found', 'Courier not found');

async function loadCourier(req: Request, id: string): Promise<AdminCourier | null> {
  const { data, error } = await userClient(req)
    .from('couriers')
    .select('id, name, fee_centavos, is_active, sort')
    .eq('id', id)
    .maybeSingle();
  throwIfDbError(error);
  return data ? toCourier(courierRowSchema.parse(data)) : null;
}

adminOwnerRouter.get('/admin/couriers', async (req, res) => {
  const { data, error } = await userClient(req)
    .from('couriers')
    .select('id, name, fee_centavos, is_active, sort')
    .order('sort')
    .order('name');
  throwIfDbError(error);
  res.json(
    adminCouriersSchema.parse({ couriers: z.array(courierRowSchema).parse(data).map(toCourier) }),
  );
});

adminOwnerRouter.post('/admin/couriers', async (req, res) => {
  const input = parseRequest(createCourierInputSchema, req.body);
  const { data, error } = await serviceClient()
    .from('couriers')
    .insert({ ...sent(input), updated_by: getAuth(req).userId })
    .select('id')
    .single();
  throwIfDbError(error);
  res
    .status(201)
    .json(adminCourierSchema.parse(await loadCourier(req, (data as { id: string }).id)));
});

// A new fee applies to orders placed from now on: placed orders keep the fee they were charged.
adminOwnerRouter.patch('/admin/couriers/:id', async (req, res) => {
  const id = uuidParam(req, courierNotFound);
  const input = parseRequest(updateCourierInputSchema, req.body);
  if (!(await loadCourier(req, id))) throw courierNotFound();
  const { error } = await serviceClient()
    .from('couriers')
    .update({ ...sent(input), updated_by: getAuth(req).userId })
    .eq('id', id);
  throwIfDbError(error);
  res.json(await loadCourier(req, id));
});

// --- banners -----------------------------------------------------------------------------------

const bannerRowSchema = z.object({
  id: z.string(),
  image_path: z.string(),
  link_url: z.string().nullable(),
  alt: z.string().nullable(),
  sort: z.number().int(),
  is_active: z.boolean(),
});
const toBanner = (r: z.infer<typeof bannerRowSchema>): AdminBanner => ({
  id: r.id,
  imageUrl: mediaUrl(r.image_path),
  linkUrl: r.link_url,
  alt: r.alt,
  sort: r.sort,
  isActive: r.is_active,
});
const bannerNotFound = () => new HttpError(404, 'not_found', 'Banner not found');

async function loadBanner(req: Request, id: string) {
  const { data, error } = await userClient(req)
    .from('banners')
    .select('id, image_path, link_url, alt, sort, is_active')
    .eq('id', id)
    .maybeSingle();
  throwIfDbError(error);
  return data ? bannerRowSchema.parse(data) : null;
}

adminOwnerRouter.get('/admin/banners', async (req, res) => {
  const { data, error } = await userClient(req)
    .from('banners')
    .select('id, image_path, link_url, alt, sort, is_active')
    .order('sort');
  throwIfDbError(error);
  res.json(
    adminBannersSchema.parse({ banners: z.array(bannerRowSchema).parse(data).map(toBanner) }),
  );
});

adminOwnerRouter.post(
  '/admin/banners/image-uploads',
  rateLimit(limits.mediaUpload),
  async (req, res) => {
    parseRequest(mediaUploadInputSchema, req.body);
    res.status(201).json(mediaUploadSchema.parse(await createMediaUpload(getAuth(req).userId)));
  },
);

adminOwnerRouter.post('/admin/banners', async (req, res) => {
  const input = parseRequest(createBannerInputSchema, req.body);
  const staffId = getAuth(req).userId;
  const id = randomUUID();
  const path = await storeUploadedPicture(
    staffId,
    input.image_upload_id,
    `banners/${id}/${randomUUID()}`,
  );
  const { error } = await serviceClient()
    .from('banners')
    .insert({
      id,
      image_path: path,
      link_url: input.link_url ?? null,
      alt: input.alt ?? null,
      sort: input.sort ?? 0,
      is_active: input.is_active ?? true,
      updated_by: staffId,
    });
  if (error) {
    await removeStoredPicture(path);
    throwIfDbError(error);
  }
  res.status(201).json(adminBannerSchema.parse(toBanner((await loadBanner(req, id))!)));
});

adminOwnerRouter.patch('/admin/banners/:id', async (req, res) => {
  const id = uuidParam(req, bannerNotFound);
  const input = parseRequest(updateBannerInputSchema, req.body);
  const current = await loadBanner(req, id);
  if (!current) throw bannerNotFound();
  const staffId = getAuth(req).userId;
  const columns = sent(input, ['image_upload_id']);
  let newPath: string | null = null;
  if (input.image_upload_id)
    newPath = await storeUploadedPicture(
      staffId,
      input.image_upload_id,
      `banners/${id}/${randomUUID()}`,
    );
  const { error } = await serviceClient()
    .from('banners')
    .update({ ...columns, ...(newPath ? { image_path: newPath } : {}), updated_by: staffId })
    .eq('id', id);
  if (error) {
    await removeStoredPicture(newPath);
    throwIfDbError(error);
  }
  if (newPath) await removeStoredPicture(current.image_path);
  res.json(adminBannerSchema.parse(toBanner((await loadBanner(req, id))!)));
});

// --- info pages --------------------------------------------------------------------------------

const pageRowSchema = z.object({ slug: z.string(), title: z.string(), body_md: z.string() });
const toPage = (r: z.infer<typeof pageRowSchema>) =>
  pageSchema.parse({ slug: r.slug, title: r.title, bodyMd: r.body_md });
const pageNotFound = () => new HttpError(404, 'not_found', 'Page not found');

adminOwnerRouter.get('/admin/pages', async (req, res) => {
  const { data, error } = await userClient(req).from('pages').select('slug, title, body_md');
  throwIfDbError(error);
  const rows = z.array(pageRowSchema).parse(data).map(toPage);
  const order = (slug: string) => (INFO_PAGE_SLUGS as readonly string[]).indexOf(slug);
  res.json(adminPagesSchema.parse({ pages: rows.sort((a, b) => order(a.slug) - order(b.slug)) }));
});

// The six pages the footer links to; their slugs are fixed, so a typo cannot create a dead page.
adminOwnerRouter.put('/admin/pages/:slug', async (req, res) => {
  const slug = String(req.params.slug);
  if (!(INFO_PAGE_SLUGS as readonly string[]).includes(slug)) throw pageNotFound();
  const input = parseRequest(updatePageInputSchema, req.body);
  const { error } = await serviceClient()
    .from('pages')
    .upsert(
      { slug, title: input.title, body_md: input.body_md, updated_by: getAuth(req).userId },
      { onConflict: 'slug' },
    );
  throwIfDbError(error);
  const { data, error: readError } = await userClient(req)
    .from('pages')
    .select('slug, title, body_md')
    .eq('slug', slug)
    .single();
  throwIfDbError(readError);
  res.json(toPage(pageRowSchema.parse(data)));
});

// --- staff accounts ----------------------------------------------------------------------------

const profileRowSchema = z.object({
  id: z.string(),
  email: z.string().nullable(),
  full_name: z.string().nullable(),
  role: userRoleSchema,
  is_blocked: z.boolean(),
});
const toMember = (r: z.infer<typeof profileRowSchema>) =>
  staffMemberSchema.parse({
    id: r.id,
    email: r.email,
    fullName: r.full_name,
    role: r.role,
    isBlocked: r.is_blocked,
  });
const accountNotFound = () => new HttpError(404, 'not_found', 'Account not found');
const PROFILE_COLUMNS = 'id, email, full_name, role, is_blocked';

async function loadMember(req: Request, id: string) {
  const { data, error } = await userClient(req)
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .eq('id', id)
    .is('deleted_at', null)
    .maybeSingle();
  throwIfDbError(error);
  if (!data) throw accountNotFound();
  return toMember(profileRowSchema.parse(data));
}

adminOwnerRouter.get('/admin/staff', async (req, res) => {
  const { data, error } = await userClient(req)
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .in('role', ['staff', 'owner'])
    .is('deleted_at', null)
    .order('role', { ascending: false })
    .order('email');
  throwIfDbError(error);
  res.json(staffListSchema.parse({ staff: z.array(profileRowSchema).parse(data).map(toMember) }));
});

// No email invites yet (the email provider lands in phase 11): the person signs up as a customer
// first, then the owner promotes that account by its email address.
adminOwnerRouter.post('/admin/staff', async (req, res) => {
  const input = parseRequest(addStaffInputSchema, req.body);
  const { data, error } = await userClient(req)
    .from('profiles')
    .select('id')
    .ilike(
      'email',
      input.email.replace(/[%_\\]/g, (c) => `\\${c}`),
    )
    .is('deleted_at', null)
    .maybeSingle();
  throwIfDbError(error);
  if (!data)
    throw new HttpError(
      404,
      'account_not_found',
      'No account with that email. They need to sign up first.',
    );
  const { error: roleError } = await serviceClient().rpc('set_staff_role', {
    p_owner_id: getAuth(req).userId,
    p_user_id: data.id,
    p_role: 'staff',
  });
  throwIfDbError(roleError);
  res.status(201).json(await loadMember(req, data.id as string));
});

adminOwnerRouter.patch('/admin/staff/:id', async (req, res) => {
  const id = uuidParam(req, accountNotFound);
  const input = parseRequest(setStaffRoleInputSchema, req.body);
  const { error } = await serviceClient().rpc('set_staff_role', {
    p_owner_id: getAuth(req).userId,
    p_user_id: id,
    p_role: input.role,
  });
  throwIfDbError(error);
  res.json(await loadMember(req, id));
});

adminOwnerRouter.post('/admin/staff/:id/block', async (req, res) => {
  const id = uuidParam(req, accountNotFound);
  const input = parseRequest(setStaffBlockedInputSchema, req.body);
  const { error } = await serviceClient().rpc('set_user_blocked', {
    p_owner_id: getAuth(req).userId,
    p_user_id: id,
    p_blocked: input.blocked,
  });
  throwIfDbError(error);
  res.json(await loadMember(req, id));
});
