import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

// The job route with no CRON_SECRET configured. It must refuse every call with 503 before it
// touches the database, so this runs without the local Supabase stack (fake connection settings).

process.env.SUPABASE_URL = 'http://127.0.0.1:1';
process.env.SUPABASE_ANON_KEY = 'anon-not-used';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-not-used';
delete process.env.CRON_SECRET;

describe('job route without CRON_SECRET', () => {
  let server: Server;
  let base = '';

  before(async () => {
    const { createApp } = await import('../src/app.js');
    server = createApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });
  after(() => new Promise((r) => server.close(r)));

  for (const method of ['POST', 'GET']) {
    it(`${method} answers 503 jobs_disabled, even with an Authorization header`, async () => {
      for (const headers of [{}, { Authorization: 'Bearer anything' }] as Record<
        string,
        string
      >[]) {
        const res = await fetch(`${base}/jobs/send-emails`, { method, headers });
        assert.equal(res.status, 503);
        const body = (await res.json()) as { error: { code: string } };
        assert.equal(body.error.code, 'jobs_disabled');
        assert.equal(res.headers.get('cache-control'), 'no-store');
      }
    });
  }
});
