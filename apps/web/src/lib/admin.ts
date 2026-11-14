import {
  adminPaymentDetailSchema,
  adminPaymentQueueSchema,
  adminPaymentStatsSchema,
  adminReceiptLinkSchema,
  auditLogPageSchema,
  reinstateOrderResultSchema,
  type AdminPaymentTab,
} from '@wonwoo/shared';
import { apiFetch, apiSend } from './api';

// Admin payment verification (phase 8). The API checks the role on every call; these only fetch.

export async function getPaymentStats() {
  return adminPaymentStatsSchema.parse(await apiFetch('/admin/payments/stats'));
}

export async function getPaymentQueue(tab: AdminPaymentTab, q: string, page: number) {
  const params = new URLSearchParams({ tab, page: String(page) });
  if (q.trim()) params.set('q', q.trim());
  return adminPaymentQueueSchema.parse(await apiFetch(`/admin/payments?${params}`));
}

export async function getPaymentDetail(id: string) {
  return adminPaymentDetailSchema.parse(
    await apiFetch(`/admin/payments/${encodeURIComponent(id)}`),
  );
}

/** A 2-minute link to the receipt. Each call is written to the audit log. */
export async function getAdminReceiptLink(id: string) {
  return adminReceiptLinkSchema.parse(
    await apiFetch(`/admin/payments/${encodeURIComponent(id)}/receipt-link`),
  );
}

export async function approvePayment(id: string, approvedAmountCentavos: number) {
  return adminPaymentDetailSchema.parse(
    await apiSend('POST', `/admin/payments/${encodeURIComponent(id)}/approve`, {
      approved_amount_centavos: approvedAmountCentavos,
    }),
  );
}

export async function rejectPayment(id: string, reason: string) {
  return adminPaymentDetailSchema.parse(
    await apiSend('POST', `/admin/payments/${encodeURIComponent(id)}/reject`, { reason }),
  );
}

export async function reinstateOrder(orderId: string, note?: string) {
  return reinstateOrderResultSchema.parse(
    await apiSend('POST', `/admin/orders/${encodeURIComponent(orderId)}/reinstate`, { note }),
  );
}

export async function getAuditLog(page: number, action: string) {
  const params = new URLSearchParams({ page: String(page) });
  if (action) params.set('action', action);
  return auditLogPageSchema.parse(await apiFetch(`/admin/audit-log?${params}`));
}
