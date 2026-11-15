import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { newPasswordSchema } from '@wonwoo/shared';
import { useAuth } from '../features/auth/context';
import {
  AuthCard,
  Notice,
  Screen,
  SubmitButton,
  TextField,
  fieldErrors,
} from '../features/auth/ui';
import { authErrorMessage } from '../features/auth/AuthProvider';
import { readAuthLink, setPasswordWithLink } from '../lib/supabase';

// The reset email link lands here with a one-time session in the URL. It is used once, in memory, to
// set the new password; the browser is never signed in by a link. The person then logs in.
export function ResetPasswordPage() {
  const { status } = useAuth();
  const navigate = useNavigate();
  const link = readAuthLink();
  const linkError = link.error;
  const usable = link.type === 'recovery' && !!link.accessToken && !!link.refreshToken;
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const parsed = newPasswordSchema.safeParse({
      password: form.get('password'),
      confirm: form.get('confirm'),
    });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    setFormError(null);
    setBusy(true);
    const error = await setPasswordWithLink(parsed.data.password);
    if (error) {
      setBusy(false);
      setFormError(
        'code' in error ? authErrorMessage(error) : 'This reset link can no longer be used.',
      );
      return;
    }
    navigate('/login?reset=1', { replace: true });
  }

  return (
    <AuthCard title="Choose a new password">
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {formError && <Notice tone="error">{formError}</Notice>}
        <TextField
          id="password"
          name="password"
          type="password"
          label="New password"
          autoComplete="new-password"
          hint="At least 8 characters, with letters and numbers."
          error={errors.password}
        />
        <TextField
          id="confirm"
          name="confirm"
          type="password"
          label="Confirm new password"
          autoComplete="new-password"
          error={errors.confirm}
        />
        <SubmitButton busy={busy}>Save new password</SubmitButton>
      </form>
    </AuthCard>
  );
}
