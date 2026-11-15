import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import type { Request } from 'express';

// Security review regression tests that need no database (fake connection settings): every route
// needs a login unless it is on the public list, the security headers, the body errors, the client
// address used for limits, and the rate-limit middleware with a fake counter.

process.env.SUPABASE_URL = 'http://127.0.0.1:1';
process.env.SUPABASE_ANON_KEY = 'anon-not-used';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-not-used';
delete process.env.CRON_SECRET;

/** Routes a visitor may call without a token. Adding a route here is a decision, not a default. */
const PUBLIC_ROUTES = new Set([
  'GET /health',
  'GET /categories',
  'GET /artists',
  'GET /home',
  'GET /products',
  'GET /products/:slug',
  'GET /search/suggest',
  'GET /site',
  'GET /pages/:slug',
  'GET /psgc/regions',
  'GET /psgc/regions/:code/provinces',
  'GET /psgc/regions/:code/cities',
  'GET /psgc/cities/:code/barangays',
  'GET /couriers',
  'POST /cart/guest',
  'POST /signups/prepare',
]);

interface Layer {
  route?: { path: string | string[]; methods: Record<string, boolean> };
  handle?: { stack?: Layer[] };
}

function listRoutes(stack: Layer[], out: string[] = []): string[] {
  for (const layer of stack) {
    if (layer.route) {
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      for (const path of paths)
        for (const method of Object.keys(layer.route.methods))
          out.push(`${method.toUpperCase()} ${path}`);
    } else if (layer.handle?.stack) {
      listRoutes(layer.handle.stack, out);
    }
  }
  return out;
}

