import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { OrderStatusBadge, type OrderStatus } from './Badge';
import { QuantityStepper } from './QuantityStepper';

describe('OrderStatusBadge', () => {
  const labels: Record<OrderStatus, string> = {
    awaiting_payment: 'Awaiting payment',
    under_review: 'Under review',
    receipt_rejected: 'Receipt rejected',
    processing: 'Payment verified',
    arrived_ph: 'Arrived in PH',
    packed: 'Packed',
    shipped: 'Shipped',
    delivered: 'Delivered',
    cancelled: 'Cancelled',
    refunded: 'Refunded',
  };

  it.each(Object.entries(labels))('shows %s as "%s"', (status, label) => {
    render(<OrderStatusBadge status={status as OrderStatus} />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });
});

describe('QuantityStepper limits', () => {
  it('steps within [min, max]', async () => {
    const onChange = vi.fn();
    render(<QuantityStepper value={2} onChange={onChange} min={1} max={3} />);
    await userEvent.click(screen.getByLabelText('Increase quantity'));
    expect(onChange).toHaveBeenLastCalledWith(3);
    await userEvent.click(screen.getByLabelText('Decrease quantity'));
    expect(onChange).toHaveBeenLastCalledWith(1);
  });

  it('disables + at the limit and − at the minimum', () => {
    const { rerender } = render(<QuantityStepper value={3} onChange={() => {}} max={3} />);
    expect(screen.getByLabelText('Increase quantity')).toBeDisabled();
    expect(screen.getByLabelText('Decrease quantity')).toBeEnabled();
    rerender(<QuantityStepper value={1} onChange={() => {}} max={3} />);
    expect(screen.getByLabelText('Decrease quantity')).toBeDisabled();
  });

  it('never asks for more than the limit, even when the value is already above it', async () => {
    const onChange = vi.fn();
    render(<QuantityStepper value={5} onChange={onChange} max={3} />);
    await userEvent.click(screen.getByLabelText('Decrease quantity'));
    expect(onChange).toHaveBeenLastCalledWith(3);
  });
});
