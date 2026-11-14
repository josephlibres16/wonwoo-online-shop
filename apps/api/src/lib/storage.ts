// Private receipts bucket (architecture §8). No storage policies: only the service role touches it, and
// people open receipts through short-lived signed links.

export const RECEIPTS_BUCKET = 'receipts';

/** How long a receipt link works, for customers and staff alike (architecture §8). */
export const RECEIPT_LINK_SECONDS = 120;

/** A Supabase signed URL without its origin, for the browser to prefix with its own Supabase URL. */
export function withoutOrigin(signedUrl: string): string {
  const url = new URL(signedUrl);
  return `${url.pathname}${url.search}`;
}
