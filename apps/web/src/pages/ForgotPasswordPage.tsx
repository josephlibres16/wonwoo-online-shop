import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { resetRequestSchema } from '@wonwoo/shared';
import { useAuth } from '../features/auth/context';
import { AuthCard, Notice, SubmitButton, TextField, fieldErrors } from '../features/auth/ui';

export function ForgotPasswordPage() {
  const { requestPasswordReset } = useAuth();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = resetRequestSchema.safeParse({
      email: new FormData(event.currentTarget).get('email'),
    });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    setFormError(null);
    setBusy(true);
    const error = await requestPasswordReset(parsed.data);
    setBusy(false);
    if (error) setFormError(error);
    else setSent(true);
  }

  return (
    <AuthCard
      title="Forgot your password?"
      subtitle="We will email you a link to choose a new one."
    >
      {sent ? (
        // The same message whether or not the email has an account, so this page cannot be used to find out who is registered.
        <Notice tone="success">
          If an account exists for that email, a reset link is on its way.
        </Notice>
      ) : (
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {formError && <Notice tone="error">{formError}</Notice>}
          <TextField
            id="email"
            name="email"
            type="email"
            label="Email"
            autoComplete="email"
            error={errors.email}
          />
          <SubmitButton busy={busy}>Send reset link</SubmitButton>
        </form>
      )}
      <p className="mt-5 text-center text-sm">
        <Link to="/login" className="font-semibold text-primary">
          Back to log in
        </Link>
      </p>
    </AuthCard>
  );
}
