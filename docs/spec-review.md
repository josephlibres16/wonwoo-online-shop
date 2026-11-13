# Spec review — `feature-spec.md`

Reviewed Nov 14, 2026 as part of phase 0. The spec is solid overall: the roles, the order status flow, and the payment verification design all hang together. The items below are the places where it contradicts itself, leaves a money or stock rule undefined, or assumes something about hosting that needs a caveat.

Each item has a **default** — what `docs/architecture.md` assumes unless you decide otherwise. Items marked **(client)** need the shop owner's answer.

**Status:** the defaults below were written into `feature-spec.md` on Nov 14, 2026. The quotes in the "Issue" columns are from the spec as it was before that revision. The **(client)** items are still open and are listed in the spec's open questions.

## A. Rules that would cause real bugs if built as written

| # | Issue | Why it matters | Default used in the architecture |
| --- | --- | --- | --- |
| A1 | **Short payments.** "Approve: order moves to Processing" conflicts with "payments add up, and the order shows the balance still due". The My orders mockup also *rejects* a receipt for being ₱450 short, yet asks for "the remaining ₱450" — which means the first ₱3,270 was actually received. | If a short payment is rejected, the money the shop received is not recorded. If it is approved, the order ships underpaid. | Staff approve a payment **for the amount actually received**. The order moves to Processing only when approved payments ≥ order total. Until then it stays in Awaiting payment and shows "Balance due ₱450". Reject is only for receipts that are fake, unreadable, or a duplicate. |
| A2 | **Overpayment → Refunded.** "The order moves to Refunded" when a customer overpays. | An overpaid order is still a good order that should ship. | Refunds are records against an order. The order status becomes Refunded only when the *whole* order is refunded (e.g. the supplier cancelled). An overpayment refund leaves the status alone. |
| A3 | **POB slot released on receipt rejection.** Stock stays held after a rejection (the customer may re-upload) but the POB slot is released. | The customer re-uploads a good receipt an hour later and has lost the photocard they were promised. | POB slots follow the same rule as stock: held at order placement, released only when the order is cancelled (including auto-cancel). |
| A4 | **Payment deadline vs. review time.** "Unpaid after 24 hours → Cancelled" does not say what happens when a receipt was uploaded in time but is still waiting for review, or was rejected at hour 30. | Orders would be cancelled while a valid receipt sits in the queue. | The deadline clock only runs while the order is Awaiting payment or Receipt rejected. Uploading a receipt pauses it. A rejection starts a fresh deadline. |
| A5 | **Auto-cancel of part-paid orders.** | Cancelling an order that already has ₱3,270 approved leaves the shop holding the customer's money with no order. | Orders with any approved payment are never auto-cancelled; they are flagged on the dashboard for staff to chase or refund. |
| A6 | **"Receipt uploaded after the deadline" auto-check** vs. auto-cancel at the deadline. If the order is already cancelled, its stock is gone. | A late payer has sent money for an order that no longer exists. | Upload is still allowed on an order cancelled for non-payment, for 7 days. The payment is flagged "late — order cancelled". Staff either reinstate the order (only if stock can be re-held) or record a refund. |
| A7 | **Checkout mockup: "Submit order & receipt" in one step.** The page shows the bank accounts and the upload box before the order exists. | The customer transfers money, then submit fails because the item sold out in the meantime. Stock must be held *before* the customer is told to pay. | Two actions: **Place order** (holds stock and POB, starts the deadline, shows the exact amount) → then the bank accounts and the upload box appear. It can still look like one page. |
| A8 | **Mixed carts are split into several orders**, but the spec doesn't say whether the customer sends one transfer or one per order. | Decides whether a payment belongs to one order or is spread over several. | One payment (transfer + receipt) per order. Checkout shows each order with its own amount. Each split order has its own shipping fee, since each ships separately. **(client)** — if they want a single transfer for a mixed cart, the payments table needs an allocation table; say so before phase 2. |
| A9 | **Per-customer limit.** Spec: counts all of a customer's orders. Product mockup: "Limit 10 / order". | Per-order limits are trivially bypassed. | Spec wins: the limit is per customer per product, counting every order that isn't cancelled. UI text becomes "Limit 10 per customer". |
| A10 | **Receipts "admin-only access" / "signed links for staff"**, yet customers have "View receipt" and see their uploaded receipts. | Policy wording would block a feature the spec also asks for. | Staff can open any receipt; a customer can open only their own. Both through short-lived signed links. |
| A11 | **"Set" versions and stock.** A "Set of 3" is listed as a version with its own stock, alongside Ver. A / B / C. | For on-hand stock, selling a set should reduce A, B and C. | MVP: every version is an independent stock line; staff set the Set's stock by hand. Linked stock is phase 2. |

