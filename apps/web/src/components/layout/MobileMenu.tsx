import { Link } from 'react-router-dom';
import { Icon } from '../ui';
import { defaultCategories, quickLinks, type NavCategory } from './nav';

/** Slide-down menu for phones: categories plus the quick links from the top strip. */
export function MobileMenu({
  open,
  onNavigate,
  categories = defaultCategories,
}: {
  open: boolean;
  onNavigate: () => void;
  categories?: NavCategory[];
}) {
  if (!open) return null;
  return (
    <nav id="mobile-menu" aria-label="Menu" className="border-b border-line bg-white md:hidden">
      <ul className="divide-y divide-line">
        {[...categories, ...quickLinks].map((item) => (
          <li key={item.label}>
            <Link
              to={item.to}
              onClick={onNavigate}
              className="flex items-center justify-between px-4 py-3 font-semibold"
            >
              {item.label}
              <Icon name="chevronRight" size={16} className="text-muted" />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
