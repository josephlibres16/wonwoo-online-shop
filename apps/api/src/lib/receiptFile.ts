import { createHash } from 'node:crypto';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { RECEIPT_MAX_BYTES, type ReceiptMimeType } from '@wonwoo/shared';

// Server-side checks of a stored receipt (architecture §8 step 4). Nothing here trusts the file
// name or the Content-Type the browser sent: the type comes from the first bytes, and images are
// fully decoded so a renamed or broken file is refused. Pure functions, so they are unit-tested.

/** A refused file. `code` is the API error code; the message is shown to the shopper. */
export class ReceiptFileError extends Error {
  constructor(
    public readonly code: 'file_too_large' | 'invalid_file_type' | 'unreadable_file',
    message: string,
  ) {
    super(message);
  }
}

const wrongType = () =>
  new ReceiptFileError('invalid_file_type', 'Upload a JPG, PNG or PDF receipt.');
const unreadable = (what = 'image') =>
  new ReceiptFileError(
    'unreadable_file',
    `We couldn't read this ${what}. Upload a clear screenshot or photo of your receipt.`,
  );

/**
 * Images larger than this are refused before decoding (a small file can claim huge dimensions).
 * Decoding is pure JavaScript on the main thread: about 0.9 s for 12 MP and 2 s for 24 MP. A phone
 * photo under the 5 MB file limit is well under 24 MP (security review X4).
 */
export const MAX_IMAGE_MEGAPIXELS = 24;
const MIN_IMAGE_SIDE = 16;

/** The real type from the magic bytes, or null. */
export function sniffType(bytes: Uint8Array): ReceiptMimeType | null {
  const b = bytes;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length >= 8 && png.every((v, i) => b[i] === v)) return 'image/png';
  // %PDF-
  if (
    b.length >= 5 &&
    b[0] === 0x25 &&
    b[1] === 0x50 &&
    b[2] === 0x44 &&
    b[3] === 0x46 &&
    b[4] === 0x2d
  )
    return 'application/pdf';
  return null;
}

/** Width and height from the header alone (PNG IHDR, JPEG SOFn), without decoding pixels. */
export function imageDimensions(
  bytes: Buffer,
  type: 'image/jpeg' | 'image/png',
): { width: number; height: number } | null {
  if (type === 'image/png') {
    // Signature (8), chunk length (4), "IHDR" (4), width (4), height (4).
    if (bytes.length < 24 || bytes.toString('latin1', 12, 16) !== 'IHDR') return null;
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1]!;
    if (marker === 0xff) {
      i += 1; // fill byte
      continue;
    }
    // Stand-alone markers carry no length.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      i += 2;
      continue;
    }
    const length = bytes.readUInt16BE(i + 2);
    const isSof = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isSof) {
      if (i + 9 > bytes.length) return null;
      return { height: bytes.readUInt16BE(i + 5), width: bytes.readUInt16BE(i + 7) };
    }
    i += 2 + length;
  }
  return null;
}

interface Rgba {
  width: number;
  height: number;
  data: Uint8Array;
}

/** Fully decodes a JPEG or PNG to RGBA. Throws ReceiptFileError when it is broken or too large. */
export function decodeImage(bytes: Buffer, type: 'image/jpeg' | 'image/png'): Rgba {
  const dims = imageDimensions(bytes, type);
  if (!dims || dims.width < MIN_IMAGE_SIDE || dims.height < MIN_IMAGE_SIDE) throw unreadable();
  if (dims.width * dims.height > MAX_IMAGE_MEGAPIXELS * 1_000_000) {
    throw new ReceiptFileError(
      'unreadable_file',
      'This image is too large in pixels. Upload a screenshot or a smaller photo.',
    );
  }
  try {
    if (type === 'image/png') {
      const png = PNG.sync.read(bytes);
      return { width: png.width, height: png.height, data: png.data };
    }
    const img = jpeg.decode(bytes, {
      useTArray: true,
      formatAsRGBA: true,
      tolerantDecoding: false,
      maxResolutionInMP: MAX_IMAGE_MEGAPIXELS,
      maxMemoryUsageInMB: 768,
    });
    return { width: img.width, height: img.height, data: img.data };
  } catch {
    throw unreadable();
  }
}

