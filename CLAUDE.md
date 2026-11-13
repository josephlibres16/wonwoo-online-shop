# Wonwoo Online Shop

K-pop merch shop for the Philippines: pre-orders and on-hand items, paid by bank transfer / e-wallet, verified by hand from uploaded receipts. Customer site plus an admin panel at `/admin`.

## Where things are

- `docs/feature-spec.md` — full feature spec (pages, roles, order status flow, MVP vs phase 2). Read the relevant section before building a feature.
- `docs/build-plan.md` — build phases in order, with the model and effort for each.
- `docs/design/` — Concept D (Marketplace) mockup PNGs. Match these when building UI.

## Stack

- Frontend: React (Vite) + Tailwind CSS, deployed on Vercel
- API: Node.js + Express, runs in Docker; deployed on Vercel
- Supabase: Postgres, Auth (email + password, roles in `profiles`: customer / staff / owner), Storage
- Local dev: Docker Compose for the API, Supabase CLI for a local Supabase stack
- Email: transactional provider (Resend or Brevo), also used as Supabase Auth SMTP
- Jobs: Vercel Cron or pg_cron (payment reminders, auto-cancel unpaid orders)

## Commands

Not set up yet (phase 1). Once they exist, list them here:

- Start Supabase locally: `supabase start`
- Start the API: `docker compose up`
- Start the frontend: TBD
- Tests: TBD
- Lint: TBD

## Rules

- **Money is integer centavos** everywhere (DB, API, frontend state). Format to ₱ only for display. Never use floats for money.
- **Every table has RLS enabled** with explicit policies. Customers read only their own orders, payments, receipts and addresses. New table without RLS = bug.
- **Stock and POB slot changes happen only inside a database transaction** (row locks or a single SQL function). Holds are taken when an order is placed and released on cancel, unpaid timeout, or receipt rejection (POB). Two buyers must never get the last item.
- **Per-customer limits count all of the customer's orders**, not just the current cart.
- **Receipts live only in the private bucket**, opened through short-lived signed URLs for staff. Validate file type and size on the server (JPG, PNG, PDF, max 5 MB).
- **Every admin action is written to the audit log** (who, what, when).
- **Never commit `.env`** or any secret. Service-role keys stay server-side only.
- Region is the Philippines; currency is PHP (₱).

## Working rhythm

- One build phase per session. Start in plan mode, build, test, commit.
- Commit after every working step.
- Subagents in `.claude/agents/`: `explorer` (search), `test-runner`, `ui-builder`, `reviewer`, `security-auditor`.