describe('security: the app without a database', () => {
  let server: Server;
  let base = '';
  let routes: string[] = [];

  before(async () => {
    const { createApp } = await import('../src/app.js');
    const app = createApp();
    routes = listRoutes((app as unknown as { router: { stack: Layer[] } }).router.stack);
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });
  after(() => new Promise((r) => server.close(r)));

  it('finds the routes (the walk over the router still works)', () => {
    assert.ok(routes.length > 60, `only ${routes.length} routes found`);
    for (const known of ['POST /checkout', 'GET /admin/orders', 'POST /me/delete'])
      assert.ok(routes.includes(known), `${known} is missing from the route list`);
  });

  it('every route outside the public list refuses a call without a token', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    for (const route of routes) {
      if (PUBLIC_ROUTES.has(route)) continue;
      const [method, path] = route.split(' ') as [string, string];
      const url = base + path.replace(/:\w+/g, id);
      const res = await fetch(url, {
        method,
        headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
        body: method === 'GET' ? undefined : '{}',
      });
      // Job routes are behind the cron secret instead: 503 while it is not configured.
      const expected = path.startsWith('/jobs/') ? 503 : 401;
      assert.equal(res.status, expected, `${route} answered ${res.status} without a token`);
      assert.match(res.headers.get('cache-control') ?? '', /no-store/, `${route} may be cached`);
    }
  });

  it('the public list has no stale entries', () => {
    for (const route of PUBLIC_ROUTES)
      assert.ok(routes.includes(route), `${route} no longer exists`);
  });

  it('sends the security headers on every response, and never caches by default', async () => {
    for (const path of ['/health', '/nope', '/me']) {
      const res = await fetch(base + path);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff', path);
      assert.equal(res.headers.get('x-frame-options'), 'DENY', path);
      assert.equal(res.headers.get('referrer-policy'), 'no-referrer', path);
      assert.match(
        res.headers.get('content-security-policy') ?? '',
        /frame-ancestors 'none'/,
        path,
      );
      assert.equal(res.headers.get('cache-control'), 'private, no-store', path);
      assert.equal(res.headers.get('x-powered-by'), null, path);
    }
  });

  it('answers 400 for broken JSON and 413 for a body over the limit, not 500', async () => {
    const post = (body: string) =>
      fetch(`${base}/cart/guest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
    const broken = await post('{bad');
    assert.equal(broken.status, 400);
    assert.equal(((await broken.json()) as { error: { code: string } }).error.code, 'invalid_json');
    const big = await post(JSON.stringify({ items: [], pad: 'x'.repeat(200_000) }));
    assert.equal(big.status, 413);
  });
});

describe('security: client address for rate limits', () => {
  it('uses IPv4 as it is and an IPv6 /64 prefix', async () => {
    const { clientIp } = await import('../src/lib/clientIp.js');
    assert.equal(clientIp({ ip: '203.0.113.7' }), '203.0.113.7');
    assert.equal(clientIp({ ip: '::ffff:203.0.113.7' }), '203.0.113.7');
    assert.equal(clientIp({ ip: '2001:db8:1:2:aaaa:bbbb:cccc:dddd' }), '2001:db8:1:2::/64');
    assert.equal(clientIp({ ip: '2001:db8:1:2::1' }), '2001:db8:1:2::/64');
    assert.equal(
      clientIp({ ip: '2001:0db8:0001:0002:ffff::9' }),
      clientIp({ ip: '2001:db8:1:2::1' }),
      'two addresses in one /64 share a key',
    );
    assert.equal(clientIp({ ip: undefined }), 'unknown');
  });
});

describe('security: rateLimit middleware', () => {
  it('lets calls through up to the limit, then answers 429 with Retry-After', async () => {
    const { rateLimit } = await import('../src/middleware/rateLimit.js');
    const { HttpError } = await import('../src/middleware/errorHandler.js');
    const counts = new Map<string, number>();
    const fake = async (key: string, _window: number, max: number) => {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return counts.get(key)! <= max;
    };
    const limit = rateLimit({ name: 't', max: 2, windowSeconds: 60, by: 'user' }, fake);
    const headers = new Map<string, string>();
    const res = { setHeader: (k: string, v: string) => headers.set(k, v) };
    const call = async (userId: string) => {
      let passed = false;
      await limit({ auth: { userId } } as unknown as Request, res as never, () => {
        passed = true;
      });
      return passed;
    };
    assert.ok(await call('a'));
    assert.ok(await call('a'));
    await assert.rejects(call('a'), (e) => e instanceof HttpError && e.status === 429);
    assert.match(headers.get('Retry-After') ?? '', /^\d+$/);
    assert.ok(await call('b'), 'another account has its own counter');
    assert.deepEqual([...counts.keys()], ['t:u:a', 't:u:b']);
  });

  it('refuses to run a per-user limit before authenticate (no shared bucket by mistake)', async () => {
    const { rateLimit } = await import('../src/middleware/rateLimit.js');
    const limit = rateLimit({ name: 't', max: 1, windowSeconds: 60, by: 'user' }, async () => true);
    await assert.rejects(
      Promise.resolve(limit({} as Request, {} as never, () => {})),
      /needs authenticate/,
    );
  });

  it('keys an IP limit by the caller address', async () => {
    const { rateLimitKey } = await import('../src/middleware/rateLimit.js');
    assert.equal(
      rateLimitKey({ name: 'x', max: 1, windowSeconds: 60, by: 'ip' }, {
        ip: '198.51.100.4',
      } as Request),
      'x:ip:198.51.100.4',
    );
  });

  it('a route-keyed limit cannot be used as middleware by mistake', async () => {
    const { rateLimitKey } = await import('../src/middleware/rateLimit.js');
    assert.throws(
      () => rateLimitKey({ name: 'k', max: 1, windowSeconds: 60, by: 'key' }, {} as Request),
      /needs enforceRateLimit/,
    );
  });
});

describe('security: sold-out errors (X12)', () => {
  it('never pass the exact units left to the client', async () => {
    const { mapDbError } = await import('../src/lib/dbErrors.js');
    const { HttpError } = await import('../src/middleware/errorHandler.js');
    const mapped = mapDbError({
      code: 'P0001',
      hint: 'SOLD_OUT',
      message: 'Not enough stock',
      details: JSON.stringify({ sku: 'X-1', available: 3 }),
    });
    assert.ok(mapped instanceof HttpError);
    assert.deepEqual(mapped.details, { sku: 'X-1' });
  });
});

describe('security: receipt-check queue (X4)', () => {
  it('runs at most N at once, queues M more, refuses the rest, and frees places', async () => {
    const { createGate, GateFullError } = await import('../src/lib/gate.js');
    const gate = createGate(2, 1);
    const release: Array<() => void> = [];
    const task = () => new Promise<void>((resolve) => release.push(resolve));
    const a = gate.run(task);
    const b = gate.run(task);
    const c = gate.run(task);
    assert.deepEqual(gate.stats(), { active: 2, waiting: 1 });
    await assert.rejects(gate.run(task), (e) => e instanceof GateFullError);

    release.shift()!();
    await a;
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(gate.stats(), { active: 2, waiting: 0 }, 'the waiting task took the place');
    release.shift()!();
    release.shift()!();
    await Promise.all([b, c]);
    assert.deepEqual(gate.stats(), { active: 0, waiting: 0 });

    await assert.rejects(
      gate.run(() => {
        throw new Error('boom');
      }),
      /boom/,
    );
    assert.deepEqual(gate.stats(), { active: 0, waiting: 0 }, 'a failed task frees its place');
  });
});

describe('security: environment checks', () => {
  it('refuses a missing or short CRON_SECRET, log-only email and a non-https site URL in production; defaults TRUST_PROXY', async () => {
    const mod = await import('../src/config/env.js');
    const parse = (extra: Record<string, unknown>) =>
      mod.envSchema.safeParse({
        SUPABASE_URL: 'http://127.0.0.1:1',
        SUPABASE_ANON_KEY: 'a',
        SUPABASE_SERVICE_ROLE_KEY: 's',
        ...extra,
      });
    const prod = {
      NODE_ENV: 'production',
      CRON_SECRET: 'x'.repeat(32),
      EMAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 're_test',
      EMAIL_FROM: 'Shop <shop@example.com>',
      PUBLIC_SITE_URL: 'https://shop.example.com',
    };
    const failsOn = (extra: Record<string, unknown>) => {
      const r = parse({ ...prod, ...extra });
      assert.equal(r.success, false, JSON.stringify(extra));
      return r.error!.issues.map((i) => i.path.join('.'));
    };
    assert.deepEqual(failsOn({ CRON_SECRET: 'short' }), ['CRON_SECRET']);
    assert.deepEqual(failsOn({ CRON_SECRET: undefined }), ['CRON_SECRET']);
    // Production never falls back to only logging emails, or to links pointing at localhost.
    assert.deepEqual(failsOn({ EMAIL_PROVIDER: undefined }), ['EMAIL_PROVIDER']);
    assert.deepEqual(failsOn({ EMAIL_PROVIDER: 'mailpit' }), ['EMAIL_PROVIDER']);
    assert.deepEqual(failsOn({ RESEND_API_KEY: '' }), ['RESEND_API_KEY']);
    assert.deepEqual(failsOn({ EMAIL_PROVIDER: 'brevo' }), ['BREVO_API_KEY']);
    assert.deepEqual(failsOn({ EMAIL_FROM: undefined }), ['EMAIL_FROM']);
    assert.deepEqual(failsOn({ PUBLIC_SITE_URL: undefined }), ['PUBLIC_SITE_URL']);
    assert.deepEqual(failsOn({ PUBLIC_SITE_URL: 'http://localhost:5173' }), ['PUBLIC_SITE_URL']);
    const ok = parse(prod);
    assert.ok(ok.success);
    assert.equal(ok.data.TRUST_PROXY, 1);
    const dev = parse({ CRON_SECRET: 'short' });
    assert.ok(dev.success);
    assert.equal(dev.data.TRUST_PROXY, 0);
  });
});
