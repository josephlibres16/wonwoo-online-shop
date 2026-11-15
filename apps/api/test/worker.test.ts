import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { EmailSender } from '../src/lib/email/sender.js';
import { sendQueuedEmails } from '../src/lib/email/worker.js';

// The outbox worker's pacing, with a fake database (no Supabase stack needed).

function fakeDb(count: number) {
  const rows = Array.from({ length: count }, (_, i) => ({
    id: `row-${i}`,
    to_email: `staff${i}@example.com`,
    template: 'staff_new_receipt',
    payload: {},
    attempts: 1,
  }));
  const finished: string[] = [];
  const db = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === 'claim_emails')
        return { data: rows.slice(0, Number(args.p_limit)), error: null };
      if (name === 'finish_email') {
        finished.push(String(args.p_id));
        return { data: args.p_ok ? 'sent' : 'queued', error: null };
      }
      throw new Error(`unexpected rpc ${name}`);
    },
  } as unknown as SupabaseClient;
  return { db, finished };
}

function slowSender(ms: number) {
  const starts: number[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const sender: EmailSender = {
    name: 'fake',
    async send() {
      starts.push(Date.now());
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, ms));
      inFlight -= 1;
    },
  };
  return { sender, starts, maxInFlight: () => maxInFlight };
}

describe('email worker pacing', () => {
  it('with perSecond, sends overlap but never start faster than the rate', async () => {
    const { db, finished } = fakeDb(6);
    const s = slowSender(300);
    const t0 = Date.now();
    const summary = await sendQueuedEmails(db, s.sender, {
      siteUrl: 'https://shop.example.com',
      limit: 6,
      perSecond: 10,
    });
    assert.deepEqual(summary, { claimed: 6, sent: 6, retried: 0, failed: 0 });
    assert.equal(finished.length, 6);
    // 6 sends of 300 ms one by one would take 1.8 s; paced at 10/s they overlap.
    assert.ok(Date.now() - t0 < 1200, `took ${Date.now() - t0} ms`);
    assert.ok(s.maxInFlight() > 1, 'sends ran in parallel');
    for (let i = 1; i < s.starts.length; i++) {
      assert.ok(s.starts[i]! - s.starts[0]! >= i * 100 - 15, `send ${i} started too early`);
    }
  });

  it('without perSecond, sends one at a time (tests and local runs)', async () => {
    const { db } = fakeDb(3);
    const s = slowSender(20);
    const summary = await sendQueuedEmails(db, s.sender, { siteUrl: 'https://x.example' });
    assert.equal(summary.sent, 3);
    assert.equal(s.maxInFlight(), 1);
  });
});
