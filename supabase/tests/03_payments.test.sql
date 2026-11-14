-- submit_payment, review_payment, reinstate, fulfilment, refunds, batch arrival; invariants 5 and 6.
begin;
\ir fixtures/setup.psql
select no_plan();

select pg_temp.make_catalog(:'run');
select pg_temp.new_user('c1') as c1 \gset
select pg_temp.new_user('c2') as c2 \gset
select pg_temp.new_user('c3') as c3 \gset
select pg_temp.new_user('staff', 'staff') as staff \gset
select pg_temp.new_user('staffbuyer', 'staff') as staffbuyer \gset
select repeat('a', 64) as sha1 \gset

-- Full payment -> processing -------------------------------------------------------------------
select pg_temp.add_to_cart(:'c1', 'ONHAND-' || :'run', 1);
select pg_temp.place(:'c1', :'run') -> 'orders' -> 0 ->> 'id' as o1 \gset

select is(pg_temp.error_code(format('select pg_temp.pay(%L, %L, 112000, %L, %L)', :'c2', :'o1', 'X', :'run')),
  'NOT_FOUND', 'cannot pay into someone else''s order');
select is(pg_temp.error_code(format(
  'select public.submit_payment(%L, %L, 112000, %L, current_date, %L, %L, %L, 1000, %L)',
  :'c1', :'o1', 'X', pg_temp.bank(:'run'), 'other-order/x.png', 'image/png', :'sha1')),
  'INVALID_RECEIPT', 'receipt path must be under the order''s folder');

select pg_temp.pay(:'c1', :'o1', 112000, 'REF-1-' || :'run', :'run', :'sha1', 15) as p1 \gset
select is((select status::text from public.orders where id = :'o1'), 'under_review', 'upload moves order to under review');
select ok((select payment_due_at is null from public.orders where id = :'o1'), 'upload pauses the deadline (A4)');
select is((select is_flagged from public.payment_checks where payment_id = :'p1'), false, 'exact, fresh payment is not flagged');
select ok(exists (select 1 from public.email_outbox where dedupe_key = 'payment_received:' || :'p1'), 'customer email queued');

select is(pg_temp.error_code(format('select public.review_payment(%L, %L, %L, 112000)', :'c2', :'p1', 'approve')),
  'FORBIDDEN', 'customers cannot review payments');
select public.review_payment(:'staff', :'p1', 'approve', 112000);
select is((select status::text from public.orders where id = :'o1'), 'processing', 'full approval -> processing');
select is((select paid_centavos from public.orders where id = :'o1'), 112000, 'paid_centavos updated');
select is((select count(*) from public.stock_holds h join public.order_items oi on oi.id = h.order_item_id
            where oi.order_id = :'o1' and h.status = 'committed'), 1::bigint, 'holds committed when fully paid');
select is(pg_temp.error_code(format('select public.review_payment(%L, %L, %L, 112000)', :'staff', :'p1', 'approve')),
  'ALREADY_REVIEWED', 'a second review of the same payment is refused');
select ok(exists (select 1 from public.audit_log where action = 'payment.approve' and entity_id = :'p1' and actor_id = :'staff'),
  'approval is in the audit log');
select is(pg_temp.error_code(format('select public.cancel_order(%L, %L, null)', :'c1', :'o1')), 'INVALID_TRANSITION',
  'a paid order cannot be cancelled by the customer');

-- Short payment (A1) -> balance due -> top-up ---------------------------------------------------
select pg_temp.add_to_cart(:'c2', 'ONHAND-' || :'run', 1);
select pg_temp.place(:'c2', :'run') -> 'orders' -> 0 ->> 'id' as o2 \gset
select pg_temp.pay(:'c2', :'o2', 100000, 'REF-2-' || :'run', :'run') as p2 \gset
select is((select amount_diff_centavos from public.payment_checks where payment_id = :'p2'), -12000,
  'auto-check: ₱120 short');
select ok((select is_flagged from public.payment_checks where payment_id = :'p2'), 'short payment is flagged');
select public.review_payment(:'staff', :'p2', 'approve', 100000);
select is((select status::text from public.orders where id = :'o2'), 'awaiting_payment', 'short approval -> awaiting payment');
select ok((select payment_due_at > now() from public.orders where id = :'o2'), 'fresh deadline for the balance');
select ok(exists (select 1 from public.email_outbox where template = 'payment_balance_due' and payload ->> 'order_id' = :'o2'),
  'balance-due email queued');
select is(pg_temp.error_code(format('select public.cancel_order(%L, %L, null)', :'c2', :'o2')), 'ORDER_PART_PAID',
  'customer cannot cancel a part-paid order (A5)');
