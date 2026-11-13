import {
  artistsResponseSchema,
  catalogResponseSchema,
  categoriesResponseSchema,
  homeResponseSchema,
  productDetailSchema,
  suggestResponseSchema,
} from '@wonwoo/shared';
import { apiFetch } from './api';

// Typed wrappers for the public catalog routes (phase 5). Every response is checked with its shared schema.

export async function getCategories() {
  return categoriesResponseSchema.parse(await apiFetch('/categories')).categories;
}

export async function getArtists() {
  return artistsResponseSchema.parse(await apiFetch('/artists')).artists;
}

export async function getHome() {
  return homeResponseSchema.parse(await apiFetch('/home'));
}

/** `params` uses the API's query names (type, category, artist, sort, q, in_stock, page …). */
export async function getProducts(params: URLSearchParams) {
  return catalogResponseSchema.parse(await apiFetch(`/products?${params.toString()}`));
}

export async function getSuggestions(q: string) {
  return suggestResponseSchema.parse(await apiFetch(`/search/suggest?q=${encodeURIComponent(q)}`));
}

export async function getProduct(slug: string) {
  return productDetailSchema.parse(await apiFetch(`/products/${encodeURIComponent(slug)}`));
}
