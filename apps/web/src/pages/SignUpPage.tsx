import { useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { signUpSchema } from '@wonwoo/shared';
import { useAuth } from '../features/auth/context';
import {
  AuthCard,
  Notice,
  Screen,
  SubmitButton,
  TextField,
  fieldErrors,
} from '../features/auth/ui';

export function SignUpPage() {
  const { status, signUp } = useAuth();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  if (status === 'loading') return <Screen>Loading…</Screen>;
  if (status !== 'signedOut') return <Navigate to="/account" replace />;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const parsed = signUpSchema.safeParse({
      full_name: form.get('full_name'),
      mobile: form.get('mobile'),
      email: form.get('email'),
      password: form.get('password'),
      consent: form.get('consent') === 'on',
    });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    setFormError(null);
    setBusy(true);
    const result = await signUp(parsed.data);
    setBusy(false);
    if (result.error) setFormError(result.error);
    else if (result.needsVerification) setSentTo(parsed.data.email);
    // Otherwise a session exists and the redirect above takes over.
  }

  if (sentTo) {
    return (
      <AuthCard title="Check your email">
        <Notice tone="success">
          We sent a verification link to <strong>{sentTo}</strong>. Open it to finish creating your
          account.
        </Notice>
        <p className="mt-4 text-sm text-neutral-600">
          Nothing there? Check your spam folder, or{' '}
          <button className="font-semibold text-primary" onClick={() => setSentTo(null)}>
            try again
          </button>
          .
        </p>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Create your account" subtitle="Pre-order and track your K-pop merch.">
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {formError && <Notice tone="error">{formError}</Notice>}
        <TextField
          id="full_name"
          name="full_name"
          label="Full name"
          autoComplete="name"
          error={errors.full_name}
        />
        <TextField
          id="mobile"
          name="mobile"
          type="tel"
          label="Mobile number"
          autoComplete="tel"
          placeholder="0917 123 4567"
          hint="We use it for delivery."
          error={errors.mobile}
        />
        <TextField
          id="email"
          name="email"
          type="email"
          label="Email"
          autoComplete="email"
          error={errors.email}
        />
        <TextField
          id="password"
          name="password"
          type="password"
          label="Password"
          autoComplete="new-password"
          hint="At least 8 characters, with letters and numbers."
          error={errors.password}
        />
        <div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="consent" className="mt-1" />
            <span>
              I agree to the{' '}
              <Link to="/pages/privacy" target="_blank" className="font-semibold text-primary">
                Privacy Policy
              </Link>{' '}
              and to my details being used to process my orders.
            </span>
          </label>
          {errors.consent && <p className="mt-1 text-sm text-red-700">{errors.consent}</p>}
        </div>
        <SubmitButton busy={busy}>Sign up</SubmitButton>
      </form>
      <p className="mt-5 text-center text-sm">
        Already have an account?{' '}
        <Link to="/login" className="font-semibold text-primary">
          Log in
        </Link>
      </p>
    </AuthCard>
  );
}
