import { createClient, type AuthError } from '@supabase/supabase-js';
import { parseAuthLink, type AuthLink } from './authLink';

// Auth only. All data reads and writes go through the API.

const REMEMBER_KEY = 'ww.remember';
const memory = new Map<string, string>();

/**
 * What an email link (verification, password reset, email change) put in the URL. It is read once,
 * here, and the hash is wiped straight away so the tokens do not stay in the address bar or history.
 *
 * The site never signs the browser in from a link (security review A1): a crafted link carrying an
 * attacker's session would otherwise sign a visitor into the attacker's account, which would then
 * collect the visitor's address and receipts. After verifying, the person logs in with their password;
 * a reset link is used once, in memory, to set the new password (see setPasswordWithLink).
 */
const authLink: AuthLink = parseAuthLink(window.location.hash);
if (authLink.present) {
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
}

export const readAuthLink = (): AuthLink => authLink;

/** True unless the person unticked "Remember me" at their last sign-in. */
function rememberMe(): boolean {
  try {
    return localStorage.getItem(REMEMBER_KEY) !== '0';
  } catch {
    return true;
  }
}

/** Remember me: the session lives in localStorage; without it, in sessionStorage (gone when the tab closes). */
export function setRememberMe(remember: boolean): void {
  try {
    localStorage.setItem(REMEMBER_KEY, remember ? '1' : '0');
  } catch {
    // Storage blocked (private mode): the in-memory fallback below keeps the session for this page load.
  }
}

function currentStorage(): Storage | null {
  try {
    return rememberMe() ? localStorage : sessionStorage;
  } catch {
    return null;
  }
}

const sessionStorageAdapter = {
  getItem(key: string): string | null {
    try {
      return currentStorage()?.getItem(key) ?? memory.get(key) ?? null;
    } catch {
      return memory.get(key) ?? null;
    }
  },
  setItem(key: string, value: string): void {
    // Switching the preference must not leave the session behind in the other store.
    try {
      const keep = currentStorage();
      for (const store of [localStorage, sessionStorage]) {
        if (store !== keep) store.removeItem(key);
      }
      if (keep) keep.setItem(key, value);
      else memory.set(key, value);
    } catch {
      memory.set(key, value);
    }
  },
  removeItem(key: string): void {
    memory.delete(key);
    try {
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    } catch {
      // nothing else to clear
    }
  },
};

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL ?? 'http://127.0.0.1:54321',
  import.meta.env.VITE_SUPABASE_ANON_KEY ?? 'anon-key-not-set',
  {
    auth: {
      storage: sessionStorageAdapter,
      persistSession: true,
      autoRefreshToken: true,
      // Never adopt a session from the URL (see authLink above).
      detectSessionInUrl: false,
    },
  },
);

/** An error Supabase put in the link (expired or already-used email link). */
export function readAuthLinkError(): string | null {
  return authLink.error;
}

/**
 * Sets the password with the session a password-reset or sign-up confirmation link carried. The
 * session lives only in a throwaway client that keeps nothing, so the browser is never signed in by
 * the link. Every session of the account is then ended (scope global), so nobody who knew an older
 * password stays signed in. Returns the Auth error, or null when the password was set.
 */
export async function setPasswordWithLink(password: string): Promise<AuthError | Error | null> {
  if (
    (authLink.type !== 'recovery' && authLink.type !== 'signup') ||
    !authLink.accessToken ||
    !authLink.refreshToken
  )
    return new Error('no password link');
  const once = createClient(
    import.meta.env.VITE_SUPABASE_URL ?? 'http://127.0.0.1:54321',
    import.meta.env.VITE_SUPABASE_ANON_KEY ?? 'anon-key-not-set',
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: 'ww.recovery-once',
      },
    },
  );
  const { error: sessionError } = await once.auth.setSession({
    access_token: authLink.accessToken,
    refresh_token: authLink.refreshToken,
  });
  if (sessionError) return sessionError;
  const { error } = await once.auth.updateUser({ password });
  // End the account's sessions once the password is set (only the link's own one if it failed); the
  // new password is used from here on.
  await once.auth.signOut({ scope: error ? 'local' : 'global' }).catch(() => undefined);
  return error;
}
