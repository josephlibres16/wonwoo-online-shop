import { fireEvent, render, screen } from '@testing-library/react';
import type { BankAccount, OrderDetail } from '@wonwoo/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ordersApi = vi.hoisted(() => ({
  requestReceiptUpload: vi.fn(),
  uploadReceiptFile: vi.fn(),
  submitPayment: vi.fn(),
  UploadError: class UploadError extends Error {},
}));
vi.mock('../../lib/orders', () => ordersApi);
vi.mock('../checkout/CopyButton', () => ({ CopyButton: () => null }));

import { ReceiptUploadForm } from './ReceiptUploadForm';

const bank = (n: number): BankAccount => ({
  id: `${n}${n}${n}${n}${n}${n}${n}${n}-1111-4111-8111-111111111111`,
  kind: 'bank',
  bankName: `Bank ${n}`,
  accountName: 'Shop',
  accountNumber: `000${n}`,
  instructions: null,
});

// The form reads only these fields of the order.
const order = {
  id: '99999999-9999-4999-8999-999999999999',
  balanceCentavos: 1_700_000,
  pendingCentavos: 0,
  lateUpload: false,
} as OrderDetail;

function renderForm(bankAccounts = [bank(1), bank(2)]) {
  render(
    <ReceiptUploadForm
      order={order}
      bankAccounts={bankAccounts}
      onSubmitted={vi.fn()}
      onAlreadySubmitted={vi.fn()}
    />,
  );
}

describe('ReceiptUploadForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('says what is missing next to the button, including the bank picker above it', () => {
    renderForm();
    fireEvent.click(screen.getByRole('button', { name: 'Submit receipt' }));

    expect(
      screen.getByText(
        'Before submitting, pick the account you paid into, attach your receipt, enter the reference number.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Choose the account you paid into.')).toBeInTheDocument();
    // The first missing field (the bank picker, above the upload card) is brought into view.
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(ordersApi.requestReceiptUpload).not.toHaveBeenCalled();
  });

  it('does not ask for the bank when there is only one account (it is pre-selected)', () => {
    renderForm([bank(1)]);
    fireEvent.click(screen.getByRole('button', { name: 'Submit receipt' }));

    expect(
      screen.getByText('Before submitting, attach your receipt, enter the reference number.'),
    ).toBeInTheDocument();
  });
});
