import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

// Email providers with fetch mocked: request shape, auth header and error handling. No network.

process.env.SUPABASE_URL = 'http://127.0.0.1:1';
process.env.SUPABASE_ANON_KEY = 'anon-not-used';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-not-used';
process.env.EMAIL_PROVIDER = 'resend';
delete process.env.RESEND_API_KEY;

const { brevoSender, createEmailSender, mailpitSender, resendSender } =
  await import('../src/lib/email/sender.js');

const email = { to: 'fan@example.com', subject: 'Hi', html: '<p>Hi</p>', text: 'Hi' };
const FROM = 'Wonwoo Shop <shop@example.com>';

interface Call {
  url: string;
  init: RequestInit;
  body: Record<string, unknown>;
}

describe('email senders', () => {
  const realFetch = globalThis.fetch;
  let calls: Call[];
  let reply: { status: number; text: string };

  beforeEach(() => {
    calls = [];
    reply = { status: 200, text: '{}' };
    globalThis.fetch = (async (url: string | URL | Request, init: RequestInit = {}) => {
      calls.push({ url: String(url), init, body: JSON.parse(String(init.body)) });
      return new Response(reply.text, { status: reply.status });
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  const headers = (c: Call) => c.init.headers as Record<string, string>;

  it('Resend: POST with a bearer key and the recipient as a list', async () => {
    await resendSender('re_key', FROM).send(email);
    const [c] = calls;
    assert.equal(c!.url, 'https://api.resend.com/emails');
    assert.equal(c!.init.method, 'POST');
    assert.equal(headers(c!).Authorization, 'Bearer re_key');
    assert.equal(headers(c!)['Content-Type'], 'application/json');
    assert.deepEqual(c!.body, {
      from: FROM,
      to: ['fan@example.com'],
      subject: 'Hi',
      html: '<p>Hi</p>',
      text: 'Hi',
    });
  });

  it('Brevo: api-key header, sender split into name and address', async () => {
    await brevoSender('br_key', FROM).send(email);
    const [c] = calls;
    assert.equal(c!.url, 'https://api.brevo.com/v3/smtp/email');
    assert.equal(c!.init.method, 'POST');
    assert.equal(headers(c!)['api-key'], 'br_key');
    assert.equal(headers(c!).Authorization, undefined);
    assert.deepEqual(c!.body, {
      sender: { name: 'Wonwoo Shop', email: 'shop@example.com' },
      to: [{ email: 'fan@example.com' }],
      subject: 'Hi',
      htmlContent: '<p>Hi</p>',
      textContent: 'Hi',
    });
  });

  it('Brevo: a bare address has no sender name', async () => {
    await brevoSender('k', 'shop@example.com').send(email);
    assert.deepEqual(calls[0]!.body.sender, { email: 'shop@example.com' });
  });

  it('Mailpit: posts to its send API without a trailing-slash problem', async () => {
    await mailpitSender('http://127.0.0.1:54324/', FROM).send(email);
    const [c] = calls;
    assert.equal(c!.url, 'http://127.0.0.1:54324/api/v1/send');
    assert.deepEqual(c!.body.From, { Email: 'shop@example.com', Name: 'Wonwoo Shop' });
    assert.deepEqual(c!.body.To, [{ Email: 'fan@example.com' }]);
  });

  for (const [name, make] of [
    ['Resend', () => resendSender('k', FROM)],
    ['Brevo', () => brevoSender('k', FROM)],
  ] as const) {
    it(`${name}: a non-2xx answer throws with the status and the start of the body`, async () => {
      reply = { status: 422, text: 'x'.repeat(1000) };
      await assert.rejects(make().send(email), (e: Error) => {
        assert.match(e.message, /answered 422: x+/);
        assert.ok(e.message.length < 500, 'the provider body is cut short');
        return true;
      });
    });

    it(`${name}: a network failure rejects so the worker can retry`, async () => {
      globalThis.fetch = (async () => {
        throw new TypeError('fetch failed');
      }) as typeof fetch;
      await assert.rejects(make().send(email), /fetch failed/);
    });
  }

  it('a provider without its API key falls back to the log sender', () => {
    const warn = console.warn;
    const warnings: string[] = [];
    console.warn = (m: string) => void warnings.push(m);
    try {
      assert.equal(createEmailSender().name, 'log');
    } finally {
      console.warn = warn;
    }
    assert.match(warnings[0] ?? '', /API key is not set/);
  });
});
