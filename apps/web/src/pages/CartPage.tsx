import { Link } from 'react-router-dom';
import { formatPeso } from '@wonwoo/shared';
import { LoadError } from '../components/layout/ErrorNotice';
import { Button, ButtonLink, Card, EmptyState, Notice, Skeleton } from '../components/ui';
import { useAuth } from '../features/auth/context';
import { CartLineItem } from '../features/cart/CartLineItem';
import { useCart } from '../features/cart/context';
import { groupTitle } from '../features/cart/groups';

/** Spec §7: lines grouped as they will be split into orders, warnings, subtotal, checkout. */
export function CartPage() {
  const { view, loading, error, reload } = useCart();
  const { status } = useAuth();

  if (!view && loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (!view) return error ? <LoadError onRetry={reload} /> : null;

  if (view.lines.length === 0) {
    return (
      <div className="mx-auto max-w-xl py-6">
        <title>Cart — Wonwoo Online Shop</title>
        <EmptyState
          title="Your cart is empty"
          action={<ButtonLink to="/catalog?type=preorder">Browse pre-orders</ButtonLink>}
        >
          Find an album, lightstick or photocard set and add it here.
        </EmptyState>
      </div>
    );
  }

  const byVariant = new Map(view.lines.map((l) => [l.variantId, l]));
  const unavailable = view.lines.filter((l) => l.issues.includes('unavailable'));
  const signedIn = status === 'signedIn';

  return (
    <div>
      <title>Cart — Wonwoo Online Shop</title>
      <h1 className="text-3xl font-extrabold md:text-4xl">Your cart</h1>
      <p className="mt-1 text-muted">
        {view.itemCount} {view.itemCount === 1 ? 'item' : 'items'}
        {view.groups.length > 1 &&
          ` · checks out as ${view.groups.length} orders, each shipped and paid separately`}
      </p>

      <div className="mt-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-4">
          {view.groups.map((group) => {
            const { title, subtitle } = groupTitle(group);
            return (
              <Card key={group.key} className="p-4 sm:p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line pb-3">
                  <div>
                    <h2 className="font-extrabold">{title}</h2>
                    <p className="text-sm text-muted">{subtitle}</p>
                  </div>
                  <p className="text-sm font-semibold">
                    Subtotal {formatPeso(group.subtotalCentavos)}
                  </p>
                </div>
                <ul className="divide-y divide-line">
                  {group.variantIds.map((id) => {
                    const line = byVariant.get(id);
                    return line ? <CartLineItem key={id} line={line} /> : null;
                  })}
                </ul>
              </Card>
            );
          })}
          {unavailable.length > 0 && (
            <Card className="p-4 sm:p-5">
              <h2 className="border-b border-line pb-3 font-extrabold">No longer available</h2>
              <ul className="divide-y divide-line">
                {unavailable.map((line) => (
                  <CartLineItem key={line.variantId} line={line} />
                ))}
              </ul>
            </Card>
          )}
        </div>

        <Card className="lg:sticky lg:top-4">
          <h2 className="text-xl font-extrabold">Summary</h2>
          <dl className="mt-4 space-y-2">
            <div className="flex justify-between">
              <dt className="text-muted">Subtotal</dt>
              <dd className="font-bold">{formatPeso(view.subtotalCentavos)}</dd>
            </div>
            <div className="flex justify-between text-sm">
              <dt className="text-muted">Shipping and packaging</dt>
              <dd className="text-muted">At checkout</dd>
            </div>
          </dl>
          <div className="mt-4 space-y-3">
            <Notice tone="info">
              Items are not reserved until you place your order. Popular items can sell out while
              they sit in a cart.
            </Notice>
            {view.groups.length > 1 && (
              <Notice tone="info">
                Pre-order and on-hand items become separate orders, so each ships as soon as it is
                ready. Each order has its own shipping fee and its own transfer.
              </Notice>
            )}
            {!view.canCheckout && (
              <Notice tone="warning">Fix the items marked in red to continue.</Notice>
            )}
          </div>
          {view.canCheckout ? (
            <ButtonLink
              to={signedIn ? '/checkout' : `/login?next=${encodeURIComponent('/checkout')}`}
              size="lg"
              fullWidth
              className="mt-4"
            >
              {signedIn ? 'Checkout' : 'Log in to check out'}
            </ButtonLink>
          ) : (
            <Button size="lg" fullWidth disabled className="mt-4">
              Checkout
            </Button>
          )}
          {!signedIn && (
            <p className="mt-3 text-center text-sm text-muted">
              New here?{' '}
              <Link to="/signup" className="font-bold text-primary">
                Create an account
              </Link>
              . Your cart comes with you.
            </p>
          )}
          <Link
            to="/catalog"
            className="mt-3 block text-center text-sm font-semibold text-primary hover:underline"
          >
            Continue shopping
          </Link>
        </Card>
      </div>
    </div>
  );
}
