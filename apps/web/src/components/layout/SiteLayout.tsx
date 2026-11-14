import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { useSite } from '../../lib/site';
import { Icon } from '../ui';
import { CategoryBar } from './CategoryBar';
import { Footer } from './Footer';
import { Header } from './Header';
import { MobileMenu } from './MobileMenu';
import { useNavCategories } from './nav';
import { TopStrip } from './TopStrip';

/** Shared shell for every customer page: top strip, header, category bar, page, footer, chat button. */
export function SiteLayout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname } = useLocation();
  const categories = useNavCategories();
  const site = useSite();

  // Return to the top whenever the page changes. (The phone menu closes itself through `onNavigate`.)
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2"
      >
        Skip to content
      </a>
      <TopStrip announcement={site?.announcement || undefined} />
      {site?.storeClosed && (
        <div
          role="status"
          className="bg-warn-tint px-4 py-2 text-center text-sm font-semibold text-warn"
        >
          The shop is closed for orders right now. You can still browse and check your orders.
        </div>
      )}
      <Header menuOpen={menuOpen} onToggleMenu={() => setMenuOpen((open) => !open)} />
      <MobileMenu open={menuOpen} onNavigate={() => setMenuOpen(false)} categories={categories} />
      <CategoryBar categories={categories} />
      <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">
        <Outlet />
      </main>
      <Footer site={site} />
      {/* The Messenger link is a shop setting; with none set there is no chat button. */}
      {site?.messengerUrl && (
        <a
          href={site.messengerUrl}
          target="_blank"
          rel="noreferrer noopener"
          aria-label="Chat with us on Messenger"
          className="fixed bottom-4 right-4 z-40 grid size-12 place-items-center rounded-full bg-primary text-white shadow-lg hover:bg-primary-dark"
        >
          <Icon name="chat" size={22} />
        </a>
      )}
    </div>
  );
}
