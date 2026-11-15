import {
  artistsResponseSchema,
  catalogResponseSchema,
  categoriesResponseSchema,
  homeResponseSchema,
  productDetailSchema,
  suggestResponseSchema,
} from '@wonwoo/shared';
import { publicFetch } from './api';

// Typed wrappers for the public catalog routes (phase 5). Every response is checked with its shared schema.
// Sent without the login (publicFetch): the answer is the same for everyone, so the CDN can cache it.

export async function getCategories() {
  return categoriesResponseSchema.parse(await publicFetch('/categories')).categories;
}

export async function getArtists() {
  return artistsResponseSchema.parse(await publicFetch('/artists')).artists;
}

export async function getHome() {
  return homeResponseSchema.parse(await publicFetch('/home'));
}

/** `params` uses the API's query names (type, category, artist, sort, q, in_stock, page …). */
export async function getProducts(params: URLSearchParams) {
  return catalogResponseSchema.parse(await publicFetch(`/products?${params.toString()}`));
}

export async function getSuggestions(q: string) {
  return suggestResponseSchema.parse(
    await publicFetch(`/search/suggest?q=${encodeURIComponent(q)}`),
  );
}

export async function getProduct(slug: string) {
  return productDetailSchema.parse(await publicFetch(`/products/${encodeURIComponent(slug)}`));
}
