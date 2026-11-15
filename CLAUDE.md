# Wonwoo Online Shop

K-pop merch shop for the Philippines: pre-orders and on-hand items, paid by bank transfer / e-wallet, verified by hand from uploaded receipts. Customer site plus an admin panel at `/admin`.

## Where things are

- `docs/feature-spec.md` — full feature spec (pages, roles, order status flow, MVP vs phase 2). Read the relevant section before building a feature.
- `docs/architecture.md` — phase 0 design: folder structure, tables, RLS matrix, transaction functions, state machine, API routes. **Build against this.** If a change is needed, update the document in the same commit.
- `docs/spec-review.md` — contradictions and gaps found in the spec, with the default chosen for each (A1…E3). The architecture uses these defaults.
- `docs/build-plan.md` — build phases in order, with the model and effort for each.
- `docs/security-review.md` — phase 13 audit: findings, what was fixed, what was accepted, and the launch checklist for production settings.
- `docs/design/` — Concept D (Marketplace) mockups. Match these when building UI:
  - `home.webp` — top strip, header, category sidebar, hero, trust strip, cut-off countdown, shop by artist, best sellers, footer
  - `product-page.webp` — gallery, badges, version picker, pre-order countdown box, POB bar, quantity + limit, info cards, tabs
  - `checkout.webp` — step indicator, shipping form, bank accounts with copy, receipt upload, order summary
  - `account-my-orders.webp` — account sidebar, status filter tabs, order cards with status badges and actions
  - `admin-payment-verification.webp` — dark admin sidebar, stat cards, queue tabs and table, detail panel with approve / reject

## Design notes (from the mockups; colours are approximate, confirm when building the design system)

- Primary pink ~`#D63B63` (header, buttons, prices, active states); light pink tints for selected items and card backgrounds.
- Near-black ~`#231F20` for the top strip, Search button, admin sidebar and active filter chips.
- Page background light grey ~`#F4F2F3`; white rounded cards with soft borders.
- Status colours: green = verified / amount matches / approve, amber = under review / ref. no. used before, red = rejected / short, blue = shipped, grey = awaiting payment.
- Clean sans-serif (Inter-like), heavy bold headings.
- Where a mockup and `docs/feature-spec.md` differ, the spec wins (e.g. checkout uses region / province / city / barangay dropdowns, not a free-text City / Province field). Bank account names and numbers in the mockups are placeholders; real ones come from admin settings.

## Stack

- Frontend: React (Vite) + Tailwind CSS, deployed on Vercel
- API: Node.js + Express, runs in Docker; deployed on Vercel
- Supabase: Postgres, Auth (email + password, roles in `profiles`: customer / staff / owner), Storage
- Local dev: Docker Compose for the API, Supabase CLI for a local Supabase stack
- Email: transactional provider (Resend or Brevo), also used as Supabase Auth SMTP
- Jobs: Vercel Cron or pg_cron (payment reminders, auto-cancel unpaid orders)

## Commands

Run from the repo root (Node 22+; npm workspaces `@wonwoo/web`, `@wonwoo/api`, `@wonwoo/shared`):

