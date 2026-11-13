import { CatalogBrowser } from '../features/catalog/CatalogBrowser';

export function CatalogPage() {
  return <CatalogBrowser mode="catalog" />;
}

export function SearchPage() {
  return <CatalogBrowser mode="search" />;
}
