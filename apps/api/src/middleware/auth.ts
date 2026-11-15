import { isAuthRetryableFetchError } from '@supabase/supabase-js';
import type { RequestHandler } from 'express';
import { profileSchema, type Profile, type UserRole } from '@wonwoo/shared';
import { userClient } from '../db/userClient.js';
import { HttpError } from './errorHandler.js';

/** Who is calling. Set by `authenticate`. Always loaded fresh from `profiles`, never from the token. */
export interface AuthContext {
  userId: string;
  role: UserRole;
  isBlocked: boolean;
  profile: Profile;
}

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
  }
}

/** The caller's auth context. Throws if `authenticate` did not run (a wiring bug, not a client error). */
export function getAuth(req: { auth?: AuthContext }): AuthContext {
  if (!req.auth) throw new Error('authenticate middleware is missing on this route');
  return req.auth;
}

const unauthenticated = () => new HttpError(401, 'unauthenticated', 'Sign in to continue');
const authUnavailable = () =>
  new HttpError(503, 'auth_unavailable', 'Sign-in is temporarily unavailable. Please try again.');

/**
 * Verifies the bearer token, then loads the caller's profile on every request, so a demoted,
 * blocked or deleted account loses access at once instead of when the token expires (§2).
 * The profile is read as the caller (reads run as the caller): RLS lets everyone read their own row.
 */
export const authenticate: RequestHandler = async (req, _res, next) => {
  const token = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
  if (!token) throw unauthenticated();

  const client = userClient(req);
  let claimsResult: Awaited<ReturnType<typeof client.auth.getClaims>>;
  try {
    claimsResult = await client.auth.getClaims(token);
  } catch {
    throw authUnavailable(); // network failure reaching Supabase Auth
  }
  const { data, error } = claimsResult;
  // Auth being briefly unreachable is not the user's fault: 503 (the web app retries) rather than
  // a 401, which would make the web app end their session.
  if (error && isAuthRetryableFetchError(error)) throw authUnavailable();
  const claims = data?.claims;
  // The anon key is also a valid JWT: it has no `sub` and role "anon", so it must not pass.
  // Anonymous sign-ins are switched off in Auth; if they were ever enabled, they must not pass either.
  if (error || !claims?.sub || claims.role !== 'authenticated' || claims.is_anonymous === true)
    throw unauthenticated();

  const { data: row, error: profileError } = await client
    .from('profiles')
    .select('id, email, full_name, mobile, role, is_blocked, consent_at, deleted_at')
    .eq('id', claims.sub)
    .maybeSingle();
  // PGRST301: PostgREST rejected the token itself (expired or revoked since getClaims).
  if (profileError?.code === 'PGRST301') throw unauthenticated();
  if (profileError) throw profileError;
  if (!row || row.deleted_at) throw unauthenticated();

  const profile = profileSchema.parse({
    id: row.id,
    email: row.email,
    full_name: row.full_name,
    mobile: row.mobile,
    role: row.role,
    is_blocked: row.is_blocked,
    consent_at: row.consent_at,
  });
  req.auth = { userId: profile.id, role: profile.role, isBlocked: profile.is_blocked, profile };
  next();
};

/**
 * Use after `authenticate`. 'staff' lets staff and owners in; 'owner' only owners.
 * Blocked staff are refused, matching `private.is_staff()` in the database.
 */
export function requireRole(minimum: 'staff' | 'owner'): RequestHandler {
  return (req, _res, next) => {
    const auth = getAuth(req);
    const allowed = minimum === 'owner' ? auth.role === 'owner' : auth.role !== 'customer';
    if (!allowed || auth.isBlocked)
      throw new HttpError(403, 'forbidden', 'You do not have access to this');
    next();
  };
}

/** Use after `authenticate` on routes that spend money or stock: blocked customers can log in and look, not buy. */
export const requireNotBlocked: RequestHandler = (req, _res, next) => {
  if (getAuth(req).isBlocked) {
    throw new HttpError(403, 'account_blocked', 'This account cannot do that. Contact the shop.');
  }
  next();
};
