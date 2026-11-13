import { useEffect, useState } from 'react';
import { formatPeso } from '@wonwoo/shared';
import { getHealth } from '../lib/api';

export function HomePage() {
  const [api, setApi] = useState<'checking' | 'ok' | 'down'>('checking');

  useEffect(() => {
    getHealth()
      .then(() => setApi('ok'))
      .catch(() => setApi('down'));
  }, []);

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-4xl font-extrabold text-primary">Wonwoo Online Shop</h1>
      <p>K-pop merch, pre-orders and on-hand items. Coming soon.</p>
      <p className="text-sm text-neutral-500">
        Sample price: {formatPeso(129900)} · API: {api}
      </p>
    </main>
  );
}
