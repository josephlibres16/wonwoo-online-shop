import { randomUUID } from 'node:crypto';
import jpeg from 'jpeg-js';
import { MEDIA_MAX_BYTES, type MediaUpload } from '@wonwoo/shared';
import { serviceClient } from '../db/serviceClient.js';
import { HttpError } from '../middleware/errorHandler.js';
import { ReceiptFileError, decodeImage, imageDimensions, sniffType } from './receiptFile.js';
import { withoutOrigin } from './storage.js';

// Pictures for the public `media` bucket (product images, artists, banners; architecture §8, D6).
// No file passes through the API: the browser uploads to a signed link, then the API reads the stored
// file, checks its real type from the first bytes, decodes it, writes it again at three widths as
// JPEG and deletes the original. Pure JavaScript (jpeg-js, pngjs) so the tsup bundle stays
// self-contained. EXIF rotation is not applied: upload photos the right way up.

export const MEDIA_BUCKET = 'media';
/** Nominal widths. A smaller source is never enlarged: the file keeps its own width. */
export const MEDIA_WIDTHS = [400, 800, 1600] as const;
/** The width stored in the database and shown on cards and product pages. */
export const MEDIA_MAIN_WIDTH = 800;
const JPEG_QUALITY = 82;
const MAX_MEGAPIXELS = 25;

const tempPath = (staffId: string, uploadId: string) => `uploads/${staffId}/${uploadId}`;

/** Step 1: a one-time signed upload link for a path the API chose. */
export async function createMediaUpload(staffId: string): Promise<MediaUpload> {
  const uploadId = randomUUID();
  const { data, error } = await serviceClient()
    .storage.from(MEDIA_BUCKET)
    .createSignedUploadUrl(tempPath(staffId, uploadId));
  if (error) throw error;
  return { uploadId, signedPath: withoutOrigin(data.signedUrl) };
}

interface Rgba {
  width: number;
  height: number;
  data: Uint8Array;
}

/**
 * Area-average downscale to `width` (same aspect), alpha composited over white (JPEG has no alpha).
 * Each output pixel is the mean of the source pixels it covers, so photos stay smooth.
 */
export function resizeToWidth(src: Rgba, width: number): Rgba {
  const w = Math.min(width, src.width);
  const h = Math.max(1, Math.round((src.height * w) / src.width));
  const out = new Uint8Array(w * h * 4);
  const xScale = src.width / w;
  const yScale = src.height / h;
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.floor(y * yScale);
    const y1 = Math.max(y0 + 1, Math.min(src.height, Math.ceil((y + 1) * yScale)));
    for (let x = 0; x < w; x += 1) {
      const x0 = Math.floor(x * xScale);
      const x1 = Math.max(x0 + 1, Math.min(src.width, Math.ceil((x + 1) * xScale)));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let sy = y0; sy < y1; sy += 1) {
        for (let sx = x0; sx < x1; sx += 1) {
          const i = (sy * src.width + sx) * 4;
          const a = src.data[i + 3]! / 255;
          r += src.data[i]! * a + 255 * (1 - a);
          g += src.data[i + 1]! * a + 255 * (1 - a);
          b += src.data[i + 2]! * a + 255 * (1 - a);
          n += 1;
        }
      }
      const o = (y * w + x) * 4;
      out[o] = Math.round(r / n);
      out[o + 1] = Math.round(g / n);
      out[o + 2] = Math.round(b / n);
      out[o + 3] = 255;
    }
  }
  return { width: w, height: h, data: out };
}

/** Checks the bytes are a readable JPEG or PNG within the size limits and returns the pixels. */
export function readPicture(bytes: Buffer): Rgba {
  if (bytes.length > MEDIA_MAX_BYTES)
    throw new HttpError(400, 'file_too_large', 'Pictures can be up to 10 MB.');
  const type = sniffType(bytes);
  if (type !== 'image/jpeg' && type !== 'image/png')
    throw new HttpError(400, 'invalid_file_type', 'Upload a JPG or PNG picture.');
  const dims = imageDimensions(bytes, type);
  if (dims && dims.width * dims.height > MAX_MEGAPIXELS * 1_000_000)
    throw new HttpError(400, 'unreadable_file', 'This picture is too large in pixels (25 MP max).');
  try {
    return decodeImage(bytes, type);
  } catch (err) {
    if (err instanceof ReceiptFileError)
      throw new HttpError(
        400,
        'unreadable_file',
        "We couldn't read this picture. Try another file.",
      );
    throw err;
  }
}

export function encodeJpeg(img: Rgba): Buffer {
  return Buffer.from(
    jpeg.encode({ width: img.width, height: img.height, data: img.data }, JPEG_QUALITY).data,
  );
}

/** The three stored files for a prefix like `products/<id>/<image id>`. */
export const mediaFiles = (prefix: string) => MEDIA_WIDTHS.map((w) => `${prefix}-${w}.jpg`);

/**
 * Step 2: reads the upload, checks it, stores it at three widths under `prefix` and deletes the
 * original. Returns the main (800) path. A refused file is deleted too.
 */
export async function storeUploadedPicture(
  staffId: string,
  uploadId: string,
  prefix: string,
): Promise<string> {
  const storage = serviceClient().storage.from(MEDIA_BUCKET);
  const temp = tempPath(staffId, uploadId);
  const { data: blob, error } = await storage.download(temp);
  if (error || !blob) throw new HttpError(400, 'upload_not_found', 'Upload the picture first.');

  try {
    const source = readPicture(Buffer.from(await blob.arrayBuffer()));
    // Largest first, each smaller size from the previous one: fewer pixels to average each time.
    let current = source;
    const results: { path: string; bytes: Buffer }[] = [];
    for (const width of [...MEDIA_WIDTHS].reverse()) {
      current = resizeToWidth(current, width);
      results.push({ path: `${prefix}-${width}.jpg`, bytes: encodeJpeg(current) });
    }
    for (const r of results) {
      const { error: uploadError } = await storage.upload(r.path, r.bytes, {
        contentType: 'image/jpeg',
        upsert: false,
        cacheControl: '31536000',
      });
      if (uploadError) throw uploadError;
    }
  } finally {
    await storage.remove([temp]);
  }
  return `${prefix}-${MEDIA_MAIN_WIDTH}.jpg`;
}

/** Deletes the three stored widths of a picture whose main path is `<prefix>-800.jpg`. */
export async function removeStoredPicture(mainPath: string | null): Promise<void> {
  if (!mainPath) return;
  const match = /^(.*)-800\.jpg$/.exec(mainPath);
  if (!match) return; // a seed path such as /sample/hero.svg is not ours to delete
  await serviceClient().storage.from(MEDIA_BUCKET).remove(mediaFiles(match[1]!));
}
