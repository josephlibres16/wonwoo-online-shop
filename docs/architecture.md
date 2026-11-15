# Architecture — Wonwoo Online Shop (phase 0)

Nov 14, 2026. This is the design that phases 1–14 build against. It covers the folder structure, how the pieces talk to each other, the database tables, the access rules (RLS), the stock and payment transactions, and the API routes.

It follows `feature-spec.md`. Where the spec was contradictory or silent, it uses the defaults listed in `spec-review.md` (referenced here as A1, B3, D2 and so on).

## 1. The five rules everything else follows

1. **Reads run as the caller; writes run through the API.** The browser never writes to the database directly. Every table has RLS enabled with _read-only_ policies. No `insert`, `update` or `delete` policy exists for any browser role, so a stolen or tampered session can at worst read what that user was already allowed to read.
2. **Anything that touches stock, POB slots or money is one Postgres function**, run in one transaction with row locks. The API calls the function; it never does "read stock, then write stock" as two steps.
3. **Columns that customers must not see live in their own staff-only tables.** RLS hides rows, not columns, so stock counts, fraud-check results, receipt fingerprints and internal notes are split out (`variant_stock`, `payment_checks`, `receipts`, `order_notes`).
4. **Money is integer centavos** in every table, API payload and piece of frontend state. Prices and fees are always read from the database inside the transaction, never taken from the request.
5. **Every state change writes its own history** in the same transaction: an `order_events` row for the customer timeline, an `audit_log` row for staff actions, an `email_outbox` row for any email. If the transaction rolls back, none of them exist.

## 2. System overview

```
Browser (React + Vite, on Vercel CDN)
  │
  ├── Supabase Auth  (sign-up, login, reset — direct from the browser, supabase-js)
  │
  ├── /api/v1/*  ──►  Express API (Docker container, Vercel container runtime)
  │                     ├── user client   (caller's JWT → RLS applies)   → all reads
  │                     └── service client (service-role key)            → write functions, storage signing
  │
  └── Supabase Storage  (direct upload/download using one-time signed links issued by the API)

Supabase Postgres
  ├── tables + RLS
  ├── transaction functions (place_order, review_payment, …) — executable by service role only
  └── pg_cron: expire unpaid orders, queue reminders, ping the API to send queued emails
```

- **Auth:** the browser talks to Supabase Auth directly and sends the session JWT to the API as a bearer token. The API verifies the JWT, then loads the caller's `profiles` row for role and blocked status on every request (not from the token, so a demoted staff member loses access at once).
- **Same origin:** one Vercel project serves the frontend and routes `/api/*` to the container (Vercel Services). No CORS, and cookies are not used for API auth, so no CSRF surface.
- **Hosting caveat (D1):** the container runtime is in beta. The Express app must not depend on anything container-specific (no local disk, no in-memory state between requests), so it can be redeployed as an ordinary Vercel Function without code changes.
- **Request size (D2):** Vercel rejects request bodies over 4.5 MB. No file ever passes through the API; see §8.

## 3. Folder structure

npm workspaces, TypeScript everywhere.

```
wonwoo-online-shop/
├── apps/
│   ├── web/                        React + Vite + Tailwind
│   │   └── src/
│   │       ├── app/                router, providers, layouts (shop, account, admin)
│   │       ├── pages/              one file per route
│   │       ├── features/           catalog, cart, checkout, orders, account, admin/{payments,orders,products,batches,settings}
│   │       ├── components/ui/      design system: Button, Badge, ProductCard, Field, Toast, Skeleton…
│   │       └── lib/                api client, supabase client (auth only), money formatting
│   └── api/                        Express
│       ├── Dockerfile
│       └── src/
│           ├── app.ts              express app (no listen) — also the fallback Vercel Function entry
│           ├── server.ts           listens on $PORT, 0.0.0.0
│           ├── config/             env parsing (zod); fails fast on missing vars
│           ├── middleware/         auth, requireRole, rateLimit, validate, errorHandler
│           ├── modules/            catalog, cart, checkout, orders, payments, account,
│           │                       admin/{payments,orders,products,batches,content,settings,staff}, jobs
│           ├── db/                 userClient(req), serviceClient, generated types
│           └── lib/                storage signing, file checks, image hash, email, PSGC lookup
├── packages/
│   └── shared/                     zod schemas for every request/response, status enums, money helpers
├── supabase/
│   ├── config.toml
│   ├── migrations/                 SQL only — tables, RLS, functions, cron
│   ├── seed.sql
│   └── tests/                      pgTAP: RLS per role, transaction invariants
├── docs/
├── .github/workflows/
├── docker-compose.yml              runs apps/api; Supabase CLI runs the local stack beside it
├── vercel.json                     services: web + api, rewrite /api/* → api
└── CLAUDE.md
```

**Shared code and the Docker build.** The API is bundled with **tsup** (`apps/api/tsup.config.ts`, `noExternal: [/.*/]`) into one self-contained `dist/server.cjs` with `packages/shared` and all dependencies compiled in. `apps/api/Dockerfile` is multi-stage and builds that bundle itself: stage 1 runs `npm ci` for the API and shared workspaces only and then tsup, stage 2 keeps only `dist/`. Its build context is the **repo root** (it needs `packages/shared`): `vercel.json` sets the `api` service's `root` to `./` with `entrypoint: apps/api/Dockerfile`, and `docker-compose.yml` sets `context: .`. The root `.dockerignore` keeps the context to the API's inputs. (Phase 1 copied a `dist/` built outside the image; the final pre-launch check replaced that because Vercel's docs do not say a service's `buildCommand` runs before the image build, and `dist/` is gitignored.)

