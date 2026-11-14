import { z } from 'zod';

const optional = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== '' ? v.trim() : undefined));

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3001),
  SUPABASE_URL: z.url(),
  SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),

  // Email (phase 11). All optional so local dev works without them: with nothing set, mail is only
  // written to the log. `mailpit` posts to Mailpit's HTTP send API (local Supabase: port 54324).
  EMAIL_PROVIDER: z.enum(['log', 'resend', 'brevo', 'mailpit']).optional().default('log'),
  EMAIL_FROM: optional,
  RESEND_API_KEY: optional,
  BREVO_API_KEY: optional,
  MAILPIT_URL: optional,
  /** Public base URL of the shop, used for links in emails. */
  PUBLIC_SITE_URL: optional,
  /** Shared secret for the job routes (`Authorization: Bearer <secret>`). Routes refuse all calls without it. */
  CRON_SECRET: optional,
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
