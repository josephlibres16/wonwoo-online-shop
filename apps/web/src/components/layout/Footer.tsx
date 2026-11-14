import { Link } from 'react-router-dom';
import type { PublicSite } from '@wonwoo/shared';

function Column({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h2 className="font-bold">{title}</h2>
      <ul className="mt-2 space-y-1 text-sm text-muted">{children}</ul>
    </div>
  );
}

/** Footer: shop info, help links, contact (from the shop settings), payment methods. */
export function Footer({ site }: { site: PublicSite | null }) {
  const social = [
    { label: 'Facebook', href: site?.facebookUrl },
    { label: 'Instagram', href: site?.instagramUrl },
    { label: 'X', href: site?.xUrl },
  ].filter((l) => !!l.href);
  return (
    <footer className="mt-12 border-t-4 border-primary bg-white">
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-10 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <p className="text-xl font-extrabold">WONWOO ONLINE SHOP</p>
          <p className="mt-2 text-sm text-muted">
            Your trusted K-pop merch shop in the Philippines.
          </p>
        </div>
        <Column title="Customer care">
          <li>
            <Link to="/pages/how-to-pay" className="hover:text-primary">
              How to pay
            </Link>
          </li>
          <li>
            <Link to="/pages/shipping" className="hover:text-primary">
              Shipping &amp; ETA
            </Link>
          </li>
          <li>
            <Link to="/account" className="hover:text-primary">
              Order tracking
            </Link>
          </li>
          <li>
            <Link to="/pages/faqs" className="hover:text-primary">
              FAQs
            </Link>
          </li>
        </Column>
        <Column title="Shop">
          <li>
            <Link to="/catalog?type=preorder" className="hover:text-primary">
              Pre-orders
            </Link>
          </li>
          <li>
            <Link to="/catalog?type=onhand" className="hover:text-primary">
              On-hand
            </Link>
          </li>
        </Column>
        <Column title="Contact">
          <li>
            <Link to="/pages/contact" className="hover:text-primary">
              Contact us
            </Link>
          </li>
          {site?.contactEmail && (
            <li>
              <a href={`mailto:${site.contactEmail}`} className="hover:text-primary">
                {site.contactEmail}
              </a>
            </li>
          )}
          {social.map((l) => (
            <li key={l.label}>
              <a
                href={l.href}
                target="_blank"
                rel="noreferrer noopener"
                className="hover:text-primary"
              >
                {l.label}
              </a>
            </li>
          ))}
          <li className="pt-2 font-semibold text-ink">We accept bank transfer and e-wallet</li>
        </Column>
      </div>
      <div className="border-t border-line py-4 text-center text-xs text-muted">
        <Link to="/pages/terms" className="hover:text-primary">
          Terms
        </Link>
        {' · '}
        <Link to="/pages/privacy" className="hover:text-primary">
          Privacy
        </Link>
      </div>
    </footer>
  );
}
