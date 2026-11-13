# Wonwoo Online Shop — Website Feature Spec

Nov 14, 2026

## Overview

The site lets fans of Wonwoo Online Shop pre-order and buy K-pop merch, pay by bank transfer, upload their receipt, and track every order. The owner gets an admin panel to verify those receipts and run the shop. The design follows **Concept D (Marketplace)**.

| Item | Decision |
| --- | --- |
| Frontend | React (Vite), Tailwind CSS, deployed on **Vercel** |
| Backend | Node.js + Express API in a **Docker** container, deployed on **Vercel** from a Dockerfile |
| Database | **Supabase** (PostgreSQL), accessed with Prisma ORM or the Supabase JS client |
| Auth | Supabase Auth: email and password, email verification, password reset; roles (customer, staff, owner) stored in a profiles table |
| File storage | Supabase Storage: a private bucket for receipts (signed URLs, admin-only access) and a public bucket for product images |
| Local development | Docker Compose runs the API; the Supabase CLI runs a local Supabase (database, auth, storage) in Docker |
| Scheduled jobs | Vercel Cron or Supabase pg_cron for payment reminders and auto-cancelling unpaid orders |
| Email | Transactional email service (e.g. Resend or Brevo) for order emails, also set as Supabase Auth's SMTP so sign-up emails aren't rate-limited |
| Hosting | Vercel (frontend and API), Supabase (database, auth, storage) |
| Payments | Bank transfer and e-wallet, verified by hand from uploaded receipts. No card gateway in v1 |
| Currency and region | Philippine peso (₱), shipping within the Philippines |

**User roles**

| Role | Can do |
| --- | --- |
| Guest | Browse, search, view products, add to cart |
| Customer | Everything a guest can, plus check out, upload receipts, track orders, wishlist |
| Staff | Verify payments, update order status, manage products and pre-orders |
| Owner (admin) | Everything staff can, plus reports, store settings, bank accounts, staff accounts |

## Global features (every customer page)

These live in the shared layout, so build them once before any page.

- **Top strip:** announcement text the admin can edit, plus quick links (Track order, How to pay, Help).
- **Header:** logo, a large search bar with live suggestions (artists, products), account menu (login or name), wishlist, and cart icon with item count.
- **Category bar:** Pre-orders, On-hand, Albums, Lightsticks, Photocards & POB, Season's Greetings, Group orders. Categories come from the database.
- **Footer:** shop info, help links, contact (email, Facebook, Instagram, X), payment methods.
- **Responsive layout:** mobile-first, with a slide-out menu and bottom-friendly buttons on phones.
- **Toasts:** short pop-up confirmations ("Added to cart", "Receipt uploaded").
- **Loading and empty states:** skeleton cards while loading, friendly messages when a list is empty.
- **SEO and sharing:** page titles, descriptions, and Open Graph images so product links look good when shared on Facebook and X.
- **Error pages:** 404 and a general error page.
- **Chat button:** floating button that opens the shop's Facebook Messenger.
- **Installable app (PWA):** customers can add the site to their phone's home screen; push notifications later (phase 2).
- **Accessibility:** keyboard navigation, alt text on images, readable text contrast.

## Security and data privacy

- **Row Level Security** on every Supabase table, so customers can only read their own orders, receipts and addresses
- Receipts stay in a private bucket and open only through short-lived signed links for staff
- Uploads checked on the server for file type and size, not just in the browser
- Rate limits on login, sign-up and receipt upload to stop spam and guessing attacks
- Privacy policy and a consent checkbox at sign-up, in line with the Philippine Data Privacy Act of 2012
- Audit log of every admin action (who changed what, and when)
- Daily database backups (Supabase)

## Performance and reliability

- **Drop-day traffic:** product pages cached; stock checked inside a database transaction so two buyers can never get the last item
- **Fast images:** served as WebP, resized and lazy-loaded from a CDN
- **Error monitoring:** Sentry for crashes, plus uptime alerts to the owner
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
- Shop by artist grid
- Best sellers with filter tabs (All, Albums, Lightsticks, MD)
- Newsletter or restock sign-up
- **Release calendar:** upcoming pre-order cut-offs and drops by date
- **Customer feedback gallery:** buyers' unboxing photos and proof of delivery, approved by admin, to build trust
- Recently viewed products

