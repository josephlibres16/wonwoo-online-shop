import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { signInSchema } from '@wonwoo/shared';
import { useAuth } from '../features/auth/context';
import { safeNext } from '../features/auth/guards';
import {
  AuthCard,
  Notice,
  Screen,
  SubmitButton,
  TextField,
  fieldErrors,
} from '../features/auth/ui';

export function LoginPage() {
  const { status, signIn } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'), '/account');

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (status === 'loading') return <Screen>Loading…</Screen>;
  if (status !== 'signedOut') return <Navigate to={next} replace />;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const parsed = signInSchema.safeParse({
      email: form.get('email'),
      password: form.get('password'),
      remember_me: form.get('remember_me') === 'on',
    });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    setFormError(null);
    setBusy(true);
    const error = await signIn(parsed.data);
    setBusy(false);
    if (error) setFormError(error);
    else navigate(next, { replace: true });
  }

  return (
    <AuthCard title="Log in" subtitle="Welcome back.">
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {params.get('verified') && (
          <Notice tone="success">Your account is ready. Log in with your password.</Notice>
        )}
        {params.get('reset') && (
          <Notice tone="success">Password updated. Log in with your new password.</Notice>
        )}
        {formError && <Notice tone="error">{formError}</Notice>}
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
          autoComplete="current-password"
          error={errors.password}
        />
        <div className="flex items-center justify-between text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" name="remember_me" defaultChecked /> Remember me
          </label>
          <Link to="/forgot-password" className="font-semibold text-primary">
            Forgot password?
          </Link>
        </div>
        <SubmitButton busy={busy}>Log in</SubmitButton>
      </form>
      <p className="mt-5 text-center text-sm">
        New here?{' '}
        <Link to="/signup" className="font-semibold text-primary">
          Create an account
        </Link>
      </p>
    </AuthCard>
  );
}