update public.orders set payment_due_at = now() - interval '1 minute' where id = :'o2';
select public.expire_unpaid_orders();
select is((select status::text from public.orders where id = :'o2'), 'awaiting_payment', 'part-paid orders are never auto-cancelled');
select pg_temp.pay(:'c2', :'o2', 12000, 'REF-2B-' || :'run', :'run') as p2b \gset
select ok((select is_late from public.payment_checks where payment_id = :'p2b'), 'top-up after the deadline is flagged late');
select public.review_payment(:'staff', :'p2b', 'approve', 12000);
select is((select status::text from public.orders where id = :'o2'), 'processing', 'balance paid -> processing');

-- Reject, duplicate checks, re-upload ----------------------------------------------------------
select pg_temp.add_to_cart(:'c2', 'LAST-' || :'run', 1);
select pg_temp.place(:'c2', :'run') -> 'orders' -> 0 ->> 'id' as o3 \gset
select pg_temp.pay(:'c2', :'o3', 62000, 'ref 1 ' || :'run', :'run', :'sha1') as p3 \gset
select is((select reference_reused_payment_id from public.payment_checks where payment_id = :'p3'), :'p1'::uuid,
  'auto-check: reference number used before (normalised)');
select ok((select duplicate_receipt_id is not null from public.payment_checks where payment_id = :'p3'),
  'auto-check: same receipt file uploaded before');
select is(pg_temp.error_code(format('select public.review_payment(%L, %L, %L)', :'staff', :'p3', 'reject')),
  'REASON_REQUIRED', 'rejection needs a reason');
select public.review_payment(:'staff', :'p3', 'reject', null, 'Duplicate receipt');
select is((select status::text from public.orders where id = :'o3'), 'receipt_rejected', 'reject -> receipt rejected');
select ok((select payment_due_at > now() from public.orders where id = :'o3'), 'rejection starts a fresh deadline');
select is((select count(*) from public.stock_holds h join public.order_items oi on oi.id = h.order_item_id
            where oi.order_id = :'o3' and h.status = 'held'), 1::bigint, 'rejection keeps the stock hold (A3)');
select pg_temp.pay(:'c2', :'o3', 62000, 'REF-3-' || :'run', :'run') as p3b \gset
select is((select status::text from public.orders where id = :'o3'), 'under_review', 're-upload -> under review');
select public.review_payment(:'staff', :'p3b', 'approve', 62000);

-- Staff cannot review their own order ----------------------------------------------------------
select pg_temp.add_to_cart(:'staffbuyer', 'ONHAND-' || :'run', 1);
select pg_temp.place(:'staffbuyer', :'run') -> 'orders' -> 0 ->> 'id' as o4 \gset
select pg_temp.pay(:'staffbuyer', :'o4', 112000, 'REF-4-' || :'run', :'run') as p4 \gset
select is(pg_temp.error_code(format('select public.review_payment(%L, %L, %L, 112000)', :'staffbuyer', :'p4', 'approve')),
  'SELF_REVIEW', 'staff cannot approve their own payment');

-- Late receipt on an auto-cancelled order, reinstate (A6) ---------------------------------------
select pg_temp.add_to_cart(:'c3', 'ONHAND-' || :'run', 1);
select pg_temp.place(:'c3', :'run') -> 'orders' -> 0 ->> 'id' as o5 \gset
update public.orders set payment_due_at = now() - interval '1 minute' where id = :'o5';
select public.expire_unpaid_orders();
select is((select status::text from public.orders where id = :'o5'), 'cancelled', 'unpaid order auto-cancelled');
select pg_temp.pay(:'c3', :'o5', 112000, 'REF-5-' || :'run', :'run', null, 14) as p5 \gset
select is((select status::text from public.orders where id = :'o5'), 'cancelled', 'late receipt does not revive the order by itself');
select ok((select is_late and is_flagged from public.payment_checks where payment_id = :'p5'), 'late receipt is flagged');
select ok((select duplicate_receipt_id is not null from public.payment_checks where payment_id = :'p5'),
  'look-alike image (perceptual hash 1 bit away) is caught');
select is(pg_temp.error_code(format('select public.reinstate_order(%L, %L)', :'c3', :'o5')), 'FORBIDDEN',
  'customers cannot reinstate');
select public.reinstate_order(:'staff', :'o5');
select is((select status::text from public.orders where id = :'o5'), 'under_review', 'reinstated -> under review');
select is(pg_temp.inv1_violations(), 0::bigint, 'reinstate re-holds stock consistently');
select public.review_payment(:'staff', :'p5', 'approve', 112000);
select is((select status::text from public.orders where id = :'o5'), 'processing', 'late payment approved -> processing');