### 2. Catalog / category page

- Product grid with pagination or "load more"
- Filters: artist, category, type (pre-order or on-hand), price range, in stock only
- Sort: newest, cut-off soonest, best selling, price low to high and high to low
- Badges on cards: PRE-ORDER, ON-HAND, LIMITED, SOLD OUT, + POB
- Quick add to cart and wishlist heart on each card

### 3. Search results

- Same grid and filters as the catalog
- Matches product name, artist, album title and tags
- "No results" state with suggested artists

### 4. Artist page

- Artist banner and name
- Member filter chips (pick your bias)
- Tabs: Pre-orders, On-hand, All
- "Notify me of new drops" for that artist

### 5. Product page

- Image gallery with thumbnails and zoom
- Status badges, artist, name, price
- **Version picker** (Random, Ver. A, Ver. B, Set) with its own price and stock
- Pre-order box: countdown, cut-off date, estimated arrival in PH
- **POB box:** what the benefit is and a slots claimed bar (e.g. 62 of 100)
- Quantity selector with a per-customer limit set by admin (counts all of a customer's orders, so it can't be bypassed by checking out twice)
- Pre-order now or Add to cart, plus wishlist
- Sold out state with "Notify me when restocked"
- Info cards: payment method, order limit, shipping
- Tabs: details, inclusions, shipping and ETA
- Related products from the same artist
- **Scheduled drop:** a product can show "Opens Nov 20, 8:00 PM" with a countdown and unlock orders at that exact time
- Share buttons: Facebook, X, copy link
- Customer reviews with photos (phase 2)

### 6. Group orders (GO) page

- List of open group orders with slot progress (e.g. 9 of 13 member slots)
- GO detail: choose a member slot, see the price per slot and the closing date
- Taken slots greyed out; full GO offers a waitlist

### 7. Cart

- Line items with image, version, quantity, price, remove
- Warnings when an item is sold out, over the limit, or past cut-off
- Pre-order and on-hand items flagged, and split into separate orders at checkout (one for on-hand items, one per pre-order batch) so each ships as soon as it's ready
- Subtotal and a button to checkout (login required)
- Cart saved to the account, so it follows the customer from phone to laptop
- Clear note that cart items are not reserved until checkout

### 8. Checkout

- Step indicator: Cart, Shipping & payment, Upload receipt, Done
- Shipping form (region, province, city/municipality and barangay dropdowns) with saved addresses, mobile number, courier choice and fee
- Order summary: items, subtotal, shipping, packaging fee, **amount to transfer**
- Bank and e-wallet accounts (BDO, BPI, GCash or others the admin sets) with copy buttons
- Clear note: send the exact amount, pay within 24 hours or the order is cancelled
- **Hold and ship later:** customer can keep paid items in the shop's storage and ship them together with a later order to save on shipping (time limit set by admin)
- Voucher code field (phase 2)
- Optional note to the shop (e.g. "please pack the poster in a tube")

### 9. Receipt upload

- Drag-and-drop or tap to upload (JPG, PNG, PDF, up to 5 MB) with preview
- Fields: reference number, amount sent, date of transfer, bank used
- Instant check that the amount sent matches the total
- Can be done right at checkout or later from My orders
- **More than one payment per order:** payments add up, and the order shows the balance still due (needed when a customer sends too little, or pays the shipping fee later)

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

- Sign up with email and password (name, mobile number)
- Email verification link
- Login, logout, "remember me"
- Forgot password and reset by email
- Optional later: Google or Facebook login

### 13. My orders

- Account sidebar: My orders, Wishlist & restock alerts, Addresses, Account settings, Log out
- Status filter tabs: All, To pay, Under review, Processing, Shipped, Needs action
- Order cards: number, date, items, total, colored status badge, short status message
- Action button that fits the status: Pay & upload, Re-upload receipt, View receipt, Track parcel
- Rejected receipts show the admin's reason

