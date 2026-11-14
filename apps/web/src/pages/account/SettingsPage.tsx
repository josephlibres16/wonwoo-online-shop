import { useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { emailSchema, fullNameSchema, passwordSchema, phMobileSchema } from '@wonwoo/shared';
import { Button, Card, Notice, TextField, useToast } from '../../components/ui';
import { authErrorMessage } from '../../features/auth/AuthProvider';
import { useAuth } from '../../features/auth/context';
import { deleteAccount, updateProfile } from '../../lib/account';
import { ApiError } from '../../lib/api';
import { supabase } from '../../lib/supabase';

type Errors = Record<string, string>;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <h2 className="text-xl font-extrabold">{title}</h2>
      <div className="mt-3">{children}</div>
    </Card>
  );
}

/** Checks the current password with Supabase before a sensitive change (a stolen token is not enough). */
async function confirmPassword(email: string, password: string): Promise<string | null> {
  if (!password) return 'Enter your current password';
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (!error) return null;
  return error.code === 'invalid_credentials'
    ? 'That password is not right.'
    : authErrorMessage(error);
}

function ProfileSection() {
  const { profile, reloadProfile } = useAuth();
  const toast = useToast();
  const [name, setName] = useState(profile?.full_name ?? '');
  const [mobile, setMobile] = useState(profile?.mobile ?? '');
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const n = fullNameSchema.safeParse(name);
    const m = phMobileSchema.safeParse(mobile);
    if (!n.success || !m.success) {
      setErrors({
        ...(n.success ? {} : { name: n.error.issues[0]!.message }),
        ...(m.success ? {} : { mobile: m.error.issues[0]!.message }),
      });
      return;
    }
    setErrors({});
    setFormError(null);
    setBusy(true);
    try {
      await updateProfile({ full_name: n.data, mobile: m.data });
      reloadProfile();
      toast('Profile saved');
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'We could not save your details.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title="Your details">
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <TextField
          id="set-name"
          label="Full name"
          autoComplete="name"
          value={name}
          error={errors.name}
          onChange={(e) => setName(e.target.value)}
        />
        <TextField
          id="set-mobile"
          label="Mobile number"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={mobile}
          error={errors.mobile}
          onChange={(e) => setMobile(e.target.value)}
        />
        {formError && (
          <div className="sm:col-span-2">
            <Notice tone="error">{formError}</Notice>
          </div>
        )}
        <div className="sm:col-span-2">
          <Button type="submit" busy={busy}>
            Save changes
          </Button>
        </div>
      </form>
    </Section>
  );
}

