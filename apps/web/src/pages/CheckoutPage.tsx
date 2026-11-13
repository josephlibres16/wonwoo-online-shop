import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  PSGC_NO_PROVINCE,
  addressInputSchema,
  formatAddress,
  formatPeso,
  type Address,
  type CheckoutPreview,
  type PlaceOrderInput,
} from '@wonwoo/shared';
import { LoadError } from '../components/layout/ErrorNotice';
import {
  Button,
  ButtonLink,
  Card,
  Checkbox,
  EmptyState,
  Notice,
  SelectField,
  Skeleton,
  TextAreaField,
  cn,
} from '../components/ui';
import { useAuth } from '../features/auth/context';
import { useCart } from '../features/cart/context';
import { groupTitle } from '../features/cart/groups';
import { AddressForm, emptyAddress, type AddressDraft } from '../features/checkout/AddressForm';
import { Stepper } from '../features/checkout/Stepper';
import { ApiError } from '../lib/api';
import { getAddresses, getCheckoutPreview, getCouriers, placeOrder } from '../lib/checkout';
import { useAsync } from '../lib/useAsync';

type FieldErrors = Partial<Record<keyof AddressDraft, string>>;

/** Errors that mean the cart itself must change before the order can go through. */
const CART_PROBLEMS = new Set([
  'sold_out',
  'limit_exceeded',
  'past_cutoff',
  'not_yet_open',
  'item_unavailable',
  'cart_empty',
]);

function toPayloadAddress(d: AddressDraft) {
  return {
    recipient_name: d.recipient_name,
    mobile: d.mobile,
    region_code: d.region_code,
    province_code: d.province_code && d.province_code !== PSGC_NO_PROVINCE ? d.province_code : null,
    city_code: d.city_code,
    barangay_code: d.barangay_code,
    street_line: d.street_line,
    postal_code: d.postal_code,
  };
}

function SavedAddressOption({
  address,
  checked,
  onSelect,
}: {
  address: Address;
  checked: boolean;
  onSelect: () => void;
}) {
  return (
    <label
      className={cn(
        'flex cursor-pointer gap-3 rounded-xl border-2 p-3 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary',
        checked ? 'border-primary bg-primary-soft' : 'border-line bg-white',
      )}
    >
      <input
        type="radio"
        name="address"
        className="mt-1 accent-[var(--color-primary)]"
        checked={checked}
        onChange={onSelect}
      />
      <span className="text-sm">
        <span className="font-bold">{address.recipient_name}</span> · {address.mobile}
        {address.is_default && (
          <span className="ml-2 rounded bg-ink px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">
            Default
          </span>
        )}
        <span className="block text-muted">{formatAddress(address)}</span>
      </span>
    </label>
  );
}

