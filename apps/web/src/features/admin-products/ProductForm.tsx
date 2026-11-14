import { useState, type FormEvent } from 'react';
import type { AdminProduct, AdminProductOptions, CreateProductInput } from '@wonwoo/shared';
import {
  ErrorLine,
  Panel,
  isoToManilaInput,
  manilaInputToIso,
  useAction,
} from '../../components/admin/kit';
import { Button, Checkbox, SelectField, TextAreaField, TextField } from '../../components/ui';
import { createProduct, updateProduct } from '../../lib/adminShop';

// Product details (feature-spec §21). The same form creates a product and edits one; an edit sends
// the whole form, which the API applies field by field. Type is locked once orders exist.

interface Props {
  product: AdminProduct | null;
  options: AdminProductOptions;
  onSaved: (product: AdminProduct) => void;
}

export function ProductForm({ product, options, onSaved }: Props) {
  const { busy, error, run } = useAction();
  const [name, setName] = useState(product?.name ?? '');
  const [type, setType] = useState<'onhand' | 'preorder'>(product?.type ?? 'onhand');
  const [status, setStatus] = useState<'draft' | 'published' | 'hidden'>(
    product?.status ?? 'draft',
  );
  const [artistId, setArtistId] = useState(product?.artistId ?? '');
  const [categoryId, setCategoryId] = useState(product?.categoryId ?? '');
  const [batchId, setBatchId] = useState(product?.batchId ?? '');
  const [limit, setLimit] = useState(product?.perCustomerLimit?.toString() ?? '');
  const [publishAt, setPublishAt] = useState(isoToManilaInput(product?.publishAt ?? null));
  const [opensAt, setOpensAt] = useState(isoToManilaInput(product?.opensAt ?? null));
  const [releaseDate, setReleaseDate] = useState(product?.releaseDate ?? '');
  const [tags, setTags] = useState((product?.tags ?? []).join(', '));
  const [isLimited, setIsLimited] = useState(product?.isLimited ?? false);
  const [charts, setCharts] = useState(product?.countsTowardCharts ?? false);
  const [description, setDescription] = useState(product?.description ?? '');
  const [inclusions, setInclusions] = useState(product?.inclusions ?? '');
  const [shippingNotes, setShippingNotes] = useState(product?.shippingNotes ?? '');
  const [localError, setLocalError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const limitNumber = limit.trim() ? Number(limit) : null;
    if (limitNumber !== null && (!Number.isInteger(limitNumber) || limitNumber < 1))
      return setLocalError('The per-customer limit must be a whole number, 1 or more.');
    if (type === 'preorder' && !batchId) return setLocalError('Choose the pre-order batch.');

    const body: CreateProductInput = {
      name: name.trim(),
      type,
      status,
      artist_id: artistId || null,
      category_id: categoryId || null,
      batch_id: type === 'preorder' ? batchId : null,
      per_customer_limit: limitNumber,
      publish_at: manilaInputToIso(publishAt),
      opens_at: manilaInputToIso(opensAt),
      release_date: releaseDate || null,
      tags: tags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      is_limited: isLimited,
      counts_toward_charts: charts,
      description: description.trim() || null,
      inclusions: inclusions.trim() || null,
      shipping_notes: shippingNotes.trim() || null,
    };
    const saved = await run(() =>
      product ? updateProduct(product.id, body) : createProduct(body),
    );
    if (saved) onSaved(saved);
  };

  return (
    <form onSubmit={submit} className="space-y-5">
      <Panel title="Details">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="md:col-span-2">
            <TextField
              id="p-name"
              label="Name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={200}
            />
          </div>
          <SelectField
            id="p-artist"
            label="Artist"
            value={artistId}
            onChange={(e) => setArtistId(e.target.value)}
          >
            <option value="">No artist</option>
            {options.artists.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
                {a.isActive ? '' : ' (inactive)'}
              </option>
            ))}
          </SelectField>
          <SelectField
            id="p-category"
            label="Category"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
          >
            <option value="">No category</option>
            {options.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.isActive ? '' : ' (inactive)'}
              </option>
            ))}
          </SelectField>
          <SelectField
            id="p-type"
            label="Type"
            value={type}
            onChange={(e) => setType(e.target.value as 'onhand' | 'preorder')}
            disabled={product?.hasOrders}
            hint={product?.hasOrders ? 'Orders exist, so the type is locked.' : undefined}
          >
            <option value="onhand">On-hand</option>
            <option value="preorder">Pre-order</option>
          </SelectField>
          {type === 'preorder' ? (
            <SelectField
              id="p-batch"
              label="Pre-order batch"
              value={batchId}
              onChange={(e) => setBatchId(e.target.value)}
              required
            >
              <option value="">Choose a batch</option>
              {options.batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.status})
                </option>
              ))}
            </SelectField>
          ) : (
            <div />
          )}
          <SelectField
            id="p-status"
            label="Status"
            value={status}
            onChange={(e) => setStatus(e.target.value as 'draft' | 'published' | 'hidden')}
            hint="Hidden archives the product: it leaves the shop but its orders stay."
          >
            <option value="draft">Draft (not visible)</option>
            <option value="published">Published</option>
            <option value="hidden">Hidden (archived)</option>
          </SelectField>
          <TextField
            id="p-limit"
            label="Limit per customer"
            inputMode="numeric"
            placeholder="No limit"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            hint="Counts all of a customer's orders, not just one cart."
          />
          <TextField
            id="p-publish"
            label="Goes live at (Manila time)"
            type="datetime-local"
            value={publishAt}
            onChange={(e) => setPublishAt(e.target.value)}
            hint="Empty = visible as soon as it is published."
          />
          <TextField
            id="p-opens"
            label="Orders open at (Manila time)"
            type="datetime-local"
            value={opensAt}
            onChange={(e) => setOpensAt(e.target.value)}
            hint="For scheduled drops. Empty = orderable right away."
          />
          <TextField
            id="p-release"
            label="Release date"
            type="date"
            value={releaseDate}
            onChange={(e) => setReleaseDate(e.target.value)}
          />
          <TextField
            id="p-tags"
            label="Tags"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            hint="Separated by commas. Used by search."
          />
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 md:col-span-2">
            <Checkbox
              label="Limited edition"
              checked={isLimited}
              onChange={(e) => setIsLimited(e.target.checked)}
            />
            <Checkbox
              label="Counts toward charts"
              checked={charts}
              onChange={(e) => setCharts(e.target.checked)}
            />
          </div>
          <div className="md:col-span-2">
            <TextAreaField
              id="p-desc"
              label="Description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={5000}
            />
          </div>
          <TextAreaField
            id="p-incl"
            label="Inclusions"
            value={inclusions}
            onChange={(e) => setInclusions(e.target.value)}
            maxLength={2000}
          />
          <TextAreaField
            id="p-ship"
            label="Shipping notes"
            value={shippingNotes}
            onChange={(e) => setShippingNotes(e.target.value)}
            maxLength={2000}
          />
        </div>
        <div className="mt-4 space-y-3">
          <ErrorLine message={localError ?? error} />
          <Button type="submit" busy={busy}>
            {product ? 'Save details' : 'Create product'}
          </Button>
        </div>
      </Panel>
    </form>
  );
}
