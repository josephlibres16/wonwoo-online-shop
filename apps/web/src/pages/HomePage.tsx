import { useEffect, useState } from 'react';
import { formatPeso } from '@wonwoo/shared';
import { getHealth } from '../lib/api';

// Placeholder inside the shared layout. The real home page (hero, cut-off countdown, artists,
// best sellers) is built in phase 5.
export function HomePage() {
  const [api, setApi] = useState<'checking' | 'ok' | 'down'>('checking');

  useEffect(() => {
    getHealth()
      .then(() => setApi('ok'))
      .catch(() => setApi('down'));
  }, []);

  return (
    <div className="mx-auto flex max-w-3xl flex-col items-center gap-4 py-16 text-center">
      <h1 className="text-4xl font-extrabold text-primary">Wonwoo Online Shop</h1>
      <p>K-pop merch, pre-orders and on-hand items. Coming soon.</p>
      <p className="text-sm text-muted">
        Sample price: {formatPeso(129900)} · API: {api}
      </p>
    </div>
  );
}
