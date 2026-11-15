import { formatPeso } from '@wonwoo/shared';

// Transactional email templates. Pure functions: the worker loads the data (see context.ts) and
// passes it in, so rendering is unit-testable. Every user-supplied value goes through esc().
// Money arrives as integer centavos and is formatted with formatPeso only here, for display.

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export interface BankAccountInfo {
  bank_name: string;
  account_name: string;
  account_number: string;
  instructions: string | null;
}

export interface OrderInfo {
  order_number: string;
  total_centavos: number;
  paid_centavos: number;
  payment_due_at: string | null;
  courier_name: string | null;
  tracking_number: string | null;
  cancel_reason: string | null;
}

export interface ItemInfo {
  product_name: string;
  variant_name: string;
  qty: number;
  unit_price_centavos: number;
}

export interface PaymentInfo {
  declared_amount_centavos: number;
  reference_number: string;
  bank_name: string;
}

export interface EmailData {
  customerName: string | null;
  order: OrderInfo | null;
  items: ItemInfo[];
  banks: BankAccountInfo[];
  payment: PaymentInfo | null;
  siteUrl: string;
}

type Payload = Record<string, unknown>;
type Row = [string, string];

export const TEMPLATE_NAMES = [
  'order_placed',
  'payment_received',
  'staff_new_receipt',
  'payment_approved',
  'payment_balance_due',
  'payment_rejected',
  'payment_reminder',
  'order_cancelled',
  'order_arrived',
  'order_packed',
  'order_shipped',
  'order_delivered',
  'refund_recorded',
  'bank_account_changed',
] as const;
export type TemplateName = (typeof TEMPLATE_NAMES)[number];

export function isTemplateName(name: string): name is TemplateName {
  return (TEMPLATE_NAMES as readonly string[]).includes(name);
}

export function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}
function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}

function formatDue(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return (
    new Intl.DateTimeFormat('en-PH', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Manila',
    }).format(d) + ' (PH time)'
  );
}

// Layout -------------------------------------------------------------------------------------

interface Block {
  p?: string;
  rows?: Row[];
  list?: string[];
  link?: { label: string; href: string };
}

interface Draft {
  subject: string;
  heading: string;
  blocks: Block[];
}

function toHtml(d: Draft): string {
  const body = d.blocks
    .map((b) => {
      if (b.p !== undefined) return `<p style="margin:0 0 14px;line-height:1.5">${esc(b.p)}</p>`;
      if (b.rows)
        return (
          '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;border-collapse:collapse">' +
          b.rows
            .map(
              ([k, v]) =>
                `<tr><td style="padding:6px 0;color:#6b6568;font-size:14px;vertical-align:top;width:40%">${esc(k)}</td>` +
                `<td style="padding:6px 0;font-size:14px;font-weight:600;vertical-align:top;word-break:break-word">${esc(v)}</td></tr>`,
            )
            .join('') +
          '</table>'
        );
      if (b.list)
        return (
          '<ul style="margin:0 0 16px;padding-left:20px;line-height:1.6">' +
          b.list.map((l) => `<li>${esc(l)}</li>`).join('') +
          '</ul>'
        );
      if (b.link)
        return `<p style="margin:0 0 16px"><a href="${esc(b.link.href)}" style="display:inline-block;background:#d63b63;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:8px">${esc(b.link.label)}</a></p>`;
      return '';
    })
    .join('');
  return (
    '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    `<title>${esc(d.subject)}</title></head>` +
    '<body style="margin:0;background:#f4f2f3;font-family:Inter,Arial,Helvetica,sans-serif;color:#231f20">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:16px">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden">' +
    '<tr><td style="background:#d63b63;color:#ffffff;padding:16px 24px;font-size:18px;font-weight:800">Wonwoo Shop</td></tr>' +
    `<tr><td style="padding:24px"><h1 style="margin:0 0 16px;font-size:20px">${esc(d.heading)}</h1>${body}</td></tr>` +
    '<tr><td style="padding:16px 24px;background:#faf8f9;color:#6b6568;font-size:12px">You are receiving this because of an order or account at Wonwoo Shop.</td></tr>' +
    '</table></td></tr></table></body></html>'
  );
}

