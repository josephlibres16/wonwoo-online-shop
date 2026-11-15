import { useState, type FormEvent } from 'react';
import { newPasswordSchema } from '@wonwoo/shared';
import { setPasswordWithLink } from '../../lib/supabase';
import { authErrorMessage } from './AuthProvider';
import { Notice, SubmitButton, TextField, fieldErrors } from './ui';

/**
 * Sets the password with the one-time session an email link carried (sign-up confirmation or reset).
 * The browser is not signed in by it; `onDone` runs once the password is saved.
 */
export function SetPasswordForm({
  submitLabel,
  onDone,
}: {
  submitLabel: string;
  onDone: () => void;
}) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
      setFormError('code' in error ? authErrorMessage(error) : 'This link can no longer be used.');
      return;
    }
    onDone();
  }

  return (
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
      <SubmitButton busy={busy}>{submitLabel}</SubmitButton>
    </form>
  );
}
