import type { SupabaseClient } from '@supabase/supabase-js';
import type { EmailSender } from './sender.js';
import {
  isTemplateName,
  renderEmail,
  type BankAccountInfo,
  type EmailData,
  type ItemInfo,
  type OrderInfo,
  type PaymentInfo,
} from './templates.js';

// The outbox worker. claim_emails (database) hands each row to exactly one worker and leases it for
// 10 minutes; finish_email records the result and schedules the retry. This file only loads the data
// a template needs, renders, and sends. Stateless: safe on a serverless API.

export const MAX_ATTEMPTS = 5;

interface OutboxRow {
  id: string;
  to_email: string;
  template: string;
  payload: Record<string, unknown> | null;
  attempts: number;
}

export interface SendSummary {
  claimed: number;
  sent: number;
  retried: number;
  failed: number;
}

async function loadData(
  db: SupabaseClient,
  payload: Record<string, unknown>,
  siteUrl: string,
  needsBanks: boolean,
): Promise<EmailData> {
  const data: EmailData = {
    customerName: null,
    order: null,
    items: [],
    banks: [],
    payment: null,
    siteUrl,
  };

  const orderId = typeof payload.order_id === 'string' ? payload.order_id : null;
  if (orderId) {
    const { data: order, error } = await db
      .from('orders')
      .select(
        'order_number, user_id, total_centavos, paid_centavos, payment_due_at, courier_name, tracking_number, cancel_reason',
      )
      .eq('id', orderId)
      .maybeSingle();
    if (error) throw new Error(`order lookup failed: ${error.message}`);
    if (!order) throw new Error('order not found');
    data.order = order as OrderInfo;

    const [items, profile] = await Promise.all([
      db
        .from('order_items')
        .select('product_name, variant_name, qty, unit_price_centavos')
        .eq('order_id', orderId),
      db.from('profiles').select('full_name').eq('id', order.user_id).maybeSingle(),
    ]);
    if (items.error) throw new Error(`items lookup failed: ${items.error.message}`);
    data.items = (items.data ?? []) as ItemInfo[];
    data.customerName = (profile.data?.full_name as string | null) ?? null;
  }

  const paymentId = typeof payload.payment_id === 'string' ? payload.payment_id : null;
  if (paymentId) {
    const { data: payment } = await db
      .from('payments')
      .select('declared_amount_centavos, reference_number, bank_name')
      .eq('id', paymentId)
      .maybeSingle();
    data.payment = (payment as PaymentInfo | null) ?? null;
  }

  if (needsBanks) {
    const { data: banks, error } = await db
      .from('bank_accounts')
      .select('bank_name, account_name, account_number, instructions')
      .eq('is_active', true)
      .order('sort');
    if (error) throw new Error(`bank accounts lookup failed: ${error.message}`);
    data.banks = (banks ?? []) as BankAccountInfo[];
  }
  return data;
}

const BANK_TEMPLATES = new Set(['order_placed', 'payment_balance_due', 'payment_reminder']);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Claims up to `limit` due emails, sends them, and records the outcome of each. With `perSecond`,
 * the sends run in parallel but start no faster than that many a second (the provider's API rate
 * limit; a refused send would use up one of the email's attempts). Without it they run one by one.
 */
export async function sendQueuedEmails(
  db: SupabaseClient,
  sender: EmailSender,
  opts: { siteUrl: string; limit?: number; perSecond?: number },
): Promise<SendSummary> {
  const { data: rows, error } = await db.rpc('claim_emails', { p_limit: opts.limit ?? 20 });
  if (error) throw new Error(`claim_emails failed: ${error.message}`);
  const claimed = (rows ?? []) as OutboxRow[];
  const summary: SendSummary = { claimed: claimed.length, sent: 0, retried: 0, failed: 0 };

  async function deliver(row: OutboxRow) {
    let ok = false;
    let message: string | null = null;
    try {
      if (!isTemplateName(row.template)) throw new Error(`unknown template ${row.template}`);
      if (!row.to_email || row.to_email === 'deleted') throw new Error('no recipient');
      const payload = row.payload ?? {};
      const data = await loadData(db, payload, opts.siteUrl, BANK_TEMPLATES.has(row.template));
      const mail = renderEmail(row.template, payload, data);
      await sender.send({ to: row.to_email, ...mail });
      ok = true;
    } catch (e) {
      message = e instanceof Error ? e.message : String(e);
    }
    // An unknown template or a missing recipient can never succeed: attempts is forced to the limit.
    const permanent = message !== null && /^(unknown template|no recipient)/.test(message);
    const { data: state, error: finishError } = await db.rpc('finish_email', {
      p_id: row.id,
      p_ok: ok,
      p_error: message,
      p_max_attempts: permanent ? row.attempts : MAX_ATTEMPTS,
    });
    if (finishError) throw new Error(`finish_email failed: ${finishError.message}`);
    if (state === 'sent') summary.sent += 1;
    else if (state === 'failed') summary.failed += 1;
    else summary.retried += 1;
  }

  if (!opts.perSecond) {
    for (const row of claimed) await deliver(row);
    return summary;
  }
  const gap = 1000 / opts.perSecond;
  const results = await Promise.allSettled(
    claimed.map(async (row, i) => {
      await sleep(i * gap);
      await deliver(row);
    }),
  );
  // Every send has finished (or failed) before a database error is passed on.
  const failure = results.find((r) => r.status === 'rejected');
  if (failure) throw (failure as PromiseRejectedResult).reason;
  return summary;
}
