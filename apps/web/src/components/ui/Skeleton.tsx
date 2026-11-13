import { cn } from './cn';

/** Grey pulsing placeholder shown while data loads. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('animate-pulse rounded-lg bg-line', className)} />;
}

export function ProductCardSkeleton() {
  return (
    <div className="rounded-card border border-line bg-white p-3" aria-busy="true">
      <Skeleton className="aspect-square w-full" />
      <Skeleton className="mt-3 h-3 w-1/3" />
      <Skeleton className="mt-2 h-4 w-3/4" />
      <Skeleton className="mt-2 h-5 w-1/4" />
    </div>
  );
}
