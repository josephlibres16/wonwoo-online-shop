import { useEffect, useId, useRef, useState, type DragEvent, type FormEvent } from 'react';
import {
  RECEIPT_ACCEPT,
  RECEIPT_MAX_BYTES,
  RECEIPT_MIME_TYPES,
  formatPeso,
  manilaToday,
  pesosToCentavos,
  submitPaymentInputSchema,
  type BankAccount,
  type OrderDetail,
  type ReceiptMimeType,
  type SubmitPaymentResult,
} from '@wonwoo/shared';
import { Button, Card, Icon, Notice, ProgressBar, TextField, cn } from '../../components/ui';
import { ApiError } from '../../lib/api';
import {
  UploadError,
  requestReceiptUpload,
  submitPayment,
  uploadReceiptFile,
} from '../../lib/orders';
import { CopyButton } from '../checkout/CopyButton';

/** Pesos as typed into a banking app: "2420.00". */
export const plainAmount = (centavos: number) =>
  `${Math.trunc(centavos / 100)}.${String(centavos % 100).padStart(2, '0')}`;

const byExtension: Record<string, ReceiptMimeType> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  pdf: 'application/pdf',
};

/**
 * Client-side pre-check (the server checks the real bytes again): the type from the browser or the
 * file name, and the size. Returns the type to upload as, or an error for the shopper.
 */
export function precheckReceipt(file: File): { type: ReceiptMimeType } | { error: string } {
  const declared = (RECEIPT_MIME_TYPES as readonly string[]).includes(file.type)
    ? (file.type as ReceiptMimeType)
    : undefined;
  const type = declared ?? byExtension[file.name.split('.').pop()?.toLowerCase() ?? ''];
  if (!type) return { error: 'Upload a JPG, PNG or PDF receipt.' };
  if (file.size === 0) return { error: 'This file is empty. Choose your receipt again.' };
  if (file.size > RECEIPT_MAX_BYTES) {
    return {
      error: `This file is ${(file.size / 1024 / 1024).toFixed(1)} MB. Receipts can be up to 5 MB.`,
    };
  }
  return { type };
}

const formatSize = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** "₱2,420.00", "2,420" or "2420.5" → centavos, or null when it is not an amount. */
function parseAmount(text: string): number | null {
  const cleaned = text.replace(/[₱,\s]/g, '').replace(/^PHP/i, '');
  try {
    return cleaned ? pesosToCentavos(cleaned) : null;
  } catch {
    return null;
  }
}

type Field = 'file' | 'reference' | 'amount' | 'date' | 'bank';
type Phase = 'idle' | 'uploading' | 'checking';

/** Top-to-bottom order on the page, and how the "missing" summary names each field. */
const FIELD_ORDER: Field[] = ['bank', 'file', 'reference', 'amount', 'date'];
const FIELD_LABEL: Record<Field, string> = {
  bank: 'pick the account you paid into',
  file: 'attach your receipt',
  reference: 'enter the reference number',
  amount: 'enter the amount sent',
  date: 'check the date of transfer',
};

/** Errors that belong to the file: choose another file. */
const FILE_ERRORS = new Set([
  'invalid_file_type',
  'unreadable_file',
  'file_too_large',
  'upload_not_found',
  'invalid_receipt',
]);
const FIELD_BY_CODE: Record<string, Field> = {
  invalid_amount: 'amount',
  reference_required: 'reference',
  invalid_date: 'date',
  invalid_bank_account: 'bank',
};
const FIELD_BY_PATH: Record<string, Field> = {
  amount_centavos: 'amount',
  reference_number: 'reference',
  transferred_on: 'date',
  bank_account_id: 'bank',
};

/**
 * Spec §9 / checkout mockup "Pay by bank transfer" and "Upload your receipt": the accounts to pay
 * into (the one picked is the "bank used"), then the receipt with reference number, amount and date.
 */
