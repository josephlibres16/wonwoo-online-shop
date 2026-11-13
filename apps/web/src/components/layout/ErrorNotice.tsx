import { Button, EmptyState } from '../ui';

/** Shown when a page's data could not be loaded. */
export function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <EmptyState
      title="We couldn't load this right now"
      action={<Button onClick={onRetry}>Try again</Button>}
    >
      Check your connection and try again.
    </EmptyState>
  );
}
