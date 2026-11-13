import { Link, useLocation } from 'react-router-dom';
import { cn } from '../ui';
import { defaultCategories, isNavActive, type NavCategory } from './nav';

/** White category bar under the header (desktop). On phones the same links live in the slide-out menu. */
export function CategoryBar({ categories = defaultCategories }: { categories?: NavCategory[] }) {
  const { pathname, search } = useLocation();
  return (
    <nav aria-label="Categories" className="hidden border-b border-line bg-white md:block">
      <ul className="mx-auto flex max-w-7xl gap-6 overflow-x-auto px-4">
        {categories.map((c) => {
          const active = isNavActive(c.to, pathname, search);
          return (
            <li key={c.to}>
              <Link
                to={c.to}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'block whitespace-nowrap border-b-2 py-3 text-sm font-semibold hover:text-primary',
                  active ? 'border-primary text-primary' : 'border-transparent',
                )}
              >
                {c.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