## B. MVP scope contradictions

The spec says anything not marked "(phase 2)" is MVP. Taken literally that puts a lot into the MVP that the priority table and `build-plan.md` leave out. These need one clear answer each.

| # | Feature | Page list says | Priority table / build plan says | Default |
| --- | --- | --- | --- | --- |
| B1 | POB slot counter | MVP (product page, home strip, both mockups) | Phase 2 in the priority table; **in** build plan phases 0 and 6 | **MVP.** It is in the mockups and it needs the same transaction as stock. |
| B2 | Saved addresses | MVP (checkout, Addresses page) | Phase 2 in the table; in build plan phase 10 | **MVP.** |
| B3 | Courier choice | MVP (checkout, mockup dropdown) | "Multiple couriers" is phase 2 | **MVP**, flat fee per courier. Fees by location or weight are phase 2. |
| B4 | Wishlist | Header icon, card hearts, product page, role table | Phase 2 | **Phase 2.** Hide the icon and hearts until then. |
| B5 | Group orders | In the category bar | Phase 2 / open question | **Phase 2.** Categories come from the database, so the link is simply not seeded. |
| B6 | Artist pages | "Shop by artist" grid on home | Phase 2 | MVP grid links to the catalog filtered by artist. The full artist page is phase 2. |
| B7 | Not marked phase 2, and not in the build plan | Release calendar, feedback gallery, recently viewed, newsletter sign-up, hold-and-ship-later, report a problem, invoice PDF, scheduled drops, PWA install, CSV import, duplicate product, courier bulk export and waybills, packing lists, download my data / delete account, Telegram/Discord alerts, Sentry, admin dashboard cards | — | **Phase 2**, except: scheduled drops (`opens_at`) and the dashboard's four count cards, which are cheap and are designed in now. Refunds get a table now and a simple admin form in phase 9. **Privacy policy, consent checkbox and account deletion stay in the MVP** — they are legal requirements, not features. |

## C. Smaller inconsistencies

- **Timeline is missing "Packed".** The customer timeline lists six steps; the admin status list includes Packed. Add it, or fold Packed into Processing on the customer side.
- **Dashboard "Unpaid over 24 hours"** can never be above zero if auto-cancel is on. The mockup says "Auto-cancel tonight". Default: orders are cancelled within minutes of their own deadline, and the card becomes "Payment due in the next 6 hours". **(client)**
- **Guests can add to cart, and the cart is "saved to the account".** Default: guest cart lives in the browser and is merged into the account cart at login.
- **Pre-order stock.** The spec gives every version a stock number; pre-orders often have no cap until cut-off. Default: stock can be left empty on a pre-order version, meaning "unlimited until cut-off".
- **"Counts toward charts" badge** is in the product mockup but not in the spec. Default: a yes/no field on the product.
- **Mockup categories** (Concert MD, Plush & Figures, Collect supplies) aren't in the spec's list. No conflict — categories come from the database.
- **Database access: "Prisma ORM or the Supabase JS client".** Pick one. Prisma connects as a database owner and bypasses Row Level Security, and its migrations fight with Supabase's. Default: Supabase SQL migrations + the Supabase JS client, no Prisma.
- **Rate limits on login and sign-up.** Those requests go from the browser straight to Supabase Auth, not through the API. Use Supabase Auth's built-in rate limits and CAPTCHA setting there; the API rate-limits its own routes (receipt upload, checkout).
- **"Delete my account"** vs. keeping order and payment records. Default: the account is anonymised (name, email, mobile, addresses wiped; login removed) and orders are kept without personal details. Receipts are deleted after a retention period the owner sets. **(client)** — confirm the retention period.
- **Who can record a refund or change bank accounts?** Bank accounts are owner-only in the spec. Refunds aren't assigned. Default: staff can record refunds; every one is in the audit log.
- **Staff approving their own orders.** Not mentioned. Default: a staff member cannot approve or reject a payment on their own order.
- **Duplicate-image check.** An exact-match fingerprint (SHA-256) catches the same file re-uploaded. Catching a re-screenshotted or cropped copy needs a perceptual hash, which works for images but not PDFs. Default: both for images, exact-match only for PDFs.
- **Address dropdowns** (region → province → city → barangay) need the PSGC dataset, about 42,000 barangays. It is free, but it has to be loaded and kept somewhere. Default: static JSON files served from the CDN, loaded per province.

