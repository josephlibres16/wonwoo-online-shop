import type { HTMLAttributes } from 'react';
import { cn } from './cn';

/** White rounded card with a soft border. `tint` gives the light-pink variant. */
export function Card({
  tint,
  className,
  ...props
}: { tint?: boolean } & HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'rounded-card border p-5 shadow-card',
        tint ? 'border-primary-tint bg-primary-soft' : 'border-line bg-white',
        className,
      )}
      {...props}
    />
  );
}
