import { createContext, useContext } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { Profile, ResetRequestInput, SignInInput, SignUpInput } from '@wonwoo/shared';

export interface AuthContextValue {
  /** loading: checking the session / loading the profile. error: signed in but the profile could not load. */
  status: 'loading' | 'signedOut' | 'signedIn' | 'error';
  session: Session | null;
  profile: Profile | null;
  /** True only for a session that came from a password-reset email link. */
  recovery: boolean;
  /** Each action returns an error message to show, or null on success. */
  signIn: (input: SignInInput) => Promise<string | null>;
  signUp: (input: SignUpInput) => Promise<{ error: string | null; needsVerification: boolean }>;
  signOut: () => Promise<void>;
  requestPasswordReset: (input: ResetRequestInput) => Promise<string | null>;
  updatePassword: (password: string) => Promise<string | null>;
  reloadProfile: () => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>');
  return value;
}
