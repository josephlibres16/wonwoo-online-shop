import { useState } from 'react';
import { Link } from 'react-router-dom';
import { MAX_CART_QTY, formatPeso, type CartIssue, type CartLine } from '@wonwoo/shared';
import { Icon, QuantityStepper, useToast } from '../../components/ui';
import { useCart } from './context';

/** What each cart warning means for the shopper, and whether it stops checkout. */
export function issueText(line: CartLine, issue: CartIssue): { text: string; blocking: boolean } {
  switch (issue) {
    case 'unavailable':
      return { text: 'No longer available. Remove it to continue.', blocking: true };
    case 'not_open':
      return { text: 'Not open for orders yet.', blocking: true };
    case 'past_cutoff':
      return { text: 'The pre-order has closed. Remove it to continue.', blocking: true };
    case 'sold_out':
      return { text: 'Sold out. Remove it to continue.', blocking: true };
    case 'over_limit': {
      const left = Math.max((line.perCustomerLimit ?? 0) - line.alreadyOrdered, 0);
      return {
        text:
          `Limit ${line.perCustomerLimit} per customer` +
          (line.alreadyOrdered === 0
            ? '. Lower the quantity to continue.'
            : left === 0
              ? `: you have already ordered ${line.alreadyOrdered}. Remove it to continue.`
              : `: you have already ordered ${line.alreadyOrdered}, so you can order ${left} more.`),
        blocking: true,
      };
    }
    case 'low_stock':
      return { text: 'Only a few left.', blocking: false };
  }
}

/** One cart line: image, names, price, quantity, remove, and its warnings. */
export function CartLineItem({ line }: { line: CartLine }) {
  const cart = useCart();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const unavailable = line.issues.includes('unavailable');
  const max = Math.min(line.perCustomerLimit ?? MAX_CART_QTY, MAX_CART_QTY);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not update the cart', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="flex gap-3 py-4 sm:gap-4" aria-busy={busy || undefined}>
      <div className="size-20 shrink-0 overflow-hidden rounded-xl bg-primary-tint sm:size-24">
        {line.imageUrl && (
          <img src={line.imageUrl} alt="" loading="lazy" className="size-full object-cover" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {line.artistName && (
              <p className="text-xs font-extrabold uppercase tracking-[0.15em] text-primary">
                {line.artistName}
              </p>
            )}
            {line.slug ? (
              <Link to={`/products/${line.slug}`} className="font-bold hover:text-primary">
                {line.productName}
              </Link>
            ) : (
              <p className="font-bold">{line.productName}</p>
            )}
            {line.variantName && <p className="text-sm text-muted">{line.variantName}</p>}
            {line.hasPob && (
              <p className="text-xs font-semibold text-primary">+ POB while slots last</p>
            )}
          </div>
          <p className="shrink-0 text-right font-extrabold">
            {formatPeso(line.lineTotalCentavos)}
            {line.qty > 1 && (
              <span className="block text-xs font-normal text-muted">
                {formatPeso(line.unitPriceCentavos)} each
              </span>
            )}
          </p>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-3">
          {!unavailable && (
            <QuantityStepper
              value={line.qty}
              // Over the limit already: allow going down, not up.
              max={Math.max(max, line.qty)}
              onChange={(next) => void run(() => cart.setQty(line.variantId, next))}
            />
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(() => cart.remove(line.variantId))}
            className="inline-flex items-center gap-1 text-sm font-semibold text-muted hover:text-bad"
          >
            <Icon name="close" size={14} /> Remove
          </button>
        </div>

        {line.issues.length > 0 && (
          <ul className="mt-2 space-y-1">
            {line.issues.map((issue) => {
              const { text, blocking } = issueText(line, issue);
              return (
                <li
                  key={issue}
                  className={
                    blocking ? 'text-sm font-semibold text-bad' : 'text-sm font-semibold text-warn'
                  }
                >
                  {text}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </li>
  );
}
