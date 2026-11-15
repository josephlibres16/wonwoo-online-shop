# Testing

Four layers. Each one proves what the layer below cannot.

| Layer              | Where                                 | Run it                                         | Needs                                |
| ------------------ | ------------------------------------- | ---------------------------------------------- | ------------------------------------ |
| Unit (API)         | `apps/api/test/*.test.ts`             | `npm test` (root)                              | nothing                              |
| Unit (shared)      | `packages/shared/test/`               | `npm test` (root)                              | nothing                              |
| Unit (web, Vitest) | `apps/web/src/**/*.test.{ts,tsx}`     | `npm test` (root) or `npm test -w @wonwoo/web` | nothing                              |
| Database (pgTAP)   | `supabase/tests/*.test.sql`           | `npm run test:db` (= `npx supabase test db`)   | Docker Desktop, `npx supabase start` |
| API integration    | `apps/api/test/*.integration.test.ts` | `npm run test:integration`                     | the local stack and `apps/api/.env`  |

`npm test -w @wonwoo/api` runs the unit and integration files together; the integration part skips itself when the stack or `.env` is missing. The root `npm test` runs only the layers that need nothing.

The pgTAP files run in file order. `04_concurrency.test.sql` is not wrapped in a transaction (it needs real parallel sessions through `dblink`), so it leaves committed rows with unique names; `npx supabase db reset` clears them. Run the database tests against a local stack only.

