import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RECEIPT_MAX_BYTES } from '@wonwoo/shared';
import {
  ReceiptFileError,
  dHash,
  decodeImage,
  hammingDistance,
  imageDimensions,
  inspectReceipt,
  sniffType,
  toPgBigint,
} from '../src/lib/receiptFile.js';
import { jpegBytes, pdfBytes, pngBytes } from './images.js';

const refusal = (code: ReceiptFileError['code']) => (err: unknown) =>
  err instanceof ReceiptFileError && err.code === code;

describe('sniffType', () => {
  it('reads the real type from the first bytes', () => {
    assert.equal(sniffType(jpegBytes(40, 40)), 'image/jpeg');
    assert.equal(sniffType(pngBytes(40, 40)), 'image/png');
    assert.equal(sniffType(pdfBytes()), 'application/pdf');
  });
  it('does not trust anything else', () => {
    assert.equal(sniffType(Buffer.from('just some text renamed to receipt.jpg')), null);
    assert.equal(sniffType(Buffer.from('GIF89a......')), null);
    assert.equal(sniffType(Buffer.from([0xff, 0xd8])), null);
    assert.equal(sniffType(Buffer.alloc(0)), null);
  });
});

describe('imageDimensions', () => {
  it('reads PNG and JPEG headers', () => {
    assert.deepEqual(imageDimensions(pngBytes(120, 80), 'image/png'), { width: 120, height: 80 });
    assert.deepEqual(imageDimensions(jpegBytes(120, 80), 'image/jpeg'), { width: 120, height: 80 });
  });
});

describe('inspectReceipt', () => {
  it('accepts a JPEG, a PNG and a PDF', () => {
    const j = inspectReceipt(jpegBytes(300, 500));
    assert.equal(j.mimeType, 'image/jpeg');
    assert.match(j.sha256, /^[0-9a-f]{64}$/);
    assert.match(j.phash ?? '', /^-?\d+$/);
    assert.equal(inspectReceipt(pngBytes(300, 500)).mimeType, 'image/png');
    const p = inspectReceipt(pdfBytes());
    assert.equal(p.mimeType, 'application/pdf');
    assert.equal(p.phash, null);
  });
  it('refuses a renamed non-image', () => {
    assert.throws(
      () => inspectReceipt(Buffer.from('MZ\x90\x00 not a receipt')),
      refusal('invalid_file_type'),
    );
  });
  it('refuses a file over 5 MB', () => {
    const big = Buffer.concat([pngBytes(40, 40), Buffer.alloc(RECEIPT_MAX_BYTES)]);
    assert.throws(() => inspectReceipt(big), refusal('file_too_large'));
  });
  it('refuses a truncated image', () => {
    const png = pngBytes(300, 500);
    assert.throws(() => inspectReceipt(png.subarray(0, 60)), refusal('unreadable_file'));
    const jpg = jpegBytes(300, 500);
    assert.throws(
      () => inspectReceipt(jpg.subarray(0, Math.floor(jpg.length / 3))),
      refusal('unreadable_file'),
    );
  });
  it('refuses an image that claims huge dimensions', () => {
    const png = pngBytes(40, 40);
    png.writeUInt32BE(20000, 16); // width
    png.writeUInt32BE(20000, 20); // height: 400 MP
    assert.throws(() => inspectReceipt(png), refusal('unreadable_file'));
  });
  it('refuses a PDF with a script, launch action or attachment', () => {
    assert.throws(
      () => inspectReceipt(pdfBytes('/AA << /O << /S /JavaScript /JS (app.alert(1)) >> >>')),
      refusal('invalid_file_type'),
    );
    assert.throws(
      () => inspectReceipt(pdfBytes('/OpenAction << /S /Launch /F (calc.exe) >>')),
      refusal('invalid_file_type'),
    );
    assert.throws(
      () => inspectReceipt(pdfBytes('/Names << /EmbeddedFiles 9 0 R >>')),
      refusal('invalid_file_type'),
    );
    assert.throws(() => inspectReceipt(pdfBytes('/S /J#61vaScript')), refusal('invalid_file_type'));
  });
  it('refuses a PDF without its end marker', () => {
    assert.throws(
      () => inspectReceipt(Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\n')),
      refusal('unreadable_file'),
    );
  });
});

describe('dHash', () => {
  const hashOf = (bytes: Buffer, type: 'image/png' | 'image/jpeg') =>
    dHash(decodeImage(bytes, type));

  it('stays close for the same receipt re-encoded and resized', () => {
    const original = hashOf(pngBytes(600, 1000), 'image/png');
    assert.ok(
      hammingDistance(original, hashOf(jpegBytes(600, 1000, 'receipt', 40), 'image/jpeg')) <= 8,
    );
    assert.ok(hammingDistance(original, hashOf(pngBytes(300, 500), 'image/png')) <= 8);
  });
  it('is far apart for a different image', () => {
    const a = hashOf(pngBytes(600, 1000), 'image/png');
    const b = hashOf(pngBytes(600, 1000, 'other'), 'image/png');
    assert.ok(hammingDistance(a, b) > 16, `distance ${hammingDistance(a, b)}`);
  });
  it('is sent to Postgres as a signed 64-bit decimal', () => {
    assert.equal(toPgBigint(0xffffffffffffffffn), '-1');
    assert.equal(toPgBigint(0x8000000000000000n), '-9223372036854775808');
    assert.equal(toPgBigint(0x7fffffffffffffffn), '9223372036854775807');
    assert.equal(toPgBigint(5n), '5');
  });
});
