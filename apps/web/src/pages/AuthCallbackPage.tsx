import { Link, Navigate } from 'react-router-dom';
import { useAuth } from '../features/auth/context';
import { AuthCard, Notice, Screen } from '../features/auth/ui';
import { readAuthLink } from '../lib/supabase';

// Landing page of the email verification link. The link confirms the email at Supabase; it does not
// sign this browser in (a crafted link could otherwise sign a visitor into someone else's account).
// The person logs in with their password next.
export function AuthCallbackPage() {
  const { status } = useAuth();
  const link = readAuthLink();

  if (link.error) {
    return (
      <AuthCard title="Verification problem">
        <Notice tone="error">{link.error}</Notice>
        <p className="mt-4 text-center text-sm">
          <Link to="/login" className="font-semibold text-primary">
            Go to log in
          </Link>
        </p>
      </AuthCard>
    );
  }
  if (status === 'loading') return <Screen>Verifying…</Screen>;
  // Already signed in on this browser with their own login: carry on to the account.
  if (status !== 'signedOut') return <Navigate to="/account" replace />;
  return <Navigate to="/login?verified=1" replace />;
}