function toText(d: Draft): string {
  const parts = [d.heading, ''];
  for (const b of d.blocks) {
    if (b.p !== undefined) parts.push(b.p, '');
    if (b.rows) parts.push(...b.rows.map(([k, v]) => `${k}: ${v}`), '');
    if (b.list) parts.push(...b.list.map((l) => `- ${l}`), '');
    if (b.link) parts.push(`${b.link.label}: ${b.link.href}`, '');
  }
  parts.push('Wonwoo Shop');
  return parts.join('\n');
}

// Blocks -------------------------------------------------------------------------------------

function greeting(data: EmailData): Block {
  return { p: data.customerName ? `Hi ${data.customerName},` : 'Hi,' };
}

function itemsBlock(data: EmailData): Block[] {
  if (data.items.length === 0) return [];
  return [
    {
      list: data.items.map(
        (i) =>
          `${i.qty} × ${i.product_name} (${i.variant_name}) — ${formatPeso(i.unit_price_centavos * i.qty)}`,
      ),
    },
  ];
}

function banksBlock(data: EmailData): Block[] {
  if (data.banks.length === 0) return [];
  return [
    { p: 'Pay to one of these accounts, then upload your receipt on the order page:' },
    {
      list: data.banks.map(
        (b) =>
          `${b.bank_name} — ${b.account_name} — ${b.account_number}${b.instructions ? ` (${b.instructions})` : ''}`,
      ),
    },
  ];
}

function orderLink(data: EmailData): Block {
  const base = data.siteUrl.replace(/\/$/, '');
  return {
    link: {
      label: 'View your order',
      href: `${base}/account/orders/${encodeURIComponent(data.order?.order_number ?? '')}`,
    },
  };
}

// Drafts -------------------------------------------------------------------------------------

