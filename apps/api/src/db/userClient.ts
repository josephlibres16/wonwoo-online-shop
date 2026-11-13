import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Request } from 'express';
import { getEnv } from '../config/env.js';

/**
 * Supabase client that runs as the caller: the anon key plus the caller's JWT,
 * so RLS applies. Use for all reads. Never cache it across requests.
 */
export function userClient(req: Request): SupabaseClient {
  const env = getEnv();
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  return createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    global: { headers: token ? { Authorization: `Bearer ${token}` } : {} },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