### 14. Order detail and tracking

- Timeline: Order placed, Receipt uploaded, Payment verified, Arrived at PH warehouse, Shipped, Delivered
- Items, amounts, shipping address
- Uploaded receipt(s) and their status
- Courier and tracking number once shipped
- Cancel button while still unpaid
- Countdown to the payment deadline on unpaid orders
- Download invoice as PDF
- "Order received" button, and **Report a problem** (damaged or missing item) with photo upload

### 15. Wishlist and restock alerts

- Saved items with current status
- Toggle email alerts for restocks and new drops per item or artist

### 16. Addresses

- Add, edit, delete, set default address

### 17. Account settings

- Edit name, mobile number, email
- Change password
- Email notification preferences
- Download my data and delete my account (Data Privacy Act rights)

## Admin panel pages

Separate area at `/admin`, login required, with a sidebar and a badge showing receipts waiting.

### 18. Dashboard

- Cards: receipts to verify, verified today (count and ₱), flagged receipts, unpaid over 24 hours
- Sales today, this week, this month
- Pre-orders closing soon and their order counts
- Low stock alerts
- Recent orders list
- Instant alert to staff (email, or Telegram/Discord) when a new receipt arrives
- Open problem reports from customers

### 19. Payment verification (the core feature)

- Queue tabs: Pending, Flagged, Approved, Rejected; oldest first
- Table: order number, customer, bank, total, auto-check result, time sent
- **Auto-checks:** amount sent vs order total, reference number already used before, the same receipt image uploaded before (matched by image fingerprint), receipt uploaded after the deadline
- Detail panel: receipt image with zoom, order total, declared amount, bank, reference number, transfer date, items
- **Approve:** order moves to Processing, customer gets an email
- **Reject with a reason:** customer sees the reason and can re-upload
- Every action logged with staff name and time
- Fast review: keyboard shortcuts (A approve, R reject) and auto-jump to the next receipt
- Receipt reading with OCR to pre-fill the amount and reference number for the auto-check (phase 2)

### 20. Orders

- Search and filter by status, date, product, payment method
- Order detail: items, customer, address, receipts, status history, internal notes
- Change status (Processing, Arrived in PH, Packed, Shipped, Delivered, Cancelled, Refunded)
- Add courier and tracking number; customer is emailed
- Bulk actions: mark selected as shipped, export to CSV, print packing list
- Export orders in the courier's bulk-booking format (e.g. J&T, LBC) and print waybills
- Handle problem reports: view photos, reply, resolve with replacement or refund
- Auto-cancel unpaid orders after 24 hours (setting)
- **Refunds:** record a refund (amount, method, reference number, reason) when the supplier cancels a pre-order or a customer overpays; the customer is emailed and the order moves to Refunded

### 21. Products

- Add and edit: name, artist, members, category, description, inclusions, images, tags
- Versions or variants, each with price, stock and SKU
- Type: on-hand or pre-order; per-customer limit; visible or hidden
- Stock levels with low-stock threshold
- **Stock reservation:** stock is held when an order is placed and returned automatically if the order is cancelled or goes unpaid, so nothing is oversold during a pre-order rush
- Duplicate a product to save time on similar albums
- Bulk import products from a CSV file
- Scheduled publish: product goes live at a set date and time
- Images compressed and resized automatically on upload

### 22. Pre-orders and POB

- Set cut-off date and time, estimated arrival, and batch
- POB: description and number of slots; a slot is held as soon as an order is placed and released if the order is cancelled or its receipt is rejected, so the counter never promises more POB than exists
- Batch view: total quantity per version to order from the supplier
- Close a pre-order early or extend it
- Supplier cost per item and per batch, used for profit reports
- Mark a whole batch "Arrived in PH" in one click: every order in it updates and customers are emailed

### 23. Group orders

