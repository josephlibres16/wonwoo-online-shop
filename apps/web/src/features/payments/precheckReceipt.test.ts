import { RECEIPT_MAX_BYTES } from '@wonwoo/shared';
import { describe, expect, it } from 'vitest';
import { precheckReceipt } from './ReceiptUploadForm';

const file = (name: string, type: string, bytes = 10) =>
  new File([new Uint8Array(bytes)], name, { type });

describe('precheckReceipt', () => {
  it('accepts JPG, PNG and PDF by their declared type', () => {
    expect(precheckReceipt(file('a.jpg', 'image/jpeg'))).toEqual({ type: 'image/jpeg' });
    expect(precheckReceipt(file('a.png', 'image/png'))).toEqual({ type: 'image/png' });
    expect(precheckReceipt(file('a.pdf', 'application/pdf'))).toEqual({ type: 'application/pdf' });
  });

  it('falls back to the file extension when the browser gives no type', () => {
    expect(precheckReceipt(file('Receipt.JPEG', ''))).toEqual({ type: 'image/jpeg' });
    expect(precheckReceipt(file('r.pdf', 'application/octet-stream'))).toEqual({
      type: 'application/pdf',
    });
  });

  it('refuses other types', () => {
    for (const f of [file('a.gif', 'image/gif'), file('a.exe', ''), file('noext', '')]) {
      expect(precheckReceipt(f)).toEqual({ error: 'Upload a JPG, PNG or PDF receipt.' });
    }
  });

  it('refuses an empty file', () => {
    expect(precheckReceipt(file('a.png', 'image/png', 0))).toHaveProperty(
      'error',
      expect.stringMatching(/empty/),
    );
  });

  it('allows exactly 5 MB and refuses one byte more', () => {
    expect(precheckReceipt(file('a.png', 'image/png', RECEIPT_MAX_BYTES))).toEqual({
      type: 'image/png',
    });
    expect(precheckReceipt(file('a.png', 'image/png', RECEIPT_MAX_BYTES + 1))).toHaveProperty(
      'error',
      expect.stringMatching(/up to 5 MB/),
    );
  });
});