update public.orders set status = 'cancelled', cancelled_unpaid = true, cancelled_at = now() - interval '8 days'
 where id = :'o4';
select is(pg_temp.error_code(format('select pg_temp.pay(%L, %L, 1000, %L, %L)', :'staffbuyer', :'o4', 'LATE', :'run')),
  'LATE_WINDOW_PASSED', 'no uploads after the late-upload window');

-- Fulfilment -----------------------------------------------------------------------------------
select is(pg_temp.error_code(format('select public.set_order_status(%L, %L, %L)', :'staff', :'o1', 'arrived_ph')),
  'INVALID_TRANSITION', 'on-hand orders skip arrived_ph');
select public.set_order_status(:'staff', :'o1', 'packed');
select is(pg_temp.error_code(format('select public.set_order_status(%L, %L, %L)', :'staff', :'o1', 'shipped')),
  'TRACKING_REQUIRED', 'shipping needs a tracking number');
select is(pg_temp.error_code(format('select public.set_order_status(%L, %L, %L)', :'c1', :'o1', 'shipped')),
  'FORBIDDEN', 'customers cannot ship');
select public.set_order_status(:'staff', :'o1', 'shipped', null, null, 'JT123456');
select is((select tracking_number from public.orders where id = :'o1'), 'JT123456', 'tracking saved');
select ok(exists (select 1 from public.email_outbox where template = 'order_shipped' and payload ->> 'order_id' = :'o1'),
  'shipped email queued');
select pg_temp.pay(:'c1', :'o1', 5000, 'REF-1B-' || :'run', :'run') as p1b \gset
select is((select status::text from public.orders where id = :'o1'), 'shipped', 'a top-up on a shipped order keeps its status');
select public.review_payment(:'staff', :'p1b', 'approve', 5000);
select public.set_order_status(:'c1', :'o1', 'delivered');
select is((select status::text from public.orders where id = :'o1'), 'delivered', 'customer confirms "Order received"');

-- Refunds (A2) ---------------------------------------------------------------------------------
select is(pg_temp.error_code(format('select public.record_refund(%L, %L, 999999, %L, null, %L)', :'staff', :'o2', 'GCash', 'x')),
  'REFUND_EXCEEDS_PAID', 'refund cannot exceed the amount paid');
select public.record_refund(:'staff', :'o2', 5000, 'GCash', 'RF-1', 'Overpaid shipping');
select is((select status::text from public.orders where id = :'o2'), 'processing', 'partial refund leaves the status alone');
select public.record_refund(:'staff', :'o2', 107000, 'GCash', 'RF-2', 'Supplier cancelled');
select is((select status::text from public.orders where id = :'o2'), 'refunded', 'refund of everything paid -> refunded');
select is((select count(*) from public.stock_holds h join public.order_items oi on oi.id = h.order_item_id
            where oi.order_id = :'o2' and h.status <> 'released'), 0::bigint, 'full refund releases stock');

-- Batch arrival --------------------------------------------------------------------------------
select pg_temp.add_to_cart(:'c1', 'PRE-' || :'run', 1);
select pg_temp.place(:'c1', :'run') -> 'orders' -> 0 ->> 'id' as o6 \gset
select pg_temp.pay(:'c1', :'o6', 92000, 'REF-6-' || :'run', :'run') as p6 \gset
select public.review_payment(:'staff', :'p6', 'approve', 92000);
select id as batch from public.preorder_batches where name = 'Batch ' || :'run' \gset
select is(pg_temp.error_code(format('select public.mark_batch_arrived(%L, %L)', :'staff', :'batch')),
  'BATCH_STILL_OPEN', 'an open batch cannot be marked arrived');
update public.preorder_batches set status = 'closed' where id = :'batch';
select is((public.mark_batch_arrived(:'staff', :'batch') ->> 'orders_moved')::int, 1, 'batch arrival moves its paid orders');
select is((select status::text from public.orders where id = :'o6'), 'arrived_ph', 'order is arrived_ph');

-- Late payment approved on a cancelled order, then reinstated straight to processing -----------
select pg_temp.add_to_cart(:'c3', 'ONHAND-' || :'run', 1);
select pg_temp.place(:'c3', :'run') -> 'orders' -> 0 ->> 'id' as o7 \gset
update public.orders set payment_due_at = now() - interval '1 minute' where id = :'o7';
select public.expire_unpaid_orders();
select pg_temp.pay(:'c3', :'o7', 112000, 'REF-7-' || :'run', :'run') as p7 \gset
select public.review_payment(:'staff', :'p7', 'approve', 112000);
select is((select status::text from public.orders where id = :'o7'), 'cancelled',
  'approving a late payment records the money but does not revive the order');
