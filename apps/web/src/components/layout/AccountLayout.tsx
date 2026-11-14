import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../../features/auth/context';
import { cn } from '../ui';

// The customer account area (spec §13): a sidebar on desktop, a scrolling tab strip on phones.

const links = [
  { to: '/account/orders', label: 'My orders' },
  { to: '/account/addresses', label: 'Addresses' },
  { to: '/account/settings', label: 'Account settings' },
];

const linkClass = (active: boolean) =>
  cn(
    'whitespace-nowrap rounded-lg px-3 py-2 text-sm font-bold lg:block',
    active ? 'bg-primary text-white' : 'text-ink hover:bg-primary-soft',
  );

export function AccountLayout() {
  const { profile, signOut } = useAuth();
  return (
    <div className="grid grid-cols-1 items-start gap-4 py-2 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-6">
      <aside className="min-w-0 rounded-card border border-line bg-white p-3 shadow-card lg:sticky lg:top-4">
        <div className="mb-2 hidden px-3 pb-2 lg:block">
          <p className="truncate font-extrabold">{profile?.full_name ?? 'My account'}</p>
          <p className="truncate text-xs text-muted">{profile?.email}</p>
        </div>
        <nav aria-label="Account" className="flex gap-1 overflow-x-auto lg:flex-col">
          {links.map((l) => (
            <NavLink key={l.to} to={l.to} className={({ isActive }) => linkClass(isActive)}>
              {l.label}
            </NavLink>
          ))}
          <span
            className="flex items-center gap-2 whitespace-nowrap px-3 py-2 text-sm font-bold text-muted"
            aria-disabled="true"
          >
            Wishlist
            <span className="rounded bg-page px-1.5 py-0.5 text-[10px] uppercase">Soon</span>
          </span>
          {profile && profile.role !== 'customer' && (
            <NavLink to="/admin" className={({ isActive }) => linkClass(isActive)}>
              Admin panel
            </NavLink>
          )}
          <button
            type="button"
            onClick={() => void signOut()}
            className="whitespace-nowrap rounded-lg px-3 py-2 text-left text-sm font-bold text-ink hover:bg-primary-soft"
          >
            Log out
          </button>
        </nav>
      </aside>
      <main className="min-w-0">
        <Outlet />
      </main>
    </div>
  );
}
