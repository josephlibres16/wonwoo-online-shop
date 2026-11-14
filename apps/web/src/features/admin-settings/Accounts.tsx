import { useState, type FormEvent } from 'react';
import { formatPeso, type AdminBankAccount, type AdminCourier } from '@wonwoo/shared';
import {
  ErrorLine,
  LoadState,
  Panel,
  centavosToPesoInput,
  pesoInputToCentavos,
  useAction,
} from '../../components/admin/kit';
import { Badge, Button, Checkbox, SelectField, TextField, useToast } from '../../components/ui';
import {
  createBankAccount,
  createCourier,
  getBankAccounts,
  getCouriers,
  updateBankAccount,
  updateCourier,
} from '../../lib/adminShop';
import { useAsync } from '../../lib/useAsync';

// Bank accounts and e-wallets (shown to logged-in customers at checkout) and couriers with their flat
// fee (feature-spec §26, owner only). Nothing is deleted: switch an account off to hide it. A new
// courier fee applies to orders placed from now on; placed orders keep the fee they were charged.

function BankForm({
  account,
  onSaved,
  onCancel,
}: {
  account: AdminBankAccount | null;
  onSaved: () => void;
  onCancel?: () => void;
}) {
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [kind, setKind] = useState<'bank' | 'ewallet'>(account?.kind ?? 'bank');
  const [bankName, setBankName] = useState(account?.bankName ?? '');
  const [accountName, setAccountName] = useState(account?.accountName ?? '');
  const [accountNumber, setAccountNumber] = useState(account?.accountNumber ?? '');
  const [instructions, setInstructions] = useState(account?.instructions ?? '');
  const [active, setActive] = useState(account?.isActive ?? true);
  const id = account?.id ?? 'new';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body = {
      kind,
      bank_name: bankName.trim(),
      account_name: accountName.trim(),
      account_number: accountNumber.trim(),
      instructions: instructions.trim() || null,
      is_active: active,
    };
    const saved = await run(() =>
      account ? updateBankAccount(account.id, body) : createBankAccount({ ...body, sort: 100 }),
    );
    if (saved) {
      toast(account ? 'Account saved' : 'Account added');
      if (!account) {
        setBankName('');
        setAccountName('');
        setAccountNumber('');
        setInstructions('');
      }
      onSaved();
    }
  };

  return (
    <form onSubmit={submit} className="grid gap-3 md:grid-cols-2">
      <SelectField
        id={`ba-kind-${id}`}
        label="Type"
        value={kind}
        onChange={(e) => setKind(e.target.value as typeof kind)}
      >
        <option value="bank">Bank</option>
        <option value="ewallet">E-wallet</option>
      </SelectField>
      <TextField
        id={`ba-bank-${id}`}
        label={kind === 'bank' ? 'Bank' : 'E-wallet'}
        required
        value={bankName}
        onChange={(e) => setBankName(e.target.value)}
        placeholder={kind === 'bank' ? 'BDO' : 'GCash'}
      />
      <TextField
        id={`ba-name-${id}`}
        label="Account name"
        required
        value={accountName}
        onChange={(e) => setAccountName(e.target.value)}
      />
      <TextField
        id={`ba-number-${id}`}
        label="Account number"
        required
        value={accountNumber}
        onChange={(e) => setAccountNumber(e.target.value)}
      />
      <div className="md:col-span-2">
        <TextField
          id={`ba-ins-${id}`}
          label="Instructions (optional)"
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          maxLength={500}
          hint="Shown to the customer with the account."
        />
      </div>
      <div className="md:col-span-2">
        <Checkbox
          label="Shown at checkout"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
        />
      </div>
      <div className="space-y-3 md:col-span-2">
        <ErrorLine message={error} />
        <div className="flex gap-2">
          <Button type="submit" size="sm" busy={busy}>
            {account ? 'Save account' : 'Add account'}
          </Button>
          {onCancel && (
            <Button variant="ghost" size="sm" onClick={onCancel}>
              Close
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}

export function BankAccountsTab() {
  const accounts = useAsync(getBankAccounts, 'bank-accounts');
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <div className="space-y-5">
      <Panel title="Bank accounts and e-wallets">
        <LoadState
          loading={accounts.loading}
          error={accounts.error}
          onRetry={accounts.reload}
          ready={!!accounts.data}
        >
          <ul className="divide-y divide-line">
            {accounts.data?.map((a) => (
              <li key={a.id} className="py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <span className="font-bold">{a.bankName}</span>{' '}
                    <Badge tone={a.kind === 'bank' ? 'blue' : 'pink'}>
                      {a.kind === 'bank' ? 'bank' : 'e-wallet'}
                    </Badge>{' '}
                    {!a.isActive && <Badge tone="grey">hidden</Badge>}
                    <span className="block text-sm text-muted">
                      {a.accountName} · {a.accountNumber}
                    </span>
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setEditing(editing === a.id ? null : a.id)}
                  >
                    {editing === a.id ? 'Close' : 'Edit'}
                  </Button>
                </div>
                {editing === a.id && (
                  <div className="mt-3 border-t border-line pt-3">
                    <BankForm
                      account={a}
                      onSaved={() => {
                        setEditing(null);
                        accounts.reload();
                      }}
                      onCancel={() => setEditing(null)}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </LoadState>
      </Panel>
      <Panel title="Add an account">
        <BankForm account={null} onSaved={accounts.reload} />
      </Panel>
    </div>
  );
}

function CourierRow({ courier, onChanged }: { courier: AdminCourier; onChanged: () => void }) {
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [name, setName] = useState(courier.name);
  const [fee, setFee] = useState(centavosToPesoInput(courier.feeCentavos));
  const [active, setActive] = useState(courier.isActive);
  const [localError, setLocalError] = useState<string | undefined>();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const centavos = pesoInputToCentavos(fee);
    if (centavos === null) return setLocalError('Enter a fee like 120 or 120.50');
    setLocalError(undefined);
    if (
      await run(() =>
        updateCourier(courier.id, { name: name.trim(), fee_centavos: centavos, is_active: active }),
      )
    ) {
      toast('Courier saved');
      onChanged();
    }
  };
  return (
    <li className="py-3">
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1">
          <TextField
            id={`c-name-${courier.id}`}
            label="Courier"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>
        <div className="w-32">
          <TextField
            id={`c-fee-${courier.id}`}
            label="Fee (₱)"
            inputMode="decimal"
            value={fee}
            onChange={(e) => setFee(e.target.value)}
            error={localError}
          />
        </div>
        <Checkbox
          label="Offered"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
          className="pb-2.5"
        />
        <Button type="submit" size="sm" busy={busy}>
          Save
        </Button>
        <div className="w-full">
          <ErrorLine message={error} />
        </div>
      </form>
    </li>
  );
}

export function CouriersTab() {
  const couriers = useAsync(getCouriers, 'couriers-admin');
  const { busy, error, run } = useAction();
  const toast = useToast();
  const [name, setName] = useState('');
  const [fee, setFee] = useState('');
  const [localError, setLocalError] = useState<string | undefined>();
  return (
    <div className="space-y-5">
      <Panel title="Couriers and shipping fees">
        <p className="mb-2 text-sm text-muted">
          One flat fee per courier.{' '}
          {couriers.data?.length
            ? `Currently ${
                couriers.data
                  .filter((c) => c.isActive)
                  .map((c) => `${c.name} ${formatPeso(c.feeCentavos)}`)
                  .join(', ') || 'none offered'
              }.`
            : ''}
        </p>
        <LoadState
          loading={couriers.loading}
          error={couriers.error}
          onRetry={couriers.reload}
          ready={!!couriers.data}
        >
          <ul className="divide-y divide-line">
            {couriers.data?.map((c) => (
              <CourierRow
                key={`${c.id}-${c.name}-${c.feeCentavos}-${c.isActive}`}
                courier={c}
                onChanged={couriers.reload}
              />
            ))}
          </ul>
        </LoadState>
      </Panel>
      <Panel title="Add a courier">
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const centavos = pesoInputToCentavos(fee);
            if (centavos === null) return setLocalError('Enter a fee like 120 or 120.50');
            setLocalError(undefined);
            if (
              await run(() =>
                createCourier({ name: name.trim(), fee_centavos: centavos, sort: 100 }),
              )
            ) {
              toast('Courier added');
              setName('');
              setFee('');
              couriers.reload();
            }
          }}
        >
          <div className="min-w-48 flex-1">
            <TextField
              id="nc-name"
              label="Courier"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="w-32">
            <TextField
              id="nc-fee"
              label="Fee (₱)"
              required
              inputMode="decimal"
              value={fee}
              onChange={(e) => setFee(e.target.value)}
              error={localError}
            />
          </div>
          <Button type="submit" busy={busy}>
            Add courier
          </Button>
          <div className="w-full">
            <ErrorLine message={error} />
          </div>
        </form>
      </Panel>
    </div>
  );
}
