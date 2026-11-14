import { useRef, useState, type FormEvent } from 'react';
import type { AdminProduct } from '@wonwoo/shared';
import { ErrorLine, Panel, useAction } from '../../components/admin/kit';
import { Button, Checkbox, ProgressBar, TextField, useToast } from '../../components/ui';
import {
  attachProductImage,
  deleteProductImage,
  errorMessage,
  setPob,
  uploadPicture,
} from '../../lib/adminShop';

interface Props {
  product: AdminProduct;
  onChange: (product: AdminProduct) => void;
}

/** POB (feature-spec §22): description and slots. A slot is held when an order is placed. */
export function PobPanel({ product, onChange }: Props) {
  const { busy, error, run } = useAction();
  const toast = useToast();
  const pob = product.pob;
  const [description, setDescription] = useState(pob?.description ?? '');
  const [slots, setSlots] = useState(String(pob?.totalSlots ?? ''));
  const [active, setActive] = useState(pob?.isActive ?? true);
  const [localError, setLocalError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const total = Number(slots);
    if (!Number.isInteger(total) || total < 0)
      return setLocalError('Slots must be a whole number, 0 or more.');
    setLocalError(null);
    const saved = await run(() =>
      setPob(product.id, {
        description: description.trim(),
        total_slots: total,
        is_active: active,
      }),
    );
    if (saved) {
      onChange(saved);
      toast('POB saved');
    }
  };

  return (
    <Panel title="Pre-order benefit (POB)">
      <form onSubmit={submit} className="grid gap-3 md:grid-cols-[1fr_10rem]">
        <TextField
          id="pob-desc"
          label="What the customer gets"
          required
          placeholder="Signed photocard"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={500}
        />
        <TextField
          id="pob-slots"
          label="Total slots"
          required
          inputMode="numeric"
          value={slots}
          onChange={(e) => setSlots(e.target.value)}
          hint={pob ? `${pob.claimedSlots} claimed` : undefined}
        />
        <div className="md:col-span-2">
          <Checkbox
            label="Offer is active"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
          />
        </div>
        <div className="space-y-3 md:col-span-2">
          <ErrorLine message={localError ?? error} />
          <Button type="submit" size="sm" busy={busy}>
            {pob ? 'Save POB' : 'Add POB'}
          </Button>
        </div>
      </form>
    </Panel>
  );
}

const ACCEPT = 'image/jpeg,image/png';

/** Pictures: the browser uploads to Storage, then the API resizes them to three widths. */
export function ImagesPanel({ product, onChange }: Props) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const removal = useAction();

  const upload = async (file: File) => {
    setError(null);
    if (!ACCEPT.split(',').includes(file.type)) return setError('Use a JPG or PNG picture.');
    if (file.size > 10 * 1024 * 1024) return setError('Pictures can be up to 10 MB.');
    setProgress(0);
    try {
      const saved = await uploadPicture(
        `/admin/products/${product.id}/image-uploads`,
        file,
        setProgress,
        (uploadId) => attachProductImage(product.id, uploadId),
      );
      onChange(saved);
      toast('Picture added');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setProgress(null);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <Panel title="Pictures">
      {product.images.length > 0 && (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {product.images.map((image, i) => (
            <li key={image.id} className="rounded-lg border border-line p-2">
              <img
                src={image.url}
                alt={image.alt ?? ''}
                className="aspect-square w-full rounded object-cover"
              />
              <div className="mt-2 flex items-center justify-between text-sm">
                <span className="text-muted">{i === 0 ? 'Main picture' : `Picture ${i + 1}`}</span>
                <button
                  type="button"
                  className="font-bold text-bad hover:underline"
                  disabled={removal.busy}
                  onClick={async () => {
                    const saved = await removal.run(() => deleteProductImage(image.id));
                    if (saved) onChange(saved);
                  }}
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 space-y-3">
        <label className="block">
          <span className="mb-1 block text-sm font-semibold">
            Add a picture (JPG or PNG, up to 10 MB)
          </span>
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            disabled={progress !== null}
            className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-primary file:px-4 file:py-2 file:font-bold file:text-white"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void upload(file);
            }}
          />
        </label>
        {progress !== null && (
          <ProgressBar value={Math.round(progress * 100)} max={100} label="Uploading" />
        )}
        <ErrorLine message={error ?? removal.error} />
      </div>
    </Panel>
  );
}
