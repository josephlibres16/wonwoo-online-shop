import {
  IDEMPOTENCY_KEY_HEADER,
  addressResponseSchema,
  addressesResponseSchema,
  bankAccountsResponseSchema,
  checkoutPreviewSchema,
  checkoutResultSchema,
  couriersResponseSchema,
  psgcListSchema,
  psgcProvincesSchema,
  type PlaceOrderInput,
  type SaveAddressInput,
} from '@wonwoo/shared';
import { apiFetch, apiSend } from './api';

// Typed wrappers for checkout, saved addresses and the PSGC dropdowns (phase 6).

export async function getCouriers() {
  return couriersResponseSchema.parse(await apiFetch('/couriers')).couriers;
}

export async function getBankAccounts() {
  return bankAccountsResponseSchema.parse(await apiFetch('/bank-accounts')).bankAccounts;
}

export async function getCheckoutPreview(courierId: string | null) {
  return checkoutPreviewSchema.parse(
    await apiSend('POST', '/checkout/preview', { courier_id: courierId }),
  );
}

/** `idempotencyKey`: one per "Place order" attempt, reused when that same attempt is retried. */
export async function placeOrder(input: PlaceOrderInput, idempotencyKey: string) {
  return checkoutResultSchema.parse(
    await apiSend('POST', '/checkout', input, { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey }),
  );
}

export async function getCheckout(checkoutId: string) {
  return checkoutResultSchema.parse(await apiFetch(`/checkouts/${encodeURIComponent(checkoutId)}`));
}

export async function getAddresses() {
  return addressesResponseSchema.parse(await apiFetch('/me/addresses')).addresses;
}

export async function createAddress(input: SaveAddressInput) {
  return addressResponseSchema.parse(await apiSend('POST', '/me/addresses', input)).address;
}

// PSGC dropdowns: region → province → city / municipality → barangay.
export async function getRegions() {
  return psgcListSchema.parse(await apiFetch('/psgc/regions')).items;
}

export async function getProvinces(regionCode: string) {
  return psgcProvincesSchema.parse(
    await apiFetch(`/psgc/regions/${encodeURIComponent(regionCode)}/provinces`),
  );
}

/** `province`: a province code, or `none` for the region's cities that have no province. */
export async function getCities(regionCode: string, province: string) {
  return psgcListSchema.parse(
    await apiFetch(
      `/psgc/regions/${encodeURIComponent(regionCode)}/cities?province=${encodeURIComponent(province)}`,
    ),
  ).items;
}

export async function getBarangays(cityCode: string) {
  return psgcListSchema.parse(
    await apiFetch(`/psgc/cities/${encodeURIComponent(cityCode)}/barangays`),
  ).items;
}
