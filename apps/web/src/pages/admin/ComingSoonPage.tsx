import { ButtonLink } from '../../components/ui';

/** Admin sections that arrive in phase 9 (orders, products, pre-orders, settings, dashboard). */
export function ComingSoonPage({ title }: { title: string }) {
  return (
    <div className="space-y-5">
      <h1 className="text-3xl font-extrabold sm:text-4xl">{title}</h1>
      <div className="rounded-card border border-dashed border-line bg-white px-6 py-16 text-center">
        <p className="text-lg font-extrabold">Coming soon</p>
        <p className="mx-auto mt-1 max-w-sm text-sm text-muted">
          This part of the admin is being built. Payments can already be verified.
        </p>
        <ButtonLink to="/admin/payments" className="mt-4">
          Go to payments
        </ButtonLink>
      </div>
    </div>
  );
}