`packages/shared` is consumed as TypeScript source (no build step); Vite, tsx and tsup compile it. Port: the image sets `PORT=80` (Vercel's container default); docker-compose overrides it to 3001.

## 4. Database schema

Conventions: `uuid` primary keys (`gen_random_uuid()`), `timestamptz` everywhere (cut-offs are shown in Asia/Manila), `*_centavos integer check (>= 0)`, `created_at` / `updated_at` on every table. Tables that staff edit carry `updated_by uuid` (used by the audit trigger, §7) and are soft-deleted (`is_active` / `archived_at`), never hard-deleted.

### Enums

| Enum             | Values                                                                                                                    |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `user_role`      | customer, staff, owner                                                                                                    |
| `product_type`   | onhand, preorder                                                                                                          |
| `product_status` | draft, published, hidden                                                                                                  |
| `availability`   | in_stock, low_stock, sold_out                                                                                             |
| `batch_status`   | open, closed, ordered, arrived                                                                                            |
| `order_status`   | awaiting_payment, under_review, receipt_rejected, processing, arrived_ph, packed, shipped, delivered, cancelled, refunded |
| `payment_status` | pending, approved, rejected                                                                                               |
| `hold_status`    | held, committed, released                                                                                                 |

### Identity

| Table       | Columns                                                                                                                                                             | Notes                                                                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `profiles`  | `id` (= `auth.users.id`), `email`, `full_name`, `mobile`, `role` default customer, `is_blocked`, `consent_at`, `deleted_at`                                         | Row created by a trigger on `auth.users` insert, always as `customer`. `email` kept in sync by trigger. Role changes only through the owner-only API. |
| `addresses` | `user_id`, `recipient_name`, `mobile`, `region_code/name`, `province_code/name`, `city_code/name`, `barangay_code/name`, `street_line`, `postal_code`, `is_default` | PSGC codes plus the names, so an address still reads correctly if the dataset changes. One default per user (partial unique index).                   |

### Catalog

| Table              | Columns                                                                                                                                                                                                                                                         | Notes                                                                                                                                                                                                               |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `artists`          | `name`, `slug`, `image_path`, `sort`, `is_active`                                                                                                                                                                                                               |                                                                                                                                                                                                                     |
| `categories`       | `name`, `slug`, `sort`, `is_active`                                                                                                                                                                                                                             | Drives the category bar.                                                                                                                                                                                            |
| `preorder_batches` | `name`, `cutoff_at`, `eta_text`, `status`, `arrived_at`                                                                                                                                                                                                         | One cut-off and one ETA per batch. Orders are split per batch.                                                                                                                                                      |
| `products`         | `artist_id`, `category_id`, `name`, `slug`, `description`, `inclusions`, `shipping_notes`, `type`, `batch_id`, `per_customer_limit`, `status`, `publish_at`, `opens_at`, `tags text[]`, `is_limited`, `counts_toward_charts`, `release_date`, `search tsvector` | `check (type = 'onhand' or batch_id is not null)`. Visible when `status = 'published'` and `publish_at` has passed. Orderable when `opens_at` has passed and (for pre-orders) the batch is open and before cut-off. |
| `product_images`   | `product_id`, `path`, `alt`, `sort`                                                                                                                                                                                                                             | Path prefix in the `media` bucket; each image is stored at 3 widths as WebP.                                                                                                                                        |
| `product_variants` | `product_id`, `name`, `sku` unique, `price_centavos`, `sort`, `is_active`, `availability`                                                                                                                                                                       | The public face of a version. `availability` is maintained by trigger from `variant_stock`.                                                                                                                         |
| `variant_stock`    | `variant_id` PK, `stock_total` (null = no cap), `stock_reserved` default 0, `low_stock_threshold`                                                                                                                                                               | **Staff-only.** `check (stock_reserved >= 0)` and `check (stock_total is null or stock_reserved <= stock_total)` — the database itself refuses an oversell. This is the row `place_order` locks.                    |
| `pob_offers`       | `product_id` unique, `description`, `total_slots`, `claimed_slots`, `is_active`                                                                                                                                                                                 | `check (claimed_slots between 0 and total_slots)`. Public, so the "62 of 100 claimed" bar can be shown.                                                                                                             |

### Cart and orders

| Table          | Columns                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Notes                                                                                                                                                                                                |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cart_items`   | PK (`user_id`, `variant_id`), `qty check (between 1 and 99)`                                                                                                                                                                                                                                                                                                                                                                                               | Guest cart lives in the browser and is merged at login. Nothing is reserved here.                                                                                                                    |
| `checkouts`    | `user_id`, `idempotency_key`, unique (`user_id`, `idempotency_key`)                                                                                                                                                                                                                                                                                                                                                                                        | Groups the orders created by one checkout and makes a double-click or retry return the same orders.                                                                                                  |
| `orders`       | `order_number` (`WW-` + sequence), `user_id`, `checkout_id`, `kind` (`product_type`), `batch_id`, `status`, `subtotal_centavos`, `shipping_fee_centavos`, `packaging_fee_centavos`, `total_centavos`, `paid_centavos`, `refunded_centavos`, `payment_due_at`, `shipping_address jsonb` (snapshot), `courier_id`, `courier_name`, `tracking_number`, `customer_note`, `cancel_reason`, `placed_at`, `paid_at`, `shipped_at`, `delivered_at`, `cancelled_at` | `check (total = subtotal + shipping + packaging)`. `paid_centavos` is the sum of approved payments, updated only by `review_payment`. `payment_due_at` is null while a receipt is under review (A4). |
| `order_items`  | `order_id`, `variant_id`, `product_id`, `product_name`, `variant_name`, `sku`, `unit_price_centavos`, `qty`, `pob_qty`                                                                                                                                                                                                                                                                                                                                     | Name, SKU and price are snapshots taken at checkout. `pob_qty` = how many units of this line got a POB slot.                                                                                         |
| `stock_holds`  | `order_item_id` unique, `variant_id`, `qty`, `status`, `released_at`                                                                                                                                                                                                                                                                                                                                                                                       | **Staff-only.** held → committed (order fully paid) → or released (order cancelled). The unique key makes a release impossible to apply twice.                                                       |
| `pob_claims`   | `order_item_id` unique, `pob_offer_id`, `qty`, `status` (held / released), `released_at`                                                                                                                                                                                                                                                                                                                                                                   | **Staff-only.**                                                                                                                                                                                      |
| `order_events` | `order_id`, `from_status`, `to_status`, `actor_id` (null = system), `note`                                                                                                                                                                                                                                                                                                                                                                                 | The customer-visible timeline. Append-only.                                                                                                                                                          |
| `order_notes`  | `order_id`, `author_id`, `body`                                                                                                                                                                                                                                                                                                                                                                                                                            | **Staff-only** internal notes.                                                                                                                                                                       |

### Payments

| Table            | Columns                                                                                                                                                                                                                                                                                                         | Notes                                                                                                                       |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `payments`       | `order_id`, `user_id`, `bank_account_id`, `bank_name` (snapshot), `declared_amount_centavos`, `reference_number`, `reference_norm` (generated: digits and letters only, upper-cased; indexed), `transferred_on`, `status`, `approved_amount_centavos`, `reject_reason`, `reviewed_by`, `reviewed_at`, `is_late` | One row per transfer. Many per order. `reject_reason` is shown to the customer.                                             |
| `payment_checks` | `payment_id` PK, `amount_diff_centavos`, `reference_reused_payment_id`, `duplicate_receipt_id`, `is_late`, `is_flagged`                                                                                                                                                                                         | **Staff-only.** The auto-check results. Kept apart so customers can't see which fraud check they tripped.                   |
| `receipts`       | `payment_id` unique, `storage_path`, `mime_type`, `size_bytes`, `sha256` (indexed), `phash` (images only; indexed)                                                                                                                                                                                              | **Staff-only table.** Customers get their own receipt through an API route that checks ownership and returns a signed link. |
| `refunds`        | `order_id`, `amount_centavos`, `method`, `reference_number`, `reason`, `created_by`                                                                                                                                                                                                                             | A record of money sent back by hand. Changes the order status only when it refunds the whole order (A2).                    |

### Settings, content, operations

| Table           | Columns                                                                                                                              | Notes                                                                                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bank_accounts` | `kind` (bank / ewallet), `bank_name`, `account_name`, `account_number`, `instructions`, `is_active`, `sort`                          | Shown to logged-in customers only. Owner-only edits.                                                                                                        |
| `couriers`      | `name`, `fee_centavos`, `is_active`, `sort`                                                                                          | Flat fee per courier in the MVP (B3).                                                                                                                       |
| `settings`      | `key` PK, `value jsonb`, `is_public`                                                                                                 | Keys: `payment_deadline_hours`, `reminder_hours_before`, `packaging_fee_centavos`, `announcement`, `store_closed`, `late_upload_days`, `staff_alert_email`. |
| `banners`       | `image_path`, `link_url`, `sort`, `is_active`                                                                                        |                                                                                                                                                             |
| `pages`         | `slug` PK, `title`, `body_md`                                                                                                        | How to pay, Shipping, FAQs, Terms, Privacy, Contact.                                                                                                        |
| `audit_log`     | `id bigint identity`, `actor_id`, `actor_role`, `action`, `entity`, `entity_id`, `before jsonb`, `after jsonb`, `created_at`         | Append-only: a trigger raises on any `update` or `delete`.                                                                                                  |
| `email_outbox`  | `to_email`, `template`, `payload jsonb`, `dedupe_key` unique, `status` (queued / sent / failed), `attempts`, `send_after`, `sent_at` | Service-only. Written in the same transaction as the event that causes the email.                                                                           |
| `rate_limits`   | PK (`key`, `window_start`), `count`                                                                                                  | Service-only. Fixed-window counter used by the API's rate limiter, since a serverless API has no shared memory.                                             |

### Not built in the MVP (named now so nothing collides later)

`wishlist_items`, `restock_alerts`, `vouchers`, `reviews`, `group_orders`, `group_order_slots`, `problem_reports`, `feedback_photos`, `newsletter_subscribers`, `artist_members`, `batch_costs`, `customer_flags`.

## 5. Order and payment state machine

| From                               | To               | Who                                       | How                                                                                                       |
| ---------------------------------- | ---------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| —                                  | awaiting_payment | customer                                  | `place_order` — holds stock and POB, sets `payment_due_at`                                                |
| awaiting_payment, receipt_rejected | under_review     | customer                                  | `submit_payment` — clears `payment_due_at`                                                                |
| under_review                       | processing       | staff                                     | `review_payment` approve, and approved total ≥ order total; holds become committed                        |
| under_review                       | awaiting_payment | staff                                     | approve, but a balance remains (A1); new `payment_due_at`                                                 |
| under_review                       | receipt_rejected | staff                                     | reject with a reason, and no other payment is pending; new `payment_due_at`                               |
| awaiting_payment, receipt_rejected | cancelled        | customer, staff, system                   | `cancel_order` — releases stock and POB. Customer and system only when `paid_centavos = 0` (A5)           |
| processing                         | arrived_ph       | staff                                     | pre-orders only; one order, or a whole batch with `mark_batch_arrived`                                    |
| processing (on-hand), arrived_ph   | packed           | staff                                     |                                                                                                           |
| packed                             | shipped          | staff                                     | courier and tracking number required                                                                      |
| shipped                            | delivered        | staff, or the customer ("Order received") |                                                                                                           |
| processing, arrived_ph, packed     | refunded         | staff                                     | `record_refund` covering the full paid amount; releases stock and POB                                     |
| cancelled (unpaid)                 | under_review     | staff                                     | `reinstate_order` after a late receipt (A6); only if stock can be held again (processing if already paid) |

Any transition not in this table is rejected by the database function, not just hidden in the UI. Extra payments can be submitted and approved in any paid state (for example a shipping fee collected later); they add to `paid_centavos` without changing the status.

## 6. The transaction functions

All live in the database, are owned by the migration role, have `search_path` pinned, and have `execute` revoked from `public`, `anon` and `authenticated` — only the API's service role can call them. Each takes the acting user's id as a parameter (the API supplies it from the verified token, never from the request body).

**Lock order, always the same, so two transactions can never deadlock:** per-customer advisory lock → `orders` row → `variant_stock` rows in id order → `pob_offers` rows in id order.

### `place_order(user_id, idempotency_key, address, courier_id, note)`

1. Take `pg_advisory_xact_lock` on the user. A customer's own parallel checkouts now run one after another, which is what makes the per-customer limit airtight.
2. If a `checkouts` row with this key exists, return its orders and stop.
3. Read the cart from `cart_items` joined to products, variants and batches. Prices come from here.
4. Reject if any line is unpublished, not yet open (`opens_at`), past cut-off, in a closed batch, or if the store is closed or the user is blocked.
5. For each product, check `per_customer_limit` against the customer's quantity across all of their non-cancelled orders plus this cart (A9).
6. `select … for update` the `variant_stock` rows, ordered by id. For each line, if `stock_total` is not null and `stock_reserved + qty > stock_total`, fail with a "sold out" error naming the line. Otherwise add `qty` to `stock_reserved`.
7. `select … for update` the `pob_offers` rows. Give each line as many slots as remain, up to its quantity; record it in `pob_qty`. Running out of POB does not fail the order — the response tells the customer how many units get one.
8. Split the lines: one order for on-hand items, one per pre-order batch. Insert `orders`, `order_items`, `stock_holds`, `pob_claims`, `order_events`. Each order gets the courier fee and packaging fee, and `payment_due_at = now() + payment_deadline_hours`.
9. Delete the cart rows. Queue the "order placed" email.

If anything fails, the whole checkout rolls back — a customer never ends up with half of a mixed cart.

### `submit_payment(user_id, order_id, declared_amount, reference, transferred_on, bank_account_id, receipt…)`

Locks the order. Allowed when the order belongs to the user and is awaiting payment, receipt rejected, in any paid state (top-up), or cancelled for non-payment within `late_upload_days`. Inserts `payments`, `receipts` and `payment_checks`:

- amount: declared amount minus balance due
- reference reused: another payment with the same `reference_norm`
- duplicate image: another receipt with the same `sha256`, or a `phash` within a small distance
- late: order already cancelled, or past `payment_due_at`

Moves the order to under review (not if it is cancelled or already paid), clears the deadline, and queues the customer email and the staff alert.

### `review_payment(staff_id, payment_id, decision, approved_amount, reason)`

Locks the order, then the payment. Refuses if the payment is not pending (two staff clicking at once: the second gets "already reviewed"), or if the staff member is the order's customer. On approve: adds `approved_amount` to `paid_centavos` and applies the state table in §5. On reject: stores the reason. Writes `order_events`, `audit_log`, and the customer email.

### The others

- `cancel_order(actor_id, order_id, reason)` — locks the order; sets every `stock_holds` and `pob_claims` row to released and subtracts them from `variant_stock` / `pob_offers`.
- `set_order_status(staff_id, order_id, to_status, note, courier, tracking)` — enforces §5.
- `mark_batch_arrived(staff_id, batch_id)` — moves every processing order in the batch, one event and one email each.
- `record_refund(staff_id, order_id, amount, method, reference, reason)`.
- `set_stock(staff_id, variant_id, stock_total)` — refuses a total below what is already reserved.
- `reinstate_order(staff_id, order_id, note)` — the §5 reinstate row (A6). For a cancelled, unrefunded order with a pending late payment or money already approved on it (staff may approve a late payment first, so it can be refunded if the order can't come back). Takes the customer lock, then the order, stock and POB in the usual order. Fails with `SOLD_OUT` if the stock can no longer be held, and with `LIMIT_EXCEEDED` if the customer has ordered more since. Re-claims POB slots where they remain (the line's `pob_qty` is reduced if not). New status: processing if fully paid, under_review if a receipt is pending, otherwise awaiting_payment with a fresh deadline. _Added in phase 2._
- `expire_unpaid_orders()` — pg_cron, every 5 minutes. Picks orders that are awaiting payment or receipt rejected, past `payment_due_at`, with `paid_centavos = 0` and no pending payment, using `for update skip locked`, and cancels each. Because it runs inside the database, stock is released even if the API is down.
- `queue_payment_reminders()` — pg_cron, every 15 minutes. One reminder per order and deadline (a fresh deadline after a rejection gets its own), guaranteed by `email_outbox.dedupe_key`.

**Phase 2 implementation notes.**

- Errors are raised with SQLSTATE `P0001`; the `HINT` carries a stable code (`SOLD_OUT`, `LIMIT_EXCEEDED`, `PAST_CUTOFF`, `INVALID_TRANSITION`, `ALREADY_REVIEWED`, `SELF_REVIEW`, `FORBIDDEN`, `NOT_FOUND`…) and `DETAIL` may carry JSON. The API maps the code to its error shape.
- The functions are `security definer` in `public` (so the API can call them with `.rpc()`). Helpers and trigger functions are in `private`. The per-customer lock is `pg_advisory_xact_lock(hashtextextended('customer:' || user_id, 0))`.
- The per-customer limit (A9) counts orders that are not cancelled **or refunded**, since a refunded order's stock is released.
- Every `cart_items` write takes the per-customer advisory lock (trigger), so a cart cannot change while `place_order` reads it. Each order's subtotal is summed from its inserted `order_items` snapshots. _Phase 6:_ the trigger alone could deadlock: a plain `UPDATE`/`DELETE` locks the cart row before its BEFORE trigger takes the advisory lock, while `place_order` holds the advisory lock and then deletes cart rows. Every cart write therefore goes through `cart_set_item` / `cart_remove_item` / `cart_merge`, which take the customer lock first (see §9 phase 6 notes).
- `expire_unpaid_orders` locks its batch of orders, then every stock row and every POB row the batch needs (each in id order), before cancelling any. Locking per order would interleave ids and can deadlock with `place_order`.
- `orders.cancelled_unpaid` marks a system cancellation for non-payment; only those orders take a late receipt (A6). Orders that the customer or staff cancelled get `ORDER_CANCELLED`.
- `record_refund` is allowed only on paid, cancelled or refunded orders. A part-paid open order must be cancelled first, or a later payment could push it to processing with less money actually kept.
- Constraints back the invariants: `refunded_centavos <= paid_centavos`, and a paid status requires `paid_centavos >= total_centavos`.
- The audit trigger credits `updated_by` (or `author_id` for `order_notes`). **The API must set `updated_by` on every staff write**, or the change is credited to the previous editor.
- `profiles.id` has no foreign key to `auth.users`: deleting the login (account deletion) must leave the anonymised profile that orders still reference.
- Blocked or deleted staff fail `private.is_staff()` at once.
- The pg_cron ping to `POST /api/v1/jobs/send-emails` was added in phase 11 (migration 22; see §9 "Internal").

### Invariants the tests in phase 12 must prove

1. For every variant: `stock_reserved` = sum of `qty` over its held and committed `stock_holds`.
2. For every POB offer: `claimed_slots` = sum of `qty` over its held `pob_claims`.
3. 50 parallel `place_order` calls for the last unit: exactly one succeeds.
4. The same customer checking out in parallel can never exceed `per_customer_limit`.
5. `orders.paid_centavos` = sum of `approved_amount_centavos` over the order's approved payments.
6. An order is in a paid state only if `paid_centavos >= total_centavos`.
7. Approve racing auto-cancel on the same order: exactly one wins, and stock is consistent afterwards.
8. Retrying `place_order` with the same idempotency key creates no second order and holds no extra stock.

## 7. Access rules (RLS)

RLS is enabled on every table. Helper functions `private.is_staff()` and `private.is_owner()` look up the caller's role; they sit in a schema the public API does not expose.

**No table has an insert, update or delete policy.** All writes go through the API's service role.

| Table                                                           | Not logged in             | Customer              | Staff    | Owner    |
| --------------------------------------------------------------- | ------------------------- | --------------------- | -------- | -------- |
| `artists`, `categories`, `preorder_batches`, `banners`, `pages` | read active               | read active           | read all | read all |
| `products`, `product_images`, `product_variants`                | read published            | read published        | read all | read all |
| `pob_offers`                                                    | read (published products) | same                  | read all | read all |
| `variant_stock`, `stock_holds`, `pob_claims`                    | —                         | —                     | read     | read     |
| `settings`                                                      | read `is_public` rows     | read `is_public` rows | read all | read all |
| `couriers`                                                      | read active               | read active           | read all | read all |
| `bank_accounts`                                                 | —                         | read active           | read all | read all |
| `profiles`                                                      | —                         | read own row          | read all | read all |
| `addresses`, `cart_items`, `checkouts`                          | —                         | read own              | —        | —        |
| `orders`, `order_items`, `order_events`, `payments`, `refunds`  | —                         | read own              | read all | read all |
| `payment_checks`, `receipts`, `order_notes`                     | —                         | —                     | read     | read     |
| `audit_log`                                                     | —                         | —                     | —        | read     |
| `email_outbox`, `rate_limits`                                   | —                         | —                     | —        | —        |

Other protections at the database level:

- **Role escalation:** with no update policy on `profiles`, a customer cannot change their own role. The API's profile route accepts name and mobile only. The first owner is set by hand in SQL.
- **Audit of admin edits:** a trigger on every staff-edited table writes `audit_log` (actor = the row's `updated_by`, before and after values). Money and stock functions write their own audit rows. A second trigger blocks hard deletes on those tables.
- **Privacy:** account deletion anonymises the profile and addresses and removes the login; orders and payments are kept without personal details.

**Phase 3 implementation notes.**

- Sign-up goes browser → Supabase Auth with `full_name`, `mobile` and `consent` as user metadata; `private.handle_new_user()` stores them (`consent_at` only for a literal `true`) and always creates a `customer`. Email verification is required, also locally (mails in Mailpit, http://127.0.0.1:54324). Passwords: 8+ characters, letters and digits.
- The API's `authenticate` middleware verifies the token with `auth.getClaims()` (local verification against the project's signing keys), refuses the anon key, then loads the caller's profile on **every request** with the caller's own client. A demoted, blocked or deleted account loses access on its next request. `requireRole('staff' | 'owner')` refuses blocked staff, matching `private.is_staff()`; `requireNotBlocked` is for checkout and uploads.
- `PATCH /me` is a plain update through the service client (not a stock or money change), limited by a strict zod schema to `full_name` and `mobile`; any other key is a 400. It sets `updated_by`, so the audit trigger credits the customer.
- Redirect URLs are allow-listed in Auth settings (`additional_redirect_urls` locally; the Auth dashboard in production). A link whose `redirect_to` is not on the list falls back to the site URL. **Phase 14:** add the production `/auth/callback` and `/reset-password` URLs.
- Sign-up metadata is validated again in the database (the form is not the only way in): a malformed mobile is dropped, the name is cut to 100 characters, and `consent_at` is set only for a literal `true`. **Consent is enforced at checkout:** a `before insert` trigger on `checkouts` refuses `CONSENT_REQUIRED` for a profile with no `consent_at`.
- Passwords: `secure_password_change = true`, and the reset page accepts only a session that came from a reset email (a flag set from the `type=recovery` URL or the `PASSWORD_RECOVERY` event). A normal signed-in session cannot set a new password there; changing a password while signed in belongs in account settings (phase 10) and needs a recent login. Log out ends the session on this device only (`scope: 'local'`).
- Auth being briefly unreachable returns **503 `auth_unavailable`** from the API (not 401), and the web app shows a retry screen instead of signing the person out. Only a real 401 ends the local session. Request-body validation errors are `400 validation_error` with `details`; a zod failure on our own data is a 500 and is never shown to the client.
- **Open item (phase 14, or earlier if you can test in a browser): switch Auth to the PKCE flow.** With the current implicit flow, a crafted link with an attacker's `#access_token` can sign a visitor into the attacker's account (login CSRF). PKCE changes how every email link works (`?code=` instead of `#access_token`), so it needs browser testing; keep the code verifier in localStorage even when "remember me" is off, or a link opened in a new tab fails.
- Not in phase 3: CAPTCHA on sign-up (phase 14, needs keys), the SMTP provider (phases 11 and 14), account settings / change email / delete account (phase 10), staff invites and role changes (phase 9). The first owner is created by hand: `docs/owner-bootstrap.md`.

## 8. Files

| Bucket     | Access                                                                                                           | Contents                                                    |
| ---------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `receipts` | Private. No storage policies at all, so only the service role can touch it. Bucket limits: 5 MB; JPEG, PNG, PDF. | `{order_id}/{random}.{ext}`                                 |
| `media`    | Public read. Writes by the service role only.                                                                    | Product images and banners, stored as WebP at 3 widths (D6) |

**Receipt upload, step by step (D2):**

1. Browser asks `POST /orders/:id/receipt-uploads`. The API checks the order is the caller's and can take a payment, applies the rate limit, and returns a one-time signed upload link for a path it chose.
2. Browser uploads the file straight to Supabase Storage.
3. Browser calls `POST /orders/:id/payments` with the upload id and the form fields.
4. The API downloads the stored file and checks the real file type from its first bytes (not the name or the browser's claim), its size, and that it is a readable image or PDF. Anything else is deleted and refused. It then computes the SHA-256 and, for images, the perceptual hash, and calls `submit_payment`.
5. A daily job deletes uploaded files that never became a payment.

**Viewing a receipt:** `GET /payments/:id/receipt-link` returns a signed link valid for 2 minutes — to staff for any payment, to a customer only for their own (A10). Each staff view is written to the audit log.

**Phase 7 implementation notes.**

- **Path:** `{order_id}/{user_id}/{upload_id}` (no extension), chosen by the API. Migration 17 makes `submit_payment` require exactly that shape for its own order and user (`INVALID_RECEIPT` otherwise), so an upload can never be attached to another customer's order or taken from another customer's folder, even if the API had a bug. The step-3 route rebuilds the path from the verified user, the order and the `upload_id`; the client never sends a path.
- **Signed links without their origin:** the API returns `signedPath` (`/storage/v1/...?token=`) and the browser prefixes its own `VITE_SUPABASE_URL`, because the API may reach Supabase on an internal host (Docker: `host.docker.internal`). The browser uploads with an XHR `PUT` for a progress bar. Upload links are not upsert, so a stored receipt cannot be overwritten.
- **Step 1** (`POST /orders/:id/receipt-uploads`, body `{ content_type, size_bytes }`) refuses early a type other than JPEG / PNG / PDF or a size over 5 MB (400), another customer's order (404), and an order that cannot take a payment now (409 `payment_not_needed`). `canPay` mirrors `submit_payment`: awaiting payment or receipt rejected; under review or paid with money still owed after pending payments; cancelled for non-payment within `late_upload_days` with nothing paid (A6). The database still decides at step 3.
- **Step 3 file checks** (`apps/api/src/lib/receiptFile.ts`): type from the magic bytes only; ≤ 5 MB; JPEG and PNG are fully decoded in pure JS (`jpeg-js`, `pngjs`, so the tsup bundle stays self-contained) after the header dimensions are checked (≤ 40 MP, ≥ 16 px a side); PDFs need `%PDF-` and `%%EOF` and are refused if they name `/JavaScript`, `/JS`, `/Launch`, `/EmbeddedFile(s)`, `/RichMedia` or `/XFA` (best-effort: names inside compressed object streams are not seen). The phash is a 64-bit dHash (9×8 grayscale, alpha over white) passed to Postgres as a signed decimal **string**, since a JSON number loses the low bits; `submit_payment` flags look-alikes within 8 bits. The mime type stored is the sniffed one, not the browser's.
- **Deleting the stored object:** on any file-check failure and on order refusals (`not_found`, `order_cancelled`, `late_window_passed`, `order_closed`, `account_blocked`). It is kept on field errors (`invalid_amount`, `reference_required`, `invalid_date`, `invalid_bank_account`), so the form can be fixed and the same upload resubmitted, and on `receipt_already_used` (a double submit; the object belongs to the payment the first submit created; the web treats it as success and reloads).
- **Error codes:** `RECEIPT_ALREADY_USED`, `ORDER_CANCELLED`, `ORDER_CLOSED`, `LATE_WINDOW_PASSED` → 409; `INVALID_AMOUNT`, `REFERENCE_REQUIRED`, `INVALID_DATE`, `INVALID_RECEIPT`, `INVALID_BANK_ACCOUNT` → 400; file refusals are 400 `invalid_file_type`, `unreadable_file`, `file_too_large`, `upload_not_found`.
- **Balance due** = total − approved payments (A1); pending payments are reported separately (`pendingCentavos`) and do not reduce it until staff approve them.
- `GET /payments/:id/receipt-link` is limited to the caller's own payments, staff included; staff open receipts through the audited admin route in phase 8. `receipts` is read with the service client only after the ownership check as the caller.
- **Done in phase 13** (see the phase 13 notes in §9): the receipt-upload rate limit and the daily cleanup of uploads that never became a payment. _Earlier note:_ the receipt-upload rate limit (10 per hour, phase 14 with the other limits); the daily cleanup of uploads that never became a payment (phase 11 jobs: objects in `receipts` with no `receipts` row, older than a day).
- **Tests:** pgTAP `08_receipts` (path rules, double submit, phash look-alikes); API tests in `apps/api/test` (`npm test -w @wonwoo/api`, Node's test runner via tsx): file checks as unit tests, and integration tests against the local stack (skipped when it is not running) covering ownership of every route, forged upload paths, the bucket's 5 MB limit, a renamed non-image refused and deleted, and a short payment followed by a second one.

## 9. API routes

Base path `/api/v1`. Every body and query is validated with the zod schema from `packages/shared`. Errors use one shape: `{ error: { code, message, details? } }`.

### Public

| Method and path                                     | Purpose                                                                                                     |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `GET /health`                                       | Uptime check                                                                                                |
| `GET /site`                                         | Announcement, categories, public settings, store-closed flag (one call for the layout)                      |
| `GET /home`                                         | Banners, closing-soon pre-orders, artists, best sellers                                                     |
| `GET /products`                                     | Catalog and search: `q`, `artist`, `category`, `type`, `min_price`, `max_price`, `in_stock`, `sort`, `page` |
| `GET /products/:slug`                               | Product, images, versions, batch, POB                                                                       |
| `GET /products/:slug/live`                          | Availability per version and POB claimed count only — small and cached for a few seconds                    |
| `GET /search/suggest?q=`                            | Live suggestions: artists and products                                                                      |
| `GET /artists`, `GET /pages/:slug`, `GET /couriers` |                                                                                                             |

Catalog responses are cached at the CDN (`s-maxage=30, stale-while-revalidate=300`) so a drop-day rush mostly never reaches the database. Stock is always re-checked inside `place_order`, so a stale page can never oversell.

**Phase 5 implementation notes.**

- Catalog reads run as the caller (`userClient(req)`) against the `public.catalog_products` view (migration 15): one flat row per product (lowest and highest version price, `in_stock`, first image, batch cut-off, POB counts, `units_sold`). It is `security_invoker`, so RLS applies, and it never touches `variant_stock`: the API only ever returns `availability` (the `in_stock` flag on a card, `availability` on a version).
- Every public route also filters `status = 'published'` and `publish_at <= now()` explicitly, so a staff member browsing the shop sees what customers see (staff previews of drafts belong to the admin product page, phase 8). Cache headers: `public, s-maxage=30, stale-while-revalidate=300` for anonymous requests, `private, no-store` when an `Authorization` header is present. The web app reads these routes with `publicFetch` (`apps/web/src/lib/api.ts`), which sends no `Authorization` header, so signed-in shoppers are served from the cache too; `apiFetch` (with the login) is for everything else.
- Added `GET /categories` (the category bar) next to `GET /artists`. `GET /products` takes `q`, `type`, `category`, `artist`, `sort` (newest, cutoff, best, price_asc, price_desc), `in_stock`, `min_price` / `max_price` (centavos) and `page` (12 per page). Search is `products.search` with a prefix tsquery built from letters and digits only (`sev mini` becomes `sev:* & mini:*`); `/search/suggest` returns up to 4 artists and 6 products.
- Each product carries a computed `state`: `open`, `scheduled` (`opens_at` in the future), `closed` (pre-order batch closed or past cut-off) or `sold_out`. It is for display; `place_order` still decides.
- Best sellers rank by `private.product_units_sold()` (units on orders that are not cancelled or refunded), a security-definer helper granted to the browser roles like the policy helpers; only the ordering and no per-order data reach the client.
- Image paths starting with `/` or `http` are used as they are (the dev seed uses `apps/web/public/sample/*.svg`); other paths are public URLs in the `media` bucket.
- The rate limit on `/search/suggest` (60 per minute) was added in phase 13.

### Customer (logged in)

| Method and path                                                                                | Purpose                                                                            |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `GET /me`, `PATCH /me`                                                                         | Profile (name, mobile)                                                             |
| `POST /me/delete`                                                                              | Anonymise the account                                                              |
| `GET/POST /me/addresses`, `PATCH/DELETE /me/addresses/:id`, `POST /me/addresses/:id/default`   | Saved addresses (PSGC codes; names filled by the API)                              |
| `GET /cart`, `POST /cart/items`, `PUT /cart/items/:variantId`, `DELETE /cart/items/:variantId` | Cart; `POST` adds to the line, `PUT` sets the quantity                             |
| `POST /cart/merge`                                                                             | Takes the guest cart at login                                                      |
| `POST /checkout/preview`                                                                       | Validates the cart, shows the split into orders, fees and totals, and any warnings |
| `POST /checkout`                                                                               | Calls `place_order`. Requires an `Idempotency-Key` header                          |
| `GET /checkouts/:id`                                                                           | The orders one checkout created (order-placed page)                                |
| `GET /bank-accounts`                                                                           | Accounts to pay into                                                               |
| `GET /orders`, `GET /orders/:orderNumber`                                                      | My orders; detail with items, timeline, payments, balance due (detail: phase 7)    |
| `POST /orders/:id/cancel`                                                                      | Only while unpaid                                                                  |
| `POST /orders/:id/received`                                                                    | "Order received" — shipped → delivered                                             |
| `POST /orders/:id/receipt-uploads`                                                             | Step 1 of §8                                                                       |
| `POST /orders/:id/payments`                                                                    | Step 3 of §8                                                                       |
| `GET /payments/:id/receipt-link`                                                               | Own receipts                                                                       |

**Phase 6 implementation notes.**

- Cart and address writes are SQL functions (migration 16) called with the service role and the user id from the verified token: `cart_set_item(user, variant, qty, add)`, `cart_remove_item`, `cart_merge(user, items)`, `save_address(user, id|null, address, make_default)`, `set_default_address`, `delete_address`. Each takes `private.customer_lock()` **before** touching a row, the same order as `place_order` (§6 phase 2 notes explain the deadlock this prevents). The cart functions refuse variants that are inactive or whose product is not published (`ITEM_UNAVAILABLE`), keep each line at 1–99 (`INVALID_QTY`) and a merge at 50 lines. A merge keeps the larger of the account and guest quantities, so merging the same guest cart twice is harmless. Addresses: at most 20 (`ADDRESS_LIMIT`); the first is the default; deleting the default promotes the most recent remaining one.
- Public `POST /cart/guest` returns the same cart view for a browser-held guest cart (localStorage `wonwoo.cart.v1`) without writing anything; the web merges it with `POST /cart/merge` at sign-in and then clears it. The cart view (lines, the split into on-hand and per-batch groups, issues such as `sold_out`, `over_limit`, `past_cutoff`) is built reading as the caller and is for display only; `place_order` decides.
- Error mapping (`apps/api/src/lib/dbErrors.ts`): the `HINT` code becomes the lower-case error code. `SOLD_OUT`, `LIMIT_EXCEEDED`, `PAST_CUTOFF`, `NOT_YET_OPEN`, `ITEM_UNAVAILABLE`, `CART_EMPTY`, `STORE_CLOSED`, `ADDRESS_LIMIT` → 409; `CONSENT_REQUIRED`, `ACCOUNT_BLOCKED`, `FORBIDDEN` → 403; `UNAUTHENTICATED` → 401; `NOT_FOUND` → 404; `INVALID_*` → 400. A JSON `DETAIL` becomes `details`.
- `POST /checkout` requires the `Idempotency-Key` header (`idempotency_key_required` otherwise); the web keeps one key per click and reuses it only after a network or 5xx error. The API retries `place_order` up to 3 times on `40P01` / `40001` (safe because of the key) and answers 201, or 200 with `replayed: true` for a replay. If the profile has no consent yet and the body has `consent: true`, consent is recorded before `place_order`. A new address is validated against PSGC and saved after the order only when asked.
- PSGC: `apps/api/src/lib/psgc/psgc.json` (regions, provinces, cities/municipalities, barangays, 10-digit codes) is generated from the public PSGC API (psgc.gitlab.io, PSA data) by `node scripts/build-psgc.mjs` and bundled into the API. Public `GET /psgc/regions`, `/psgc/regions/:code/provinces`, `/psgc/regions/:code/cities?province=`, `/psgc/cities/:code/barangays` (cached a day). NCR and a few independent cities have no province (`province=none`). Addresses store codes and the names the API looked up; names from the client are never used.
- Seed: the demo sales belong to `buyer@wonwoo.test` (same password), so `customer@wonwoo.test` starts with no orders and no limits used up.
- The checkout rate limit (20 per hour) was added in phase 13.

### Staff (`/admin`)

| Method and path                                                                                                                                                | Purpose                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `GET /admin/dashboard`                                                                                                                                         | The four count cards, recent orders, closing batches, low stock |
| `GET /admin/payments?tab=&q=&page=`, `GET /admin/payments/stats`, `GET /admin/payments/:id`                                                                    | Queue, stat cards, and detail with auto-check results (phase 8) |
| `GET /admin/payments/:id/receipt-link`                                                                                                                         | Audited 2-minute receipt link (phase 8)                         |
| `POST /admin/payments/:id/approve`, `POST /admin/payments/:id/reject`                                                                                          | `review_payment`                                                |
| `GET /admin/orders`, `GET /admin/orders/:id`                                                                                                                   | Search, filters, detail                                         |
| `POST /admin/orders/:id/status`, `POST /admin/orders/:id/cancel`, `POST /admin/orders/:id/reinstate`                                                           |                                                                 |
| `POST /admin/orders/:id/notes`, `POST /admin/orders/:id/refunds`                                                                                               |                                                                 |
| `GET/POST /admin/products`, `GET/PATCH /admin/products/:id`, `POST /admin/products/:id/variants`, `PATCH /admin/variants/:id`, `PUT /admin/variants/:id/stock` | Products, versions, stock                                       |
| `POST /admin/products/:id/image-uploads`, `POST /admin/products/:id/images`, `DELETE /admin/images/:id`                                                        | Signed upload, then the API resizes and stores                  |
| `PUT /admin/products/:id/pob`                                                                                                                                  | POB description and slots                                       |
| `GET/POST /admin/batches`, `PATCH /admin/batches/:id`, `POST /admin/batches/:id/arrived`                                                                       | Cut-off, ETA, close or extend, batch arrival                    |
| `GET/POST/PATCH /admin/artists`, `/admin/categories`                                                                                                           |                                                                 |

### Owner only

`/admin/settings`, `/admin/bank-accounts`, `/admin/couriers`, `/admin/banners`, `/admin/pages`, `/admin/staff` (promote by email, change role, block), `GET /admin/audit-log`. (Phase 9: see its notes below.)

**Phase 8 implementation notes.**

- Every `/admin` route sits behind `authenticate` + `requireRole('staff')` and answers `Cache-Control: private, no-store` (`apps/api/src/modules/admin/routes.ts` mounts `payments.ts` and `auditLog.ts`). Reads run as the caller (`userClient`), writes are service-role RPCs with the staff id from the verified token. `/admin/ping` is gone.
- **Views, not functions** (migration 18): `public.admin_payment_queue` (one row per payment, joined to the order, the customer's profile and `payment_checks`, with `reference_reused`, `duplicate_receipt`, `amount_diff_centavos`, `is_flagged`) and `public.admin_payment_stats` (pending count and oldest, flagged pending, approved today and its centavos by the Asia/Manila date of `reviewed_at`, and orders awaiting payment or receipt rejected whose deadline is within 6 hours). Both are `security_invoker` with `where (select private.is_staff())`, so customers see nothing. Stats are a view because pgTAP `00_schema` forbids any public function executable by `anon` or `authenticated`. The view exists because PostgREST cannot `or`-search across embedded tables.
- **Queue:** 20 a page with an exact count. Pending and flagged sort oldest first, approved and rejected by `reviewed_at` newest first, all by `created_at` newest first, then by id. `q` keeps only letters, digits, space and `@ . _ -`, then `or`-matches order number, customer name and email (`ilike`) and the normalised reference. A page past the end returns an empty page.
- **Detail:** reads the payment, order, checks, receipt, profiles and the matched payments as the caller and reuses `toOrderDetail`. A duplicate is `exact` when the SHA-256 matches, otherwise `lookalike` (phash). `canReinstate` = cancelled, nothing refunded, and a pending payment or money paid. `isOwnOrder` lets the web hide the buttons before `review_payment` refuses `SELF_REVIEW`.
- **Receipt link:** `public.log_receipt_view(staff, payment)` (security definer, service role only) checks staff, writes the `receipt.view` audit row and returns the path, so a link is never signed without an audit row. The web reuses a link for 90 s so a re-render does not log a second view. `RECEIPTS_BUCKET`, the 120 s link time and `withoutOrigin` moved to `apps/api/src/lib/storage.ts`.
- **Approve / reject** call `review_payment` and return the fresh detail; **reinstate** (`POST /admin/orders/:id/reinstate`, landed early for late receipts, A6) calls `reinstate_order`. New error codes: `ALREADY_REVIEWED`, `INVALID_TRANSITION`, `NO_PENDING_PAYMENT` → 409; `SELF_REVIEW` → 403; `INVALID_DECISION`, `REASON_REQUIRED` → 400. The approved amount is 1–100,000,000 centavos; a reject reason is 3–500 characters.
- **A3:** a rejected receipt keeps the order's POB claim held (the customer can upload again); only a cancel or an unpaid timeout releases it. pgTAP `09_admin_payments` and the API test both prove it.
- **Audit log** (`GET /admin/audit-log?page=&action=`, owner only): 50 a page, newest first; an `action` ending in `.` matches the prefix. Actor names come from a second `profiles` query (`audit_log.actor_id` has no FK to embed through).
- **Web:** `components/admin/AdminLayout` (dark sidebar with the waiting badge, a drawer below `lg`, stats refreshed every minute and passed to pages through the `Outlet` context), `pages/admin/PaymentsPage` (tab, search, page and the selected payment live in the URL) with `features/admin-payments/*`, `pages/admin/AuditLogPage`, and `ComingSoonPage` for the sections later phases build.
- **Tests:** shared setup in `apps/api/test/harness.ts`; `admin-payments.integration.test.ts` covers 401 / 403 on every route, search, the exact duplicate, the audited link, two staff approving at once (one 200, one 409), self-review, a partial approval, reject and the POB claim, and a late receipt reinstated.

**Phase 9 implementation notes.**

- **Routers** (`apps/api/src/modules/admin`): `orders.ts`, `products.ts` (products, versions, stock, POB, pictures), `catalogAdmin.ts` (batches, artists, categories), `owner.ts` (settings, bank accounts, couriers, banners, info pages, staff; every path behind `requireRole('owner')`), `util.ts`. Public `GET /site` and `GET /pages/:slug` are in `modules/site`. Reads run as the caller; stock, status, refunds and batch arrival are the existing functions (`set_stock`, `set_order_status`, `cancel_order`, `record_refund`, `mark_batch_arrived`); every other write is a service-client write that sets `updated_by` (`author_id` for notes), so the audit trigger credits the staff member. Nothing is hard-deleted except a product picture (row and files).
- **Extra routes** beyond the table above: `GET /admin/product-options` (artists, categories and batches for the product form, inactive ones included), `POST /admin/artists/:id/image-uploads`, `POST /admin/banners/image-uploads`, `POST /admin/staff/:id/block`, `PATCH /admin/staff/:id`. `PATCH` schemas have no `.default()` (inside `.partial()` a default would reset a field that was not sent).
- **Orders:** `GET /admin/orders` reads the `admin_order_list` view (migration 20; tab, search over order number / customer / email / tracking, 20 a page). The status route accepts any order status and lets `set_order_status` refuse what §5 does not allow (409 `invalid_transition`); shipping needs a tracking number (zod 400, and the function's `TRACKING_REQUIRED`) and a courier (the one chosen at checkout carries over). `dbErrors.ts` now maps `TRACKING_REQUIRED`, `COURIER_REQUIRED`, `INVALID_REFUND`, `INVALID_STOCK`, `INVALID_ROLE` (400) and `BATCH_STILL_OPEN`, `REFUND_NOT_ALLOWED`, `REFUND_EXCEEDS_PAID`, `STOCK_BELOW_RESERVED`, `ORDER_PART_PAID` (409).
- **Payment queue (several pending payments).** `admin_payment_queue` (rebuilt in migration 20) adds `balance_centavos` and `pending_total_centavos`. For a _pending_ row, `amount_diff_centavos` = all pending payments on the order minus the balance, and `is_flagged` is recomputed (combined diff <> 0, reused reference, duplicate, late); decided rows keep the check taken at upload. `payment_checks` is untouched (the point-in-time record). `admin_payment_stats.flagged_count` reads the same view, so it agrees. The detail route applies the same rule.
- **Staff accounts:** `set_staff_role` and `set_user_blocked` (service role only) refuse non-owners, the caller's own account, any owner, and `owner` as a target role, so the shop cannot lose its last owner through the API. No invite email yet (phase 11): the person signs up, then the owner promotes the account by email.
- **Settings** are a closed key list, each with its own zod schema (`settingsFieldsSchema`); the API sets `is_public` per key (`PUBLIC_SETTING_KEYS`). New public keys: `contact_email`, `messenger_url`, `facebook_url`, `instagram_url`, `x_url` (migration 20). `GET /site` returns only public ones; the customer shell shows the announcement and a store-closed banner, the footer contact and social links, and the Messenger button (hidden when no link is set). Info pages are Markdown rendered without HTML (`apps/web/src/lib/markdown.tsx`); the six slugs are fixed.
- **Pictures (D6, changed):** the browser uploads to `media/uploads/{staff id}/{upload id}` through a signed link; the API checks the magic bytes (JPEG or PNG, up to 10 MB and 25 MP), decodes, resizes with an area average and stores **JPEG** at 400, 800 and 1600 px (`products/{id}/{image id}-{w}.jpg`, `artists/…`, `banners/…`), never enlarging, then deletes the original. `product_images.path` is the 800 px file. This is pure JavaScript (`jpeg-js`, `pngjs`) because the Docker image only copies the bundled `dist`, so a native library such as `sharp` would not be there. WebP output and EXIF rotation are not done; add them with `sharp` if the image gets `node_modules`.
- **Not in phase 9:** the dashboard (`GET /admin/dashboard`, spec §18), order filters by date / product / payment method and bulk "mark shipped" (spec §20), invite emails for staff.
- **Tests:** `admin-orders`, `admin-catalog` and `admin-owner` integration tests (401 / 403 on every route, staff refused on owner routes, the §5 refusal, shipping without tracking, stock below reserved, A2 partial refund, audit rows with the right actor, pictures, settings reaching `/site`); pgTAP `10_admin_shop`.

**Phase 10 implementation notes (customer account).**

- **My orders:** `GET /orders?status=&page=` (tabs all, to_pay, under_review, processing, shipped, delivered, cancelled; 10 a page) reads as the caller and returns per-tab counts. The tab groups live in `packages/shared/src/account.ts` (`ORDER_FILTER_STATUSES`): to_pay = awaiting_payment + receipt_rejected, processing = processing + arrived_ph + packed, cancelled = cancelled + refunded. "Needs action" from spec §13 is not a tab; rejected receipts and balances show on the cards and the "To pay" tab.
- **Order page:** `GET /orders/:orderNumber` now also returns `events` (the `order_events` timeline, read as the caller), `trackingNumber`, `shippedAt`, `deliveredAt`, `canCancel` and `canMarkReceived` (`customerOrderSchema`; the admin schemas still extend `orderDetailSchema`). `POST /orders/:id/cancel` checks ownership as the caller (404 otherwise), then calls `cancel_order`; the database refuses an order that is under review, paid or part-paid (`INVALID_TRANSITION`, `ORDER_PART_PAID`, 409, A5). `POST /orders/:id/received` calls `set_order_status(…, 'delivered')`, which lets the owner make only the shipped to delivered move (403 `FORBIDDEN` otherwise).
- **Account deletion:** `POST /me/delete { password }`. The API checks the password with a throwaway anon client (`signInWithPassword`, 403 `wrong_password`), calls `delete_account` (migration 21), then removes the login with `auth.admin.deleteUser` (one retry; the profile is already `deleted_at`, so `authenticate` refuses the old token even if the login lingers). `delete_account` refuses with 409 `ACCOUNT_HAS_OPEN_ORDERS` while any order is awaiting payment, receipt rejected, under review, processing, arrived in PH, packed or shipped, or has a pending payment (delivered, cancelled and refunded orders do not block), and refuses staff and owners (403). It wipes `email`, `full_name` and `mobile` on the profile, deletes addresses and cart lines, replaces each order's `shipping_address` with `{"deleted": true}`, nulls `customer_note`, drops unsent `email_outbox` rows for the old address and blanks the address on sent ones, and writes an `account.delete` audit row without personal data. Orders, items, payments and refunds stay.
- **Known gaps, for the owner to decide:** (1) `audit_log` is append-only, so earlier `profiles` audit rows (from profile edits) and the deletion's own profile update keep the old name, email and mobile in `before` / `after`; erasing them needs a redaction rule. (2) Receipt files in the private bucket may show personal details (name on the transfer); spec-review says they go after an owner-set retention period, which is not built. (3) The password is checked with Supabase Auth, which rate-limits attempts itself; the API adds no limit of its own yet (phase 14).
- **Web:** `/account/*` uses `AccountLayout` (sidebar, a tab strip on phones): `orders`, `orders/:orderNumber`, `addresses`, `settings`, and a "coming soon" wishlist. Email and password changes go through `supabase.auth.updateUser` in the browser after re-checking the current password; an email change takes effect when the confirmation link is opened. `AddressForm` exports `validateAddress`, `toPayloadAddress` and `addressToDraft`, shared by checkout and the addresses page.
- **Tests:** `account.integration.test.ts` (own orders and addresses only, cancel, cancel refused for another customer / under review / after approval / part-paid, received, deletion refused with open orders and allowed after, no personal details kept, staff cannot delete themselves); pgTAP `11_account`.

### Internal (phase 11)

`POST /api/v1/jobs/send-emails` (`GET` also works, for Vercel Cron) drains `email_outbox`. It is not behind user auth: it needs `Authorization: Bearer <CRON_SECRET>` (compared in constant time; 401 if wrong, 503 if `CRON_SECRET` is not set) and is limited to 30 calls a minute through `check_rate_limit`.

- **Claim / finish:** `claim_emails(limit)` locks due rows with `for update skip locked`, adds one to `attempts` and leases the row for 10 minutes (`send_after`) in the same statement, so two workers never get the same row and a crashed worker only delays its rows. `finish_email` marks the row `sent`, or puts it back with a delay of 5 min × 2^(attempts−1), or marks it `failed` at 5 attempts. An unknown template or a missing recipient fails at once. A crash between sending and `finish_email` means a repeat after the lease (at-least-once).
- **Providers** (`apps/api/src/lib/email/sender.ts`): `EMAIL_PROVIDER` = `log` (default; prints the mail), `resend` (`RESEND_API_KEY`), `brevo` (`BREVO_API_KEY`) or `mailpit` (local; posts to Mailpit's HTTP send API at `MAILPIT_URL`, default http://127.0.0.1:54324). Also `EMAIL_FROM`, `PUBLIC_SITE_URL` (links in mails), `CRON_SECRET` and `EMAIL_MAX_PER_SECOND` (default 4: each job call claims up to 12 seconds' worth, at most 100, and starts sends in parallel no faster than that rate, so a drop's emails go out at up to ~96 a minute). Optional in development; put them in the API's environment. In development a provider without its key falls back to `log` with a warning. With `NODE_ENV=production` the API refuses to start unless `EMAIL_PROVIDER` is `resend` or `brevo` with its key, `EMAIL_FROM` is set, `PUBLIC_SITE_URL` is `https://…` and `CRON_SECRET` is set (`config/env.ts`).
- **Templates** (`templates.ts`): one per queued name: `order_placed`, `payment_received`, `staff_new_receipt`, `payment_approved`, `payment_balance_due`, `payment_rejected`, `payment_reminder`, `order_cancelled`, `order_arrived`, `order_packed`, `order_shipped`, `order_delivered`, `refund_recorded`. Payloads carry ids only; `worker.ts` loads the order, items, bank accounts and payment with the service client, then renders HTML and text. Every value is escaped; money stays centavos until `formatPeso`. Migration 22 makes `set_order_status` queue `order_packed` and `order_delivered` too.
- **Cron:** the `send-emails` job runs every 30 seconds (migration 27; it was every minute) and calls `private.ping_send_emails()`, which reads `api_url` and `cron_secret` from Vault and calls the route through pg_net; without them it does nothing. Production: `select vault.create_secret('https://<api host>', 'api_url'); select vault.create_secret('<same value as CRON_SECRET>', 'cron_secret');`. Local (API on the host, Docker Desktop): `api_url` = `http://host.docker.internal:3001`. By hand: `curl -X POST -H "Authorization: Bearer $CRON_SECRET" http://localhost:3001/api/v1/jobs/send-emails`. `expire_unpaid_orders` (5 min) and `queue_payment_reminders` (15 min) run inside Postgres and honour `payment_deadline_hours`, `reminder_hours_before` and `staff_alert_email` (empty means no staff alert).
- **Tests:** `emails.integration.test.ts` (once-only sending, two workers at once, retry and give-up, recovery, unknown template, secret check, reminders once per order, settings, auto-cancel and stock release, no cancel with a receipt waiting), `templates.test.ts`, pgTAP `12_emails`. Not covered: the 503 for an unset secret (the env is read once per process).

### Cross-cutting

- **Rate limits** (per user and per IP): receipt upload 10 per hour, checkout 20 per hour, search suggestions 60 per minute. Login, sign-up and reset are limited in Supabase Auth's own settings, with CAPTCHA on sign-up.
- **Secrets:** the service-role key, email key and cron secret exist only in the API's environment. The browser bundle gets the Supabase URL and anon key only.
- **Blocked customers** can log in and see their orders but cannot check out or upload.

**Phase 13 implementation notes (security review; full findings in `docs/security-review.md`).**

- **Rate limits** are built: `middleware/rateLimit.ts` calls `check_rate_limit` with a key per user (`name:u:<id>`, after `authenticate`) or per IP (`name:ip:<address>`, IPv6 by /64). Over the limit: 429 `rate_limited` with `Retry-After`. The numbers are the `limits` object in that file (checkout 20/h, receipt upload link 10/h, payment submit 20/h, account deletion 5 per 15 min, search suggest 60/min/IP, catalog list 120/min/IP, guest cart 60/min/IP, and small per-minute limits on cart, address, profile and order writes). `TRUST_PROXY` (default 1 in production, 0 otherwise) sets the Express `trust proxy` hop count so `req.ip` is the visitor. Old counter rows are removed hourly by pg_cron (`purge-rate-limits`).
- **Headers:** every API response gets `nosniff`, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `Referrer-Policy: no-referrer` and `Cache-Control: private, no-store`; only catalog, site, PSGC and courier routes opt in to the CDN cache (`publicCache`). The web app's headers are in `vercel.json`; its Content-Security-Policy is a `<meta>` written at build time by a plugin in `apps/web/vite.config.ts` from `VITE_SUPABASE_URL` (`script-src 'self'`). `npm run check:bundle` (CI) checks the built bundle for secrets, source maps and the CSP.
- **Email links never sign the browser in** (replaces the PKCE open item in §7): `detectSessionInUrl` is off, the link's tokens are read once (`lib/authLink.ts`) and wiped from the URL. A confirmation link ends on `/login?verified=1`; a reset link's session is used once in a throwaway client (`setPasswordWithLink`) to set the password, then the person logs in.
- **Sign-up takes no password** (security review X1): the form sends name, mobile, email and consent, plus a random password nobody keeps (`throwawayPassword`). The confirmation link opens "Choose your password" on `/auth/callback`; `setPasswordWithLink` sets it with the link's one-time session in a throwaway client and then signs every session of the account out (the reset link does the same). Supabase Auth keeps the first password when an address signs up twice before confirming, so only the inbox owner's choice may count.
- **Sign-up housekeeping:** before `supabase.auth.signUp` the web calls `POST /signups/prepare { email }` (public, 30 per 10 min per IP and 5 per hour per email hash, always 204) and carries on if it fails. `discard_unconfirmed_signup` removes a never-confirmed, never-used login for that address (older than 60 s). `set_staff_role` needs a confirmed email (`EMAIL_NOT_CONFIRMED`, 409).
- **Cross-check fixes (migration 26):** `verify_user_password` (service role) checks the password for `POST /me/delete` instead of a server-side sign-in; trigger `bank_accounts_alert` mails every owner and `staff_alert_email` on any added or changed payment account (template `bank_account_changed`, last 4 digits only); `record_refund` and `reinstate_order` refuse the staff member's own order (`SELF_REVIEW`, by triggers on `refunds` and `orders`); the audit log keeps `[note, N characters]` for `order_notes`. In the API: receipt checks pass through `lib/gate.ts` (2 running, 6 waiting per instance, then 503 `busy`), images are capped at 24 MP, payment submits are also limited per IP (120/h), and `SOLD_OUT` details no longer carry `available`.
- **Refunds are idempotent:** `record_refund(…, p_idempotency_key)`; `POST /admin/orders/:id/refunds` requires the `Idempotency-Key` header (one per refund form); a repeat returns the recorded refund.
- **Files:** `POST /api/v1/jobs/cleanup-files` (cron secret; pg_cron `cleanup-files`, daily 19:00 UTC through `private.ping_job`) deletes, through the Storage API, what `files_to_delete` lists: objects in `receipts` with no `receipts` row and objects under `media/uploads/`, both older than a day; and receipt files whose order has been delivered, cancelled or refunded and unchanged for `receipt_retention_days` (setting, default 180, not public). Those receipts get `file_deleted_at`; the row and its fingerprints stay; receipt links then answer 410 `receipt_deleted`. Account deletion does not delete receipt files sooner.
- **Other database changes (migration 23):** `anon` holds `SELECT` on the public catalog tables only, and browser roles hold no `TRIGGER` / `REFERENCES`; at most 5 pending payments per order (`TOO_MANY_PENDING`, 409); `banners.link_url` CHECK; the audit trigger no longer stores `email`, `full_name` or `mobile` values for `profiles`.
- **Environment:** `CRON_SECRET` must be set and 32+ characters when `NODE_ENV=production`, and the email settings must be real (the API refuses to start otherwise).

## 10. Decisions to confirm before phase 2

These are the defaults built into this document. Changing one after the migrations exist costs real rework.

| #   | Decision                | Default here                                                 | Alternative                                                                                             |
| --- | ----------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| 1   | Mixed cart payment (A8) | One payment per order                                        | One transfer covering several orders — adds a `payment_allocations` table                               |
| 2   | Short payments (A1)     | Approve for the amount received; order waits for the balance | Reject and ask for a full new transfer (the money already received must then be refunded by hand)       |
| 3   | Database access         | Supabase migrations + supabase-js, no Prisma                 | Prisma — bypasses RLS and needs its own migration flow                                                  |
| 4   | POB in the MVP (B1)     | Yes                                                          | Phase 2 — drop `pob_offers`, `pob_claims`, `pob_qty`                                                    |
| 5   | Pre-order shipping fee  | Paid at checkout                                             | Billed on arrival in PH — the order total changes later and a second payment is required before packing |
| 6   | Down payments           | Not in the MVP; full payment to confirm                      | Allowed — add `orders.min_payment_centavos`                                                             |
| 7   | Language                | TypeScript                                                   | JavaScript                                                                                              |
| 8   | Paid plans (D4, D5)     | Vercel Pro and Supabase Pro for production                   | Free plans — no backups, daily-only cron on Vercel, project pauses when idle                            |

## 11. What each later phase takes from this

- **Phase 1** — §3 folder structure, the two database clients, `vercel.json` services, the Docker build check.
- **Phase 2** — §4 tables, §7 policies, the helper functions and triggers. The transaction functions in §6 can land here or in the phase that first uses them.
- **Phase 3** — profile trigger, role lookup middleware, owner bootstrap.
- **Phase 6** — `place_order`, `cancel_order`, `expire_unpaid_orders`, invariants 1–4 and 8.
- **Phase 7** — §8, `submit_payment`.
- **Phase 8** — `review_payment`, `payment_checks`, invariants 5–7.
- **Phase 11** — done: outbox worker, templates, pg_cron ping (§9 "Internal").
- **Phase 13** — done: `docs/security-review.md` (findings, fixes, launch checklist) and the phase 13 notes in §9.