- Create a GO: product, member slots, price per slot, closing date
- See who claimed which slot and whether they have paid
- Manage the waitlist and release unpaid slots

### 24. Customers

- Customer list with search
- Profile: contact details, order history, total spent
- Notes and a block or flag option for problem buyers
- Loyalty points or member tiers (phase 2)

### 25. Reports

- Sales by day, week, month
- Top products and top artists
- Payments verified and rejected
- Export to CSV or Excel
- Profit report: sales minus supplier cost, shipping and fees

### 26. Content and settings

- Homepage banners, announcement strip, info pages
- Artists and categories
- Bank and e-wallet accounts shown at checkout
- Couriers and shipping fees, packaging fee
- Payment deadline (hours) and order limits
- Staff accounts and roles (owner, staff)
- Email templates
- Hold-and-ship-later time limit
- Store closed / maintenance banner

## Order status flow and notifications

Every order passes the receipt check before it moves on:

1. **Awaiting payment** → receipt uploaded → **Under review**
   - Unpaid after 24 hours → **Cancelled**
2. **Under review** → admin approves → **Processing**
   - Admin rejects → **Receipt rejected** → customer re-uploads → back to **Under review**
3. **Processing** → pre-order items → **Arrived in PH** → **Packed** → **Shipped**
   - On-hand items skip "Arrived in PH" and go straight to **Packed** → **Shipped**
4. **Shipped** → courier delivers → **Delivered**
5. **Refunded** can be set by the admin when a supplier cancels or a customer overpays.

| Trigger | Email to customer | Alert to admin |
| --- | --- | --- |
| Order placed | Order summary + bank accounts + pay-by deadline | — |
| Receipt uploaded | "We're checking your payment" | New receipt in the queue |
| Payment approved | "Payment verified" | — |
| Receipt rejected | Reason + re-upload link | — |
| 12h before payment deadline | Reminder to pay | — |
| Unpaid at deadline | "Order cancelled" | Listed in dashboard |
| Arrived in PH / Shipped | Status update + tracking number | — |
| Restock or new drop (phase 2) | Alert for wishlisted items or artists | — |

## Priority: MVP first, then phase 2

Build the MVP so the shop can take real orders and verify payments; add the rest once it runs. Features marked "(phase 2)" in the page lists follow the right-hand column; the rest are MVP.

| Area | MVP (launch) | Phase 2 |
| --- | --- | --- |
| Shopping | Home, catalog, search, product page with versions, cart | Artist pages with member filter, related products, voucher and discount codes |
| Pre-orders | Cut-off countdown, ETA, per-customer limit | POB slot counter, supplier batch totals |
| Checkout | Shipping form, fees, bank accounts, receipt upload, amount check | Saved addresses, multiple couriers |
| Account | Sign up, login, reset password, My orders, order timeline | Wishlist, restock alerts, social login |
| Admin | Payment verification queue, orders, products, settings | Dashboard charts, reports, customers, CSV export |
| Group orders | — | Full GO page and slot management |
| Notifications | Emails for order placed, payment approved or rejected, shipped | Restock and new-drop emails |

## Open questions for the client

- [ ] Which banks and e-wallets will customers pay into, and under which account name?
- [ ] How long should customers have to pay before an order is cancelled (24 hours)?
- [ ] Which couriers do you use, and are shipping fees flat or by location and weight?
- [ ] Do you charge a packaging fee? How much?
- [ ] Should group orders be in the first release?
- [ ] Do you allow down payments on pre-orders, or full payment only?
- [ ] How many staff will use the admin panel?
- [ ] Do you have product photos and descriptions ready, and roughly how many products at launch?
- [ ] Refund and cancellation policy wording
- [ ] Do you let customers hold paid items and ship later? For how long?
- [ ] Do you have a Facebook Messenger page and a Telegram or Discord for staff alerts?
- [ ] Domain name (e.g. wonwooshop.ph) and who pays hosting and email costs
- [ ] For pre-orders, is the shipping fee paid at checkout, or later once the items arrive in PH?

See `build-plan.md` for the build order and which Claude model to use for each part.