/**
 * 64-bit difference hash: grayscale (alpha over white), area-averaged to 9×8, one bit per pair of
 * neighbours. A re-screenshot, re-compression or resize of the same receipt stays within a few bits;
 * submit_payment flags another receipt within 8 bits as a look-alike.
 */
export function dHash(img: Rgba): bigint {
  const cols = 9;
  const rows = 8;
  const sum = new Float64Array(cols * rows);
  const count = new Uint32Array(cols * rows);
  const { width, height, data } = img;
  for (let y = 0; y < height; y += 1) {
    const cy = Math.min(rows - 1, Math.floor((y * rows) / height));
    for (let x = 0; x < width; x += 1) {
      const cx = Math.min(cols - 1, Math.floor((x * cols) / width));
      const p = (y * width + x) * 4;
      const a = data[p + 3]! / 255;
      const gray =
        (0.299 * data[p]! + 0.587 * data[p + 1]! + 0.114 * data[p + 2]!) * a + 255 * (1 - a);
      sum[cy * cols + cx]! += gray;
      count[cy * cols + cx]! += 1;
    }
  }
  const cell = (x: number, y: number) => sum[y * cols + x]! / Math.max(1, count[y * cols + x]!);
  let hash = 0n;
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols - 1; x += 1) {
      hash = (hash << 1n) | (cell(x, y) < cell(x + 1, y) ? 1n : 0n);
    }
  }
  return hash;
}

/** Postgres bigint is signed: the 64 bits as a signed decimal string (a JS number would lose bits). */
export function toPgBigint(unsigned64: bigint): string {
  return BigInt.asIntN(64, unsigned64).toString();
}

/** Bits that differ between two 64-bit hashes. */
export function hammingDistance(a: bigint, b: bigint): number {
  let x = BigInt.asUintN(64, a ^ b);
  let n = 0;
  while (x) {
    n += Number(x & 1n);
    x >>= 1n;
  }
  return n;
}

// Names that make a PDF run code, open other files or carry attachments. Receipts from banks and
// e-wallets never need them. Best-effort: names inside compressed object streams are not seen.
const ACTIVE_PDF_NAMES = /\/(?:JavaScript|JS|Launch|EmbeddedFiles?|RichMedia|XFA)(?![A-Za-z0-9])/;

/** A PDF must have its header and end marker, and no script, launch action or attachment. */
export function checkPdf(bytes: Buffer): void {
  const tail = bytes.toString('latin1', Math.max(0, bytes.length - 2048));
  if (!tail.includes('%%EOF')) throw unreadable('PDF');
  // "#xx" escapes in names (e.g. /J#61vaScript) are decoded before matching.
  const text = bytes
    .toString('latin1')
    .replace(/#([0-9A-Fa-f]{2})/g, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  if (ACTIVE_PDF_NAMES.test(text)) {
    throw new ReceiptFileError(
      'invalid_file_type',
      'This PDF contains scripts or attachments. Upload a screenshot of your receipt instead.',
    );
  }
}

export interface InspectedReceipt {
  mimeType: ReceiptMimeType;
  sizeBytes: number;
  sha256: string;
  /** Signed 64-bit dHash as a decimal string, images only. */
  phash: string | null;
}

/** Every check of §8 step 4 on the stored bytes. Throws ReceiptFileError on refusal. */
export function inspectReceipt(bytes: Buffer): InspectedReceipt {
  if (bytes.length === 0) throw unreadable('file');
  if (bytes.length > RECEIPT_MAX_BYTES) {
    throw new ReceiptFileError('file_too_large', 'Receipts can be up to 5 MB.');
  }
  const mimeType = sniffType(bytes);
  if (!mimeType) throw wrongType();

  let phash: string | null = null;
  if (mimeType === 'application/pdf') checkPdf(bytes);
  else phash = toPgBigint(dHash(decodeImage(bytes, mimeType)));

  return {
    mimeType,
    sizeBytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    phash,
  };
}
