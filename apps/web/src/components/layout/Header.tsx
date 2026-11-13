import { Link } from 'react-router-dom';
import { useAuth } from '../../features/auth/context';
import { useCart } from '../../features/cart/context';
import { Icon, type IconName } from '../ui';
import { SearchBox } from './SearchBox';

function HeaderAction({
  to,
  icon,
  label,
  badge,
}: {
  to: string;
  icon: IconName;
  label: string;
  badge?: number;
}) {
  return (
    <Link to={to} className="flex flex-col items-center gap-0.5 text-xs font-semibold">
      <span className="relative">
        <Icon name={icon} size={22} />
        {badge ? (
          <span className="absolute -right-2 -top-2 grid min-w-4 place-items-center rounded-full bg-ink px-1 text-[10px] font-bold leading-4">
            {badge}
          </span>
        ) : null}
      </span>
      <span className="hidden sm:inline">{label}</span>
    </Link>
  );
}

/** Pink header: logo, search, account and cart. Wishlist arrives in phase 2 of the product. */
export function Header({
  onToggleMenu,
  menuOpen,
}: {
  onToggleMenu: () => void;
  menuOpen: boolean;
}) {
  const { status, profile } = useAuth();
  const { count: cartCount } = useCart();
  const account =
    status === 'signedIn'
      ? { to: '/account', label: profile?.full_name?.split(' ')[0] ?? 'Account' }
      : { to: '/login', label: 'Log in' };

  return (
    <header className="bg-primary text-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3 md:flex-nowrap md:py-4">
        <button
          type="button"
          className="md:hidden"
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={menuOpen}
          aria-controls="mobile-menu"
          onClick={onToggleMenu}
        >
          <Icon name={menuOpen ? 'close' : 'menu'} size={26} />
        </button>

        <Link to="/" className="shrink-0 leading-none">
          <span className="block text-2xl font-extrabold tracking-tight">WONWOO</span>
          <span className="block text-[10px] font-semibold tracking-[0.3em]">ONLINE SHOP</span>
        </Link>

        <SearchBox />

        <nav aria-label="Account and cart" className="ml-auto flex items-center gap-5 md:ml-0">
          <HeaderAction to={account.to} icon="user" label={account.label} />
          <HeaderAction to="/cart" icon="bag" label={`Cart (${cartCount})`} badge={cartCount} />
        </nav>
      </div>
    </header>
  );
}