CI (`.github/workflows/ci.yml`) runs the same commands: a `checks` job (lint, typecheck, format check, build, `npm test`) and a `database` job (`supabase start`, `db reset`, `test:db`, then `test:integration` against the stack's demo keys). It has no secrets. It was linted with `actionlint` but **has not run on GitHub yet**.

## Invariants (architecture §6)

The pgTAP helpers `pg_temp.inv1_violations()`, `inv2_violations()`, `inv5_violations()` and `inv6_violations()` live in `supabase/tests/fixtures/setup.psql`. They count rows that break the invariant and each test asserts the count is 0.

| #   | Invariant                                                     | Proven by                                                                                                                                                                                                                                                                    |
| --- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `stock_reserved` = held + committed holds                     | `inv1_violations()` in `02_orders` (after place, cancel, expiry), `03_payments` (after reinstate and refund), `04_concurrency` (after all races), `07_cart_checkout`, `11_account`                                                                                           |
| 2   | `claimed_slots` = held POB claims                             | `inv2_violations()` in `02_orders`, `03_payments`, `04_concurrency`, `07_cart_checkout`, `09_admin_payments` (reject keeps the slot, cancel releases it)                                                                                                                     |
| 3   | 50 parallel `place_order` for the last unit: exactly one wins | `04_concurrency`: 50 racing customers, one order item, `stock_reserved` = 1, the 49 losers keep their carts. Also `02_orders` ("c2 gets the last unit", then `SOLD_OUT`)                                                                                                     |
| 4   | Parallel checkouts never exceed `per_customer_limit`          | `04_concurrency`: one customer, 10 parallel checkouts, quantity <= limit and one order. Sequential: `02_orders` (`LIMIT_EXCEEDED`, counts every non-cancelled order), `07_cart_checkout` (limit across orders), `03_payments` (reinstate re-checks the limit)                |
| 5   | `paid_centavos` = sum of approved payments                    | `inv5_violations()` in `03_payments` and `04_concurrency`; `03_payments` "paid_centavos updated", partial approval and refund cases                                                                                                                                          |
| 6   | Paid state only if `paid_centavos >= total_centavos`          | `inv6_violations()` in `03_payments` and `04_concurrency`; `03_payments` short payment stays `awaiting_payment`; `10_admin_shop` combined pending total                                                                                                                      |
| 7   | Approve racing auto-cancel: exactly one wins                  | `04_concurrency` rounds 1 and 2 (uploads and approvals racing two `expire_unpaid_orders()` sessions: each order is `processing` or late-cancelled, holds released exactly for cancelled orders); `admin-payments.integration` "two staff approving the same payment at once" |
| 8   | Same idempotency key: no second order, no extra stock         | `02_orders` ("replay creates no new order", stock unchanged); `04_concurrency` (5 of 10 parallel calls share a key)                                                                                                                                                          |

## Rules in CLAUDE.md

| Rule                                                                                                         | Proven by                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reads run as the caller; no insert / update / delete RLS policy                                              | `00_schema`: no non-SELECT policy on any public table; browser roles hold no write privilege. `01_rls`: anon, customers, staff and owner cannot write (`42501`)                                                                                                                                                                                                                                               |
| Stock, POB and money changes are Postgres functions for the service role                                     | `00_schema`: no public function runs for `anon` or `authenticated`, all 11 transaction functions exist, every function pins `search_path`. Per-function privilege checks in `07`, `08`, `09`, `10`, `11`, `12`. Race-safety: `04_concurrency`                                                                                                                                                                 |
| Staff-only columns live in staff-only tables                                                                 | `00_schema`: every policy on `variant_stock`, `stock_holds`, `pob_claims`, `payment_checks`, `receipts`, `order_notes` requires `is_staff`. `01_rls`: customers see none of them. `06_catalog`: the public view exposes no stock numbers. `admin-orders.integration`: notes visible to staff only                                                                                                             |
| No file passes through the API (signed upload links)                                                         | `receipts.integration`: upload link is for the caller's own order and path, the bucket refuses a file over 5 MB, a link cannot write to another folder.                                                                                                                                                                                                                                                       |
| Money is integer centavos                                                                                    | `00_schema`: no float, numeric or money column; every `*_centavos` column is integer or bigint. `packages/shared/test/money.test.ts`: `formatPeso`, `pesosToCentavos` (no float parsing, round trip). `templates.test` ("amounts come from centavos"). `admin-owner.integration` ("centavos stay integers")                                                                                                   |
| Every table has RLS with explicit policies                                                                   | `00_schema`: no public table without RLS. `01_rls` covers each role per table                                                                                                                                                                                                                                                                                                                                 |
| Customers read only their own data                                                                           | `01_rls` (customers A and B: orders, items, events, payments, addresses, cart, profile). `account.integration` ("only the caller's own orders", "saved addresses are private"). `receipts.integration` ("the order page is the owner's only")                                                                                                                                                                 |
| Stock and POB holds are taken at place, released on cancel or timeout; a rejected receipt keeps the POB slot | `02_orders` (hold at place, release on cancel and expiry), `03_payments` (reject keeps holds), `09_admin_payments` (A3: reject keeps the slot, cancel releases it), `admin-payments.integration` (A3)                                                                                                                                                                                                         |
| Two buyers never get the last item                                                                           | Invariant 3 above                                                                                                                                                                                                                                                                                                                                                                                             |
| Per-customer limits count all of the customer's orders                                                       | `02_orders`, `07_cart_checkout` (mixed cart over several orders), `03_payments` (cancelled orders do not count)                                                                                                                                                                                                                                                                                               |
| Receipts only in the private bucket, signed URLs for staff                                                   | `00_schema`: bucket is private, 5 MB, JPEG / PNG / PDF, no storage policies. `receipts.integration` and `admin-payments.integration` ("short-lived receipt link", audited, owner-only)                                                                                                                                                                                                                        |
| Server validates receipt type and size (JPG, PNG, PDF, 5 MB)                                                 | `receiptFile.test` (real bytes, renamed files, truncated or huge images, PDF scripts, over 5 MB); `receipts.integration` (declared type and size refused, stored object deleted). Client pre-check: `apps/web/.../precheckReceipt.test.ts`                                                                                                                                                                    |
| Every admin action is in the audit log                                                                       | `02_orders` (`set_stock`), `03_payments` (`payment.approve`), `09_admin_payments` (`log_receipt_view`), `admin-catalog`, `admin-orders` (status, refund, notes), `admin-owner` (settings, staff changes), `admin-payments` ("the owner sees the review actions in the audit log"). `02_orders`: the log is append-only, and the audit log is readable by owners only (`01_rls`, `admin-payments.integration`) |
| Never commit `.env` or secrets; service-role key server-side only                                            | `.gitignore` covers `.env*` (not a test). `apps/web/src/test/secrets.test.ts`: no browser source mentions a service-role key and only `VITE_` variables are read. CI uses the local stack's public demo keys                                                                                                                                                                                                  |
| Job route protected by `CRON_SECRET`                                                                         | `emails.integration` (missing or wrong secret: 401), `jobs.test` (secret unset: 503, also on GET), `emails.integration` (rate limit exhausted: 429). Senders: `senders.test` (Resend, Brevo, Mailpit request shape and errors). Pacing: `worker.test` (parallel sends never start faster than `EMAIL_MAX_PER_SECOND`)                                                                                         |
| Guest cart merges into the account at login                                                                  | DB: `07_cart_checkout` (`cart_merge`, larger quantity wins). Web: `CartProvider.test.tsx` (merge once and clear, failed merge keeps the guest cart). `guestCart.test.ts` (caps, bad storage). Redirect safety: `safeNext.test.ts`                                                                                                                                                                             |

## Security review (phase 13)

Each finding in `docs/security-review.md` that was fixed has a test that fails without the fix.

| Finding                                             | Proven by                                                                                                                                                                             |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Every route needs a login unless on the public list | `security.test`: walks the Express router and calls every route without a token (401, never cacheable). Adding a public route means adding it to that list                            |
| A2 squatted sign-up, staff need a confirmed email   | `13_security` (discard, 60 s grace, confirmed account untouched, `EMAIL_NOT_CONFIRMED`); `security.integration` A2                                                                    |
| R1, R2 rate limits                                  | `security.test` (middleware with a fake counter, keys, IPv6 /64); `security.integration` (11th upload link 429, 6th deletion attempt 429); `13_security` (counter, hourly cleanup)    |
| M1 refund recorded once                             | `13_security` (same key returns the same refund); `security.integration` (two parallel calls, one row, order not flipped to refunded)                                                 |
| U1, P2 file cleanup and receipt retention           | `13_security` (`files_to_delete`: old orphans yes, fresh and stored pictures no, retention setting, fingerprint kept); `security.integration` (job needs the secret, 410 on links)    |
| U2 at most 5 pending receipts per order             | `13_security`, `security.integration`                                                                                                                                                 |
| H1, C1, E1 headers, cache, body errors              | `security.test` (headers on every response, 400 / 413); `security.integration` (private routes `no-store`, catalog cached only without a login); `npm run check:bundle` (CSP in dist) |
| A1 email links never sign in                        | `authLink.test.ts` (parsing); checked by hand in the browser (no session in storage after a confirmation or reset link)                                                               |
| P1 no personal details in the audit log             | `13_security`, `security.integration`                                                                                                                                                 |
| D1 least-privilege grants                           | `13_security` (browser roles hold `SELECT` only; `anon` on catalog tables only); `01_rls` (`42501` for anon on orders, profiles, stock, bank accounts)                                |
| W1 links                                            | `markdown.test.tsx` (`javascript:`, `//host`, `/\\host` stay text); `13_security` (banner link CHECK)                                                                                 |
| S1 job secret length                                | `security.test` (production refuses a missing or short `CRON_SECRET`, log-only email, a missing key or sender, a non-https `PUBLIC_SITE_URL`)                                         |
| X1 password chosen from the email link              | `authLink.test.ts` (random sign-up password meets the rules, link errors are fixed text); checked by hand in the browser (sign up, link, choose password, log in)                     |
| X2 deletion password checked in the database        | `13_security` X2; `account.integration` (right and wrong password against real Auth hashes)                                                                                           |
| X3 bank account change alert                        | `13_security` X3 (owners and alert address mailed, last 4 digits only, sort order ignored); `templates.test`                                                                          |
| X4, X5, X12 receipt queue, sign-up limits, stock    | `security.test` (queue, route-keyed limit, `available` dropped); `security.integration` X5 (5 per email, case ignored, hash only)                                                     |
| X8, X11 no self-refund, note text not logged        | `13_security` X8, X11                                                                                                                                                                 |
| Secrets in the web bundle                           | `npm run check:bundle` after `npm run build` (CI `checks` job): no service-role JWT, secret key or server-only variable name, no source maps                                          |

### Not proven by a test

- **`.env` is never committed.** A `.gitignore` rule, not a test. The phase 13 review scanned the whole git history (clean); CI does not repeat that scan.
- **The Vercel response headers and `TRUST_PROXY` behind Vercel.** In `vercel.json` and the env, but nothing is deployed yet; see the launch checklist in `docs/security-review.md`.
- **Vercel's 4.5 MB body limit.** It belongs to the platform; the code avoids it by design (signed upload links); `receipts.integration` shows the upload going to storage, not through the API.
- **Resend and Brevo against the real services.** The senders are tested with a mocked `fetch`. The first real send needs a key and a verified sender domain.
- **Browser end-to-end.** No Playwright suite in this phase. Checkout, receipt upload and the admin queue are covered through the API and the database only, not through the UI.

## Env example files

A permission rule in this project blocks tools from writing `.env*` files, so these two files were not created. Create them by hand (they are committed; the real `.env` files are not). The local keys come from `npx supabase status`.

`apps/api/.env.example`:

```dotenv
# Supabase (local stack: run `npx supabase start`, then `npx supabase status`)
SUPABASE_URL=http://127.0.0.1:54321
SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=

PORT=3001
NODE_ENV=development

# Email (phase 11). With nothing set, mail is only written to the API log.
# EMAIL_PROVIDER: log | mailpit | resend | brevo
EMAIL_PROVIDER=mailpit
EMAIL_FROM="Wonwoo Shop <shop@wonwoo.test>"
RESEND_API_KEY=
BREVO_API_KEY=
# Local Supabase's Mailpit
MAILPIT_URL=http://127.0.0.1:54324
# Base URL for links in emails
PUBLIC_SITE_URL=http://localhost:5173
# Sends started per second by the email job (provider API limit). Default 4.
# EMAIL_MAX_PER_SECOND=4

# Shared secret for POST/GET /api/v1/jobs/send-emails (Authorization: Bearer <secret>).
# Unset = the route answers 503. Must match the `cron_secret` value in Supabase Vault.
# In production it must be 32 or more characters (the API refuses to start otherwise).
CRON_SECRET=

# Proxies in front of the API, so rate limits see the visitor's address. Vercel: 1.
# Leave empty locally (default: 1 when NODE_ENV=production, else 0).
TRUST_PROXY=
```

`apps/web/.env.example`:

```dotenv
# Public values only: everything here is shipped to the browser.
VITE_SUPABASE_URL=http://127.0.0.1:54321
VITE_SUPABASE_ANON_KEY=
```

Never put the service-role key in the web file (`secrets.test.ts` guards the source, not your `.env`).
