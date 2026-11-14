import { getEnv } from '../../config/env.js';

export interface OutgoingEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
}

/** A provider that delivers one email. Throws on failure so the worker can retry. */
export interface EmailSender {
  readonly name: string;
  send(email: OutgoingEmail): Promise<void>;
}

const DEFAULT_FROM = 'Wonwoo Shop <shop@wonwoo.test>';

function parseFrom(from: string): { name?: string; email: string } {
  const m = /^(.*)<([^>]+)>\s*$/.exec(from);
  return m
    ? { name: m[1]!.trim().replace(/^"|"$/g, '') || undefined, email: m[2]!.trim() }
    : { email: from.trim() };
}

async function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
): Promise<void> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`${url} answered ${res.status}: ${detail}`);
  }
}

/** Writes the email to the log instead of sending it. The fallback when no provider is set up. */
export function logSender(): EmailSender {
  return {
    name: 'log',
    async send(email) {
      console.log(
        `[email:log] to=${email.to} subject=${JSON.stringify(email.subject)}\n${email.text}`,
      );
    },
  };
}

export function resendSender(apiKey: string, from: string): EmailSender {
  return {
    name: 'resend',
    send: (e) =>
      postJson(
        'https://api.resend.com/emails',
        { Authorization: `Bearer ${apiKey}` },
        {
          from,
          to: [e.to],
          subject: e.subject,
          html: e.html,
          text: e.text,
        },
      ),
  };
}

export function brevoSender(apiKey: string, from: string): EmailSender {
  const sender = parseFrom(from);
  return {
    name: 'brevo',
    send: (e) =>
      postJson(
        'https://api.brevo.com/v3/smtp/email',
        { 'api-key': apiKey },
        {
          sender,
          to: [{ email: e.to }],
          subject: e.subject,
          htmlContent: e.html,
          textContent: e.text,
        },
      ),
  };
}

/** Local development: Mailpit's HTTP send API (same inbox that shows Supabase Auth mail). */
export function mailpitSender(baseUrl: string, from: string): EmailSender {
  const f = parseFrom(from);
  return {
    name: 'mailpit',
    send: (e) =>
      postJson(
        `${baseUrl.replace(/\/$/, '')}/api/v1/send`,
        {},
        {
          From: { Email: f.email, Name: f.name ?? '' },
          To: [{ Email: e.to }],
          Subject: e.subject,
          HTML: e.html,
          Text: e.text,
        },
      ),
  };
}

/** Picks the provider from env. A missing key falls back to the log sender and says so. */
export function createEmailSender(): EmailSender {
  const env = getEnv();
  const from = env.EMAIL_FROM ?? DEFAULT_FROM;
  switch (env.EMAIL_PROVIDER) {
    case 'resend':
      if (env.RESEND_API_KEY) return resendSender(env.RESEND_API_KEY, from);
      break;
    case 'brevo':
      if (env.BREVO_API_KEY) return brevoSender(env.BREVO_API_KEY, from);
      break;
    case 'mailpit':
      return mailpitSender(env.MAILPIT_URL ?? 'http://127.0.0.1:54324', from);
    default:
      return logSender();
  }
  console.warn(
    `EMAIL_PROVIDER=${env.EMAIL_PROVIDER} but its API key is not set; emails are only logged.`,
  );
  return logSender();
}
