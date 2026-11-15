import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Countdown } from './Countdown';

describe('Countdown', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse('2026-11-16T12:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('shows the suffix while running, then the ended text, and calls onEnd once', () => {
    const onEnd = vi.fn();
    render(
      <p data-testid="c">
        <Countdown
          until={new Date('2026-11-16T12:00:02Z')}
          suffix=" left"
          ended="past due"
          onEnd={onEnd}
        />
      </p>,
    );
    expect(screen.getByTestId('c')).toHaveTextContent('0d : 0h : 0m left');
    expect(onEnd).not.toHaveBeenCalled();

    // Still counting during the last second (rounded up, so zero means the time has passed).
    act(() => vi.advanceTimersByTime(1500));
    expect(onEnd).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByTestId('c')).toHaveTextContent(/^past due$/);
    expect(onEnd).toHaveBeenCalledTimes(1);

    act(() => vi.advanceTimersByTime(5000));
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('calls onEnd straight away when the time has already passed', () => {
    const onEnd = vi.fn();
    render(<Countdown until={new Date('2026-11-16T11:00:00Z')} onEnd={onEnd} />);
    expect(screen.getByText('Closed')).toBeInTheDocument();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
});
