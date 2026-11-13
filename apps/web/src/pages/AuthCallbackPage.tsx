import { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useAuth } from '../features/auth/context';
import { AuthCard, Notice, Screen } from '../features/auth/ui';
import { readAuthLinkError } from '../lib/supabase';

// Landing page of the email verification link. Supabase puts the new session in the URL, the client
// signs in with it, and the person goes on to their account.
export function AuthCallbackPage() {
  const { status } = useAuth();
  const [linkError] = useState(readAuthLinkError);

  if (linkError) {
    return (
      <AuthCard title="Verification problem">
        <Notice tone="error">{linkError}</Notice>
        <p className="mt-4 text-center text-sm">
          <Link to="/login" className="font-semibold text-primary">
            Go to log in
          </Link>
        </p>
      </AuthCard>
    );
  }
  if (status === 'loading') return <Screen>Verifying…</Screen>;
  // Signed in, or signed in but the account failed to load (the account page offers a retry).
  if (status !== 'signedOut') return <Navigate to="/account" replace />;
  return <Navigate to="/login?verified=1" replace />;
}