export function ReceiptUploadForm({
  order,
  bankAccounts,
  onSubmitted,
  onAlreadySubmitted,
}: {
  order: OrderDetail;
  bankAccounts: BankAccount[];
  onSubmitted: (result: SubmitPaymentResult) => void;
  /** A retry found the payment already recorded (the first submit got through). */
  onAlreadySubmitted: () => void;
}) {
  const id = useId();
  const owed = Math.max(order.balanceCentavos - order.pendingCentavos, 0);
  const abortRef = useRef<AbortController | null>(null);

  /** `preview`: an object URL for an image (not PDFs), revoked when the file changes. */
  const [file, setFile] = useState<{
    file: File;
    type: ReceiptMimeType;
    preview: string | null;
  } | null>(null);
  const preview = file?.preview ?? null;
  const [dragging, setDragging] = useState(false);
  const [reference, setReference] = useState('');
  const [amount, setAmount] = useState(owed > 0 ? plainAmount(owed) : '');
  const [date, setDate] = useState(manilaToday());
  const [bankId, setBankId] = useState(bankAccounts.length === 1 ? bankAccounts[0]!.id : '');
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState(0);
  /** The file already stored for this form: a retry after a field error re-submits it. */
  const [uploaded, setUploaded] = useState<{ file: File; uploadId: string } | null>(null);

  useEffect(() => {
    const url = file?.preview;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [file]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const busy = phase !== 'idle';
  const amountCentavos = parseAmount(amount);

  function chooseFile(picked: File | undefined) {
    setFormError(null);
    if (!picked) return;
    const check = precheckReceipt(picked);
    if ('error' in check) {
      setFile(null);
      setErrors((e) => ({ ...e, file: check.error }));
      return;
    }
    setFile({
      file: picked,
      type: check.type,
      preview: check.type === 'application/pdf' ? null : URL.createObjectURL(picked),
    });
    setErrors((e) => ({ ...e, file: undefined }));
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (!busy) chooseFile(e.dataTransfer.files[0]);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);

    const next: Partial<Record<Field, string>> = {};
    if (!file) next.file = errors.file ?? 'Choose the screenshot or photo of your receipt.';
    if (!bankId) next.bank = 'Choose the account you paid into.';
    if (amountCentavos === null || amountCentavos <= 0) next.amount = 'Enter the amount you sent.';
    const parsed = submitPaymentInputSchema.safeParse({
      upload_id: crypto.randomUUID(), // placeholder: the real id comes from the upload
      amount_centavos: amountCentavos ?? 0,
      reference_number: reference,
      transferred_on: date,
      bank_account_id: bankId || crypto.randomUUID(),
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = FIELD_BY_PATH[String(issue.path[0])];
        if (field && !next[field]) next[field] = issue.message;
      }
    }
    setErrors(next);
    const missing = FIELD_ORDER.filter((f) => next[f]);
    if (missing.length > 0) {
      // Some of these sit above the button (the bank picker is in the card above), so say what is
      // missing next to the button and bring the first one into view.
      setFormError(`Before submitting, ${missing.map((f) => FIELD_LABEL[f]).join(', ')}.`);
      const first = document.getElementById(`${id}-${missing[0]}-target`);
      first?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      first?.querySelector<HTMLElement>('input, [tabindex]')?.focus({ preventScroll: true });
      return;
    }
    if (!file || !parsed.success) return;

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      let uploadId = uploaded?.file === file.file ? uploaded.uploadId : null;
      if (!uploadId) {
        setPhase('uploading');
        setProgress(0);
        const link = await requestReceiptUpload(order.id, file.file, file.type);
        await uploadReceiptFile(
          link.signedPath,
          file.file,
          file.type,
          setProgress,
          controller.signal,
        );
        uploadId = link.uploadId;
        setUploaded({ file: file.file, uploadId });
      }
      setPhase('checking');
      const result = await submitPayment(order.id, { ...parsed.data, upload_id: uploadId });
      onSubmitted(result);
    } catch (err) {
      if (err instanceof UploadError) {
        setErrors({ file: err.message });
      } else if (err instanceof ApiError) {
        if (err.code === 'receipt_already_used') {
          onAlreadySubmitted();
          return;
        }
        if (FILE_ERRORS.has(err.code)) {
          setUploaded(null);
          setFile(null);
          setErrors({ file: err.message });
        } else if (FIELD_BY_CODE[err.code]) {
          setErrors({ [FIELD_BY_CODE[err.code]!]: err.message });
        } else if (err.code === 'validation_error' && Array.isArray(err.details)) {
          const fieldErrors: Partial<Record<Field, string>> = {};
          for (const d of err.details as { path: string; message: string }[]) {
            const field = FIELD_BY_PATH[d.path];
            if (field) fieldErrors[field] = d.message;
          }
          setErrors(fieldErrors);
          if (Object.keys(fieldErrors).length === 0) setFormError(err.message);
        } else {
          setFormError(err.message);
        }
      } else {
        setFormError('Something went wrong. Check your connection and try again.');
      }
    } finally {
      abortRef.current = null;
      setPhase('idle');
    }
  }

  const amountHint =
    amountCentavos === null || amountCentavos <= 0 || owed <= 0 ? null : amountCentavos === owed ? (
      <Notice tone="success">
        <Icon name="check" size={16} className="mr-1 inline align-[-3px]" />
        Amount sent matches your balance due
      </Notice>
    ) : amountCentavos < owed ? (
      <Notice tone="warning">
        That is {formatPeso(owed - amountCentavos)} short of the {formatPeso(owed)} due. You can
        send the rest as another payment.
      </Notice>
    ) : (
      <Notice tone="warning">
        That is {formatPeso(amountCentavos - owed)} more than the {formatPeso(owed)} due. Enter the
        amount you actually sent.
      </Notice>
    );

  return (
    <form onSubmit={(e) => void onSubmit(e)} noValidate className="space-y-4">
      <Card>
        <h2 className="text-xl font-extrabold">Pay by bank transfer</h2>
        <p className="mt-1 text-sm text-muted">
          Transfer{' '}
          {owed > 0 ? (
            <>
              <strong className="text-ink">{formatPeso(owed)}</strong>
              <CopyButton value={plainAmount(owed)} label="Amount" />
            </>
          ) : (
            'the amount'
          )}{' '}
          to any account below, then upload your receipt. Pick the account you paid into.
        </p>
        <div id={`${id}-bank-target`}>
          {bankAccounts.length === 0 ? (
            <div className="mt-4">
              <Notice tone="warning">
                Payment accounts are not set up yet. Contact the shop before you transfer.
              </Notice>
            </div>
          ) : (
            <div
              role="radiogroup"
              aria-label="Account you paid into"
              aria-describedby={errors.bank ? `${id}-bank-error` : undefined}
              className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
            >
              {bankAccounts.map((a) => {
                const selected = bankId === a.id;
                return (
                  <label
                    key={a.id}
                    className={cn(
                      'block cursor-pointer rounded-xl border-2 bg-white p-4 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary',
                      selected
                        ? 'border-primary bg-primary-soft'
                        : 'border-line hover:border-primary/50',
                    )}
                  >
                    <input
                      type="radio"
                      name={`${id}-bank`}
                      value={a.id}
                      aria-label={`${a.bankName}, ${a.accountName}, ${a.accountNumber}`}
                      checked={selected}
                      onChange={() => {
                        setBankId(a.id);
                        setErrors((e) => ({ ...e, bank: undefined }));
                      }}
                      disabled={busy}
                      className="sr-only"
                    />
                    <span className="flex items-start justify-between gap-2">
                      <span className="text-lg font-extrabold">{a.bankName}</span>
                      {selected && <Icon name="check" className="text-primary" />}
                    </span>
                    <span className="mt-1 block text-xs text-muted">Account name</span>
                    <span className="block font-bold">{a.accountName}</span>
                    <span className="mt-1 block text-xs text-muted">Account no.</span>
                    <span className="block font-bold tracking-wider">
                      {a.accountNumber}
                      <CopyButton
                        value={a.accountNumber.replace(/\s/g, '')}
                        label="Account number"
                      />
                    </span>
                    {a.instructions && (
                      <span className="mt-2 block text-xs text-muted">{a.instructions}</span>
                    )}
                  </label>
                );
              })}
            </div>
          )}
          {errors.bank && (
            <p id={`${id}-bank-error`} role="alert" className="mt-2 text-sm text-bad">
              {errors.bank}
            </p>
          )}
        </div>
      </Card>

      <Card className="border-2 border-primary">
        <h2 className="text-xl font-extrabold">Upload your receipt</h2>
        <p className="mt-1 text-sm text-muted">
          A screenshot or photo of your transfer confirmation. We&apos;ll verify it and update your
          order status.
        </p>

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div id={`${id}-file-target`}>
            <input
              id={`${id}-file`}
              type="file"
              accept={RECEIPT_ACCEPT}
              disabled={busy}
              className="peer sr-only"
              aria-invalid={errors.file ? true : undefined}
              aria-describedby={errors.file ? `${id}-file-error` : undefined}
              onChange={(e) => {
                chooseFile(e.target.files?.[0]);
                e.target.value = ''; // picking the same file again still fires onChange
              }}
            />
            <label
              htmlFor={`${id}-file`}
              onDragOver={(e) => {
                e.preventDefault();
                if (!busy) setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={cn(
                'flex min-h-56 cursor-pointer peer-focus-visible:ring-2 peer-focus-visible:ring-primary flex-col items-center justify-center rounded-xl border-2 border-dashed p-5 text-center transition-colors',
                dragging
                  ? 'border-primary bg-primary-soft'
                  : 'border-primary/40 hover:bg-primary-soft/60',
                errors.file && 'border-bad',
                busy && 'cursor-not-allowed opacity-70',
              )}
            >
              {preview ? (
                <img
                  src={preview}
                  alt="Preview of the chosen receipt"
                  // A file that only claims to be an image shows no preview; the server refuses it.
                  onError={(e) => (e.currentTarget.style.display = 'none')}
                  className="max-h-48 rounded-lg object-contain shadow-card"
                />
              ) : (
                <span className="grid size-14 place-items-center rounded-full bg-primary-tint text-primary">
                  <Icon name="upload" size={26} />
                </span>
              )}
              <span className="mt-3 font-extrabold">
                {file ? 'Change file' : 'Drag your receipt here'}
              </span>
              <span className="mt-1 text-sm text-muted">
                or <span className="font-semibold text-primary underline">browse files</span> · JPG,
                PNG or PDF up to 5 MB
              </span>
            </label>
            {errors.file && (
              <p id={`${id}-file-error`} role="alert" className="mt-2 text-sm text-bad">
                {errors.file}
              </p>
            )}
          </div>

          <div className="space-y-3">
            {file && (
              <div className="flex items-center gap-3 rounded-xl bg-page p-3">
                <span className="grid size-12 shrink-0 place-items-center rounded-lg border border-line bg-white text-muted">
                  <Icon name="file" size={24} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold">{file.file.name}</span>
                  <span className="block text-sm text-muted">
                    {formatSize(file.file.size)} ·{' '}
                    {phase === 'uploading'
                      ? `uploading ${Math.round(progress * 100)}%`
                      : phase === 'checking'
                        ? 'checking…'
                        : uploaded?.file === file.file
                          ? 'uploaded'
                          : 'ready to upload'}
                  </span>
                </span>
                {uploaded?.file === file.file && phase === 'idle' && (
                  <Icon name="check" className="text-ok" title="Uploaded" />
                )}
              </div>
            )}
            <div id={`${id}-reference-target`}>
              <TextField
                id={`${id}-ref`}
                label="Reference number"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                error={errors.reference}
                maxLength={100}
                autoComplete="off"
                disabled={busy}
                placeholder="e.g. 0012 3456 7890"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div id={`${id}-amount-target`}>
                <TextField
                  id={`${id}-amount`}
                  label="Amount sent (₱)"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  error={errors.amount}
                  disabled={busy}
                />
              </div>
              <div id={`${id}-date-target`}>
                <TextField
                  id={`${id}-date`}
                  label="Date of transfer"
                  type="date"
                  value={date}
                  max={manilaToday()}
                  onChange={(e) => setDate(e.target.value)}
                  error={errors.date}
                  disabled={busy}
                />
              </div>
            </div>
            {amountHint}
          </div>
        </div>

        {phase === 'uploading' && (
          <div className="mt-4">
            <ProgressBar value={Math.round(progress * 100)} max={100} label="Upload progress" />
          </div>
        )}
        {formError && (
          <div className="mt-4">
            <Notice tone="error">{formError}</Notice>
          </div>
        )}
        {order.lateUpload && (
          <div className="mt-4">
            <Notice tone="warning">
              This order was cancelled because the deadline passed. You can still upload your
              receipt: the shop will reinstate the order if the items are still available, or refund
              you.
            </Notice>
          </div>
        )}

        <Button type="submit" size="lg" fullWidth className="mt-4" disabled={busy}>
          {phase === 'uploading'
            ? `Uploading… ${Math.round(progress * 100)}%`
            : phase === 'checking'
              ? 'Checking your receipt…'
              : 'Submit receipt'}
        </Button>
        <p className="mt-2 text-center text-xs text-muted">
          Your order shows &ldquo;Payment under review&rdquo; until our team verifies it, usually
          within 24 hours.
        </p>
      </Card>
    </form>
  );
}
