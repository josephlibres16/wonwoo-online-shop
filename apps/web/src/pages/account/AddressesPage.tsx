import { useState, type FormEvent } from 'react';
import { formatAddress, type Address } from '@wonwoo/shared';
import { LoadError } from '../../components/layout/ErrorNotice';
import {
  Button,
  Card,
  Checkbox,
  EmptyState,
  Notice,
  Skeleton,
  useToast,
} from '../../components/ui';
import {
  AddressForm,
  addressToDraft,
  emptyAddress,
  validateAddress,
  type AddressDraft,
  type AddressFieldErrors,
} from '../../features/checkout/AddressForm';
import { ApiError } from '../../lib/api';
import { deleteAddress, setDefaultAddress, updateAddress } from '../../lib/account';
import { createAddress, getAddresses } from '../../lib/checkout';
import { useAsync } from '../../lib/useAsync';
import { useAuth } from '../../features/auth/context';

/** `null`: the list. `'new'`: the add form. An address: editing it. */
type Editing = null | 'new' | Address;

function AddressEditor({
  address,
  first,
  onDone,
  onCancel,
}: {
  address: Address | null;
  /** The customer has no address yet, so this one becomes the default. */
  first: boolean;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { profile } = useAuth();
  const toast = useToast();
  const [draft, setDraft] = useState<AddressDraft>(() =>
    address
      ? addressToDraft(address)
      : emptyAddress(profile?.full_name ?? '', profile?.mobile ?? ''),
  );
  const [makeDefault, setMakeDefault] = useState(address?.is_default ?? first);
  const [errors, setErrors] = useState<AddressFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const checked = validateAddress(draft);
    if (!checked.ok) {
      setErrors(checked.errors);
      setFormError('Check the address.');
      return;
    }
    setErrors({});
    setFormError(null);
    setBusy(true);
    try {
      const input = { ...checked.address, make_default: makeDefault };
      if (address) await updateAddress(address.id, input);
      else await createAddress(input);
      toast(address ? 'Address updated' : 'Address added');
      onDone();
    } catch (err) {
      setFormError(
        err instanceof ApiError ? err.message : 'We could not save the address. Please try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2 className="text-xl font-extrabold">{address ? 'Edit address' : 'Add an address'}</h2>
      <form onSubmit={submit} className="mt-4 space-y-4" noValidate>
        <AddressForm value={draft} onChange={setDraft} errors={errors} idPrefix="acct-addr" />
        <Checkbox
          label="Make this my default address"
          checked={makeDefault}
          disabled={address?.is_default}
          onChange={(e) => setMakeDefault(e.target.checked)}
        />
        {formError && <Notice tone="error">{formError}</Notice>}
        <div className="flex gap-2">
          <Button type="submit" busy={busy}>
            Save address
          </Button>
          <Button variant="ghost" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

function AddressRow({
  address,
  onEdit,
  onChanged,
}: {
  address: Address;
  onEdit: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(job: () => Promise<void>, done: string) {
    setBusy(true);
    setError(null);
    try {
      await job();
      toast(done);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That did not work. Please try again.');
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="font-extrabold">
          {address.recipient_name}
          {address.is_default && (
            <span className="ml-2 rounded bg-ink px-1.5 py-0.5 align-middle text-[10px] font-bold uppercase text-white">
              Default
            </span>
          )}
        </p>
        <p className="text-sm text-muted">{address.mobile}</p>
      </div>
      <p className="mt-1 text-sm text-muted">{formatAddress(address)}</p>
      {error && (
        <div className="mt-2">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <Button variant="secondary" size="sm" onClick={onEdit} disabled={busy}>
          Edit
        </Button>
        {!address.is_default && (
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => void run(() => setDefaultAddress(address.id), 'Default address changed')}
          >
            Set as default
          </Button>
        )}
        {confirming ? (
          <>
            <span className="text-sm font-bold">Delete this address?</span>
            <Button
              variant="danger"
              size="sm"
              busy={busy}
              onClick={() => void run(() => deleteAddress(address.id), 'Address deleted')}
            >
              Yes, delete
            </Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirming(false)}>
              Keep it
            </Button>
          </>
        ) : (
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirming(true)}>
            Delete
          </Button>
        )}
      </div>
    </Card>
  );
}

/** Spec §16: add, edit, delete and set the default address (PSGC dropdowns as at checkout). */
export function AddressesPage() {
  const list = useAsync(getAddresses, 'my-addresses');
  const [editing, setEditing] = useState<Editing>(null);

  const done = () => {
    setEditing(null);
    list.reload();
  };

  return (
    <div>
      <title>My addresses — Wonwoo Online Shop</title>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-extrabold">Addresses</h1>
        {editing === null && list.data && list.data.length > 0 && (
          <Button onClick={() => setEditing('new')}>Add an address</Button>
        )}
      </div>

      <div className="mt-4 space-y-3">
        {editing !== null ? (
          <AddressEditor
            key={editing === 'new' ? 'new' : editing.id}
            address={editing === 'new' ? null : editing}
            first={(list.data?.length ?? 0) === 0}
            onDone={done}
            onCancel={() => setEditing(null)}
          />
        ) : list.loading && !list.data ? (
          <div className="space-y-3" aria-busy="true">
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-28 w-full" />
          </div>
        ) : list.error ? (
          <LoadError onRetry={list.reload} />
        ) : list.data && list.data.length === 0 ? (
          <EmptyState
            title="No saved addresses"
            action={<Button onClick={() => setEditing('new')}>Add an address</Button>}
          >
            Save your shipping address once and pick it with one tap at checkout.
          </EmptyState>
        ) : (
          list.data?.map((a) => (
            <AddressRow
              key={a.id}
              address={a}
              onEdit={() => setEditing(a)}
              onChanged={list.reload}
            />
          ))
        )}
      </div>
    </div>
  );
}
