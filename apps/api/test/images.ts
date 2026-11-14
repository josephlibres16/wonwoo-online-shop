import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

// Synthetic receipt-like test images, so the tests need no binary fixtures in the repo.

export type Pattern = 'receipt' | 'other';

/** RGBA pixels: a light "receipt" with dark text bars, or a different layout. */
export function pixels(width: number, height: number, pattern: Pattern): Buffer {
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let v: number;
      if (pattern === 'receipt') {
        // White page, a dark header band and text lines that get shorter down the page.
        const header = y < height * 0.15;
        const line = Math.floor(y / (height / 20)) % 2 === 0 && x < width * (1 - y / height);
        v = header ? 40 : line ? 90 : 245;
      } else {
        // A diagonal gradient with a dark block on the right: unrelated to the receipt.
        v = Math.round(((x + (height - y)) / (width + height)) * 255);
        if (x > width * 0.6 && y > height * 0.3 && y < height * 0.7) v = 20;
      }
      const p = (y * width + x) * 4;
      data[p] = v;
      data[p + 1] = v;
      data[p + 2] = v;
      data[p + 3] = 255;
    }
  }
  return data;
}

export function pngBytes(width: number, height: number, pattern: Pattern = 'receipt'): Buffer {
  const png = new PNG({ width, height });
  pixels(width, height, pattern).copy(png.data);
  return PNG.sync.write(png);
}

export function jpegBytes(
  width: number,
  height: number,
  pattern: Pattern = 'receipt',
  quality = 80,
): Buffer {
  return jpeg.encode({ width, height, data: pixels(width, height, pattern) }, quality).data;
}

/** A small, valid PDF with no scripts. */
export function pdfBytes(extra = ''): Buffer {
  return Buffer.from(
    [
      '%PDF-1.4',
      '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
      '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
      `3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] ${extra}>> endobj`,
      'trailer << /Root 1 0 R >>',
      '%%EOF',
      '',
    ].join('\n'),
    'latin1',
  );
}
