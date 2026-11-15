import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AuthError, Session } from '@supabase/supabase-js';
import {
  meResponseSchema,
  type Profile,
  type ResetRequestInput,
  type SignInInput,
  type SignUpInput,
} from '@wonwoo/shared';
import { ApiError, apiFetch, apiSend } from '../../lib/api';
import { setRememberMe, supabase } from '../../lib/supabase';
import { AuthContext, type AuthContextValue } from './context';

/** Turns a Supabase Auth error into something a shopper can act on. */
export function authErrorMessage(error: AuthError | Error): string {
  const code = 'code' in error ? error.code : undefined;
  switch (code) {
    case 'invalid_credentials':
      return 'Wrong email or password.';
    case 'email_not_confirmed':
      return 'Please verify your email first. Check your inbox for the link.';
    case 'weak_password':
      return 'That password is too weak. Use at least 8 characters with letters and numbers.';
    case 'same_password':
      return 'Choose a password you have not used on this account before.';
    case 'over_request_rate_limit':
    case 'over_email_send_rate_limit':
      return 'Too many attempts. Please wait a few minutes and try again.';
    case 'user_already_exists':
    case 'email_exists':
      return 'An account with this email already exists. Try logging in.';
    default:
      return 'Something went wrong. Please try again.';
  }
}

type ProfileState = { userId: string; profile: Profile | null; failed: boolean };

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [sessionLoaded, setSessionLoaded] = useState(false);
  // Keyed by user id, so a stale profile is never shown for a different user (no reset-in-effect needed).
  const [profileState, setProfileState] = useState<ProfileState | null>(null);
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    // INITIAL_SESSION fires on subscribe. A session in the URL (email links) is never adopted.
    // Keep this callback synchronous: calling supabase methods inside it can deadlock the client.
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      setSessionLoaded(true);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id ?? null;

  // The profile (role, blocked) always comes from the API, which reads it fresh from the database.
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    apiFetch('/me')
      .then((body) => {
        if (!cancelled) {
          setProfileState({ userId, profile: meResponseSchema.parse(body).profile, failed: false });
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        // The account was deleted or the token is no longer accepted: end the session on this device
        // only (a global sign-out would log the person out everywhere). 503 and network errors are
        // temporary: show the retry screen instead of signing anyone out.
        if (error instanceof ApiError && error.status === 401) {
          void supabase.auth.signOut({ scope: 'local' }).then(({ error: signOutError }) => {
            if (signOutError && !cancelled)
              setProfileState({ userId, profile: null, failed: true });
          });
          return;
        }
        setProfileState({ userId, profile: null, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [userId, reloadCount]);

  const current = profileState && profileState.userId === userId ? profileState : null;
  const profile = current?.profile ?? null;

  const status: AuthContextValue['status'] = !sessionLoaded
    ? 'loading'
    : !session
      ? 'signedOut'
      : profile
        ? 'signedIn'
        : current?.failed
          ? 'error'
          : 'loading';

  const signIn = useCallback(async (input: SignInInput) => {
    setRememberMe(input.remember_me);
    const { error } = await supabase.auth.signInWithPassword({
      email: input.email,
      password: input.password,
    });
    return error ? authErrorMessage(error) : null;
  }, []);

  const signUp = useCallback(async (input: SignUpInput) => {
    // Supabase Auth keeps the first password when an address signs up twice before it is confirmed.
    // The API first drops a pending, never-confirmed account for this email, so nobody who signed up
    // with someone else's address can keep their own password on it (security review A2).
    try {
      await apiSend('POST', '/signups/prepare', { email: input.email });
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 429)
        return { error: 'Something went wrong. Please try again.', needsVerification: false };
      return {
        error: 'Too many attempts. Please wait a few minutes and try again.',
        needsVerification: false,
      };
    }
    const { data, error } = await supabase.auth.signUp({
      email: input.email,
      password: input.password,
      options: {
        data: { full_name: input.full_name, mobile: input.mobile, consent: input.consent },
        emailRedirectTo: `${window.location.origin}/auth/callback`,
      },
    });
    if (error) return { error: authErrorMessage(error), needsVerification: false };
    // With email confirmation on there is no session yet: the person must open the link first.
    return { error: null, needsVerification: !data.session };
  }, []);

  const signOut = useCallback(async () => {
    // This device only; the person's other devices stay signed in.
    await supabase.auth.signOut({ scope: 'local' });
  }, []);

  const requestPasswordReset = useCallback(async (input: ResetRequestInput) => {
    const { error } = await supabase.auth.resetPasswordForEmail(input.email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    return error ? authErrorMessage(error) : null;
  }, []);

  const reloadProfile = useCallback(() => {
    setProfileState(null);
    setReloadCount((n) => n + 1);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      session,
      profile,
      signIn,
      signUp,
      signOut,
      requestPasswordReset,
      reloadProfile,
    }),
    [status, session, profile, signIn, signUp, signOut, requestPasswordReset, reloadProfile],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