- Install: `npm install`
- Start Supabase locally (Docker Desktop must be running): `npx supabase start` (prints the URL and keys for the `.env` files). The CLI is a devDependency, so use `npx supabase …`.
- Rebuild the local database from the migrations and `seed.sql`: `npx supabase db reset` (`start` does not apply new migrations to an existing database)
- Database tests (pgTAP, in `supabase/tests/`): `npx supabase test db`
- Local logins (seed, password `password123`): `owner@`, `staff@`, `customer@wonwoo.test` (starts with no orders), `buyer@wonwoo.test` (holds the demo sales). Auth emails land in Mailpit at http://127.0.0.1:54324. First real owner: `docs/owner-bootstrap.md`.
- Dev (API with tsx watch on :3001 + web on :5173, `/api` proxied): `npm run dev`
- Start the API in Docker (the image builds the tsup bundle itself; build context is the repo root): `npm run docker:up`
- Design-system showcase (dev server only): http://localhost:5173/ui. Components live in `apps/web/src/components/ui`, the site shell in `components/layout`, tokens in `src/index.css`.
- Health check: `GET http://localhost:3001/api/v1/health`
- Regenerate the PSGC address data (`apps/api/src/lib/psgc/psgc.json`, bundled into the API) after a PSA update: `node scripts/build-psgc.mjs`
- Production build served locally with the API (CSP active, same port as dev): `npm run preview` (after `npm run build`)
- Build: `npm run build` · Typecheck: `npm run typecheck` · Bundle check (no secrets, no source maps, CSP present): `npm run check:bundle`
- Lint: `npm run lint` · Format: `npm run format` (check only: `npm run format:check`)
- Unit tests, no services needed (API, shared and web): `npm test`. Per workspace: `npm run test:unit -w @wonwoo/api`, `npm test -w @wonwoo/shared`, `npm test -w @wonwoo/web` (Vitest + Testing Library)
- Database tests: `npm run test:db` (same as `npx supabase test db`)
- API integration tests (need the local Supabase stack and `apps/api/.env`): `npm run test:integration`. `npm test -w @wonwoo/api` runs unit and integration files together and skips the integration ones without the stack
- What each rule and invariant is proven by, and the contents of the `.env.example` files: `docs/testing.md`. CI: `.github/workflows/ci.yml`
- Env files: copy each `.env.example` (`apps/api`, `apps/web`) to `.env`; never commit `.env`.

## Rules

- **Reads run as the caller, writes go through the API.** No table gets an insert / update / delete RLS policy. The browser uses supabase-js for Auth only.
- **Stock, POB and money changes are Postgres functions** called by the API's service role (`place_order`, `submit_payment`, `review_payment`, `cancel_order`…). Never read-then-write from Express. Keep the lock order in `docs/architecture.md` §6.
- **Staff-only columns go in staff-only tables** (`variant_stock`, `payment_checks`, `receipts`, `order_notes`), because RLS hides rows, not columns.
- **No file passes through the API** (Vercel rejects bodies over 4.5 MB). Uploads use signed upload links; the API then checks the stored file.
- TypeScript everywhere; request and response shapes are zod schemas in `packages/shared`. No Prisma.
- **Money is integer centavos** everywhere (DB, API, frontend state). Format to ₱ only for display. Never use floats for money.
- **Every table has RLS enabled** with explicit policies. Customers read only their own orders, payments, receipts and addresses. New table without RLS = bug.
- **Stock and POB slot changes happen only inside a database transaction** (row locks or a single SQL function). Holds are taken when an order is placed and released on cancel or unpaid timeout; a rejected receipt keeps the POB slot so the customer can upload again (spec A3). Two buyers must never get the last item.
- **Per-customer limits count all of the customer's orders**, not just the current cart.
- **Receipts live only in the private bucket**, opened through short-lived signed URLs for staff. Validate file type and size on the server (JPG, PNG, PDF, max 5 MB).
- **Every admin action is written to the audit log** (who, what, when). The log never stores a customer's name, email or mobile.
- **Every route needs a login unless it is on the public list** in `apps/api/test/security.test.ts`, and every write route that a script could hammer gets a limit from `apps/api/src/middleware/rateLimit.ts`.
- **Never adopt a session from a URL** in the web app (`detectSessionInUrl` stays off); email links end on the login page.
- **Sign-up never takes the real password**: it is chosen from the confirmation link (`AuthCallbackPage`), because Supabase Auth keeps the first password of an unconfirmed address.
- **Never commit `.env`** or any secret. Service-role keys stay server-side only.
- Region is the Philippines; currency is PHP (₱).

## Working rhythm

- One build phase per session. Start in plan mode, build, test, commit.
- Commit after every working step.
- Subagents in `.claude/agents/`: `explorer` (search), `test-runner`, `ui-builder`, `reviewer`, `security-auditor`.
