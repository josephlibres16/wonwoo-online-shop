import { useState, type FormEvent } from 'react';
import type { AdminBatch } from '@wonwoo/shared';
import {
  ErrorLine,
  LoadState,
  PageHeader,
  Panel,
  isoToManilaInput,
  manilaInputToIso,
  useAction,
} from '../../components/admin/kit';
import { Badge, Button, SelectField, TextField, useToast } from '../../components/ui';
import { createBatch, getBatches, markBatchArrived, updateBatch } from '../../lib/adminShop';
import { manilaDate } from '../../lib/dates';
import { useAsync } from '../../lib/useAsync';

// Pre-order batches (feature-spec §22): cut-off, ETA, close early or extend, and "arrived in PH" for
// the whole batch in one click (every processing order moves; customers are emailed).

const STATUS_TONE = { open: 'green', closed: 'amber', ordered: 'blue', arrived: 'grey' } as const;

function BatchForm({
  batch,
  onSaved,
  onCancel,
}: {
  batch: AdminBatch | null;
  onSaved: () => void;
  onCancel?: () => void;
}) {
  const { busy, error, run } = useAction();
  const toast = useToast();
  const [name, setName] = useState(batch?.name ?? '');
  const [cutoff, setCutoff] = useState(isoToManilaInput(batch?.cutoffAt ?? null));
  const [eta, setEta] = useState(batch?.etaText ?? '');
  const [status, setStatus] = useState<'open' | 'closed' | 'ordered'>(
    batch && batch.status !== 'arrived' ? batch.status : 'open',
  );
  const arrived = batch?.status === 'arrived';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const cutoffAt = manilaInputToIso(cutoff);
    if (!cutoffAt) return;
    const done = await run(() =>
      batch
        ? updateBatch(batch.id, {
            name: name.trim(),
            cutoff_at: cutoffAt,
            eta_text: eta.trim() || null,
            ...(arrived ? {} : { status }),
          })
        : createBatch({ name: name.trim(), cutoff_at: cutoffAt, eta_text: eta.trim() || null }),
    );
    if (done) {
      toast(batch ? 'Batch saved' : 'Batch created');
      if (!batch) {
        setName('');
        setCutoff('');
        setEta('');
      }
      onSaved();
    }
  };

  const id = batch?.id ?? 'new';
  return (
    <form onSubmit={submit} className="grid gap-3 md:grid-cols-2">
      <TextField
        id={`b-name-${id}`}
        label="Batch name"
        required
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <TextField
        id={`b-cut-${id}`}
        label="Cut-off (Manila time)"
        type="datetime-local"
        required
        value={cutoff}
        onChange={(e) => setCutoff(e.target.value)}
        hint="Orders stop at this time. Move it later to extend the batch."
      />
      <TextField
        id={`b-eta-${id}`}
        label="Estimated arrival"
        placeholder="Mid-December"
        value={eta}
        onChange={(e) => setEta(e.target.value)}
      />
      {batch && !arrived && (
        <SelectField
          id={`b-status-${id}`}
          label="Status"
          value={status}
          onChange={(e) => setStatus(e.target.value as typeof status)}
          hint="Close it early to stop orders now."
        >
          <option value="open">Open</option>
          <option value="closed">Closed</option>
          <option value="ordered">Ordered from the supplier</option>
        </SelectField>
      )}
      <div className="space-y-3 md:col-span-2">
        <ErrorLine message={error} />
        <div className="flex gap-2">
          <Button type="submit" size="sm" busy={busy}>
            {batch ? 'Save batch' : 'Create batch'}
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

function BatchCard({ batch, onChanged }: { batch: AdminBatch; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const { busy, error, run } = useAction();
  const toast = useToast();
  const [now] = useState(() => Date.now());
  const stillOpen = batch.status === 'open' && Date.parse(batch.cutoffAt) > now;

  return (
    <li className="rounded-card border border-line bg-white p-4 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-lg font-extrabold">{batch.name}</h3>
          <p className="text-sm text-muted">
            Cut-off {manilaDate(batch.cutoffAt, true)}
            {batch.etaText && ` · ETA ${batch.etaText}`}
            {batch.arrivedAt && ` · arrived ${manilaDate(batch.arrivedAt, false)}`}
          </p>
        </div>
        <Badge tone={STATUS_TONE[batch.status]}>{batch.status}</Badge>
      </div>
      <p className="mt-2 text-sm">
        {batch.productCount} product{batch.productCount === 1 ? '' : 's'} ·{' '}
        <span className="font-semibold">{batch.processingOrders}</span> paid order
        {batch.processingOrders === 1 ? '' : 's'} waiting for arrival
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={() => setEditing((v) => !v)}>
          {editing ? 'Close editor' : 'Edit'}
        </Button>
        {batch.status !== 'arrived' &&
          (confirm ? (
            <>
              <Button
                size="sm"
                busy={busy}
                onClick={async () => {
                  const result = await run(() => markBatchArrived(batch.id));
                  if (result) {
                    toast(
                      `${result.ordersMoved} order${result.ordersMoved === 1 ? '' : 's'} marked arrived`,
                    );
                    setConfirm(false);
                    onChanged();
                  }
                }}
              >
                Yes, mark {batch.processingOrders} order{batch.processingOrders === 1 ? '' : 's'}{' '}
                arrived
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirm(false)}>
                Not yet
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              disabled={stillOpen}
              onClick={() => setConfirm(true)}
              title={stillOpen ? 'Close the batch first' : undefined}
            >
              Mark arrived in PH
            </Button>
          ))}
      </div>
      {stillOpen && batch.status === 'open' && (
        <p className="mt-2 text-xs text-muted">
          Close the batch (or wait for its cut-off) before marking it arrived.
        </p>
      )}
      <div className="mt-2">
        <ErrorLine message={error} />
      </div>
      {editing && (
        <div className="mt-4 border-t border-line pt-4">
          <BatchForm
            batch={batch}
            onSaved={() => {
              setEditing(false);
              onChanged();
            }}
            onCancel={() => setEditing(false)}
          />
        </div>
      )}
    </li>
  );
}

export function BatchesPage() {
  const batches = useAsync(getBatches, 'batches');
  return (
    <>
      <PageHeader
        title="Pre-orders & POB"
        subtitle="Batches share one cut-off and one arrival. POB slots are set on each product."
      />
      <div className="space-y-5">
        <Panel title="New batch">
          <BatchForm batch={null} onSaved={batches.reload} />
        </Panel>
        <LoadState
          loading={batches.loading}
          error={batches.error}
          onRetry={batches.reload}
          ready={!!batches.data}
        >
          {batches.data && batches.data.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted">No batches yet.</p>
          ) : (
            <ul className="grid gap-4 xl:grid-cols-2">
              {batches.data?.map((b) => (
                <BatchCard
                  key={`${b.id}-${b.status}-${b.cutoffAt}-${b.etaText}`}
                  batch={b}
                  onChanged={batches.reload}
                />
              ))}
            </ul>
          )}
        </LoadState>
      </div>
    </>
  );
}