function EmailSection() {
  const { profile } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setDone(null);
    const parsed = emailSchema.safeParse(email);
    if (!parsed.success) return setErrors({ email: parsed.error.issues[0]!.message });
    if (parsed.data === profile?.email) return setErrors({ email: 'That is already your email.' });
    setErrors({});
    setBusy(true);
    const wrong = profile?.email ? await confirmPassword(profile.email, password) : 'Sign in again';
    if (wrong) {
      setBusy(false);
      return setErrors({ password: wrong });
    }
    const { error } = await supabase.auth.updateUser(
      { email: parsed.data },
      { emailRedirectTo: `${window.location.origin}/auth/callback` },
    );
    setBusy(false);
    if (error) return setErrors({ email: authErrorMessage(error) });
    setPassword('');
    setEmail('');
    setDone(`We sent a confirmation link to ${parsed.data}. Your email changes once you open it.`);
  }

  return (
    <Section title="Email">
      <p className="text-sm text-muted">
        Signed in as <strong className="text-ink">{profile?.email}</strong>
      </p>
      <form onSubmit={submit} className="mt-3 grid gap-4 sm:grid-cols-2" noValidate>
        <TextField
          id="set-email"
          label="New email"
          type="email"
          autoComplete="email"
          value={email}
          error={errors.email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <TextField
          id="set-email-password"
          label="Current password"
          type="password"
          autoComplete="current-password"
          value={password}
          error={errors.password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {done && (
          <div className="sm:col-span-2">
            <Notice tone="success">{done}</Notice>
          </div>
        )}
        <div className="sm:col-span-2">
          <Button type="submit" busy={busy}>
            Change email
          </Button>
        </div>
      </form>
    </Section>
  );
}

function PasswordSection() {
  const { profile } = useAuth();
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = passwordSchema.safeParse(next);
    const found: Errors = {};
    if (!parsed.success) found.next = parsed.error.issues[0]!.message;
    else if (next !== confirm) found.confirm = 'The passwords do not match';
    if (Object.keys(found).length) return setErrors(found);
    setErrors({});
    setBusy(true);
    const wrong = profile?.email ? await confirmPassword(profile.email, current) : 'Sign in again';
    if (wrong) {
      setBusy(false);
      return setErrors({ current: wrong });
    }
    const { error } = await supabase.auth.updateUser({ password: next });
    setBusy(false);
    if (error) return setErrors({ next: authErrorMessage(error) });
    setCurrent('');
    setNext('');
    setConfirm('');
    toast('Password changed');
  }

  return (
    <Section title="Password">
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <div className="sm:col-span-2">
          <TextField
            id="set-pw-current"
            label="Current password"
            type="password"
            autoComplete="current-password"
            value={current}
            error={errors.current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </div>
        <TextField
          id="set-pw-new"
          label="New password"
          type="password"
          autoComplete="new-password"
          hint="8+ characters with letters and numbers"
          value={next}
          error={errors.next}
          onChange={(e) => setNext(e.target.value)}
        />
        <TextField
          id="set-pw-confirm"
          label="Confirm new password"
          type="password"
          autoComplete="new-password"
          value={confirm}
          error={errors.confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
        <div className="sm:col-span-2">
          <Button type="submit" busy={busy}>
            Change password
          </Button>
        </div>
      </form>
    </Section>
  );
}

function DeleteSection() {
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!password) return setError('Enter your password to confirm.');
    setError(null);
    setBusy(true);
    try {
      await deleteAccount({ password });
      await signOut();
      toast('Your account was deleted');
      navigate('/', { replace: true });
    } catch (err) {
      setBusy(false);
      setError(
        err instanceof ApiError
          ? err.message
          : 'We could not delete your account. Please try again.',
      );
    }
  }

  return (
    <Section title="Privacy and account deletion">
      <p className="text-sm text-muted">
        Under the Data Privacy Act you can ask us to remove your personal details. We delete your
        name, mobile number, email, saved addresses and login. Your past orders and payments stay in
        our records without any personal details, because we need them for accounting.
      </p>
      <p className="mt-2 text-sm text-muted">
        You can delete your account once every order is delivered or cancelled. This cannot be
        undone.
      </p>
      {!open ? (
        <div className="mt-3">
          <Button variant="secondary" onClick={() => setOpen(true)}>
            Delete my account
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="mt-4 max-w-sm space-y-3" noValidate>
          <TextField
            id="set-delete-password"
            label="Type your password to confirm"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {error && <Notice tone="error">{error}</Notice>}
          <div className="flex gap-2">
            <Button type="submit" variant="danger" busy={busy}>
              Permanently delete my account
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setOpen(false);
                setPassword('');
                setError(null);
              }}
            >
              Keep my account
            </Button>
          </div>
        </form>
      )}
    </Section>
  );
}

/** Spec §17: details, email, password, and the right to have the account deleted. */
export function SettingsPage() {
  return (
    <div>
      <title>Account settings — Wonwoo Online Shop</title>
      <h1 className="text-3xl font-extrabold">Account settings</h1>
      <div className="mt-4 space-y-4">
        <ProfileSection />
        <EmailSection />
        <PasswordSection />
        <DeleteSection />
      </div>
    </div>
  );
}
