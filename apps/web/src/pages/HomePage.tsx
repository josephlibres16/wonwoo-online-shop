import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatPeso } from '@wonwoo/shared';
import { useAuth } from '../features/auth/context';
import { getHealth } from '../lib/api';

export function HomePage() {
  const [api, setApi] = useState<'checking' | 'ok' | 'down'>('checking');
  const { status, profile } = useAuth();

  useEffect(() => {
    getHealth()
      .then(() => setApi('ok'))
      .catch(() => setApi('down'));
  }, []);

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-4xl font-extrabold text-primary">Wonwoo Online Shop</h1>
      <p>K-pop merch, pre-orders and on-hand items. Coming soon.</p>
      <nav className="flex gap-4 font-semibold text-primary">
        {status === 'signedIn' ? (
          <>
            <Link to="/account">{profile?.full_name ?? 'My account'}</Link>
            {profile && profile.role !== 'customer' && <Link to="/admin">Admin</Link>}
          </>
        ) : (
          <>
            <Link to="/login">Log in</Link>
            <Link to="/signup">Sign up</Link>
          </>
        )}
      </nav>
      <p className="text-sm text-neutral-500">
        Sample price: {formatPeso(129900)} · API: {api}
      </p>
    </main>
  );
}
