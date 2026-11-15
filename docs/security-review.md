# Security review (phase 13)

Nov 15, 2026. A pre-launch audit of RLS and grants, auth, uploads, money and stock races, rate limits, secrets and the web app. Findings were confirmed by running them against the local stack (`npx supabase start`), not only by reading. Every high and medium finding is fixed with a regression test, or accepted by the owner and listed as such. An independent cross-check by the `security-auditor` subagent followed; its findings are the X-series below.

## Summary

| Severity | Found | Fixed | Accepted / open                                                       |
| -------- | ----- | ----- | --------------------------------------------------------------------- |
| High     | 1     | 1     | 0                                                                     |
| Medium   | 12    | 10    | 2 (B1 accepted; X3 two-factor login for phase 14, owner's OK)         |
| Low      | 17    | 11    | 6 (D2 platform grant; A3, X6, X7 accepted; A4, X10 phase 14 settings) |
| Info     | 8     | 0     | 8 (reasons below, or phase 14)                                        |

Counts include the cross-check (X1 to X13). X3 is counted as open although its bank account alert is built: the two-factor login part is not.

**Not verified in this review:** nothing was deployed, so the Vercel headers in `vercel.json`, `TRUST_PROXY=1` behind Vercel, and HSTS are untested until phase 14. A PDF receipt was not opened in the browser under the new CSP (images were). The independent cross-check read the code only (Docker was stopped during its run); every X finding below was then checked against the code and, where fixed, proven by a test on the local stack.

## How it was tested

- **Database:** all 25 migrations read; `pg_policies`, `role_table_grants`, `pg_proc` (definer, `search_path`, execute rights), view options, buckets, cron jobs and extensions queried on the live local database.
- **PostgREST, Storage and Auth called directly** with the anon key and with customer, staff and owner tokens: every table and view read, embedded selects into staff-only tables, writes on seven tables, 19 RPCs, hidden schemas through `Content-Profile`, bucket list / read / write / delete / sign, sign-up with a role in the metadata.
- **API:** every route enumerated from the Express router and called without a token; tampered, unsigned and `alg: none` tokens; path tricks; parallel approvals, refunds and submits through the real routes; 30 upload links and 8 password guesses in a row.
- **Secrets:** the full git history (54 commits) scanned for `.env` files, JWTs, Supabase / Resend / Brevo keys, private keys and connection strings; the web bundle built and searched.
- **Web:** production build served with the CSP; sign-up, email confirmation, login, password reset and the staff receipt viewer exercised in the browser; no console or CSP error.
- `npm audit`.

## What holds (checked, no change needed)

- All 30 public tables have RLS; the only policies are `SELECT`. As a customer: 0 rows from other people's orders, items, events, payments, refunds, addresses, carts, checkouts and profiles; 0 rows from `payment_checks`, `receipts`, `order_notes`, `variant_stock`, `stock_holds`, `pob_claims`, `audit_log`; embedded selects into those return `null` or `[]`. Staff see 0 audit rows.
- Writes through REST as customer, staff and owner: all 403. All 19 RPCs: 403 (`42501`) for every browser role. `private`, `net`, `vault`, `storage`, `auth`, `cron` are not exposed (`PGRST106`). GraphQL: "pg_graphql extension is not enabled".
- All four views are `security_invoker`; all functions in `public` and `private` pin `search_path`; `public` functions run for `service_role` only.
- Storage with a customer token: cannot list, read, sign, upload to or delete from `receipts` or `media`, cannot create a bucket. A signed upload link cannot be reused for another path, cannot overwrite (409, also with `x-upsert: true`), and refuses `text/html` and `image/svg+xml` (415). HTML declared as `image/png` uploads but is refused and deleted by the file check (`invalid_file_type`); in `media` it is served as `image/png`, never as a page.
- Sign-up with `role: owner` in the metadata creates a `customer`. A token with a swapped `sub`, an unsigned token and the anon key all get 401. Login gives the same error for an unknown email and a wrong password (sign-up still tells, see A4).
- Every non-public route answers 401 without a token (now a permanent test). `/Admin/payments`, `/admin//payments`, `/admin/%70ayments`: 401.
- Two staff approving one payment at once: 200 and 409. Prices, fees and totals are never read from a request. Staff cannot promote themselves (database function and owner-only route).
- No `dangerouslySetInnerHTML`; the markdown renderer builds React elements; email templates escape every value; `safeNext` refuses other origins; banner and settings links are `https://` or a site path (the zod schemas on write; only `banners.link_url` also has a database CHECK).
- Git history: no `.env`, no key, token or connection string. Web bundle: no service-role key, no server-only variable name, no source map (`npm run check:bundle`).
- `npm audit --omit=dev`: 0 vulnerabilities.

## Findings

Each test named below fails without the fix.

### High

**A2. Pre-registered email keeps the attacker's password.** _Fixed; completed by X1._

- Evidence: sign up `x@…` with password A (never confirmed); 65 s later sign up the same address with password B (Auth answers 200 and sends a new mail); confirm; login with A → 200, with B → 400. Supabase Auth keeps the first password for an unconfirmed address.
- Scenario: an attacker signs up with a future customer's or staff member's email. The real person signs up later, opens the confirmation link, and the account is live with the attacker's password. The attacker logs in and sees addresses, orders and receipts; if the owner promotes that email, the attacker is staff.
- Fix: the web calls `POST /api/v1/signups/prepare` before every sign-up; `discard_unconfirmed_signup` (migration 23) deletes a never-confirmed, never-used login for that address, so the sign-up that follows creates a fresh account with the new password. Same 204 answer for any address; a sign-up from the last 60 s is left alone. (Limits since X5: 30 per 10 minutes per IP, 5 per hour per email.) `set_staff_role` now refuses an account whose email is not confirmed (`EMAIL_NOT_CONFIRMED`, 409). With A1, the person must also log in with their own password after confirming, so a wrong password shows at once.
- Residual (found by the cross-check, X1): anyone could call the prepare step with the victim's address after the 60 s grace, discard the victim's pending sign-up and re-register it with their own password. Closed by X1: the sign-up form no longer takes a password at all; it is chosen from the confirmation link, by whoever owns the inbox.
- Tests: pgTAP `13_security` (discard, 60 s grace, confirmed account untouched, promotion refused); `security.integration` A2.

### Medium

**R1. No rate limits.** _Fixed._ Only the job route had one. 30 receipt upload links in a row were all granted. Scenario: a script fills the private bucket with 5 MB files, floods the staff queue and staff alert emails with receipts, or hammers checkout and search. Fix: `apps/api/src/middleware/rateLimit.ts` on `check_rate_limit`, per user or per IP (IPv6 by /64), 429 `rate_limited` with `Retry-After`:

| Route                                         | Limit                                   |
| --------------------------------------------- | --------------------------------------- |
| `POST /checkout`                              | 20 / hour / user                        |
| `POST /checkout/preview`                      | 60 / min / user                         |
| `POST /orders/:id/receipt-uploads`            | 10 / hour / user                        |
| `POST /orders/:id/payments`                   | 20 / hour / user, 120 / hour / IP (X4)  |
| `POST /me/delete`                             | 5 / 15 min / user                       |
| `PATCH /me`, address writes, cancel, received | 30 / min / user                         |
| cart writes                                   | 120 / min / user                        |
| staff picture upload links                    | 60 / hour / user                        |
| `GET /products`                               | 120 / min / IP                          |
| `GET /search/suggest`, `POST /cart/guest`     | 60 / min / IP                           |
| `POST /signups/prepare`                       | 30 / 10 min / IP, 5 / hour / email (X5) |

Tests: `security.test` (middleware, keys, IPv6), `security.integration` R1.

**R2. Password guessing through account deletion.** _Fixed._ `POST /me/delete` checked the password with no limit (8 wrong guesses, 8 answers). A stolen session could find the password and take the account over for good. Now 5 attempts per 15 minutes per account. Since X2 the password is compared in the database, not by a sign-in through Auth. Test: `security.integration` R2.

**M1. The same refund could be recorded twice.** _Fixed._ Evidence: the same half refund sent twice at once → two refund rows, `refunded = paid`, order moved to `refunded` and its stock released. Refunds cannot be deleted, so there was no way back. Fix: migration 24, `record_refund` takes an idempotency key (unique per order); `POST /admin/orders/:id/refunds` requires an `Idempotency-Key` header; the admin form sends one key per refund. Tests: pgTAP `13_security` M1, `security.integration` M1 (two parallel calls, one row, order still `processing`).

**U1. Uploads that never became a payment were kept forever.** _Fixed._ Architecture §8 step 5 had been deferred. Abandoned receipts (personal data) and unattached staff originals in the public `media` bucket piled up. Fix: migration 25 `files_to_delete`, `POST /api/v1/jobs/cleanup-files` (cron secret), pg_cron ping daily at 03:00 PH; unreferenced files older than a day are removed. Tests: pgTAP `13_security` U1, `security.integration` U1.

**U2. Image decoding as a denial of service.** _Fixed (bounded)._ Each payment submit decodes an image of up to 40 MP and could be repeated on the same upload. Now bounded by the 20 per hour limit, and at most 5 receipts can wait on one order (`TOO_MANY_PENDING`, 409, trigger in migration 23). The cross-check showed this is bounded per account, not per process; see X4 for the rest. Tests: pgTAP and `security.integration` U2.

**H1. No security headers.** _Fixed, to be confirmed on Vercel._ No CSP, HSTS, frame-ancestors, nosniff or referrer policy; session tokens are in localStorage, so a CSP is the backstop against script injection. Fix: API responses carry nosniff, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, no-referrer and `private, no-store` by default (`middleware/securityHeaders.ts`); `vercel.json` sets HSTS, nosniff, frame protection, Referrer-Policy, Permissions-Policy and COOP; the build writes a CSP `<meta>` into `index.html` with the exact Supabase origin (`script-src 'self'`). Tests: `security.test` (headers), `npm run check:bundle` in CI.

**A1. Login CSRF through email links.** _Fixed (owner's choice: confirm, then log in)._ The site adopted any session found in the URL. A crafted link signed a visitor into the attacker's account, which then collected the visitor's address and receipts. Fix: `detectSessionInUrl: false`; the link's tokens are read once and wiped from the address bar; a confirmation link ends on the login page; a reset link's session is used once, in memory, to set the password, then every session of the account is signed out (since X1) and the person logs in. Works on any device. Checked in the browser: after the link, no session in storage. Tests: `authLink.test.ts`.

**P1. Personal details survived account deletion in the audit log.** _Fixed._ Profile audit rows kept name, email and mobile for good. The trigger now logs that those fields were set or changed, not their values; role, blocked and consent are logged as before. Tests: pgTAP P1, `security.integration` P1.

**P2. Receipt images kept forever.** _Fixed (owner's choice: one rule for everyone)._ A receipt file is deleted `receipt_retention_days` (default 180, owner setting, 30 to 3650) after its order is delivered, cancelled or refunded and has stopped changing. Deleting an account does not delete sooner, so evidence of a fake receipt cannot be wiped that way. The payment row and the file fingerprints stay; the receipt links answer 410 `receipt_deleted`. **The privacy policy page must state this period.** Tests: pgTAP and `security.integration` U1 / P2.

**B1. Unpaid orders hold stock at no cost.** _Accepted by the owner for launch._ An order holds its stock for the whole payment window, and one checkout can hold 99 units of each version where a product has no per-customer limit. This follows from holding stock at order placement (spec A7). Mitigations in place: per-customer limits, the payment deadline setting, blocking an account, and now 20 checkouts per hour. To do: set a per-customer limit on every limited item; phase 2: block checkout after repeated unpaid cancellations (`customer_flags`).

### Low

- **D1. Browser roles held privileges they never use.** _Fixed._ `anon` had `SELECT` on orders, payments, profiles and 14 more; both roles had `TRIGGER` and `REFERENCES`. Revoked in migration 23; `anon` now reads the catalog tables only. Tests: pgTAP D1, `01_rls`.
- **D2. pg_net is granted to browser roles.** _Not changed._ The grant belongs to the platform's admin role, so a migration cannot revoke it. The `net` schema is not exposed by the API (checked). Checklist: keep "Exposed schemas" at `public` only.
- **D3. Rate limiter scanned its table on every call.** _Fixed._ Index plus hourly cron cleanup.
- **E1. Broken JSON returned 500.** _Fixed._ 400 `invalid_json`, 413 `body_too_large`.
- **C1. Cache headers depended on router order.** _Fixed._ A 404 was `public, s-maxage=30`. Default is now `private, no-store`; only catalog, site, PSGC and courier routes opt in.
- **W1. Link checks.** _Fixed._ Markdown no longer accepts `/\host`; `banners.link_url` has a CHECK constraint.
- **S1. Weak job secret, stray delete.** _Fixed._ The API refuses to start in production with a `CRON_SECRET` under 32 characters; a refused submit never deletes a file a payment points at.
- **A3. A signed-out token works until it expires (up to 1 hour).** _Accepted._ The API verifies tokens locally; blocked, demoted and deleted accounts are refused at once because the profile is read on every request. Keep `jwt_expiry` at 3600 or lower.
- **A4. Sign-up reveals that an email is registered** (`user_already_exists`). _Open, for phase 14 (settings, not code):_ CAPTCHA on sign-up and the Auth rate limits.

### Info

- Exact units sold per product (`catalog_products.units_sold`) and staff ids (`updated_by`, `reviewed_by`) are readable through REST; order numbers are sequential. Business information only.
- CI actions are pinned by tag, not commit. The workflow has `contents: read` and no secrets.
- The API container runs as root. Try `USER node` in phase 14 once the port Vercel expects is known.
- Google Fonts is a third-party request; self-host the font if the privacy policy should not mention it.
- `npm audit` reports 10 low / moderate issues in ESLint tooling (dev only, not shipped).
- PDF receipts are checked for scripts on a best-effort basis; they open in the browser's sandboxed viewer from the Supabase origin.

## Independent cross-check (X-series)

The `security-auditor` subagent (Claude Opus 5.5) audited the committed code after the fixes above, without seeing this document until its own pass was done. Each finding was then checked against the code here.

**X1. The A2 fix could be turned against the victim.** _Medium. Fixed (owner's choice: password chosen from the email link)._

- Evidence: `/signups/prepare` is public and takes any email; `discard_unconfirmed_signup` discards any pending account older than 60 s.
- Scenario: the victim signs up; 61 s later the attacker calls prepare with the victim's address (the victim's link dies) and signs up the same address with their own password. Supabase mails the victim a second, working link. The victim opens it, and the account is confirmed with the attacker's password. The same call cancels anyone's pending sign-up.
- Fix: the sign-up form asks for name, mobile, email and consent only; the web sends a random password nobody keeps. The confirmation link opens "Choose your password" (`AuthCallbackPage`): the link's one-time session, in a throwaway client, sets the password, then every session of the account is signed out, and the person logs in. A password typed by someone who does not own the inbox never counts. Prepare stays as housekeeping (it drops a stale sign-up's name and mobile); the web signs up even if it fails or is limited, so the per-email limit (X5) cannot block a stranger.
- Residual: if the inbox owner opens the link and leaves before choosing a password, the account is confirmed with the password of whoever signed up last. That needs an attacker to sign up the same address within 60 s of the victim; the person then uses "Forgot password", which signs every session out.
- Tests: `authLink.test.ts` (the random password meets the rules); checked in the browser (sign up, link, choose password, log in; no session stored by the link).

**X2. CAPTCHA on sign-in would have broken account deletion.** _Medium. Fixed._ `POST /me/delete` confirmed the password with a server-side `signInWithPassword`, which has no CAPTCHA token once CAPTCHA is on (every deletion would fail as "wrong password"), and all checks came from the API's own address and shared Auth's per-address limit. Fix: `verify_user_password` (migration 26, service role only) compares the password with the stored bcrypt hash; the 5 per 15 minutes limit stays. Tests: pgTAP `13_security` X2; `account.integration` (right and wrong password against real Auth hashes).

**X3. No two-factor login, and silent bank account changes.** _Medium. Alert fixed; two-factor login open for phase 14 (owner's OK)._ `requireRole` does not check the session's assurance level and TOTP is off. With a phished owner password, someone could change the account numbers every customer pays into, and nobody would notice. Fixed now: any added or changed payment account (not the sort order) emails every owner and the staff alert address with the bank, account name, old and new last 4 digits, who and when (trigger `bank_accounts_alert`, template `bank_account_changed`). Phase 14: Supabase Auth TOTP for owner and staff, `aal2` required by `requireRole`, and a recovery path for a lost phone. Tests: pgTAP X3, `templates.test`.

**X4. Receipt decoding could still stall the API.** _Low. Fixed._ Decoding is pure JavaScript on the main thread. Measured here: 0.9 s for 12 MP, 2 s and about 700 MB for 24 MP; 40 MP exceeded jpeg-js's own memory cap. A few accounts submitting large images at once could block every other request. Fix: images over 24 MP are refused before decoding (a phone photo under the 5 MB limit is well below that); receipt checks run 2 at a time per API instance with 6 waiting, then 503 `busy` with `Retry-After` (`lib/gate.ts`); payment submits are also limited to 120 per hour per IP. Residual: one decode still blocks the instance for up to about 2 s; a worker thread would remove that. Tests: `security.test` (queue).

**X5. Sign-up limit and proxy hops.** _Low. Fixed in code; hop count on the checklist._ 10 sign-ups per hour per IP is too few where many mobile users share one address (carrier NAT). Now 30 per 10 minutes per IP plus 5 per hour per email (stored as a hash). The API is deployed as a Vercel container (`vercel.json` `"runtime": "container"`), so `TRUST_PROXY=1` must be measured there, not assumed. Tests: `security.integration` X5.

**X6. A blocked customer can delete the account and sign up again.** _Low. Accepted for launch._ `delete_account` does not check `is_blocked`. Refusing deletion while blocked conflicts with the Data Privacy Act right to erasure; the better answer is a salted hash of blocked emails checked at sign-up or checkout, which is phase 2 with `customer_flags`. Staff can block the new account again.

**X7. Each rejected receipt renews the payment deadline.** _Low. Accepted with B1._ `review_payment` gives a full new deadline on rejection (spec A3), so one fake receipt a day keeps stock and POB slots held until staff cancel. Staff see the rejections on the order; phase 2: cap renewals per order or give back only the time that was left.

**X8. Staff could record a refund on, or reinstate, their own order.** _Low. Fixed._ `review_payment` refused self-review but `record_refund` and `reinstate_order` did not. Now both fail `SELF_REVIEW` (triggers in migration 26). Tests: pgTAP X8.

**X9. A crafted link could show any text on the shop's own domain.** _Low. Fixed._ The callback page displayed `error_description` from the URL (escaped, so no script, but good for phishing: "pay a verification fee to GCash …"). Now only fixed messages, chosen by `error_code`. Tests: `authLink.test.ts`.

**X10. Supabase Auth's own audit table keeps emails after deletion.** _Low. Phase 14 setting._ `auth.audit_log_entries` records the email on sign-up, login, recovery and deletion, and nothing purges it. Checklist: turn off writing Auth audit logs to the database, or purge entries older than 30 days; name it in the privacy policy.

**X11. Staff notes in the audit log.** _Low. Fixed._ `order_notes` rows were audited with their full text, which staff may fill with a customer's name or number, and the log is append-only. The log now keeps `[note, N characters]`; the note stays in `order_notes` (staff only). Reject and refund reasons are still logged: customers see them, so they are written for the customer. Tests: pgTAP X11.

**X12. Sold-out errors gave the exact stock left.** _Info. Fixed._ `SOLD_OUT` details carried `available`, so a checkout with quantity 99 revealed the count the catalog never shows. The API now drops it. Tests: `security.test` X12.

**X13. No data export and no written access-request process.** _Info. Phase 14 (privacy policy)._ "Download my data" is phase 2 (spec); until then the privacy policy needs a contact and a response time for access requests.

**Where the cross-check disagreed, and what changed here:** A2 was incomplete (X1, now closed); U2 is bounded per account only (X4, now per instance too); no two-factor login is Medium for the owner, not Info (X3); applying "CAPTCHA on sign-in" would have broken deletion (X2, fixed); `TRUST_PROXY=1` was reasoned for Vercel Functions while the API runs as a container (X5, checklist); two wording slips in "What holds" (corrected above).

## Launch checklist (phase 14)

**Supabase Auth**

- [ ] Site URL = the production domain; redirect allow-list = `https://<domain>/auth/callback` and `https://<domain>/reset-password` only.
- [ ] Email confirmation on; secure password change on; double confirm email changes on; anonymous sign-ins off.
- [ ] Password: minimum 8, letters and digits; turn on leaked-password protection (needs the Pro plan: confirm the plan).
- [ ] Custom SMTP (Resend or Brevo) with a verified sender domain (SPF, DKIM).
- [ ] Rate limits: emails sent per hour sized for launch day; minimum interval between emails to one address 60 s (`max_frequency`, now `1s` locally); sign-in / sign-up 30 per 5 min per IP.
- [ ] CAPTCHA on sign-up, sign-in and password reset (Turnstile or hCaptcha), and pass the token from the web forms. Account deletion no longer signs in, so it is not affected (X2).
- [ ] Two-factor login (TOTP) for owner and staff, `aal2` required on `/admin` routes, and a recovery path (X3).
- [ ] Sessions: a time limit or inactivity timeout for admin sessions (`[auth.sessions]`, a paid-plan feature); refresh tokens otherwise never expire.
- [ ] Auth audit log: turn off writing it to the database, or purge `auth.audit_log_entries` older than 30 days (X10).
- [ ] Confirmation email template: say that the link is where the password is chosen (X1).
- [ ] JWT expiry 3600 s or lower.

**Supabase project**

- [ ] API settings: exposed schemas `public` only (remove `graphql_public`); pg_graphql not enabled.
- [ ] Run the migrations only. **Never run `seed.sql`** in production (it creates logins with a known password).
- [ ] First owner by hand: `docs/owner-bootstrap.md`.
- [ ] Vault: `api_url` = `https://<domain>` (https only) and `cron_secret` = the same value as `CRON_SECRET`.
- [ ] Database: SSL enforced; network restrictions if the plan allows; daily backups (Pro).
- [ ] After deploy, re-run the grant queries from this review and `npm run test:db` against a staging copy.

**Vercel environment (API service)**

- [ ] `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (server only, never `VITE_`).
- [ ] `CRON_SECRET`: 32 or more random characters (`openssl rand -base64 48`). The API will not start in production without it or with a shorter one.
- [ ] `EMAIL_PROVIDER` = `resend` or `brevo` with its key. Not `log`: it prints bank details and names into the logs. The API will not start in production with `log`, `mailpit` or a missing key.
- [ ] `EMAIL_MAX_PER_SECOND`: at or under the provider's API limit (Resend: Settings → Usage). Default 4; a refused send uses up one of the email's 5 attempts.
- [ ] `EMAIL_FROM`, `PUBLIC_SITE_URL` = `https://<domain>`, `NODE_ENV=production` (the image sets it). The API will not start in production without `EMAIL_FROM` or with a `PUBLIC_SITE_URL` that is not `https://`. Preview deployments run the same image, so set these for Preview too (a test sender and the preview address).
- [ ] `TRUST_PROXY`: measure the number of proxy hops in front of the container runtime (log `req.ips` once), set it to that, then confirm two different networks never share a 429 and a forged `X-Forwarded-For` does not change the key (X5).

**Vercel environment (web service)**

- [ ] `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` only. The CSP is built from `VITE_SUPABASE_URL`; rebuild if it changes.

**Domains, CORS, headers**

- [ ] One origin for the site and `/api` (no CORS headers are sent, and none should be added).
- [ ] After the first deploy: `curl -I https://<domain>/` shows HSTS, nosniff, `X-Frame-Options: DENY`, Referrer-Policy; `curl -I https://<domain>/api/v1/me` shows `private, no-store`; the browser console shows no CSP error on home, checkout, receipt upload and the admin receipt viewer (image and PDF).
- [ ] Submit the domain to the HSTS preload list only once every subdomain is on https.
- [ ] Privacy policy page: receipt files are deleted 180 days after an order is finished; order and payment records, reference numbers, receipt fingerprints and order timelines are kept after an account is deleted; how to ask for a copy of your data and how fast the shop answers (X13).
