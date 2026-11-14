import { useParams } from 'react-router-dom';
import { INFO_PAGE_SLUGS } from '@wonwoo/shared';
import { Card, EmptyState, Skeleton } from '../components/ui';
import { getInfoPage } from '../lib/adminShop';
import { Markdown } from '../lib/markdown';
import { useAsync } from '../lib/useAsync';
import { NotFoundPage } from './NotFoundPage';

// Info pages (feature-spec §11): How to pay, Shipping, FAQs, Terms, Privacy, Contact. The text is
// edited by the owner in Settings and rendered here without any HTML.
export function InfoPage() {
  const { slug = '' } = useParams();
  const known = (INFO_PAGE_SLUGS as readonly string[]).includes(slug);
  const page = useAsync(
    () => (known ? getInfoPage(slug) : Promise.reject(new Error('unknown'))),
    slug,
  );

  if (!known) return <NotFoundPage />;
  if (page.loading)
    return (
      <div className="mx-auto max-w-3xl space-y-3" aria-busy="true">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="h-40" />
      </div>
    );
  if (page.error || !page.data)
    return (
      <EmptyState title="This page could not load">
        Please check your connection and try again.
      </EmptyState>
    );
  return (
    <article className="mx-auto max-w-3xl">
      <Card className="p-5 sm:p-8">
        <h1 className="text-3xl font-extrabold tracking-tight">{page.data.title}</h1>
        <Markdown source={page.data.bodyMd} />
      </Card>
    </article>
  );
}
