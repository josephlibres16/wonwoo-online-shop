import {
  addressResponseSchema,
  orderDetailResponseSchema,
  orderListSchema,
  type DeleteAccountInput,
  type OrderFilter,
  type SaveAddressInput,
  type UpdateProfileInput,
  meResponseSchema,
} from '@wonwoo/shared';
import { apiFetch, apiSend } from './api';

// Customer account calls (phase 10): My orders, cancel / received, profile and account deletion.
// Saved addresses use getAddresses / createAddress in ./checkout.

export async function getOrders(status: OrderFilter, page: number) {
  const query = new URLSearchParams({ status, page: String(page) });
  return orderListSchema.parse(await apiFetch(`/orders?${query}`));
}

export async function cancelOrder(orderId: string) {
  return orderDetailResponseSchema.parse(
    await apiSend('POST', `/orders/${encodeURIComponent(orderId)}/cancel`),
  ).order;
}

export async function markReceived(orderId: string) {
  return orderDetailResponseSchema.parse(
    await apiSend('POST', `/orders/${encodeURIComponent(orderId)}/received`),
  ).order;
}

export async function updateAddress(id: string, input: SaveAddressInput) {
  return addressResponseSchema.parse(
    await apiSend('PATCH', `/me/addresses/${encodeURIComponent(id)}`, input),
  ).address;
}

export async function setDefaultAddress(id: string) {
  await apiSend('POST', `/me/addresses/${encodeURIComponent(id)}/default`);
}

export async function deleteAddress(id: string) {
  await apiSend('DELETE', `/me/addresses/${encodeURIComponent(id)}`);
}

export async function updateProfile(input: UpdateProfileInput) {
  return meResponseSchema.parse(await apiSend('PATCH', '/me', input)).profile;
}

export async function deleteAccount(input: DeleteAccountInput) {
  await apiSend('POST', '/me/delete', input);
}