## D. Hosting assumptions

Checked against the providers' current docs on Nov 14, 2026.

| # | Spec says | Finding | Default |
| --- | --- | --- | --- |
| D1 | Express API in Docker, deployed on Vercel from a Dockerfile | **Works.** Vercel added a container runtime in mid-2026: a `Dockerfile` in the project is built and run as a Vercel Function, and one project can serve the frontend and route `/api` to the container. It is still labelled **Beta**. | Use it. Keep the Express app free of anything container-specific, so it can fall back to Vercel's ordinary Express support with no code change if the beta misbehaves. |
| D2 | Receipts up to 5 MB, checked on the server | **Vercel Functions reject any request body over 4.5 MB**, containers included. A 5 MB receipt sent through the API would fail. | The browser uploads straight to the private Supabase bucket using a one-time signed upload link issued by the API. The API then reads the stored file and checks its real type, size and fingerprint before creating the payment. The bucket itself also enforces 5 MB and the allowed types. |
| D3 | Vercel Cron for reminders and auto-cancel | On the free Hobby plan, cron jobs can run **once a day at most**. | Use Supabase `pg_cron` for auto-cancel and reminders. It also means stock is released by the database even if the API is down. |
| D4 | Vercel hosting | A third-party guide quotes Vercel's pricing FAQ as limiting Hobby to personal, non-commercial use, which would put a shop on Pro (about $20/month). I didn't confirm this on Vercel's own pages. | Budget for Vercel Pro; confirm on Vercel's pricing page. **(client)** |
| D5 | Daily database backups (Supabase) | **Not on the free plan.** Free projects have no backups and are paused after a week without activity. Pro (from $25/month) has daily backups kept 7 days. | Budget for Supabase Pro for production. The staging project can stay free. **(client)** |
| D6 | Images served as WebP, resized, from a CDN | Supabase's image resizing is Pro-only and billed per image. | Resize and convert to WebP once at upload time, in the API, and store two or three sizes. No per-view cost and it works on any plan. |

## E. Open questions that change the database

The spec's own open questions mostly affect wording or settings. Three of them change tables, so they need an answer before phase 2 (migrations):

1. **Down payments on pre-orders** (allowed, or full payment only?). The design supports it either way — payments already add up — but if allowed, an order needs a "minimum to confirm" amount.
2. **Pre-order shipping fee: paid at checkout or when the items arrive in PH?** If later, the order total changes after it is placed, and a second payment is collected. The design allows this (a second payment against a new balance), but the Arrived in PH step then has to wait for it.
3. **One transfer or several for a mixed cart** — A8 above.

Sources: [Vercel container runtime](https://vercel.com/docs/functions/runtimes/container), [Vercel function limits](https://vercel.com/docs/functions/limitations), [Vercel cron usage and pricing](https://vercel.com/docs/cron-jobs/usage-and-pricing), [Supabase pricing](https://supabase.com/pricing)
