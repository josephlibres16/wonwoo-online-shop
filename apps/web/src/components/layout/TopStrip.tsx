import { Link } from 'react-router-dom';
import { quickLinks } from './nav';

/** Near-black strip above the header: editable announcement on the left, quick links on the right. */
export function TopStrip({ announcement }: { announcement?: string }) {
  return (
    <div className="bg-ink text-xs text-white">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-2">
        <p className="truncate">
          {announcement ?? 'Nationwide shipping · New pre-orders every week'}
        </p>
        <nav aria-label="Quick links" className="hidden shrink-0 gap-3 sm:flex">
          {quickLinks.map((link) => (
            <Link key={link.to} to={link.to} className="hover:underline">
              {link.label}
            </Link>
          ))}
        </nav>
      </div>
    </div>
  );
}
