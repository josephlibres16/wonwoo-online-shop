import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../features/auth/context';
import { SetPasswordForm } from '../features/auth/SetPasswordForm';
import { AuthCard, Notice, Screen } from '../features/auth/ui';
import { readAuthLink } from '../lib/supabase';

// Landing page of the email verification link. The link confirms the email at Supabase; it does not
// sign this browser in (a crafted link could otherwise sign a visitor into someone else's account).
//
// A sign-up link asks for the password here (security review X1). Sign-up does not take a password:
// Supabase Auth keeps the first password when an address signs up twice before it is confirmed, so a
// password typed before the email was proven could be someone else's. Only the person who opens the
// link chooses it, and the person logs in with it next.
export function AuthCallbackPage() {
  const { status } = useAuth();
  const navigate = useNavigate();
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

  if (link.type === 'signup' && link.accessToken && link.refreshToken) {
    return (
      <AuthCard
        title="Choose your password"
        subtitle="Your email is verified. Set a password to finish creating your account."
      >
        <SetPasswordForm
          submitLabel="Create account"
          onDone={() => navigate('/login?verified=1', { replace: true })}
        />
      </AuthCard>
    );
  }

  // Already signed in on this browser with their own login: carry on to the account.
  if (status !== 'signedOut') return <Navigate to="/account" replace />;
  return <Navigate to="/login?verified=1" replace />;
}
