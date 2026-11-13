import { createClient } from '@supabase/supabase-js';

// Auth only. All data reads and writes go through the API.

const REMEMBER_KEY = 'ww.remember';
const RECOVERY_KEY = 'ww.recovery';
const memory = new Map<string, string>();

/**
 * A password-reset email link opens the site with `#...&type=recovery`. Only a session that came from
 * such a link may set a new password without the old one, so the page that does it checks this flag.
 * It is captured here, at module load, before supabase-js reads and clears the URL hash.
 */
export function setRecoveryFlag(on: boolean): void {
  try {
    if (on) sessionStorage.setItem(RECOVERY_KEY, '1');
    else sessionStorage.removeItem(RECOVERY_KEY);
  } catch {
    // Storage blocked: the PASSWORD_RECOVERY event still sets it in memory (see AuthProvider).
  }
}

export function readRecoveryFlag(): boolean {
  try {
    return sessionStorage.getItem(RECOVERY_KEY) === '1';
  } catch {
    return false;
  }
}

if (new URLSearchParams(window.location.hash.replace(/^#/, '')).get('type') === 'recovery') {
  setRecoveryFlag(true);
}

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
      // Email verification and password-reset links arrive with the session in the URL.
      detectSessionInUrl: true,
    },
  },
);

/** An error Supabase put in the link (expired or already-used email link), e.g. `#error_code=otp_expired`. */
export function readAuthLinkError(): string | null {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const code = params.get('error_code');
  if (!code && !params.get('error')) return null;
  if (code === 'otp_expired')
    return 'This link has expired or was already used. Request a new one.';
  return params.get('error_description')?.replace(/\+/g, ' ') ?? 'This link is not valid.';
}
