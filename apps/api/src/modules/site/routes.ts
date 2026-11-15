import { Router } from 'express';
import { z } from 'zod';
import { INFO_PAGE_SLUGS, pageSchema, publicSiteSchema } from '@wonwoo/shared';
import { userClient } from '../../db/userClient.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { publicCache } from '../../middleware/securityHeaders.js';

// Public site data (architecture §9 Public): what the customer layout and the info pages read. Both
// run as the caller, so RLS decides: `settings` shows only `is_public` rows, `pages` is public.
// The catalog router's cache headers already cover these (same CDN rules).
export const siteRouter = Router();
siteRouter.use(['/site', '/pages'], publicCache);

const str = (v: unknown) => (typeof v === 'string' ? v : '');

siteRouter.get('/site', async (req, res) => {
  const { data, error } = await userClient(req)
    .from('settings')
    .select('key, value')
    .in('key', [
      'announcement',
      'store_closed',
      'contact_email',
      'messenger_url',
      'facebook_url',
      'instagram_url',
      'x_url',
    ]);
  if (error) throw error;
  const s = new Map((data ?? []).map((r) => [r.key as string, r.value as unknown]));
  res.json(
    publicSiteSchema.parse({
      announcement: str(s.get('announcement')),
      storeClosed: s.get('store_closed') === true,
      contactEmail: str(s.get('contact_email')),
      messengerUrl: str(s.get('messenger_url')),
      facebookUrl: str(s.get('facebook_url')),
      instagramUrl: str(s.get('instagram_url')),
      xUrl: str(s.get('x_url')),
    }),
  );
});

siteRouter.get('/pages/:slug', async (req, res) => {
  const slug = String(req.params.slug);
  const notFound = () => new HttpError(404, 'not_found', 'Page not found');
  if (!(INFO_PAGE_SLUGS as readonly string[]).includes(slug)) throw notFound();
  const { data, error } = await userClient(req)
    .from('pages')
    .select('slug, title, body_md')
    .eq('slug', slug)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw notFound();
  const row = z.object({ slug: z.string(), title: z.string(), body_md: z.string() }).parse(data);
  res.json(pageSchema.parse({ slug: row.slug, title: row.title, bodyMd: row.body_md }));
});
