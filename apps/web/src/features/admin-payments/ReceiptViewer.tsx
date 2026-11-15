import { useEffect, useState } from 'react';
import type { ReceiptLink } from '@wonwoo/shared';
import { Button } from '../../components/ui';
import { getAdminReceiptLink } from '../../lib/admin';
import { ApiError } from '../../lib/api';
import { storageUrl } from '../../lib/orders';
import { useAsync } from '../../lib/useAsync';

// The receipt from the private bucket through a 2-minute signed link (A10). Every link the API signs
// is an audit row, so a link is reused while it is still fresh: switching back to a receipt, or
// React's development double render, does not log a second view.

const REUSE_MS = 90_000;
const links = new Map<string, { at: number; link: Promise<ReceiptLink> }>();

function receiptLink(paymentId: string, fresh: boolean): Promise<ReceiptLink> {
  const cached = links.get(paymentId);
  if (!fresh && cached && Date.now() - cached.at < REUSE_MS) return cached.link;
  const link = getAdminReceiptLink(paymentId);
  links.set(paymentId, { at: Date.now(), link });
  link.catch(() => links.delete(paymentId));
  return link;
}

export function ReceiptViewer({ paymentId }: { paymentId: string }) {
  const [attempt, setAttempt] = useState(0);
  const { data, error, loading } = useAsync(
    () => receiptLink(paymentId, attempt > 0),
    `${paymentId}#${attempt}`,
  );
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const url = data ? storageUrl(data.signedPath) : null;
  // The image failed to load from this link (it expired); a fresh link clears it.
  const broken = !!url && brokenUrl === url;

  useEffect(() => {
    if (!zoomed) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setZoomed(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomed]);

  const retry = () => setAttempt((a) => a + 1);

  // The file was deleted after the retention period (owner setting); the payment record stays.
  if (error instanceof ApiError && error.code === 'receipt_deleted')
    return (
      <div className="grid min-h-24 place-items-center rounded-xl bg-page p-4 text-center">
        <p className="text-sm text-muted">
          The receipt file was deleted after the retention period. The payment details are kept.
        </p>
      </div>
    );
  if (error || broken)
    return (
      <div className="grid min-h-48 place-items-center rounded-xl bg-page p-4 text-center">
        <div>
          <p className="text-sm text-muted">
            {error ? 'The receipt could not load.' : 'The link has expired.'}
          </p>
          <Button variant="secondary" size="sm" className="mt-2" onClick={retry}>
            Load receipt again
          </Button>
        </div>
      </div>
    );
  if (loading || !data || !url)
    return <div className="min-h-48 animate-pulse rounded-xl bg-page" aria-busy="true" />;

  return (
    <div className="rounded-xl bg-page p-3">
      {data.mimeType === 'application/pdf' ? (
        <object
          data={url}
          type="application/pdf"
          aria-label="Uploaded receipt (PDF)"
          className="h-80 w-full rounded-lg bg-white"
        >
          <p className="p-4 text-sm text-muted">
            This browser cannot show the PDF here.{' '}
            <a href={url} target="_blank" rel="noreferrer" className="font-bold text-primary">
              Open it in a new tab
            </a>
            .
          </p>
        </object>
      ) : (
        <button
          type="button"
          className="block w-full cursor-zoom-in"
          onClick={() => setZoomed(true)}
          aria-label="Zoom in on the receipt"
        >
          <img
            src={url}
            alt="Uploaded receipt"
            onError={() => setBrokenUrl(url)}
            className="mx-auto max-h-96 rounded-lg bg-white object-contain"
          />
        </button>
      )}
      <p className="mt-2 flex flex-wrap justify-center gap-x-3 text-center text-xs text-muted">
        <span>
          Uploaded receipt
          {data.mimeType !== 'application/pdf' && ' · click to zoom'}
        </span>
        <a href={url} target="_blank" rel="noreferrer" className="font-semibold text-primary">
          Open in new tab
        </a>
      </p>

      {zoomed && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Receipt, full size"
          className="fixed inset-0 z-50 overflow-auto bg-black/80 p-4"
          onClick={() => setZoomed(false)}
        >
          <button
            type="button"
            className="fixed right-4 top-4 rounded-full bg-white px-3 py-1 text-sm font-bold"
            onClick={() => setZoomed(false)}
            autoFocus
          >
            Close
          </button>
          <img src={url} alt="Uploaded receipt, full size" className="mx-auto max-w-none" />
        </div>
      )}
    </div>
  );
}
