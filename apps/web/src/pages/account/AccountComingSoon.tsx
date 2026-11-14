import { EmptyState } from '../../components/ui';

/** Placeholder for account sections that wait for phase 2 (the wishlist). */
export function AccountComingSoon({ title }: { title: string }) {
  return (
    <div>
      <h1 className="text-3xl font-extrabold">{title}</h1>
      <div className="mt-4">
        <EmptyState title="Coming soon">
          Save items you like and get an email when they are back in stock. We are working on it.
        </EmptyState>
      </div>
    </div>
  );
}
