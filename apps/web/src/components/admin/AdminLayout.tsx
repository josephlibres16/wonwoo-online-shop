import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import type { AdminPaymentStats } from '@wonwoo/shared';
import { useAuth } from '../../features/auth/context';
import { getPaymentStats } from '../../lib/admin';
import { useAsync } from '../../lib/useAsync';
import { Icon, cn } from '../ui';
import type { AdminOutletContext } from './context';

// The admin area's own shell (docs/design/admin-payment-verification.webp): a dark sidebar with a
// badge for receipts waiting, outside the customer site shell. Below `lg` the sidebar is a drawer.

interface NavItem {
  to: string;
  label: string;
  ownerOnly?: boolean;
  badge?: boolean;
}

const NAV: NavItem[] = [
  { to: '/admin/dashboard', label: 'Dashboard' },
  { to: '/admin/orders', label: 'Orders' },
  { to: '/admin/payments', label: 'Payments', badge: true },
  { to: '/admin/products', label: 'Products' },
  { to: '/admin/batches', label: 'Pre-orders & POB' },
  { to: '/admin/settings', label: 'Settings' },
  { to: '/admin/audit-log', label: 'Audit log', ownerOnly: true },
];

/** How often the badge and stat cards refresh on their own while the admin is open. */
const STATS_REFRESH_MS = 60_000;

function Logo() {
  return (
    <Link to="/admin/payments" className="flex items-center gap-3 leading-none">
      <span
        aria-hidden
        className="grid size-10 place-items-center rounded-full bg-primary text-lg font-extrabold text-white"
      >
        W
      </span>
      <span>
        <span className="block text-xl font-extrabold tracking-tight text-white">WONWOO</span>
        <span className="block text-[10px] font-semibold tracking-[0.35em] text-white/70">
          ADMIN
        </span>
      </span>
    </Link>
  );
}

function Sidebar({ stats, onNavigate }: { stats?: AdminPaymentStats; onNavigate?: () => void }) {
  const { profile, signOut } = useAuth();
  const isOwner = profile?.role === 'owner';
  return (
    <div className="flex h-full flex-col bg-ink px-4 py-6 text-white">
      <div className="px-2">
        <Logo />
      </div>
      <nav aria-label="Admin" className="mt-8 flex-1">
        <ul className="space-y-1">
          {NAV.filter((item) => !item.ownerOnly || isOwner).map((item) => (
            <li key={item.to}>
              <NavLink
                to={item.to}
                onClick={onNavigate}
                className={({ isActive }) =>
                  cn(
                    'flex items-center justify-between rounded-lg px-4 py-2.5 font-semibold transition-colors',
                    isActive ? 'bg-primary text-white' : 'text-white/80 hover:bg-white/10',
                  )
                }
              >
                {item.label}
                {item.badge && !!stats?.pendingCount && (
                  <span
                    className="min-w-7 rounded-full bg-white px-2 py-0.5 text-center text-xs font-extrabold text-primary"
                    aria-label={`${stats.pendingCount} receipts waiting`}
                  >
                    {stats.pendingCount > 99 ? '99+' : stats.pendingCount}
                  </span>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <div className="space-y-3 border-t border-white/10 px-2 pt-4 text-sm">
        <p className="truncate text-white/70" title={profile?.email ?? undefined}>
          {profile?.email}
          <span className="ml-1 text-white/50">({profile?.role})</span>
        </p>
        <div className="flex items-center gap-4">
          <Link to="/" className="font-semibold text-white/80 hover:text-white">
            Back to shop
          </Link>
          <button
            type="button"
            className="font-semibold text-white/80 hover:text-white"
            onClick={() => void signOut()}
          >
            Log out
          </button>
        </div>
      </div>
    </div>
  );
}

export function AdminLayout() {
  const stats = useAsync(getPaymentStats, 'admin-stats');
  const [menuOpen, setMenuOpen] = useState(false);

  // Keep the badge fresh without a reload: other staff clear the queue too.
  const { reload } = stats;
  useEffect(() => {
    const timer = window.setInterval(reload, STATS_REFRESH_MS);
    return () => window.clearInterval(timer);
    // `reload` changes identity every render; the interval only needs the latest one at tick time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the last good numbers on screen while a refresh is in flight (set while rendering, the
  // react.dev pattern for state that follows a changing value).
  const [lastStats, setLastStats] = useState<AdminPaymentStats>();
  if (stats.data && stats.data !== lastStats) setLastStats(stats.data);

  const context: AdminOutletContext = { stats: lastStats, reloadStats: reload };

  return (
    <div className="min-h-screen bg-page lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]">
      <aside className="hidden lg:sticky lg:top-0 lg:block lg:h-screen">
        <Sidebar stats={lastStats} />
      </aside>

      {/* Phone and tablet: a top bar and a drawer. */}
      <header className="sticky top-0 z-30 flex items-center gap-3 bg-ink px-4 py-3 text-white lg:hidden">
        <button
          type="button"
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={menuOpen}
          aria-controls="admin-drawer"
          onClick={() => setMenuOpen((v) => !v)}
        >
          <Icon name={menuOpen ? 'close' : 'menu'} size={26} />
        </button>
        <Logo />
        {!!lastStats?.pendingCount && (
          <Link
            to="/admin/payments"
            className="ml-auto rounded-full bg-primary px-3 py-1 text-xs font-extrabold"
          >
            {lastStats.pendingCount} to verify
          </Link>
        )}
      </header>
      {menuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" id="admin-drawer">
          <button
            type="button"
            aria-label="Close menu"
            className="absolute inset-0 bg-black/40"
            onClick={() => setMenuOpen(false)}
          />
          <div className="absolute inset-y-0 left-0 w-72 max-w-[85vw] shadow-xl">
            <Sidebar stats={lastStats} onNavigate={() => setMenuOpen(false)} />
          </div>
        </div>
      )}

      <main className="min-w-0 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        <Outlet context={context} />
      </main>
    </div>
  );
}
