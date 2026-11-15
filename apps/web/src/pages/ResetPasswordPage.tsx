import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../features/auth/context';
import { SetPasswordForm } from '../features/auth/SetPasswordForm';
import { AuthCard, Notice, Screen } from '../features/auth/ui';
import { readAuthLink } from '../lib/supabase';

// The reset email link lands here with a one-time session in the URL. It is used once, in memory, to
// set the new password; the browser is never signed in by a link. The person then logs in.
export function ResetPasswordPage() {
  const { status } = useAuth();
  const navigate = useNavigate();
  const link = readAuthLink();
  const linkError = link.error;
  const usable = link.type === 'recovery' && !!link.accessToken && !!link.refreshToken;

  if (status === 'loading') return <Screen>Loading…</Screen>;

  // Only the session from a reset email may set a password here. A normal signed-in session must not
  // (a shared computer, a stolen token): that needs the current password, in account settings.
  if (!usable || linkError) {
    return (
      <AuthCard title="Reset link problem">
        <Notice tone="error">
          {linkError ?? 'This reset link is missing, expired or already used.'}
        </Notice>
        <p className="mt-4 text-center text-sm">
          <Link to="/forgot-password" className="font-semibold text-primary">
            Request a new link
          </Link>
        </p>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Choose a new password">
      <SetPasswordForm
        submitLabel="Save new password"
        onDone={() => navigate('/login?reset=1', { replace: true })}
      />
    </AuthCard>
  );
}