select public.reinstate_order(:'staff', :'o7');
select is((select status::text from public.orders where id = :'o7'), 'processing', 'reinstating a fully paid order -> processing');
select is((select count(*) from public.stock_holds h join public.order_items oi on oi.id = h.order_item_id
            where oi.order_id = :'o7' and h.status = 'committed'), 1::bigint, 'its holds are re-taken and committed');

-- Reinstate fails when the stock is gone -------------------------------------------------------
select public.set_stock(:'staff', pg_temp.variant('LAST-' || :'run'), 2);
select pg_temp.add_to_cart(:'c3', 'LAST-' || :'run', 1);
select pg_temp.place(:'c3', :'run') -> 'orders' -> 0 ->> 'id' as o8 \gset
update public.orders set payment_due_at = now() - interval '1 minute' where id = :'o8';
select public.expire_unpaid_orders();
select pg_temp.add_to_cart(:'c1', 'LAST-' || :'run', 1);
select pg_temp.place(:'c1', :'run');
select pg_temp.pay(:'c3', :'o8', 62000, 'REF-8-' || :'run', :'run');
select is(pg_temp.error_code(format('select public.reinstate_order(%L, %L)', :'staff', :'o8')), 'SOLD_OUT',
  'reinstate is refused when the stock was sold to someone else');

-- Reinstate re-checks the per-customer limit; cancelled orders don't count toward it ------------
update public.preorder_batches set status = 'open', arrived_at = null where id = :'batch';
select pg_temp.add_to_cart(:'c3', 'PRE-' || :'run', 2);
select pg_temp.place(:'c3', :'run') -> 'orders' -> 0 ->> 'id' as o9 \gset
update public.orders set payment_due_at = now() - interval '1 minute' where id = :'o9';
select public.expire_unpaid_orders();
select pg_temp.add_to_cart(:'c3', 'PRE-' || :'run', 2);
select pg_temp.place(:'c3', :'run') -> 'orders' -> 0 ->> 'id' as o10 \gset
select ok(:'o10' is not null, 'a cancelled order does not count toward the per-customer limit');
select pg_temp.pay(:'c3', :'o9', 172000, 'REF-9-' || :'run', :'run');
select is(pg_temp.error_code(format('select public.reinstate_order(%L, %L)', :'staff', :'o9')), 'LIMIT_EXCEEDED',
  'reinstate is refused when it would break the per-customer limit');

-- Only orders cancelled for non-payment take a late receipt (A6) ---------------------------------
select public.cancel_order(:'c3', :'o10', null);
select is(pg_temp.error_code(format('select pg_temp.pay(%L, %L, 1000, %L, %L)', :'c3', :'o10', 'X', :'run')),
  'ORDER_CANCELLED', 'a customer-cancelled order cannot take a payment');

-- Refunds only on paid or cancelled orders -----------------------------------------------------
select pg_temp.add_to_cart(:'c1', 'ONHAND-' || :'run', 1);
select pg_temp.place(:'c1', :'run') -> 'orders' -> 0 ->> 'id' as o11 \gset
select pg_temp.pay(:'c1', :'o11', 50000, 'REF-11-' || :'run', :'run') as p11 \gset
select public.review_payment(:'staff', :'p11', 'approve', 50000);
select is(pg_temp.error_code(format('select public.record_refund(%L, %L, 10000, %L, null, %L)', :'staff', :'o11', 'GCash', 'x')),
  'REFUND_NOT_ALLOWED', 'a part-paid open order cannot be refunded without cancelling it');

-- One upload, one payment ----------------------------------------------------------------------
select public.submit_payment(:'c1', :'o1', 1000, 'DUP-' || :'run', current_date, pg_temp.bank(:'run'),
                             :'o1' || '/' || :'c1' || '/fixed.png', 'image/png', 1000, repeat('b', 64));
select is(pg_temp.error_code(format(
  'select public.submit_payment(%L, %L, 1000, %L, current_date, %L, %L, %L, 1000, %L)',
  :'c1', :'o1', 'DUP2', pg_temp.bank(:'run'), :'o1' || '/' || :'c1' || '/fixed.png', 'image/png', repeat('c', 64))),
  'RECEIPT_ALREADY_USED', 'the same upload cannot be submitted twice');

-- Invariants -----------------------------------------------------------------------------------
select is(pg_temp.inv1_violations(), 0::bigint, 'invariant 1 holds');
select is(pg_temp.inv2_violations(), 0::bigint, 'invariant 2 holds');
select is(pg_temp.inv5_violations(), 0::bigint, 'invariant 5: paid_centavos = sum of approved payments');
select is(pg_temp.inv6_violations(), 0::bigint, 'invariant 6: paid states only when fully paid');

select * from finish();
rollback;
