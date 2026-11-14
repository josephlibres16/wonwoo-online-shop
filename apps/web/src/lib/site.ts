import { useEffect, useState } from 'react';
import type { PublicSite } from '@wonwoo/shared';
import { getPublicSite } from './adminShop';

// Public site settings (announcement, store closed, footer contact, Messenger link) from GET /site.
// One request per page load, shared by the top strip, footer and chat button. If it fails the shell
// keeps its built-in defaults: the shop never breaks because settings could not load.

let pending: Promise<PublicSite | null> | null = null;

function load(): Promise<PublicSite | null> {
  pending ??= getPublicSite().catch(() => {
    pending = null; // try again on the next mount
    return null;
  });
  return pending;
}

export function useSite(): PublicSite | null {
  const [site, setSite] = useState<PublicSite | null>(null);
  useEffect(() => {
    let cancelled = false;
    void load().then((s) => {
      if (!cancelled) setSite(s);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return site;
}
