import { z } from 'zod';

export const userRoleSchema = z.enum(['customer', 'staff', 'owner']);
export type UserRole = z.infer<typeof userRoleSchema>;

/** Philippine mobile number: 09XXXXXXXXX, +639XXXXXXXXX or 639XXXXXXXXX. Stored as 09XXXXXXXXX. */
export const phMobileSchema = z
  .string()
  .trim()
  .transform((value) => value.replace(/[\s-]/g, ''))
  .pipe(z.string().regex(/^(?:\+?63|0)9\d{9}$/, 'Enter a valid mobile number, e.g. 0917 123 4567'))
  .transform((value) => `0${value.slice(-10)}`);

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email'));

/** Same rules as supabase/config.toml: 8+ characters with letters and digits (72 is bcrypt's limit). */
export const passwordSchema = z
  .string()
  .min(8, 'Use at least 8 characters')
  .max(72, 'Use at most 72 characters')
  .regex(/[A-Za-z]/, 'Include at least one letter')
  .regex(/\d/, 'Include at least one number');

export const fullNameSchema = z
  .string()
  .trim()
  .min(2, 'Enter your full name')
  .max(100, 'Name is too long');

export const signUpSchema = z.object({
  full_name: fullNameSchema,
  mobile: phMobileSchema,
  email: emailSchema,
  // No password: it is chosen from the confirmation email link (security review X1).
  // Data Privacy Act consent. The literal true is what the database trigger accepts.
  consent: z.literal(true, { error: 'You need to agree to the Privacy Policy to sign up' }),
});
export type SignUpInput = z.infer<typeof signUpSchema>;

export const signInSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password'),
  remember_me: z.boolean().default(true),
});
export type SignInInput = z.infer<typeof signInSchema>;

export const resetRequestSchema = z.object({ email: emailSchema });
export type ResetRequestInput = z.infer<typeof resetRequestSchema>;

export const newPasswordSchema = z
  .object({ password: passwordSchema, confirm: z.string() })
  .refine((v) => v.password === v.confirm, {
    path: ['confirm'],
    error: 'Passwords do not match',
  });
export type NewPasswordInput = z.infer<typeof newPasswordSchema>;

/** What the API returns for the signed-in user. */
export const profileSchema = z.object({
  id: z.uuid(),
  email: z.string().nullable(),
  full_name: z.string().nullable(),
  mobile: z.string().nullable(),
  role: userRoleSchema,
  is_blocked: z.boolean(),
  consent_at: z.string().nullable(),
});
export type Profile = z.infer<typeof profileSchema>;

export const meResponseSchema = z.object({ profile: profileSchema });
export type MeResponse = z.infer<typeof meResponseSchema>;

/**
 * PATCH /me. Strict: unknown keys (role, is_blocked, email...) are rejected, not ignored,
 * so a tampered request fails loudly instead of silently half-working.
 */
export const updateProfileSchema = z
  .object({
    full_name: fullNameSchema.optional(),
    mobile: phMobileSchema.optional(),
  })
  .strict()
  .refine((v) => v.full_name !== undefined || v.mobile !== undefined, {
    error: 'Nothing to update',
  });
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
