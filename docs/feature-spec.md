# Wonwoo Online Shop — Website Feature Spec

Nov 14, 2026 (revised after the phase 0 review — see `spec-review.md` for what changed and why)

## Overview

The site lets fans of Wonwoo Online Shop pre-order and buy K-pop merch, pay by bank transfer, upload their receipt, and track every order. The owner gets an admin panel to verify those receipts and run the shop. The design follows **Concept D (Marketplace)**.

| Item | Decision |
| --- | --- |
| Frontend | React (Vite), Tailwind CSS, TypeScript, deployed on **Vercel** |
| Backend | Node.js + Express API (TypeScript) in a **Docker** container, deployed on **Vercel** from a Dockerfile (Vercel's container runtime, in beta as of Nov 2026) |
| Database | **Supabase** (PostgreSQL), accessed with the Supabase JS client; tables managed with Supabase SQL migrations. No Prisma |
| Auth | Supabase Auth: email and password, email verification, password reset; roles (customer, staff, owner) stored in a profiles table |
| File storage | Supabase Storage: a private bucket for receipts (opened only through short-lived signed links) and a public bucket for product images |
| Local development | Docker Compose runs the API; the Supabase CLI runs a local Supabase (database, auth, storage) in Docker |
| Scheduled jobs | Supabase pg_cron for payment reminders and auto-cancelling unpaid orders (Vercel Cron on the free plan can only run once a day) |
| Email | Transactional email service (e.g. Resend or Brevo) for order emails, also set as Supabase Auth's SMTP so sign-up emails aren't rate-limited |
| Hosting | Vercel (frontend and API), Supabase (database, auth, storage). Production needs Supabase Pro for daily backups; budget for Vercel Pro as well |
| Payments | Bank transfer and e-wallet, verified by hand from uploaded receipts. No card gateway in v1 |
| Currency and region | Philippine peso (₱), shipping within the Philippines |

**User roles**

| Role | Can do |
| --- | --- |
| Guest | Browse, search, view products, add to cart |
| Customer | Everything a guest can, plus check out, upload receipts, track orders; wishlist (phase 2) |
| Staff | Verify payments, update order status, record refunds, manage products and pre-orders |
| Owner (admin) | Everything staff can, plus store settings, bank accounts, staff accounts, audit log; reports (phase 2) |

## Global features (every customer page)

These live in the shared layout, so build them once before any page.

- **Top strip:** announcement text the admin can edit, plus quick links (Track order, How to pay, Help).
- **Header:** logo, a large search bar with live suggestions (artists, products), account menu (login or name), and cart icon with item count. Wishlist icon (phase 2).
- **Category bar:** Pre-orders, On-hand, Albums, Lightsticks, Photocards & POB, Season's Greetings. Categories come from the database, so the shop can add more (Concert MD, Plush & Figures and so on). Group orders (phase 2).
- **Footer:** shop info, help links, contact (email, Facebook, Instagram, X), payment methods.
- **Responsive layout:** mobile-first, with a slide-out menu and bottom-friendly buttons on phones.
- **Toasts:** short pop-up confirmations ("Added to cart", "Receipt uploaded").
- **Loading and empty states:** skeleton cards while loading, friendly messages when a list is empty.
- **SEO and sharing:** page titles, descriptions, and Open Graph images so product links look good when shared on Facebook and X.
- **Error pages:** 404 and a general error page.
- **Chat button:** floating button that opens the shop's Facebook Messenger.
- **Installable app (PWA):** customers can add the site to their phone's home screen, with push notifications (phase 2).
- **Accessibility:** keyboard navigation, alt text on images, readable text contrast.

## Security and data privacy

- **Row Level Security** on every Supabase table, so customers can only read their own orders, payments and addresses
- The browser can only read from the database; every change goes through the API
- Receipts stay in a private bucket and open only through short-lived signed links: staff can open any receipt, a customer only their own
- Uploads checked on the server for real file type and size, not just in the browser. Receipts upload straight to the private bucket with a one-time link, then the server checks the stored file (Vercel rejects uploads over 4.5 MB sent through the API)
- Rate limits on receipt upload and checkout in the API; login and sign-up are limited by Supabase Auth's own settings, with CAPTCHA on sign-up
- Privacy policy and a consent checkbox at sign-up, in line with the Philippine Data Privacy Act of 2012
- Audit log of every admin action (who changed what, and when)
- A staff member cannot approve or reject a payment on their own order
- Daily database backups (Supabase Pro plan)

## Performance and reliability

- **Drop-day traffic:** product pages cached; stock checked inside a database transaction so two buyers can never get the last item
- **Fast images:** converted to WebP and resized once when uploaded, lazy-loaded, served from a CDN
- **Error monitoring:** Sentry for crashes, plus uptime alerts to the owner (phase 2)
- **Analytics:** Vercel Analytics for visits, top pages and checkout drop-off
- **Automated tests** for checkout, stock and payment logic; GitHub Actions runs them on every push
- **Staging:** a Vercel preview deployment for each branch, connected to a separate Supabase project so tests never touch real orders

## Customer pages

### 1. Home

- Hero banner carousel (admin uploads banners, links and order)
- Category sidebar beside the banner
- Side cards: "New here? Sign up" and "How to pay" steps
- Trust strip: official merch, bank transfer verified, pre-order benefits, nationwide delivery
- **Pre-order cut-off soon** strip: countdown timer, products closing soonest, POB claimed bar
- Shop by artist grid (links to the catalog filtered by that artist; full artist pages are phase 2)
- Best sellers with filter tabs (All, Albums, Lightsticks, MD)
- Newsletter or restock sign-up (phase 2)
- **Release calendar:** upcoming pre-order cut-offs and drops by date (phase 2)
- **Customer feedback gallery:** buyers' unboxing photos and proof of delivery, approved by admin, to build trust (phase 2)
- Recently viewed products (phase 2)

### 2. Catalog / category page

- Product grid with pagination or "load more"
- Filters: artist, category, type (pre-order or on-hand), price range, in stock only
- Sort: newest, cut-off soonest, best selling, price low to high and high to low
- Badges on cards: PRE-ORDER, ON-HAND, LIMITED, SOLD OUT, + POB
- Quick add to cart on each card; wishlist heart (phase 2)

### 3. Search results

- Same grid and filters as the catalog
- Matches product name, artist, album title and tags
- "No results" state with suggested artists

### 4. Artist page (phase 2)

- Artist banner and name
- Member filter chips (pick your bias)
- Tabs: Pre-orders, On-hand, All
- "Notify me of new drops" for that artist

### 5. Product page

- Image gallery with thumbnails and zoom
- Status badges (PRE-ORDER, + POB, LIMITED, COUNTS TOWARD CHARTS), artist, name, price
- **Version picker** (Random, Ver. A, Ver. B, Set) with its own price and stock. Each version is its own stock line; a Set does not draw from the single versions' stock
- A pre-order version can have no stock cap, meaning it stays open until cut-off
- Pre-order box: countdown, cut-off date, estimated arrival in PH
- **POB box:** what the benefit is and a slots claimed bar (e.g. 62 of 100)
- Quantity selector with a per-customer limit set by admin, shown as "Limit 10 per customer" (counts all of a customer's orders that aren't cancelled, so it can't be bypassed by checking out twice)
- Pre-order now or Add to cart; wishlist (phase 2)
- Sold out state; "Notify me when restocked" (phase 2)
- Info cards: payment method, order limit, shipping
- Tabs: details, inclusions, shipping and ETA
- Related products from the same artist (phase 2)
- **Scheduled drop:** a product can show "Opens Nov 20, 8:00 PM" with a countdown and unlock orders at that exact time
- Share buttons: Facebook, X, copy link
- Customer reviews with photos (phase 2)

### 6. Group orders (GO) page (phase 2)

- List of open group orders with slot progress (e.g. 9 of 13 member slots)
- GO detail: choose a member slot, see the price per slot and the closing date
- Taken slots greyed out; full GO offers a waitlist

### 7. Cart

- Line items with image, version, quantity, price, remove
- Warnings when an item is sold out, over the limit, or past cut-off
- Pre-order and on-hand items flagged, and split into separate orders at checkout (one for on-hand items, one per pre-order batch) so each ships as soon as it's ready
- Subtotal and a button to checkout (login required)
- A guest's cart is kept in their browser and merged into their account when they log in; after that it follows the customer from phone to laptop
- Clear note that cart items are not reserved until checkout

### 8. Checkout

- Step indicator: Cart, Shipping & payment, Upload receipt, Done
- Shipping form (region, province, city/municipality and barangay dropdowns) with saved addresses, mobile number, courier choice and fee (one flat fee per courier; fees by location or weight are phase 2)
- Order summary: items, subtotal, shipping, packaging fee, **amount to transfer**
- A mixed cart shows each resulting order separately, each with its own shipping fee, packaging fee and amount to transfer. Each order is paid with its own transfer and receipt
- **Place order comes before payment.** Pressing "Place order" holds the stock and any POB slots and starts the payment deadline. Only then does the page show the bank accounts, the exact amount, and the receipt upload. (The customer is never asked to transfer money for an item that could still sell out.)
- Bank and e-wallet accounts (BDO, BPI, GCash or others the admin sets) with copy buttons
- Clear note: send the exact amount, pay within 24 hours or the order is cancelled
- If POB slots run out, the order still goes through and the customer is told how many items come with the POB
- **Hold and ship later:** customer can keep paid items in the shop's storage and ship them together with a later order to save on shipping, with a time limit set by admin (phase 2)
- Voucher code field (phase 2)
- Optional note to the shop (e.g. "please pack the poster in a tube")

### 9. Receipt upload

- Drag-and-drop or tap to upload (JPG, PNG, PDF, up to 5 MB) with preview
- Fields: reference number, amount sent, date of transfer, bank used
- Instant check that the amount sent matches the balance due
- Can be done right after placing the order or later from My orders
- Uploading a receipt pauses the payment deadline while staff review it
- **More than one payment per order:** payments add up, and the order shows the balance still due (needed when a customer sends too little, or pays the shipping fee later)
- **Late receipts:** a customer whose order was cancelled for non-payment can still upload a receipt for 7 days (setting). It is flagged for staff, who either reinstate the order if stock is still available or record a refund

### 10. Order confirmation

- Order number and status ("Payment under review")
- What happens next, in plain steps
- Buttons: View order, Continue shopping
- Confirmation email sent

### 11. Info pages

- How to order and pay, Shipping and ETA, FAQs, Terms, Privacy policy, Contact
- Content editable from the admin panel

## Account pages (customer)

### 12. Sign up and login

- Sign up with email and password (name, mobile number), with the privacy consent checkbox
- Email verification link
- Login, logout, "remember me"
- Forgot password and reset by email
- Optional later: Google or Facebook login

### 13. My orders

- Account sidebar: My orders, Addresses, Account settings, Log out; Wishlist & restock alerts (phase 2)
- Status filter tabs: All, To pay, Under review, Processing, Shipped, Needs action (rejected receipts and orders with a balance due)
- Order cards: number, date, items, total, colored status badge, short status message
- Action button that fits the status: Pay & upload, Pay balance, Re-upload receipt, View receipt, Track parcel
- Rejected receipts show the admin's reason
- Part-paid orders show the balance still due

### 14. Order detail and tracking

- Timeline: Order placed, Receipt uploaded, Payment verified, Arrived at PH warehouse (pre-orders only), Packed, Shipped, Delivered
- Items, amounts, shipping address
- Uploaded receipt(s) and their status; amount paid and balance due
- Courier and tracking number once shipped
- Cancel button while nothing has been paid
- Countdown to the payment deadline on unpaid orders
- "Order received" button
- Download invoice as PDF (phase 2)
- **Report a problem** (damaged or missing item) with photo upload (phase 2)

### 15. Wishlist and restock alerts (phase 2)

- Saved items with current status
- Toggle email alerts for restocks and new drops per item or artist

### 16. Addresses

- Add, edit, delete, set default address

### 17. Account settings

- Edit name, mobile number, email
- Change password
- Email notification preferences
- Delete my account (Data Privacy Act right): personal details and the login are removed; order and payment records are kept without them
- Download my data (phase 2)

## Admin panel pages

Separate area at `/admin`, login required, with a sidebar and a badge showing receipts waiting.

### 18. Dashboard

- Cards: receipts to verify, verified today (count and ₱), flagged receipts, payment due in the next 6 hours
- Part-paid orders past their deadline (these are never auto-cancelled; staff chase the balance or refund)
- Pre-orders closing soon and their order counts
- Low stock alerts
- Recent orders list
- Email alert to staff when a new receipt arrives; Telegram/Discord alert (phase 2)
- Sales today, this week, this month (phase 2)
- Open problem reports from customers (phase 2)

### 19. Payment verification (the core feature)

- Queue tabs: Pending, Flagged, Approved, Rejected; oldest first
- Table: order number, customer, bank, total, auto-check result, time sent
- **Auto-checks:** amount sent vs balance due, reference number already used before, the same receipt image uploaded before (exact file match for any receipt, plus a look-alike match for images that catches a re-screenshot or crop), receipt uploaded after the deadline
- Detail panel: receipt image with zoom, order total, balance due, declared amount, bank, reference number, transfer date, items
- **Approve for the amount actually received.** If payments now cover the order total, the order moves to Processing and the customer gets an email. If the amount is short, the payment is still recorded, the order goes back to Awaiting payment showing the balance due, and the customer is emailed the amount still owed
- **Reject with a reason** only when the receipt is fake, unreadable or a duplicate: customer sees the reason and can re-upload. A short payment is approved for what was received, not rejected
- Staff cannot review a payment on their own order
- Every action logged with staff name and time, including each time a receipt is opened
- Fast review: keyboard shortcuts (A approve, R reject) and auto-jump to the next receipt
- Receipt reading with OCR to pre-fill the amount and reference number for the auto-check (phase 2)

### 20. Orders

- Search and filter by status, date, product, payment method
- Order detail: items, customer, address, receipts, status history, internal notes
- Change status (Processing, Arrived in PH, Packed, Shipped, Delivered, Cancelled, Refunded)
- Add courier and tracking number; customer is emailed
- Bulk action: mark selected as shipped
- Auto-cancel unpaid orders when their payment deadline passes (setting). Orders with any approved payment are never auto-cancelled
- Reinstate an order cancelled for non-payment when a late receipt arrives, if stock is still available
- **Refunds:** record a refund (amount, method, reference number, reason) when the supplier cancels a pre-order or a customer overpays; the customer is emailed. The order moves to Refunded only when the whole order is refunded; an overpayment refund leaves the order's status alone
- Export to CSV, print packing list (phase 2)
- Export orders in the courier's bulk-booking format (e.g. J&T, LBC) and print waybills (phase 2)
- Handle problem reports: view photos, reply, resolve with replacement or refund (phase 2)

### 21. Products

- Add and edit: name, artist, category, description, inclusions, images, tags, "counts toward charts"
- Versions or variants, each with price, stock and SKU
- Type: on-hand or pre-order; per-customer limit; visible or hidden
- Stock levels with low-stock threshold; stock cannot be set below what is already reserved
- **Stock reservation:** stock is held when an order is placed and returned automatically if the order is cancelled or goes unpaid, so nothing is oversold during a pre-order rush
- Scheduled publish: product goes live at a set date and time
- Images compressed and resized automatically on upload
- Members per artist, duplicate a product, bulk import products from a CSV file (phase 2)

### 22. Pre-orders and POB

- Set cut-off date and time, estimated arrival, and batch
- POB: description and number of slots; a slot is held as soon as an order is placed and released only if the order is cancelled (including auto-cancel), so the counter never promises more POB than exists. A rejected receipt does not release the slot, because the customer can still re-upload
- Close a pre-order early or extend it
- Mark a whole batch "Arrived in PH" in one click: every order in it updates and customers are emailed
- Batch view: total quantity per version to order from the supplier (phase 2)
- Supplier cost per item and per batch, used for profit reports (phase 2)

### 23. Group orders (phase 2)

- Create a GO: product, member slots, price per slot, closing date
- See who claimed which slot and whether they have paid
- Manage the waitlist and release unpaid slots

### 24. Customers (phase 2)

- Customer list with search
- Profile: contact details, order history, total spent
- Notes and a block or flag option for problem buyers
- Loyalty points or member tiers

### 25. Reports (phase 2)

- Sales by day, week, month
- Top products and top artists
- Payments verified and rejected
- Export to CSV or Excel
- Profit report: sales minus supplier cost, shipping and fees

### 26. Content and settings

- Homepage banners, announcement strip, info pages
- Artists and categories
- Bank and e-wallet accounts shown at checkout (owner only)
- Couriers and shipping fees, packaging fee
- Payment deadline (hours), reminder timing, late-receipt window (days) and order limits
- Staff accounts and roles (owner, staff)
- Store closed / maintenance banner
- Audit log viewer (owner only)
- Email templates (phase 2)
- Hold-and-ship-later time limit (phase 2)

## Order status flow and notifications

Every order passes the receipt check before it moves on:

1. **Awaiting payment** → receipt uploaded → **Under review**
   - The payment deadline (24 hours) runs only while the order is Awaiting payment or Receipt rejected. Uploading a receipt pauses it
   - Deadline passes with nothing paid and no receipt waiting → **Cancelled**; stock and POB slots are released
   - Deadline passes on a part-paid order → not cancelled; flagged for staff
2. **Under review** → admin approves, and payments cover the total → **Processing**
   - Admin approves a short payment → back to **Awaiting payment** with the balance due and a fresh deadline
   - Admin rejects → **Receipt rejected** with a fresh deadline → customer re-uploads → back to **Under review**
3. **Processing** → pre-order items → **Arrived in PH** → **Packed** → **Shipped**
   - On-hand items skip "Arrived in PH" and go straight to **Packed** → **Shipped**
4. **Shipped** → courier delivers → **Delivered**
5. **Refunded** is set when the whole order is refunded (for example the supplier cancels). Refunding an overpayment does not change the status.
6. A **Cancelled** unpaid order can be reinstated by staff when a late receipt arrives and stock is still available.

| Trigger | Email to customer | Alert to admin |
| --- | --- | --- |
| Order placed | Order summary + bank accounts + pay-by deadline | — |
| Receipt uploaded | "We're checking your payment" | New receipt in the queue |
| Payment approved in full | "Payment verified" | — |
| Payment approved, balance due | Amount received + balance still owed + new deadline | — |
| Receipt rejected | Reason + re-upload link | — |
| 12h before payment deadline | Reminder to pay | — |
| Unpaid at deadline | "Order cancelled" | — |
| Part-paid at deadline | — | Listed in dashboard |
| Arrived in PH / Shipped | Status update + tracking number | — |
| Refund recorded | Amount, method and reference number | — |
| Restock or new drop (phase 2) | Alert for wishlisted items or artists | — |

## Priority: MVP first, then phase 2

Build the MVP so the shop can take real orders and verify payments; add the rest once it runs. Every feature above marked "(phase 2)" waits; the rest are MVP.

| Area | MVP (launch) | Phase 2 |
| --- | --- | --- |
| Shopping | Home, catalog, search, product page with versions, scheduled drops, cart | Artist pages with member filter, related products, voucher and discount codes, release calendar, feedback gallery, recently viewed, newsletter |
| Pre-orders | Cut-off countdown, ETA, per-customer limit, POB slot counter, mark batch arrived | Supplier batch totals, supplier costs |
| Checkout | Shipping form, saved addresses, courier choice (flat fee), fees, order splitting, bank accounts, receipt upload, amount check, multiple payments per order | Shipping fees by location or weight, hold and ship later |
| Account | Sign up, login, reset password, My orders, order timeline, addresses, delete account | Wishlist, restock alerts, social login, invoice PDF, report a problem, download my data |
| Admin | Payment verification queue, orders, refunds, products, pre-order batches, settings, dashboard count cards, audit log | Dashboard charts, reports, customers, CSV import and export, courier export and waybills, problem reports |
| Group orders | — | Full GO page and slot management |
| Notifications | Emails for order placed, payment approved or rejected, balance due, reminder, cancelled, arrived, shipped, refund; email alert to staff for new receipts | Restock and new-drop emails, Telegram/Discord alerts, push notifications |
| Platform | Privacy policy and consent, RLS, rate limits, audit log, automated tests, staging | PWA install, Sentry and uptime alerts |

## Open questions for the client

Three of these change the database tables, so they need an answer before the database is built (phase 2 of the build plan). Until then the default in brackets is assumed.

- [ ] **A cart with on-hand and pre-order items is split into several orders. Do customers send one transfer per order, or one transfer for everything?** (one per order)
- [ ] **For pre-orders, is the shipping fee paid at checkout, or later once the items arrive in PH?** (at checkout)
- [ ] **Do you allow down payments on pre-orders, or full payment only?** (full payment only)

The rest affect settings or wording:

- [ ] Which banks and e-wallets will customers pay into, and under which account name?
- [ ] How long should customers have to pay before an order is cancelled (24 hours)?
- [ ] Which couriers do you use, and what flat fee for each?
- [ ] Do you charge a packaging fee? How much? Is it charged on each order when a cart is split?
- [ ] Should group orders be in the first release? (no)
- [ ] How many staff will use the admin panel?
- [ ] Do you have product photos and descriptions ready, and roughly how many products at launch?
- [ ] Refund and cancellation policy wording
- [ ] Do you let customers hold paid items and ship later? For how long?
- [ ] Do you have a Facebook Messenger page and a Telegram or Discord for staff alerts?
- [ ] Domain name (e.g. wonwooshop.ph) and who pays hosting and email costs. Production needs Supabase Pro (from $25/month) for daily backups, and likely Vercel Pro (about $20/month)
- [ ] How long should uploaded receipts be kept before they are deleted?
- [ ] How many days after an order is cancelled should a late receipt still be accepted (7)?

See `build-plan.md` for the build order and which Claude model to use for each part, `architecture.md` for the technical design, and `spec-review.md` for the reasoning behind the revisions.
