import { Icon } from './Icon';

/** − 1 + control. Clamped to [min, max]; max is the per-customer limit or the stock left. */
export function QuantityStepper({
  value,
  onChange,
  min = 1,
  max = 99,
}: {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
}) {
  const set = (n: number) => onChange(Math.min(max, Math.max(min, n)));
  return (
    <div className="inline-flex items-center rounded-full border border-line bg-white">
      <button
        type="button"
        aria-label="Decrease quantity"
        disabled={value <= min}
        onClick={() => set(value - 1)}
        className="grid size-10 place-items-center rounded-full disabled:opacity-40"
      >
        <Icon name="minus" size={16} />
      </button>
      <span aria-live="polite" className="min-w-8 text-center font-bold">
        {value}
      </span>
      <button
        type="button"
        aria-label="Increase quantity"
        disabled={value >= max}
        onClick={() => set(value + 1)}
        className="grid size-10 place-items-center rounded-full disabled:opacity-40"
      >
        <Icon name="plus" size={16} />
      </button>
    </div>
  );
}