function OrderSummary({ preview }: { preview: CheckoutPreview }) {
  const lines = new Map(preview.cart.lines.map((l) => [l.variantId, l]));
  const courier = preview.courier?.name;
  const several = preview.orders.length > 1;
  return (
    <div>
      <h2 className="text-xl font-extrabold">Order summary</h2>
      {several && (
        <p className="mt-1 text-sm text-muted">
          Your cart becomes {preview.orders.length} orders. Each is paid with its own transfer.
        </p>
      )}
      <div className="mt-4 space-y-5">
        {preview.orders.map((order) => {
          const { title, subtitle } = groupTitle(order);
          return (
            <section key={order.key} aria-label={title}>
              {several && (
                <div className="mb-2">
                  <h3 className="text-sm font-extrabold">{title}</h3>
                  <p className="text-xs text-muted">{subtitle}</p>
                </div>
              )}
              <ul className="space-y-3">
                {order.variantIds.map((id) => {
                  const line = lines.get(id);
                  if (!line) return null;
                  return (
                    <li key={id} className="flex items-center gap-3">
                      <div className="size-14 shrink-0 overflow-hidden rounded-lg bg-primary-tint">
                        {line.imageUrl && (
                          <img src={line.imageUrl} alt="" className="size-full object-cover" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        {line.artistName && (
                          <p className="text-[11px] font-extrabold uppercase tracking-[0.15em] text-primary">
                            {line.artistName}
                          </p>
                        )}
                        <p className="truncate text-sm font-bold">
                          {line.productName}
                          {line.variantName && ` — ${line.variantName}`}
                        </p>
                        <p className="text-xs text-muted">Qty {line.qty}</p>
                      </div>
                      <p className="text-sm font-extrabold">{formatPeso(line.lineTotalCentavos)}</p>
                    </li>
                  );
                })}
              </ul>
              <dl className="mt-3 space-y-1 border-t border-line pt-3 text-sm">
                <div className="flex justify-between">
                  <dt className="text-muted">Subtotal</dt>
                  <dd>{formatPeso(order.subtotalCentavos)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted">Shipping{courier ? ` (${courier})` : ''}</dt>
                  <dd>{courier ? formatPeso(order.shippingFeeCentavos) : '—'}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted">Packaging</dt>
                  <dd>{formatPeso(order.packagingFeeCentavos)}</dd>
                </div>
                <div className="flex justify-between pt-1 text-base">
                  <dt className="font-extrabold">
                    {several ? 'Amount for this order' : 'Amount to transfer'}
                  </dt>
                  <dd className="font-extrabold text-primary">{formatPeso(order.totalCentavos)}</dd>
                </div>
              </dl>
            </section>
          );
        })}
      </div>
      {several && (
        <div className="mt-5 flex items-baseline justify-between border-t-2 border-ink pt-3">
          <p className="text-lg font-extrabold">Total for all orders</p>
          <p className="text-2xl font-extrabold text-primary">
            {formatPeso(preview.totalCentavos)}
          </p>
        </div>
      )}
    </div>
  );
}

export function CheckoutPage() {
  const { profile, reloadProfile } = useAuth();
  const cart = useCart();
  const navigate = useNavigate();

  const addresses = useAsync(getAddresses, 'addresses');
  const couriers = useAsync(getCouriers, 'couriers');

  const [addressChoice, setAddressChoice] = useState<string | null>(null);
  const [draft, setDraft] = useState<AddressDraft>(() =>
    emptyAddress(profile?.full_name ?? '', profile?.mobile ?? ''),
  );
  const [saveAddress, setSaveAddress] = useState(true);
  const [courierChoice, setCourierChoice] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [consent, setConsent] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<{ message: string; cartProblem: boolean } | null>(
    null,
  );
  const [submitting, setSubmitting] = useState(false);
  // One idempotency key per attempt; kept when the attempt must be retried (network error, 5xx), so a
  // retry can never place the order twice.
  const attemptKey = useRef<string | null>(null);

  const saved = addresses.data ?? [];
  const defaultAddress = saved.find((a) => a.is_default) ?? saved[0];
  const choice = addressChoice ?? (addresses.data ? (defaultAddress?.id ?? 'new') : null);
  const courierId = courierChoice ?? couriers.data?.[0]?.id ?? null;

  const cartSignature = (cart.view?.lines ?? []).map((l) => `${l.variantId}:${l.qty}`).join(',');
  const preview = useAsync(
    () => getCheckoutPreview(courierId),
    `preview:${courierId}:${cartSignature}`,
  );

  const needsConsent = !profile?.consent_at;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (submitting || !courierId || !choice) return;
    setFormError(null);

    let address: PlaceOrderInput['address'];
    if (choice === 'new') {
      const parsed = addressInputSchema.safeParse(toPayloadAddress(draft));
      if (!parsed.success) {
        const errs: FieldErrors = {};
        for (const issue of parsed.error.issues) {
          const field = issue.path[0] as keyof AddressDraft;
          errs[field] ??= issue.message;
        }
        // A missing province shows on the city field when the province step is hidden (NCR).
        setFieldErrors(errs);
        setFormError({ message: 'Check the shipping address.', cartProblem: false });
        return;
      }
      address = parsed.data;
    }
    setFieldErrors({});
    if (needsConsent && !consent) {
      setFormError({
        message: 'Please agree to the Privacy Policy to place your order.',
        cartProblem: false,
      });
      return;
    }

    attemptKey.current ??= crypto.randomUUID();
    setSubmitting(true);
    try {
      const result = await placeOrder(
        {
          ...(choice === 'new' ? { address, save_address: saveAddress } : { address_id: choice }),
          courier_id: courierId,
          note: note.trim() || undefined,
          ...(needsConsent ? { consent: true as const } : {}),
        } as PlaceOrderInput,
        attemptKey.current,
      );
      attemptKey.current = null;
      if (needsConsent) reloadProfile();
      cart.reload();
      navigate(`/checkout/done/${result.checkoutId}`, { replace: true });
    } catch (error) {
      if (error instanceof ApiError && error.status < 500) {
        // A definite answer: the next attempt is a new one.
        attemptKey.current = null;
        const cartProblem = CART_PROBLEMS.has(error.code);
        if (cartProblem) cart.reload();
        if (error.code === 'validation_error' && Array.isArray(error.details)) {
          const errs: FieldErrors = {};
          for (const d of error.details as { path?: string; message?: string }[]) {
            const field = d.path?.replace(/^address\./, '') as keyof AddressDraft | undefined;
            if (field && d.message) errs[field] ??= d.message;
          }
          setFieldErrors(errs);
        }
        setFormError({
          message: cartProblem
            ? `${error.message}. Nothing was ordered: update your cart and try again.`
            : error.message,
          cartProblem,
        });
      } else {
        setFormError({
          message:
            'We could not reach the shop. Press Place order again: you will not be charged twice.',
          cartProblem: false,
        });
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (cart.view && cart.view.lines.length === 0) {
    return (
      <div className="mx-auto max-w-xl py-6">
        <EmptyState
          title="Your cart is empty"
          action={<ButtonLink to="/catalog">Shop now</ButtonLink>}
        >
          Add something to your cart before checking out.
        </EmptyState>
      </div>
    );
  }
  if (addresses.error || couriers.error) {
    return (
      <LoadError
        onRetry={() => {
          addresses.reload();
          couriers.reload();
        }}
      />
    );
  }

  const blocked = preview.data ? !preview.data.cart.canCheckout : false;

  return (
    <div>
      <title>Checkout — Wonwoo Online Shop</title>
      <h1 className="text-3xl font-extrabold md:text-4xl">Checkout</h1>
      <div className="mt-5">
        <Stepper current={2} />
      </div>

      <form
        onSubmit={submit}
        noValidate
        className="mt-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_400px]"
      >
        <div className="space-y-6">
          <Card>
            <h2 className="text-xl font-extrabold">1 · Shipping details</h2>
            {!addresses.data ? (
              <Skeleton className="mt-4 h-24 w-full" />
            ) : (
              <fieldset className="mt-4 space-y-3">
                <legend className="sr-only">Ship to</legend>
                {saved.map((a) => (
                  <SavedAddressOption
                    key={a.id}
                    address={a}
                    checked={choice === a.id}
                    onSelect={() => setAddressChoice(a.id)}
                  />
                ))}
                {saved.length > 0 && (
                  <label
                    className={cn(
                      'flex cursor-pointer items-center gap-3 rounded-xl border-2 p-3 text-sm font-bold has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary',
                      choice === 'new' ? 'border-primary bg-primary-soft' : 'border-line bg-white',
                    )}
                  >
                    <input
                      type="radio"
                      name="address"
                      className="accent-[var(--color-primary)]"
                      checked={choice === 'new'}
                      onChange={() => setAddressChoice('new')}
                    />
                    Ship to a new address
                  </label>
                )}
              </fieldset>
            )}

            {choice === 'new' && (
              <div className="mt-4">
                <AddressForm value={draft} onChange={setDraft} errors={fieldErrors} />
                <Checkbox
                  className="mt-4"
                  label="Save this address to my account"
                  checked={saveAddress}
                  onChange={(e) => setSaveAddress(e.target.checked)}
                />
              </div>
            )}

            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <SelectField
                id="courier"
                label="Courier"
                value={courierId ?? ''}
                disabled={!couriers.data}
                onChange={(e) => setCourierChoice(e.target.value)}
                hint="One flat fee per order"
              >
                {!couriers.data && <option value="">Loading…</option>}
                {couriers.data?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} — {formatPeso(c.feeCentavos)}
                  </option>
                ))}
              </SelectField>
              <div className="sm:col-span-2">
                <TextAreaField
                  id="note"
                  label="Note to the shop (optional)"
                  placeholder="e.g. please pack the poster in a tube"
                  maxLength={1000}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
            </div>
          </Card>

          <Card>
            <h2 className="text-xl font-extrabold">2 · Pay by bank transfer</h2>
            <p className="mt-2 text-muted">
              Placing your order holds your items and any POB. You will then see the bank and
              e-wallet accounts and the <strong className="text-ink">exact amount</strong> to send
              for each order. Pay within{' '}
              <strong className="text-ink">{preview.data?.paymentDeadlineHours ?? 24} hours</strong>{' '}
              or the order is cancelled.
            </p>
            <p className="mt-2 text-sm text-muted">
              3 · Upload your receipt right after paying, or later from My orders.
            </p>
          </Card>
        </div>

        <Card className="lg:sticky lg:top-4">
          {preview.data ? (
            <OrderSummary preview={preview.data} />
          ) : preview.error ? (
            <Notice tone="error">The order summary could not load. Reload the page.</Notice>
          ) : (
            <div className="space-y-3" aria-busy="true">
              <Skeleton className="h-7 w-40" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          )}

          <div className="mt-5 space-y-3">
            {blocked && (
              <Notice tone="warning">
                Some items cannot be ordered as they are.{' '}
                <Link to="/cart" className="font-bold underline">
                  Review your cart
                </Link>
                .
              </Notice>
            )}
            {needsConsent && (
              <Checkbox
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                label={
                  <span>
                    I agree to the{' '}
                    <Link to="/pages/privacy" className="font-bold text-primary underline">
                      Privacy Policy
                    </Link>{' '}
                    and to my details being used to deliver my order.
                  </span>
                }
              />
            )}
            {formError && (
              <Notice tone="error">
                {formError.message}
                {formError.cartProblem && (
                  <>
                    {' '}
                    <Link to="/cart" className="font-bold underline">
                      Go to cart
                    </Link>
                  </>
                )}
              </Notice>
            )}
            <Button
              type="submit"
              size="lg"
              fullWidth
              busy={submitting}
              disabled={!preview.data || blocked || !courierId || !choice}
            >
              Place order
            </Button>
            <p className="text-center text-xs text-muted">
              Your items are held for you once the order is placed. You pay after this step.
            </p>
          </div>
        </Card>
      </form>
    </div>
  );
}
