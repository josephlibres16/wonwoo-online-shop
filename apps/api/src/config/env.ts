import { z } from 'zod';

const optional = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== '' ? v.trim() : undefined));

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3001),
    SUPABASE_URL: z.url(),
    SUPABASE_ANON_KEY: z.string().min(1),
    SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),

    // Email (phase 11). Optional in development (with nothing set, mail is only written to the log);
    // required in production, see the check below. `mailpit` posts to Mailpit's HTTP send API (local Supabase: port 54324).
    EMAIL_PROVIDER: z.enum(['log', 'resend', 'brevo', 'mailpit']).optional().default('log'),
    EMAIL_FROM: optional,
    RESEND_API_KEY: optional,
    BREVO_API_KEY: optional,
    MAILPIT_URL: optional,
    /**
     * Emails started per second by the send job: the provider's API limit (Resend's default is 2 to
     * 10 a second depending on the account; check its usage page). Each job call sends for about 12 s.
     */
    EMAIL_MAX_PER_SECOND: z.coerce.number().int().min(1).max(20).default(4),
    /** Public base URL of the shop, used for links in emails. */
    PUBLIC_SITE_URL: optional,
    /** Shared secret for the job routes (`Authorization: Bearer <secret>`). Routes refuse all calls without it. */
    CRON_SECRET: optional,
    /**
     * Proxies in front of the API, for the Express `trust proxy` setting (which makes `req.ip` the
     * visitor). Vercel: 1. Default: 1 in production, 0 otherwise (X-Forwarded-For is then ignored).
     */
    TRUST_PROXY: z.coerce.number().int().min(0).max(5).optional(),
  })
  .transform((env) => ({
    ...env,
    TRUST_PROXY: env.TRUST_PROXY ?? (env.NODE_ENV === 'production' ? 1 : 0),
  }))
  // Production refuses to start with settings that would otherwise fail quietly: no job secret
  // (the email job would never run), mail only written to the log but marked sent, or email
  // links pointing at localhost. A guessable job secret is as good as none (security review S1).
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
    const need = (path: keyof typeof env, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if (!env.CRON_SECRET) need('CRON_SECRET', 'is required in production');
    else if (env.CRON_SECRET.length < 32) {
      need('CRON_SECRET', 'must be at least 32 characters in production');
    }
    if (env.EMAIL_PROVIDER !== 'resend' && env.EMAIL_PROVIDER !== 'brevo') {
      need('EMAIL_PROVIDER', 'must be resend or brevo in production');
    }
    if (env.EMAIL_PROVIDER === 'resend' && !env.RESEND_API_KEY) {
      need('RESEND_API_KEY', 'is required when EMAIL_PROVIDER=resend');
    }
    if (env.EMAIL_PROVIDER === 'brevo' && !env.BREVO_API_KEY) {
      need('BREVO_API_KEY', 'is required when EMAIL_PROVIDER=brevo');
    }
    if (!env.EMAIL_FROM) need('EMAIL_FROM', 'is required in production');
    if (!env.PUBLIC_SITE_URL || !/^https:\/\/[^/]/.test(env.PUBLIC_SITE_URL)) {
      need('PUBLIC_SITE_URL', 'must be the https:// address of the shop in production');
    }
  });

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;

/** Parses process.env once. Throws (so the process exits) if anything is missing or invalid. */
export function getEnv(): Env {
  if (cached) return cached;
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    const problems = result.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  cached = result.data;
  return cached;
}
