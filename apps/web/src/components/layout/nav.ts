import { useEffect, useState } from 'react';
import type { Category } from '@wonwoo/shared';
import { getCategories } from '../../lib/catalog';

export interface NavCategory {
  label: string;
  to: string;
}

// "Pre-orders" and "On-hand" filter by product type; the rest come from the `categories` table so the
// shop can add Concert MD, Plush & Figures and so on without a code change.
const typeLinks: NavCategory[] = [
  { label: 'Pre-orders', to: '/catalog?type=preorder' },
  { label: 'On-hand', to: '/catalog?type=onhand' },
];

export function buildNav(categories: Pick<Category, 'name' | 'slug'>[]): NavCategory[] {
  return [
    ...typeLinks,
    ...categories.map((c) => ({
      label: c.name,
      to: `/catalog?category=${encodeURIComponent(c.slug)}`,
    })),
  ];
}

/** The two type links only, shown while categories load or if the API is unreachable. */
export const defaultCategories: NavCategory[] = typeLinks;

let cached: Promise<NavCategory[]> | undefined;

/** Category bar entries from the API, fetched once per page load. */
export function useNavCategories(): NavCategory[] {
  const [items, setItems] = useState<NavCategory[]>(defaultCategories);
  useEffect(() => {
    cached ??= getCategories().then(buildNav);
    let live = true;
    cached.then(
      (list) => {
        if (live) setItems(list);
      },
      () => {
        cached = undefined; // try again on the next page load
      },
    );
    return () => {
      live = false;
    };
  }, []);
  return items;
}

// Static info pages arrive with the CMS pages in phase 9; the links are stable already.
export const quickLinks: NavCategory[] = [
  { label: 'Track order', to: '/account' },
  { label: 'How to pay', to: '/pages/how-to-pay' },
  { label: 'Help', to: '/pages/faqs' },
];

/** A nav link counts as active when the page is its path and carries all of its query parameters. */
export function isNavActive(to: string, pathname: string, search: string): boolean {
  const [path, query = ''] = to.split('?');
  if (path !== pathname) return false;
  const want = new URLSearchParams(query);
  const have = new URLSearchParams(search);
  return [...want].every(([k, v]) => have.get(k) === v);
}