function draft(name: TemplateName, payload: Payload, data: EmailData): Draft {
  const o = data.order;
  const no = o?.order_number ?? 'your order';
  const balance =
    num(payload.balance_centavos) ?? (o ? Math.max(o.total_centavos - o.paid_centavos, 0) : null);
  const due = formatDue(str(payload.payment_due_at) ?? o?.payment_due_at ?? null);
  const dueRow: Row[] = due ? [['Pay before', due]] : [];
  const hi = greeting(data);
  const link = orderLink(data);
  const peso = (c: number | null) => (c === null ? '-' : formatPeso(c));

  switch (name) {
    case 'order_placed':
      return {
        subject: `Order ${no} received: please pay`,
        heading: `We received your order ${no}`,
        blocks: [
          hi,
          ...itemsBlock(data),
          { rows: [['Order total', peso(o?.total_centavos ?? null)], ...dueRow] },
          ...banksBlock(data),
          { p: 'Orders that are not paid by the deadline are cancelled automatically.' },
          link,
        ],
      };
    case 'payment_received':
      return {
        subject: `Receipt received for order ${no}`,
        heading: 'We got your receipt',
        blocks: [
          hi,
          {
            p: `Thanks! We received your payment receipt for order ${no}. We will check it and email you the result.`,
          },
          link,
        ],
      };
    case 'staff_new_receipt':
      return {
        subject: `New receipt to review: order ${no}`,
        heading: 'New receipt uploaded',
        blocks: [
          {
            rows: [
              ['Order', no],
              ['Customer', data.customerName ?? '-'],
              ['Declared amount', peso(data.payment?.declared_amount_centavos ?? null)],
              ['Reference no.', data.payment?.reference_number ?? '-'],
              ['Bank', data.payment?.bank_name ?? '-'],
              ...(payload.is_late === true
                ? ([['Note', 'Late upload after cancellation']] as Row[])
                : []),
            ],
          },
          {
            link: {
              label: 'Open payment queue',
              href: `${data.siteUrl.replace(/\/$/, '')}/admin/payments`,
            },
          },
        ],
      };
    case 'payment_approved': {
      const approved = num(payload.approved_centavos);
      return {
        subject: `Payment approved for order ${no}`,
        heading: 'Payment approved',
        blocks: [
          hi,
          {
            p: `Your payment${approved !== null ? ` of ${formatPeso(approved)}` : ''} for order ${no} is verified. We are now preparing your order.`,
          },
          link,
        ],
      };
    }
    case 'payment_balance_due':
      return {
        subject: `Payment received for ${no}: balance due`,
        heading: 'Part of your order is paid',
        blocks: [
          hi,
          {
            rows: [
              ['Approved', peso(num(payload.approved_centavos))],
              ['Balance', peso(balance)],
              ...dueRow,
            ],
          },
          ...banksBlock(data),
          link,
        ],
      };
    case 'payment_rejected':
      return {
        subject: `Receipt for order ${no} was not accepted`,
        heading: 'We could not verify your receipt',
        blocks: [
          hi,
          { p: `Reason: ${str(payload.reason) ?? 'not given'}` },
          {
            p: `Please upload a new receipt${due ? ` before ${due}` : ''}. Your items are still held for you until then.`,
          },
          link,
        ],
      };
    case 'payment_reminder':
      return {
        subject: `Reminder: pay for order ${no}`,
        heading: 'Your order is waiting for payment',
        blocks: [
          hi,
          { rows: [['Balance', peso(balance)], ...dueRow] },
          ...banksBlock(data),
          { p: 'If it is not paid in time the order is cancelled and the items go back on sale.' },
          link,
        ],
      };
    case 'order_cancelled':
      return {
        subject: `Order ${no} was cancelled`,
        heading: 'Your order was cancelled',
        blocks: [
          hi,
          {
            p: `Order ${no} was cancelled. Reason: ${str(payload.reason) ?? o?.cancel_reason ?? 'not given'}`,
          },
          link,
        ],
      };
    case 'order_arrived':
      return {
        subject: `Order ${no} arrived in the Philippines`,
        heading: 'Your pre-order arrived',
        blocks: [
          hi,
          {
            p: `Good news: the batch for order ${no} arrived in the Philippines. We will pack and ship it soon.`,
          },
          link,
        ],
      };
    case 'order_packed':
      return {
        subject: `Order ${no} is packed`,
        heading: 'Your order is packed',
        blocks: [hi, { p: `Order ${no} is packed and waiting for the courier.` }, link],
      };
    case 'order_shipped':
      return {
        subject: `Order ${no} has shipped`,
        heading: 'Your order is on its way',
        blocks: [
          hi,
          {
            rows: [
              ['Courier', o?.courier_name ?? '-'],
              ['Tracking number', o?.tracking_number ?? '-'],
            ],
          },
          link,
        ],
      };
    case 'order_delivered':
      return {
        subject: `Order ${no} was delivered`,
        heading: 'Your order was delivered',
        blocks: [
          hi,
          { p: `Order ${no} is marked as delivered. Thank you for shopping with us!` },
          link,
        ],
      };
    case 'bank_account_changed': {
      // To the owners and the staff alert address (security review X3). Only the last 4 digits.
      const added = payload.action === 'added';
      const ending = str(payload.account_ending);
      const before = str(payload.previous_ending);
      const fields = Array.isArray(payload.changed_fields)
        ? payload.changed_fields.filter((f): f is string => typeof f === 'string')
        : [];
      const when = formatDue(str(payload.changed_at));
      return {
        subject: added ? 'A payment account was added' : 'A payment account was changed',
        heading: added ? 'Payment account added' : 'Payment account changed',
        blocks: [
          {
            rows: [
              ['Bank / e-wallet', str(payload.bank_name) ?? '-'],
              ['Account name', str(payload.account_name) ?? '-'],
              ['Account number', ending ? `ending in ${ending}` : '-'],
              ...(before ? ([['Was', `ending in ${before}`]] as Row[]) : []),
              ...(fields.length ? ([['Changed', fields.join(', ')]] as Row[]) : []),
              ['Shown at checkout', payload.is_active === false ? 'No' : 'Yes'],
              ['By', str(payload.changed_by) ?? '-'],
              ...(when ? ([['When', when]] as Row[]) : []),
            ],
          },
          {
            p: 'Customers pay into these accounts. If you did not make this change, sign in, correct the account and change your password now.',
          },
          {
            link: {
              label: 'Check payment accounts',
              href: `${data.siteUrl.replace(/\/$/, '')}/admin/settings`,
            },
          },
        ],
      };
    }
    case 'refund_recorded': {
      const ref = str(payload.reference_number);
      return {
        subject: `Refund recorded for order ${no}`,
        heading: 'We recorded your refund',
        blocks: [
          hi,
          {
            rows: [
              ['Amount', peso(num(payload.amount_centavos))],
              ['Method', str(payload.method) ?? '-'],
              ...(ref ? ([['Reference no.', ref]] as Row[]) : []),
            ],
          },
          link,
        ],
      };
    }
  }
}

export function renderEmail(name: TemplateName, payload: Payload, data: EmailData): RenderedEmail {
  const d = draft(name, payload, data);
  return { subject: d.subject, html: toHtml(d), text: toText(d) };
}
