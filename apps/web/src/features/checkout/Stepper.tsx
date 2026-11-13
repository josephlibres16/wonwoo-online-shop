import { Fragment } from 'react';
import { Icon, cn } from '../../components/ui';

const STEPS = ['Cart', 'Shipping & payment', 'Upload receipt', 'Done'] as const;

/** Checkout steps as in the mockup: done steps get a check, the current one is filled pink. */
export function Stepper({ current }: { current: 1 | 2 | 3 | 4 }) {
  return (
    <ol className="flex items-center gap-2 sm:gap-3" aria-label="Checkout progress">
      {STEPS.map((label, i) => {
        const n = i + 1;
        const done = n < current;
        const active = n === current;
        return (
          <Fragment key={label}>
            {i > 0 && <li aria-hidden className="h-px min-w-3 flex-1 bg-line" />}
            <li
              className="flex shrink-0 items-center gap-2"
              aria-current={active ? 'step' : undefined}
            >
              <span
                className={cn(
                  'grid size-8 place-items-center rounded-full border-2 text-sm font-extrabold',
                  done || active
                    ? 'border-primary bg-primary text-white'
                    : 'border-primary bg-white text-primary',
                )}
              >
                {done ? <Icon name="check" size={16} /> : n}
              </span>
              <span
                className={cn(
                  'text-sm sm:text-base',
                  active ? 'font-extrabold' : 'hidden font-semibold sm:inline',
                )}
              >
                {label}
                {done && <span className="sr-only"> (done)</span>}
              </span>
            </li>
          </Fragment>
        );
      })}
    </ol>
  );
}
