import type { ReactNode } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from './context';
import { Notice, Screen } from './ui';

/** Only same-site paths are valid redirect targets (blocks `?next=https://evil.example` and `//evil.example`). */
export function safeNext(next: string | null | undefined, fallback = '/'): string {
  if (!next || !next.startsWith('/')) return fallback;
  try {
    // Parse it the way the browser will: tabs and newlines are stripped and backslashes become
    // slashes, so `/\t/evil.com` and `/\evil.com` turn into other origins. Same origin only.
    const url = new URL(next, window.location.origin);
    if (url.origin !== window.location.origin) return fallback;
    return url.pathname + url.search + url.hash;
  } catch {
    return fallback;
  }
}

/** Wrap routes that need a signed-in user. Signed-out visitors go to /login and come back afterwards. */
export function RequireAuth({ children }: { children?: ReactNode }) {
  const { status, signOut, reloadProfile } = useAuth();
  const location = useLocation();

  if (status === 'loading') return <Screen>Loading…</Screen>;
  if (status === 'signedOut') {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  if (status === 'error') {
    return (
      <Screen>
        <Notice tone="error">We could not load your account.</Notice>
        <div className="mt-4 flex justify-center gap-3">
          <button
            className="rounded-lg bg-primary px-4 py-2 font-semibold text-white"
            onClick={reloadProfile}
          >
            Try again
          </button>
          <button
            className="rounded-lg border border-neutral-300 px-4 py-2 font-semibold"
            onClick={() => void signOut()}
          >
            Sign out
          </button>
        </div>
      </Screen>
    );
  }
  return <>{children ?? <Outlet />}</>;
}

/**
 * Wrap routes for staff ('staff' lets staff and owners in) or owners only. This only decides what the
 * UI shows; the API checks the role again on every request, so hiding a page is never the protection.
 */
export function RequireRole({ role, children }: { role: 'staff' | 'owner'; children?: ReactNode }) {
  return (
    <RequireAuth>
      <RoleGate role={role}>{children ?? <Outlet />}</RoleGate>
    </RequireAuth>
  );
}

function RoleGate({ role, children }: { role: 'staff' | 'owner'; children: ReactNode }) {
  const { profile } = useAuth();
  const allowed =
    !!profile &&
    !profile.is_blocked &&
    (role === 'owner' ? profile.role === 'owner' : profile.role !== 'customer');
  if (allowed) return <>{children}</>;
  return (
    <Screen>
      <h1 className="text-2xl font-extrabold">No access</h1>
      <p className="mt-2 text-neutral-600">Your account cannot open this page.</p>
      <Link to="/" className="mt-4 inline-block font-semibold text-primary">
        Back to the shop
      </Link>
    </Screen>
  );
}
