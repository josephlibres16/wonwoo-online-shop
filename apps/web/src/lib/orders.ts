import {
  orderDetailResponseSchema,
  receiptLinkSchema,
  receiptUploadSchema,
  submitPaymentResultSchema,
  type ReceiptMimeType,
  type SubmitPaymentInput,
} from '@wonwoo/shared';
import { apiFetch, apiSend } from './api';

// Order page and receipt upload (phase 7, architecture §8). The receipt goes straight from the browser
// to Supabase Storage with a one-time signed link; it never passes through the API (D2).

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL ?? 'http://127.0.0.1:54321';

/** A signed Storage path from the API, on this browser's Supabase origin. */
export const storageUrl = (signedPath: string) => `${SUPABASE_URL}${signedPath}`;

export async function getOrder(orderNumber: string) {
  return orderDetailResponseSchema.parse(
    await apiFetch(`/orders/${encodeURIComponent(orderNumber)}`),
  ).order;
}

/** Step 1: a one-time upload link for a path the server chose. */
export async function requestReceiptUpload(orderId: string, file: File, type: ReceiptMimeType) {
  return receiptUploadSchema.parse(
    await apiSend('POST', `/orders/${encodeURIComponent(orderId)}/receipt-uploads`, {
      content_type: type,
      size_bytes: file.size,
    }),
  );
}

/** Thrown when Storage refuses the upload itself (too large, wrong type, link expired, network). */
export class UploadError extends Error {}

/**
 * Step 2: the file straight to Storage. XHR rather than fetch, for upload progress.
 * `onProgress` gets 0–1.
 */
export function uploadReceiptFile(
  signedPath: string,
  file: File,
  type: ReceiptMimeType,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', storageUrl(signedPath));
    xhr.setRequestHeader('Content-Type', type);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(1);
        resolve();
      } else if (
        xhr.status === 413 ||
        /413|too large|maximum allowed size/i.test(xhr.responseText)
      ) {
        reject(new UploadError('This file is over 5 MB. Upload a smaller screenshot or photo.'));
      } else if (/415|mime/i.test(xhr.responseText)) {
        reject(new UploadError('Upload a JPG, PNG or PDF receipt.'));
      } else {
        reject(new UploadError('The upload was refused. Check the file and try again.'));
      }
    };
    xhr.onerror = () =>
      reject(new UploadError('The upload failed. Check your connection and try again.'));
    xhr.onabort = () => reject(new UploadError('Upload cancelled.'));
    signal?.addEventListener('abort', () => xhr.abort());
    xhr.send(file);
  });
}

/** Step 3: the API checks the stored file and records the payment. */
export async function submitPayment(orderId: string, input: SubmitPaymentInput) {
  return submitPaymentResultSchema.parse(
    await apiSend('POST', `/orders/${encodeURIComponent(orderId)}/payments`, input),
  );
}

/** A 2-minute link to the customer's own receipt. */
export async function getReceiptLink(paymentId: string) {
  return receiptLinkSchema.parse(
    await apiFetch(`/payments/${encodeURIComponent(paymentId)}/receipt-link`),
  );
}
