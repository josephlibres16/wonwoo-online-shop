import { ButtonLink, EmptyState } from '../components/ui';

export function NotFoundPage() {
  return (
    <EmptyState title="Page not found" action={<ButtonLink to="/">Back to the shop</ButtonLink>}>
      The page you are looking for does not exist or has moved.
    </EmptyState>
  );
}
