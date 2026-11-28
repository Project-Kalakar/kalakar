-- =====================================================================
-- DM-12 · behavioural tests · revision 1.1 · run against a freshly built kalakar_order
-- as a superuser:  psql -d kalakar_order -f DM-12_behavioural_tests.sql
-- Every refusal must be answered by the constraint, guard or grant it names.
-- Deferred checks are fired inside each test by SET CONSTRAINTS ALL IMMEDIATE,
-- which runs exactly the trigger COMMIT would run, where a handler can see it.
-- =====================================================================
\set ON_ERROR_STOP 1
SET client_min_messages = warning;
\o /dev/null

CREATE SCHEMA t;
CREATE TABLE t.result (n serial, id text, expect text, got text, pass boolean);

-- Fixture identifiers are generated, never typed: DM-08 lost 76 assertions
-- to non-hex UUID literals that answered every refusal itself.
CREATE FUNCTION t.u(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS
$$ SELECT ('01920000-0000-7000-8000-' || lpad(to_hex(n), 12, '0'))::uuid $$;
CREATE FUNCTION t.ev(n int) RETURNS uuid LANGUAGE sql AS   -- UUIDv7, October 2026
$$ SELECT (substr(app.uuidv7_floor('2026-10-15 00:00+05:30')::text, 1, 14)
           || '7000-8000-' || lpad(to_hex(n), 12, '0'))::uuid $$;
CREATE FUNCTION t.ref(p text, n int) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT p || '_' || lpad(n::text, 26, '0') $$;
CREATE FUNCTION t.ts(hhmm text) RETURNS timestamptz LANGUAGE sql IMMUTABLE AS
$$ SELECT ('2026-10-07 ' || hhmm || ':00+05:30')::timestamptz $$;

-- A refusal passes only if the expected constraint / KLK code / SQLSTATE fired.
CREATE FUNCTION t.no(tid text, expect text, q text,
                     as_role text DEFAULT 'kalakar_order_app') RETURNS void
LANGUAGE plpgsql AS $$
DECLARE con text; msg text; st text; got text;
BEGIN
  BEGIN
    IF as_role IS NOT NULL THEN EXECUTE format('SET LOCAL ROLE %I', as_role); END IF;
    EXECUTE q;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'T.NOT_REFUSED';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS con = CONSTRAINT_NAME, msg = MESSAGE_TEXT, st = RETURNED_SQLSTATE;
  END;
  got := CASE WHEN con <> '' THEN con
              WHEN msg LIKE 'KLK.%' OR msg LIKE 'T.%' THEN split_part(msg, ':', 1)
              ELSE st END;
  INSERT INTO t.result (id, expect, got, pass) VALUES (tid, expect, got, got = expect);
END $$;

-- An acceptance runs, fires deferred checks, then rolls itself back.
CREATE FUNCTION t.ok(tid text, q text,
                     as_role text DEFAULT 'kalakar_order_app') RETURNS void
LANGUAGE plpgsql AS $$
DECLARE msg text; con text;
BEGIN
  BEGIN
    IF as_role IS NOT NULL THEN EXECUTE format('SET LOCAL ROLE %I', as_role); END IF;
    EXECUTE q;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'T.ROLLBACK';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT, con = CONSTRAINT_NAME;
  END;
  INSERT INTO t.result (id, expect, got, pass)
  VALUES (tid, 'accepted', CASE WHEN msg = 'T.ROLLBACK' THEN 'accepted'
                                ELSE coalesce(nullif(con, ''), msg) END, msg = 'T.ROLLBACK');
END $$;

-- Scenario helpers, written the way the service writes. Executed as the app.
-- Pieces t.u(300+p), reservations t.u(400+p), orders t.u(500+o), carts t.u(600+o),
-- addresses t.u(200+o), shipments t.u(700+o), allocations t.u(10000+100o+p).
CREATE FUNCTION t.tsd(d text, hhmm text) RETURNS timestamptz LANGUAGE sql IMMUTABLE AS
$$ SELECT ('2026-10-' || d || ' ' || hhmm || ':00+05:30')::timestamptz $$;

CREATE FUNCTION t.place(o int, pieces int[], set_line boolean DEFAULT false,
                        discount bigint DEFAULT 0) RETURNS void LANGUAGE plpgsql AS $$
DECLARE p int; k int := 0; n int := array_length(pieces, 1);
BEGIN
  INSERT INTO app.address (address_id, principal_id, address_token, pincode, state_code,
    country_code) VALUES (t.u(200 + o), t.u(100 + o), t.ref('tok', 200 + o), '175101', '02', 'IN');
  INSERT INTO app.cart (cart_id, owner_principal_id, status, closed_at)
  VALUES (t.u(600 + o), t.u(100 + o), 'checked_out', t.ts('10:00'));
  INSERT INTO app.customer_order (order_id, order_ref, state, cart_id, buyer_principal_id,
    delivery_address_id, currency_code, items_total_minor, discount_minor,
    coupon_redemption_id, payable_minor, placed_at)
  VALUES (t.u(500 + o), t.ref('order', 500 + o), 'placed', t.u(600 + o), t.u(100 + o),
    t.u(200 + o), 'INR', 200000 * n, discount,
    CASE WHEN discount > 0 THEN t.u(990) END, 200000 * n - discount, t.ts('10:00'));
  IF set_line THEN
    INSERT INTO app.order_line (order_line_id, order_id, line_no, line_kind, listing_id,
      sibling_set_id, quantity, unit_price_minor, line_total_minor)
    VALUES (t.u(20000 + o * 100 + 1), t.u(500 + o), 1, 'sibling_set', t.u(950), t.u(900),
      n, 200000, 200000 * n);
  END IF;
  FOREACH p IN ARRAY pieces LOOP
    k := k + 1;
    IF NOT set_line THEN
      INSERT INTO app.order_line (order_line_id, order_id, line_no, line_kind, listing_id,
        piece_id, quantity, unit_price_minor, line_total_minor)
      VALUES (t.u(20000 + o * 100 + k), t.u(500 + o), k, 'piece', t.u(950 + p), t.u(300 + p),
        1, 200000, 200000);
    END IF;
    INSERT INTO app.allocation (allocation_id, order_line_id, order_id, piece_id,
      reservation_id, state)
    VALUES (t.u(10000 + o * 100 + p),
      t.u(20000 + o * 100 + CASE WHEN set_line THEN 1 ELSE k END), t.u(500 + o),
      t.u(300 + p), t.u(400 + p), 'awaiting_confirmation');
  END LOOP;
  INSERT INTO app.order_promise (order_promise_id, order_id, revision_no, dispatch_by_date,
    delivery_earliest_date, delivery_latest_date, slowest_piece_id, displayed_text,
    engine_rule_ref, serviceability_sync_id, computed_at, promise_computation_id)
  VALUES (t.u(30000 + o * 10 + 1), t.u(500 + o), 1, '2026-10-08', '2026-10-10',
    '2026-10-12', t.u(300 + pieces[1]), 'Arrives 10–12 October', 'promise.policy@1',
    t.u(9), t.ts('09:59'), t.u(31000 + o * 10 + 1));
END $$;
CREATE FUNCTION t.confirm(o int) RETURNS void LANGUAGE sql AS $$
  UPDATE app.allocation SET state = 'confirmed', confirmation_event_id = t.ev(o),
    confirmed_at = t.ts('10:06')
   WHERE order_id = t.u(500 + o) AND state = 'awaiting_confirmation'
$$;
CREATE FUNCTION t.pay(o int) RETURNS void LANGUAGE sql AS $$
  UPDATE app.customer_order SET state = 'paid', payment_intent_id = t.u(850 + o),
    capture_event_id = t.ev(50 + o), paid_at = t.ts('10:05') WHERE order_id = t.u(500 + o)
$$;
CREATE FUNCTION t.ship(o int) RETURNS void LANGUAGE sql AS $$
  UPDATE app.customer_order SET state = 'fulfilling' WHERE order_id = t.u(500 + o);
  INSERT INTO app.shipment (shipment_id, shipment_ref, order_id, address_id, state)
  VALUES (t.u(700 + o), t.ref('shipment', 700 + o), t.u(500 + o), t.u(200 + o), 'preparing');
  INSERT INTO app.shipment_allocation (shipment_id, allocation_id, order_id, shipment_state)
  SELECT t.u(700 + o), allocation_id, order_id, 'preparing' FROM app.allocation
   WHERE order_id = t.u(500 + o) AND state = 'confirmed'
$$;
CREATE FUNCTION t.deliver(o int) RETURNS void LANGUAGE sql AS $$
  UPDATE app.shipment SET state = 'dispatched', dispatched_at = t.tsd('08', '12:00')
   WHERE shipment_id = t.u(700 + o);
  UPDATE app.shipment SET state = 'delivered', delivered_at = t.tsd('09', '15:00'),
    delivery_evidence_event_id = t.ev(70 + o) WHERE shipment_id = t.u(700 + o);
  UPDATE app.customer_order SET state = 'delivered', delivered_at = t.tsd('09', '15:00')
   WHERE order_id = t.u(500 + o)
$$;
-- A return on order 3's piece, with every column a parameter.
CREATE FUNCTION t.ret(st text DEFAULT 'requested', claim text DEFAULT 'RET.DAMAGED_IN_TRANSIT',
                      req_at text DEFAULT '2026-10-10 09:00+05:30') RETURNS text
LANGUAGE sql AS $f$ SELECT format($q$INSERT INTO app.return_request (return_request_id,
  order_id, allocation_id, shipment_id, delivered_at, requested_at, claim_reason_code, state)
  VALUES (t.u(40001), t.u(503), t.u(10303), t.u(703), t.tsd('09', '15:00'), %L, %L, %L)$q$,
  req_at, claim, st) $f$;
GRANT USAGE ON SCHEMA t TO kalakar_order_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO kalakar_order_app;
GRANT EXECUTE ON FUNCTION app.uuidv7_floor(timestamptz) TO kalakar_order_app;

-- ---------------------------------------------------------------------
-- Committed fixtures: O1 placed · O2 paid · O3 delivered · O4 a pair from
-- a set, awaiting · O6 fulfilling, its shipment lost
-- ---------------------------------------------------------------------
SET ROLE kalakar_order_app;
BEGIN; SELECT t.place(1, '{1}'); COMMIT;
BEGIN; SELECT t.place(2, '{2}'); SELECT t.confirm(2); SELECT t.pay(2); COMMIT;
BEGIN; SELECT t.place(3, '{3}'); SELECT t.confirm(3); SELECT t.pay(3); SELECT t.ship(3);
  SELECT t.deliver(3); COMMIT;
BEGIN; SELECT t.place(4, '{4,5}', true); COMMIT;
BEGIN; SELECT t.place(6, '{6}'); SELECT t.confirm(6); SELECT t.pay(6); SELECT t.ship(6);
  UPDATE app.shipment SET state = 'dispatched', dispatched_at = t.tsd('08', '12:00')
   WHERE shipment_id = t.u(706);
  UPDATE app.shipment SET state = 'lost', closed_reason_code = 'SHIP.LOST_IN_TRANSIT'
   WHERE shipment_id = t.u(706); COMMIT;
INSERT INTO app.cart (cart_id, owner_principal_id) VALUES (t.u(651), t.u(151));
RESET ROLE;

-- =====================================================================
-- G · Grants
-- =====================================================================
SELECT t.no('G01 an address is never rewritten — an edit is a new address', '42501',
  $q$UPDATE app.address SET address_token = t.ref('tok', 9) WHERE address_id = t.u(201)$q$);
SELECT t.no('G02 an address an order used cannot be deleted by the app', '42501',
  $q$DELETE FROM app.address WHERE address_id = t.u(201)$q$);
SELECT t.no('G03 app cannot widen the order machine', '42501',
  $q$INSERT INTO app.order_transition VALUES ('cancelled', 'placed')$q$);
SELECT t.no('G04 app cannot rewrite a dedup row', '42501',
  $q$UPDATE app.processed_event SET topic = 'x'$q$);
SELECT t.no('G05 app cannot delete a dedup row', '42501', $q$DELETE FROM app.processed_event$q$);
SELECT t.no('G06 app cannot truncate the outbox', '42501', $q$TRUNCATE app.outbox$q$);
SELECT t.ok('G07 app retires an address from the book', $q$UPDATE app.address
  SET status = 'retired' WHERE address_id = t.u(201)$q$);
SELECT t.ok('G08 app places an order: lines, allocations, promise', $q$SELECT t.place(10, '{10}')$q$);
SELECT t.ok('G09 app places a pair from a sibling set', $q$SELECT t.place(11, '{11,12}', true)$q$);
SELECT t.ok('G10 app confirms, is paid, ships and delivers',
  $q$SELECT t.place(12, '{13}'); SELECT t.confirm(12); SELECT t.pay(12); SELECT t.ship(12);
     SELECT t.deliver(12)$q$);
SELECT t.ok('G11 app merges a guest cart once', $q$INSERT INTO app.cart_merge (guest_cart_id,
  into_cart_id, merged_at, had_capped_line) VALUES (t.u(660), t.u(651), now(), false)$q$);
SELECT t.ok('G12 app writes the customer timeline', $q$INSERT INTO app.timeline_entry
  (timeline_entry_id, order_id, entry_kind, source, timeline_source_confidence,
   location_granularity, location_label, occurred_at, source_event_id)
  VALUES (t.u(1), t.u(502), 'left_cluster', 'village_batch', 'reported',
          'cluster_departure', 'Kullu', t.tsd('08', '06:00'), t.ev(80))$q$);
SELECT t.ok('G13 app accepts a return request', t.ret());
SELECT t.ok('G14 app records a revised promise the customer accepted',
  $q$INSERT INTO app.order_promise (order_promise_id, order_id, revision_no,
     supersedes_promise_id, supersedes_revision_no, revision_reason_code, dispatch_by_date,
     delivery_earliest_date, delivery_latest_date, slowest_piece_id, displayed_text,
     engine_rule_ref, serviceability_sync_id, computed_at, accepted_by_customer_at,
     promise_computation_id)
     VALUES (t.u(30062), t.u(506), 2, t.u(30061), 1, 'PROMISE.RESOURCED', '2026-10-20',
     '2026-10-22', '2026-10-24', t.u(306), 'Now arrives 22–24 October', 'promise.policy@1',
     t.u(9), now(), now(), t.u(31062))$q$);
SELECT t.ok('G15 app publishes OrderPlaced', $q$INSERT INTO app.outbox (event_id,
  aggregate_type, aggregate_id, event_type, topic, envelope) VALUES (t.ev(90), 'order',
  t.ref('order', 501), 'OrderPlaced', 'kalakar.demand.order.v1', '{}')$q$);
SELECT t.ok('G16 app records a consumed event', $q$INSERT INTO app.processed_event
  (consumer_group, event_id, topic) VALUES ('order.reservation', t.ev(91), 'x')$q$);

-- =====================================================================
-- P · processed_event (DM-00 1.6)
-- =====================================================================
SELECT t.no('P01 a redelivery is refused; the error names the partition',
  'processed_event_2026_10_pk', $q$INSERT INTO app.processed_event (consumer_group,
  event_id, topic) VALUES ('g', t.ev(92), 'x'), ('g', t.ev(92), 'x')$q$);
SELECT t.no('P02 an event id that is not UUIDv7 is refused', 'processed_event_uuidv7',
  $q$INSERT INTO app.processed_event (consumer_group, event_id, topic)
     VALUES ('g', overlay(t.ev(93)::text placing '4' from 15)::uuid, 'x')$q$);

-- =====================================================================
-- K · Carts, D-20
-- =====================================================================
SELECT t.no('K01 one active cart per buyer', 'cart_one_active_per_principal',
  $q$INSERT INTO app.cart (cart_id, owner_principal_id) VALUES (t.u(652), t.u(151))$q$);
SELECT t.no('K02 a closed cart records when', 'cart_closed_has_time',
  $q$UPDATE app.cart SET status = 'abandoned' WHERE cart_id = t.u(651)$q$);
CREATE FUNCTION t.line(kind text, piece int, sset int, q int, id int DEFAULT 1) RETURNS text
LANGUAGE sql AS $f$ SELECT format($q$INSERT INTO app.cart_line (cart_line_id, cart_id,
  line_kind, listing_id, piece_id, sibling_set_id, requested_quantity)
  VALUES (t.u(%s), t.u(651), %L, t.u(950), %s, %s, %s)$q$,
  60000 + id, kind, coalesce('t.u(' || (300 + piece) || ')', 'NULL'),
  coalesce('t.u(' || (900 + sset) || ')', 'NULL'), q) $f$;
SELECT t.no('K03 an unknown line kind', 'cart_line_kind', t.line('bundle', 1, NULL, 1));
SELECT t.no('K04 a piece line names a piece and no set', 'cart_line_piece_shape',
  t.line('piece', 1, 1, 1));
SELECT t.no('K05 a set line names a set and no piece', 'cart_line_set_shape',
  t.line('sibling_set', NULL, NULL, 2));
SELECT t.no('K06 a one-of-one has no quantity to choose (D-05)', 'cart_line_one_of_one_is_one',
  t.line('piece', 1, NULL, 2));
SELECT t.no('K07 quantity is at least one', 'cart_line_quantity_positive',
  t.line('sibling_set', NULL, 1, 0));
SELECT t.no('K08 the same unique piece is one line (D-20)', 'cart_line_piece_once_uq',
  t.line('piece', 1, NULL, 1) || ';' || t.line('piece', 1, NULL, 1, 2));
SELECT t.no('K09 the same set is one line; quantities sum (D-20)', 'cart_line_set_once_uq',
  t.line('sibling_set', NULL, 1, 1) || ';' || t.line('sibling_set', NULL, 1, 2, 2));
SELECT t.no('K10 a guest cart merges once, so a retried login cannot sum twice',
  'cart_merge_pk', $q$INSERT INTO app.cart_merge VALUES (t.u(661), t.u(651), now(), false),
  (t.u(661), t.u(651), now(), true)$q$);
SELECT t.no('K11 a cart does not merge into itself', 'cart_merge_not_self',
  $q$INSERT INTO app.cart_merge VALUES (t.u(651), t.u(651), now(), false)$q$);

-- =====================================================================
-- A · Address
-- =====================================================================
CREATE FUNCTION t.addr(tok text, pin text, st text, cc text) RETURNS text LANGUAGE sql AS
$f$ SELECT format($q$INSERT INTO app.address (address_id, principal_id, address_token,
  pincode, state_code, country_code) VALUES (t.u(299), t.u(1), %L, %L, %L, %L)$q$,
  tok, pin, st, cc) $f$;
SELECT t.no('A01 only a vault token, never the address', 'address_token_shape',
  t.addr('12 Mall Road, Kullu', '175101', '02', 'IN'));
SELECT t.no('A02 a pincode has six digits and no leading zero', 'address_pincode_shape',
  t.addr(t.ref('tok', 1), '075101', '02', 'IN'));
SELECT t.no('A03 a GST state code is 01–38', 'address_state_code_shape',
  t.addr(t.ref('tok', 1), '175101', '39', 'IN'));
SELECT t.no('A04 export is deferred (D-28): one CHECK to drop', 'address_domestic_v1',
  t.addr(t.ref('tok', 1), '175101', '02', 'NP'));

-- =====================================================================
-- O · The order
-- =====================================================================
SELECT t.no('O01 guard off: order reference must be order_', 'customer_order_ref_format',
  $q$ALTER TABLE app.customer_order DISABLE TRIGGER customer_order_guard; UPDATE app.customer_order SET order_ref = 'ord_1' WHERE order_id = t.u(501)$q$, NULL);
SELECT t.no('O02 an order is born placed', 'KLK.ORDER_BIRTH',
  $q$INSERT INTO app.customer_order (order_id, order_ref, state, cart_id, buyer_principal_id,
     delivery_address_id, currency_code, items_total_minor, discount_minor, payable_minor,
     placed_at) VALUES (t.u(520), t.ref('order', 520), 'paid', t.u(651), t.u(151),
     t.u(201), 'INR', 1, 0, 1, now())$q$);
CREATE FUNCTION t.ord(items bigint, disc bigint, pay bigint, coupon boolean,
                      cur text DEFAULT 'INR') RETURNS text LANGUAGE sql AS
$f$ SELECT format($q$INSERT INTO app.customer_order (order_id, order_ref, state, cart_id,
  buyer_principal_id, delivery_address_id, currency_code, items_total_minor,
  discount_minor, coupon_redemption_id, payable_minor, placed_at) VALUES (t.u(521),
  t.ref('order', 521), 'placed', t.u(651), t.u(151), t.u(201), %L, %s, %s, %s, %s,
  now())$q$, cur, items, disc, CASE WHEN coupon THEN 't.u(990)' ELSE 'NULL' END, pay) $f$;
SELECT t.no('O03 rupees only', 'customer_order_currency', t.ord(200000, 0, 200000, false, 'USD'));
SELECT t.no('O04 the payable is recomputed, not trusted', 'customer_order_payable_recomputed',
  t.ord(200000, 0, 190000, false));
SELECT t.no('O05 a discount cannot exceed the items', 'customer_order_discount_within_items',
  t.ord(200000, 250000, -50000, true));
SELECT t.no('O06 a discount names its coupon redemption', 'customer_order_discount_names_coupon',
  t.ord(200000, 20000, 180000, false));
SELECT t.no('O07 a coupon with no discount is refused', 'customer_order_coupon_has_discount',
  t.ord(200000, 0, 200000, true));
SELECT t.no('O08 commit: the lines must sum to the order', 'KLK.ORDER_TOTAL_MISMATCH',
  $q$SELECT t.place(13, '{14}'); UPDATE app.customer_order SET state = 'cancelled',
     cancelled_at = now(), cancel_reason_code = 'ORDER.PAYMENT_FAILED'
     WHERE order_id = t.u(513);
     INSERT INTO app.order_line (order_line_id, order_id, line_no, line_kind, listing_id,
     piece_id, quantity, unit_price_minor, line_total_minor) VALUES (t.u(29999), t.u(513),
     2, 'piece', t.u(950), t.u(399), 1, 100000, 100000)$q$);
SELECT t.no('O09 commit: no order without the promise it was sold under (F-12)',
  'KLK.ORDER_WITHOUT_PROMISE', $q$SELECT t.place(14, '{15}');
  ALTER TABLE app.order_promise DISABLE TRIGGER order_promise_guard; DELETE FROM app.order_promise WHERE order_id = t.u(514)$q$, NULL);
SELECT t.no('O10 commit: a line holds exactly its quantity of objects', 'KLK.ALLOCATION_COUNT',
  $q$SELECT t.place(15, '{16,17}', true);
     DELETE FROM app.allocation WHERE allocation_id = t.u(11517)$q$);
SELECT t.no('O11 paid while an object is unconfirmed (DM-11 §09)',
  'KLK.ORDER_UNCONFIRMED_ALLOCATION', $q$SELECT t.pay(1)$q$);
SELECT t.no('O12 paid without the capture that made it paid', 'customer_order_paid_has_capture',
  $q$SELECT t.confirm(1); UPDATE app.customer_order SET state = 'paid', paid_at = now()
     WHERE order_id = t.u(501)$q$);
SELECT t.no('O13 placed cannot jump to delivered', 'KLK.ORDER_TRANSITION',
  $q$UPDATE app.customer_order SET state = 'delivered' WHERE order_id = t.u(501)$q$);
SELECT t.no('O14 a delivered order owes nothing', 'KLK.ORDER_UNDELIVERED_ALLOCATION',
  $q$UPDATE app.customer_order SET state = 'fulfilling' WHERE order_id = t.u(502);
     UPDATE app.customer_order SET state = 'delivered', delivered_at = now()
     WHERE order_id = t.u(502)$q$);
SELECT t.no('O15 closed only after the seven-day return window', 'customer_order_closed_after_window',
  $q$UPDATE app.customer_order SET state = 'closed', closed_at = t.tsd('15', '15:00')
     WHERE order_id = t.u(503)$q$);
SELECT t.ok('O16 closed once the window is over', $q$UPDATE app.customer_order
  SET state = 'closed', closed_at = t.tsd('16', '15:00') WHERE order_id = t.u(503)$q$);
SELECT t.no('O17 not closed while a return is open', 'KLK.ORDER_OPEN_RETURN',
  t.ret() || $q$; UPDATE app.customer_order SET state = 'closed',
  closed_at = t.tsd('16', '15:00') WHERE order_id = t.u(503)$q$);
SELECT t.no('O18 a cancellation is explained', 'customer_order_cancel_is_explained',
  $q$UPDATE app.customer_order SET state = 'cancelled', cancelled_at = now()
     WHERE order_id = t.u(501)$q$);
SELECT t.no('O19 an unknown cancellation reason', 'customer_order_cancel_reason',
  $q$UPDATE app.customer_order SET state = 'cancelled', cancelled_at = now(),
     cancel_reason_code = 'ORDER.CHANGED_MIND' WHERE order_id = t.u(501)$q$);
SELECT t.no('O20 a live order carries no reason', 'customer_order_only_cancelled_has_reason',
  $q$UPDATE app.customer_order SET cancel_reason_code = 'ORDER.PAYMENT_FAILED'
     WHERE order_id = t.u(501)$q$);
SELECT t.no('O21 the payable never changes after placing', 'KLK.ORDER_IMMUTABLE',
  $q$UPDATE app.customer_order SET payable_minor = 1 WHERE order_id = t.u(501)$q$);
SELECT t.no('O22 a cancelled or closed order never moves', 'KLK.ORDER_TERMINAL',
  $q$UPDATE app.customer_order SET state = 'cancelled', cancelled_at = now(),
     cancel_reason_code = 'ORDER.CUSTOMER_CANCELLED' WHERE order_id = t.u(501);
     UPDATE app.customer_order SET state = 'placed' WHERE order_id = t.u(501)$q$);
SELECT t.no('O23 one checkout per cart', 'customer_order_cart_once_uq',
  $q$INSERT INTO app.customer_order (order_id, order_ref, state, cart_id, buyer_principal_id,
     delivery_address_id, currency_code, items_total_minor, discount_minor, payable_minor,
     placed_at) VALUES (t.u(522), t.ref('order', 522), 'placed', t.u(601), t.u(101),
     t.u(201), 'INR', 200000, 0, 200000, now())$q$);
SELECT t.no('O24 guard off: requested is not an order state', 'customer_order_state',
  $q$ALTER TABLE app.customer_order DISABLE TRIGGER customer_order_guard;
     UPDATE app.customer_order SET state = 'shipped' WHERE order_id = t.u(501)$q$, NULL);

-- =====================================================================
-- L · Order lines
-- =====================================================================
CREATE FUNCTION t.oline(kind text, piece int, sset int, q int, price bigint, total bigint,
                        no int DEFAULT 9) RETURNS text LANGUAGE sql AS
$f$ SELECT format($q$INSERT INTO app.order_line (order_line_id, order_id, line_no, line_kind,
  listing_id, piece_id, sibling_set_id, quantity, unit_price_minor, line_total_minor)
  VALUES (t.u(29000), t.u(501), %s, %L, t.u(950), %s, %s, %s, %s, %s)$q$,
  no, kind, coalesce('t.u(' || (300 + piece) || ')', 'NULL'),
  coalesce('t.u(' || (900 + sset) || ')', 'NULL'), q, price, total) $f$;
SELECT t.no('L01 a piece line has no set', 'order_line_piece_shape',
  t.oline('piece', 1, 1, 1, 100000, 100000));
SELECT t.no('L02 a set line has no piece', 'order_line_set_shape',
  t.oline('sibling_set', 1, 1, 2, 100000, 200000));
SELECT t.no('L03 two of a one-of-one', 'order_line_one_of_one_is_one',
  t.oline('piece', 1, NULL, 2, 100000, 200000));
SELECT t.no('L04 a shop price is whole rupees', 'order_line_price_whole_rupees',
  t.oline('piece', 1, NULL, 1, 100050, 100050));
SELECT t.no('L05 the line total is recomputed', 'order_line_total_recomputed',
  t.oline('sibling_set', NULL, 1, 2, 100000, 150000));
SELECT t.no('L06 line numbers are unique within an order', 'order_line_no_uq',
  t.oline('piece', 1, NULL, 1, 100000, 100000, 1));

-- =====================================================================
-- X · Allocation: two bells, two named objects
-- =====================================================================
SELECT t.no('X01 one piece live in two orders', 'allocation_piece_live_once',
  $q$INSERT INTO app.allocation (allocation_id, order_line_id, order_id, piece_id,
     reservation_id, state) VALUES (t.u(19997), t.u(20201), t.u(502), t.u(301), t.u(499),
     'awaiting_confirmation')$q$);
SELECT t.no('X02 one reservation-piece pair bound twice', 'allocation_reservation_piece_uq',
  $q$INSERT INTO app.allocation (allocation_id, order_line_id, order_id, piece_id,
     reservation_id, state) VALUES (t.u(19999), t.u(20301), t.u(503), t.u(303), t.u(403),
     'awaiting_confirmation')$q$);
SELECT t.no('X03 an allocation on another order''s line', 'allocation_line_fk',
  $q$INSERT INTO app.allocation (allocation_id, order_line_id, order_id, piece_id,
     reservation_id, state) VALUES (t.u(19999), t.u(20101), t.u(502), t.u(398), t.u(498),
     'awaiting_confirmation')$q$);
SELECT t.no('X04 confirmed without the ReservationConfirmed that confirmed it',
  'allocation_confirmed_has_evidence', $q$UPDATE app.allocation SET state = 'confirmed'
  WHERE allocation_id = t.u(10101)$q$);
SELECT t.no('X05 awaiting cannot carry evidence', 'allocation_awaiting_has_no_evidence',
  $q$UPDATE app.allocation SET confirmed_at = now() WHERE allocation_id = t.u(10101)$q$);
SELECT t.no('X06 a released object is explained', 'allocation_closed_is_explained',
  $q$UPDATE app.allocation SET state = 'released', closed_at = now()
     WHERE allocation_id = t.u(10202)$q$);
SELECT t.no('X07 allocation reasons are ALLOC.', 'allocation_close_reason_format',
  $q$UPDATE app.allocation SET state = 'released', closed_at = now(),
     close_reason_code = 'REFUND' WHERE allocation_id = t.u(10202)$q$);
SELECT t.no('X08 a live allocation carries no reason', 'allocation_live_is_unexplained',
  $q$UPDATE app.allocation SET close_reason_code = 'ALLOC.X' WHERE allocation_id = t.u(10101)$q$);
CREATE FUNCTION t.repl(kind text, piece int, replaced int, resv int) RETURNS text LANGUAGE sql AS
$f$ SELECT format($q$UPDATE app.allocation SET state = 'superseded', closed_at = now(),
  close_reason_code = 'ALLOC.REPLACED' WHERE allocation_id = t.u(10202);
  INSERT INTO app.allocation (allocation_id, order_line_id, order_id, piece_id,
  reservation_id, state, confirmation_event_id, confirmed_at, replaces_allocation_id,
  replaced_piece_id, replacement_kind) VALUES (t.u(10299), t.u(20201), t.u(502), t.u(%s),
  t.u(%s), 'confirmed', t.ev(99), now(), t.u(10202), t.u(%s), %L)$q$,
  300 + piece, 400 + resv, 300 + replaced, kind) $f$;
SELECT t.ok('X09 F-03: the substitute replaces the original; both named',
  t.repl('substitution', 20, 2, 20));
SELECT t.ok('X10 F-16: a rebind keeps the piece under a new reservation',
  t.repl('rebind', 2, 2, 21));
SELECT t.no('X11 a substitution must change the piece', 'allocation_substitution_changes_piece',
  t.repl('substitution', 2, 2, 21));
SELECT t.no('X12 a rebind must keep the piece', 'allocation_rebind_keeps_piece',
  t.repl('rebind', 20, 2, 20));
SELECT t.no('X13 the replaced piece is pinned to the row replaced', 'allocation_replaces_fk',
  t.repl('substitution', 20, 7, 20));
SELECT t.no('X14 a replacement without its kind', 'allocation_replacement_is_complete',
  t.repl(NULL, 20, 2, 20));
SELECT t.no('X15 superseding without a replacement leaves the line short', 'KLK.ALLOCATION_COUNT',
  $q$UPDATE app.allocation SET state = 'superseded', closed_at = now(),
     close_reason_code = 'ALLOC.REPLACED' WHERE allocation_id = t.u(10202)$q$);
SELECT t.no('X16 a row is replaced once', 'allocation_replaced_once_uq',
  t.repl('substitution', 20, 2, 20) || $q$; INSERT INTO app.allocation (allocation_id,
  order_line_id, order_id, piece_id, reservation_id, state, confirmation_event_id,
  confirmed_at, replaces_allocation_id, replaced_piece_id, replacement_kind) VALUES
  (t.u(10298), t.u(20201), t.u(502), t.u(322), t.u(422), 'confirmed', t.ev(98), now(),
  t.u(10202), t.u(302), 'substitution')$q$);
SELECT t.no('X17 a superseded allocation never returns', 'KLK.ALLOCATION_TERMINAL',
  t.repl('substitution', 20, 2, 20) || $q$; UPDATE app.allocation SET state = 'confirmed'
  WHERE allocation_id = t.u(10202)$q$);
SELECT t.no('X18 the piece an allocation names is fixed', 'KLK.ALLOCATION_IMMUTABLE',
  $q$UPDATE app.allocation SET piece_id = t.u(399) WHERE allocation_id = t.u(10101)$q$);
SELECT t.no('X19 an allocation is born awaiting or confirmed', 'KLK.ALLOCATION_BIRTH',
  $q$INSERT INTO app.allocation (allocation_id, order_line_id, order_id, piece_id,
     reservation_id, state) VALUES (t.u(19998), t.u(20101), t.u(501), t.u(397), t.u(497),
     'returned')$q$);
SELECT t.no('X20 guard off: an unknown allocation state', 'allocation_state',
  $q$ALTER TABLE app.allocation DISABLE TRIGGER allocation_guard;
     UPDATE app.allocation SET state = 'sold' WHERE allocation_id = t.u(10101)$q$, NULL);

-- =====================================================================
-- R · The promise, as displayed (F-12)
-- =====================================================================
CREATE FUNCTION t.prom(rev int, sup int, suprev int, reason text, d1 text, d2 text, d3 text,
                       txt text DEFAULT 'Arrives soon', o int DEFAULT 1) RETURNS text
LANGUAGE sql AS $f$ SELECT format($q$INSERT INTO app.order_promise (order_promise_id,
  order_id, revision_no, supersedes_promise_id, supersedes_revision_no, revision_reason_code,
  dispatch_by_date, delivery_earliest_date, delivery_latest_date, slowest_piece_id,
  displayed_text, engine_rule_ref, serviceability_sync_id, computed_at,
  promise_computation_id)
  VALUES (t.u(39999), t.u(%s), %s, t.u(%s), %s, %L, %L, %L, %L, t.u(301), %L,
  'promise.policy@1', t.u(9), now(),
  t.u(38999))$q$, 500 + o, rev, sup, coalesce(suprev::text, 'NULL'), reason, d1, d2, d3, txt) $f$;
SELECT t.no('R01 dispatch, earliest, latest — in that order', 'order_promise_dates_ordered',
  t.prom(2, 30011, 1, 'PROMISE.RESOURCED', '2026-10-12', '2026-10-10', '2026-10-14'));
SELECT t.no('R02 the promise stores what was displayed', 'order_promise_text_present',
  t.prom(2, 30011, 1, 'PROMISE.RESOURCED', '2026-10-08', '2026-10-10', '2026-10-14', '  '));
SELECT t.no('R03 a first promise supersedes nothing', 'order_promise_first_stands_alone',
  t.prom(1, 30011, NULL, NULL, '2026-10-08', '2026-10-10', '2026-10-14'));
SELECT t.no('R04 a revision says why', 'order_promise_revision_is_explained',
  t.prom(2, 30011, 1, NULL, '2026-10-08', '2026-10-10', '2026-10-14'));
SELECT t.no('R05 a revision follows the previous one', 'order_promise_previous_revision',
  t.prom(3, 30011, 1, 'PROMISE.RESOURCED', '2026-10-08', '2026-10-10', '2026-10-14'));
SELECT t.no('R06 a revision supersedes this order''s promise, not another''s',
  'order_promise_supersedes_fk',
  t.prom(2, 30021, 1, 'PROMISE.RESOURCED', '2026-10-08', '2026-10-10', '2026-10-14'));
SELECT t.no('R07 promise reasons are PROMISE.', 'order_promise_reason_format',
  t.prom(2, 30011, 1, 'LATE', '2026-10-08', '2026-10-10', '2026-10-14'));
SELECT t.no('R08 "you told me five days": the record does not change',
  'KLK.PROMISE_IMMUTABLE', $q$UPDATE app.order_promise SET delivery_latest_date = '2026-10-20'
  WHERE order_promise_id = t.u(30011)$q$);
SELECT t.no('R09 a promise shown is never deleted', 'KLK.PROMISE_IMMUTABLE',
  $q$DELETE FROM app.order_promise WHERE order_promise_id = t.u(30011)$q$);
SELECT t.ok('R10 the customer''s acceptance is added once',
  $q$UPDATE app.order_promise SET accepted_by_customer_at = now()
     WHERE order_promise_id = t.u(30011)$q$);
SELECT t.no('R11 an acceptance, once recorded, is not rewritten', 'KLK.PROMISE_IMMUTABLE',
  $q$UPDATE app.order_promise SET accepted_by_customer_at = now()
     WHERE order_promise_id = t.u(30011);
     UPDATE app.order_promise SET accepted_by_customer_at = now() + interval '1 day'
     WHERE order_promise_id = t.u(30011)$q$);

-- =====================================================================
-- S · Shipments
-- =====================================================================
SELECT t.no('S01 guard off: shipment reference must be shipment_', 'shipment_ref_format',
  $q$ALTER TABLE app.shipment DISABLE TRIGGER shipment_guard; UPDATE app.shipment SET shipment_ref = 'consignment_1' WHERE shipment_id = t.u(703)$q$, NULL);
SELECT t.no('S02 a shipment is born preparing', 'KLK.SHIPMENT_BIRTH',
  $q$INSERT INTO app.shipment (shipment_id, shipment_ref, order_id, address_id, state)
     VALUES (t.u(752), t.ref('shipment', 752), t.u(502), t.u(202), 'dispatched')$q$);
SELECT t.no('S03 v1: a shipment goes to the order''s address (D-28)',
  'shipment_v1_single_destination_fk',
  $q$INSERT INTO app.shipment (shipment_id, shipment_ref, order_id, address_id, state)
     VALUES (t.u(752), t.ref('shipment', 752), t.u(502), t.u(201), 'preparing')$q$);
SELECT t.no('S04 delivered without the courier''s evidence', 'shipment_delivered_has_evidence',
  $q$SELECT t.ship(2); UPDATE app.shipment SET state = 'dispatched', dispatched_at = now()
     WHERE shipment_id = t.u(702); UPDATE app.shipment SET state = 'delivered',
     delivered_at = now() + interval '1 day' WHERE shipment_id = t.u(702)$q$);
SELECT t.no('S05 delivered before it was dispatched', 'shipment_delivered_after_dispatch',
  $q$SELECT t.ship(2); UPDATE app.shipment SET state = 'dispatched', dispatched_at = now()
     WHERE shipment_id = t.u(702); UPDATE app.shipment SET state = 'delivered',
     delivered_at = now() - interval '1 day', delivery_evidence_event_id = t.ev(97)
     WHERE shipment_id = t.u(702)$q$);
SELECT t.no('S06 a lost parcel is explained', 'shipment_terminal_is_explained',
  $q$SELECT t.ship(2); UPDATE app.shipment SET state = 'dispatched', dispatched_at = now()
     WHERE shipment_id = t.u(702); UPDATE app.shipment SET state = 'lost'
     WHERE shipment_id = t.u(702)$q$);
SELECT t.no('S07 shipment reasons are SHIP.', 'shipment_reason_format',
  $q$SELECT t.ship(2); UPDATE app.shipment SET state = 'cancelled',
     closed_reason_code = 'CANCELLED' WHERE shipment_id = t.u(702)$q$);
SELECT t.no('S08 a late in_transit cannot undo a delivery', 'KLK.SHIPMENT_TERMINAL',
  $q$UPDATE app.shipment SET state = 'in_transit' WHERE shipment_id = t.u(703)$q$);
SELECT t.no('S09 a late dispatch scan cannot undo in_transit', 'KLK.SHIPMENT_BACKWARDS',
  $q$SELECT t.ship(2); UPDATE app.shipment SET state = 'in_transit', dispatched_at = now()
     WHERE shipment_id = t.u(702); UPDATE app.shipment SET state = 'dispatched'
     WHERE shipment_id = t.u(702)$q$);
SELECT t.no('S10 a parcel already handed over is not cancelled', 'KLK.SHIPMENT_TRANSITION',
  $q$SELECT t.ship(2); UPDATE app.shipment SET state = 'dispatched', dispatched_at = now()
     WHERE shipment_id = t.u(702); UPDATE app.shipment SET state = 'cancelled',
     closed_reason_code = 'SHIP.CANCELLED' WHERE shipment_id = t.u(702)$q$);
SELECT t.no('S11 a re-ship replaces a failed shipment, not a delivered one',
  'shipment_reship_of_failed', $q$INSERT INTO app.shipment (shipment_id, shipment_ref,
  order_id, address_id, state, reship_of_shipment_id, reship_of_state) VALUES (t.u(753),
  t.ref('shipment', 753), t.u(503), t.u(203), 'preparing', t.u(703), 'delivered')$q$);
SELECT t.no('S12 a re-ship cannot misstate the state of what it replaces', 'shipment_reship_fk',
  $q$INSERT INTO app.shipment (shipment_id, shipment_ref, order_id, address_id, state,
  reship_of_shipment_id, reship_of_state) VALUES (t.u(753), t.ref('shipment', 753),
  t.u(503), t.u(203), 'preparing', t.u(703), 'lost')$q$);
SELECT t.ok('S13 the lost parcel is re-shipped and its object travels again',
  $q$INSERT INTO app.shipment (shipment_id, shipment_ref, order_id, address_id, state,
  reship_of_shipment_id, reship_of_state) VALUES (t.u(756), t.ref('shipment', 756),
  t.u(506), t.u(206), 'preparing', t.u(706), 'lost');
  INSERT INTO app.shipment_allocation VALUES (t.u(756), t.u(10606), t.u(506), 'preparing')$q$);
SELECT t.no('S14 one object in two live shipments', 'shipment_allocation_live_once',
  $q$SELECT t.ship(2); INSERT INTO app.shipment (shipment_id, shipment_ref, order_id,
  address_id, state) VALUES (t.u(754), t.ref('shipment', 754), t.u(502), t.u(202),
  'preparing'); INSERT INTO app.shipment_allocation VALUES (t.u(754), t.u(10202), t.u(502),
  'preparing')$q$);
SELECT t.no('S15 another order''s object in this shipment', 'shipment_allocation_allocation_fk',
  $q$INSERT INTO app.shipment_allocation VALUES (t.u(703), t.u(10202), t.u(503), 'delivered')$q$);
SELECT t.no('S16 guard off: an unknown shipment state', 'shipment_state',
  $q$ALTER TABLE app.shipment DISABLE TRIGGER shipment_guard;
     SELECT t.ship(2); UPDATE app.shipment SET state = 'shipped', dispatched_at = now()
     WHERE shipment_id = t.u(702)$q$, NULL);

-- =====================================================================
-- T · The customer timeline
-- =====================================================================
CREATE FUNCTION t.tl(kind text, src text, conf text, gran text, label text, exp text,
                     ev int DEFAULT 81) RETURNS text LANGUAGE sql AS
$f$ SELECT format($q$INSERT INTO app.timeline_entry (timeline_entry_id, order_id,
  entry_kind, source, timeline_source_confidence, location_granularity, location_label,
  occurred_at, expected_on, source_event_id) VALUES (t.u(%s), t.u(502), %L, %L, %L, %L, %L,
  now(), %L, t.ev(%s))$q$, 50000 + ev, kind, src, conf, gran, label, exp, ev) $f$;
SELECT t.no('T01 a village-leg event never claims confirmed (DM-00 §05)',
  'timeline_entry_village_leg_never_confirmed',
  t.tl('left_cluster', 'village_batch', 'confirmed', 'cluster_departure', 'Kullu', NULL));
SELECT t.no('T02 no facility-level precision on the village leg',
  'timeline_entry_village_leg_coarse',
  t.tl('left_cluster', 'village_batch', 'reported', 'facility', 'Kullu bus stand', NULL));
SELECT t.no('T03 a place needs a granularity', 'timeline_entry_label_needs_granularity',
  t.tl('in_transit', 'courier_scan', 'confirmed', 'none', 'Delhi', NULL));
SELECT t.no('T04 an expectation is a date', 'timeline_entry_expected_has_date',
  t.tl('expected_arrival', 'platform', 'expected', 'none', NULL, NULL));
SELECT t.no('T05 a fact carries no expected date', 'timeline_entry_date_only_when_expected',
  t.tl('in_transit', 'courier_scan', 'confirmed', 'city', 'Delhi', '2026-10-09'));
SELECT t.no('T06 "expected Thursday" is never a fact kind', 'timeline_entry_expectation_kinds',
  t.tl('in_transit', 'platform', 'expected', 'none', NULL, '2026-10-09'));
SELECT t.no('T07 delivery is observed by a courier or a person, never inferred',
  'timeline_entry_delivery_is_observed',
  t.tl('delivered', 'platform', 'confirmed', 'none', NULL, NULL));
SELECT t.no('T08 one source event, one entry of a kind', 'timeline_entry_source_once_uq',
  t.tl('in_transit', 'courier_scan', 'confirmed', 'city', 'Delhi', NULL) || ';' ||
  replace(t.tl('in_transit', 'courier_scan', 'confirmed', 'city', 'Delhi', NULL),
          't.u(50081)', 't.u(50082)'));
SELECT t.ok('T09 entries arrive in any order; the timeline is sorted by occurred_at',
  replace(t.tl('handed_to_courier', 'hub', 'confirmed', 'facility', 'Delhi hub', NULL, 83),
          'now()', 'now() + interval ''1 hour''') || ';' ||
  t.tl('packed', 'hub', 'confirmed', 'facility', 'Delhi hub', NULL, 84));
SELECT t.ok('T10 "left Kullu on Tuesday''s batch, expected Thursday" (F-02)',
  t.tl('left_cluster', 'village_batch', 'reported', 'cluster_departure', 'Kullu', NULL, 85)
  || ';' || t.tl('expected_arrival', 'platform', 'expected', 'none', NULL, '2026-10-09', 86));

-- =====================================================================
-- V · Returns (F-14)
-- =====================================================================
SELECT t.no('V01 eight days after delivery is outside the window', 'return_request_within_window',
  t.ret(req_at => '2026-10-16 15:00+05:30'));
SELECT t.no('V02 a return before delivery', 'return_request_after_delivery',
  t.ret(req_at => '2026-10-09 09:00+05:30'));
SELECT t.no('V03 an unknown claim', 'return_request_claim', t.ret(claim => 'RET.TOO_SMALL'));
SELECT t.no('V04 a return is born requested', 'KLK.RETURN_BIRTH', t.ret('approved'));
SELECT t.no('V05 the window is pinned to this shipment''s delivery', 'return_request_delivery_fk',
  replace(t.ret(), 't.tsd(''09'', ''15:00'')', 't.tsd(''08'', ''15:00'')'));
SELECT t.no('V06 natural variation is never approved — it is the proof of handwork',
  'return_request_policy_excludes_variation', t.ret(claim => 'RET.NATURAL_VARIATION') ||
  $q$; UPDATE app.return_request SET state = 'approved', decided_at = now(),
  decided_by = 'user_x', decision_reasoning = 'goodwill' WHERE return_request_id = t.u(40001)$q$);
SELECT t.ok('V07 natural variation declined, with the explanation logged',
  t.ret(claim => 'RET.NATURAL_VARIATION') || $q$; UPDATE app.return_request
  SET state = 'declined', decided_at = now(), decided_by = 'user_x',
  decision_reasoning = 'Hand-thrown: glaze pooling differs piece to piece, as stated.'
  WHERE return_request_id = t.u(40001)$q$);
SELECT t.no('V08 a decision without its reasoning', 'return_request_decision_is_reasoned',
  t.ret() || $q$; UPDATE app.return_request SET state = 'approved', decided_at = now(),
  decided_by = 'user_x' WHERE return_request_id = t.u(40001)$q$);
SELECT t.no('V09 an undecided request carries no decision', 'return_request_undecided_is_clean',
  t.ret() || $q$; UPDATE app.return_request SET decided_by = 'user_x'
  WHERE return_request_id = t.u(40001)$q$);
CREATE FUNCTION t.approve() RETURNS text LANGUAGE sql AS $f$ SELECT $q$;
  UPDATE app.return_request SET state = 'approved', decided_at = now(), decided_by = 'user_x',
  decision_reasoning = 'Photo shows a crack consistent with transit'
  WHERE return_request_id = t.u(40001)$q$ $f$;
SELECT t.no('V10 received without an inspection', 'return_request_received_is_inspected',
  t.ret() || t.approve() || $q$; UPDATE app.return_request SET state = 'received',
  received_at = now() WHERE return_request_id = t.u(40001)$q$);
SELECT t.no('V11 transit damage confirmed: the maker is paid in full',
  'return_request_transit_damage_pays_maker', t.ret() || t.approve() || $q$;
  UPDATE app.return_request SET state = 'received', received_at = now(),
  inspection_outcome = 'claim_confirmed' WHERE return_request_id = t.u(40001)$q$);
SELECT t.no('V12 no refund on a claim the hub did not confirm',
  'return_request_refund_needs_confirmed_claim', t.ret() || t.approve() || $q$;
  UPDATE app.return_request SET state = 'received', received_at = now(),
  inspection_outcome = 'claim_not_confirmed' WHERE return_request_id = t.u(40001);
  UPDATE app.return_request SET state = 'refunded', credit_note_ref = 'CN-1',
  refund_event_id = t.ev(95) WHERE return_request_id = t.u(40001)$q$);
SELECT t.no('V13 a refund is a credit note against the invoice',
  'return_request_refund_has_credit_note', t.ret() || t.approve() || $q$;
  UPDATE app.return_request SET state = 'received', received_at = now(),
  inspection_outcome = 'claim_confirmed', artisan_paid_in_full = true
  WHERE return_request_id = t.u(40001); UPDATE app.return_request SET state = 'refunded'
  WHERE return_request_id = t.u(40001)$q$);
SELECT t.ok('V14 damaged in transit: approved, received, maker paid, refunded',
  t.ret() || t.approve() || $q$; UPDATE app.return_request SET state = 'received',
  received_at = now(), inspection_outcome = 'claim_confirmed', artisan_paid_in_full = true
  WHERE return_request_id = t.u(40001); UPDATE app.return_request SET state = 'refunded',
  credit_note_ref = 'CN-26-27-000041', refund_event_id = t.ev(96)
  WHERE return_request_id = t.u(40001)$q$);
SELECT t.no('V15 one return per object', 'return_request_once_per_object_uq',
  t.ret() || ';' || replace(t.ret(), 't.u(40001)', 't.u(40002)'));
SELECT t.no('V16 requested cannot skip to received', 'KLK.RETURN_TRANSITION',
  t.ret() || $q$; UPDATE app.return_request SET state = 'received', received_at = now(),
  inspection_outcome = 'claim_confirmed' WHERE return_request_id = t.u(40001)$q$);
SELECT t.no('V17 the claim is what the buyer said', 'KLK.RETURN_IMMUTABLE',
  t.ret() || $q$; UPDATE app.return_request SET claim_reason_code = 'RET.MISDESCRIBED'
  WHERE return_request_id = t.u(40001)$q$);

-- =====================================================================
-- E · Outbox
-- =====================================================================
CREATE FUNCTION t.ob(topic text, typ text, agg text, aid text) RETURNS text LANGUAGE sql AS
$f$ SELECT format($q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id,
  event_type, topic, envelope) VALUES (t.ev(94), %L, %L, %L, %L, '{}')$q$, agg, aid, typ,
  topic) $f$;
SELECT t.no('E01 the DM-07 erratum, refused: the topic is demand, not commerce', 'outbox_topic',
  t.ob('kalakar.commerce.order.v1', 'OrderDelivered', 'order', t.ref('order', 503)));
SELECT t.no('E02 only the six order events', 'outbox_event_type',
  t.ob('kalakar.demand.order.v1', 'ShipmentDelivered', 'order', t.ref('order', 503)));
SELECT t.no('E03 keyed by the order, even for a shipment''s delivery', 'outbox_keyed_by_order',
  t.ob('kalakar.demand.order.v1', 'OrderDelivered', 'shipment', t.ref('shipment', 703)));

-- =====================================================================
-- D · Derived facts after a sequence (DM-11 §09's arrival orders)
-- =====================================================================
SELECT t.ok('D01 capture first, then confirmation, then paid',
  $q$SELECT t.place(17, '{18}'); UPDATE app.customer_order SET payment_intent_id = t.u(867),
     capture_event_id = t.ev(67), paid_at = now() WHERE order_id = t.u(517);
     SELECT t.confirm(17); UPDATE app.customer_order SET state = 'paid'
     WHERE order_id = t.u(517)$q$);
SELECT t.ok('D02 confirmation first, then capture, then paid',
  $q$SELECT t.place(18, '{19}'); SELECT t.confirm(18); SELECT t.pay(18)$q$);
SELECT t.ok('D03 a pair with one substitution still holds two named objects, three rows',
  $q$SELECT t.place(19, '{21,22}', true); SELECT t.confirm(19);
     UPDATE app.allocation SET state = 'superseded', closed_at = now(),
       close_reason_code = 'ALLOC.QC_SUBSTITUTED' WHERE allocation_id = t.u(11922);
     INSERT INTO app.allocation (allocation_id, order_line_id, order_id, piece_id,
       reservation_id, state, confirmation_event_id, confirmed_at, replaces_allocation_id,
       replaced_piece_id, replacement_kind) VALUES (t.u(11923), t.u(21901), t.u(519),
       t.u(323), t.u(423), 'confirmed', t.ev(19), now(), t.u(11922), t.u(322),
       'substitution');
     SET CONSTRAINTS ALL IMMEDIATE;
     DO $d$ BEGIN IF (SELECT row(count(*) FILTER (WHERE state <> 'superseded'), count(*))
       FROM app.allocation WHERE order_id = t.u(519)) IS DISTINCT FROM row(2::bigint, 3::bigint)
       THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$);
SELECT t.ok('D04 losing a parcel frees its object for the re-ship, by cascade',
  $q$DO $d$ BEGIN IF (SELECT shipment_state FROM app.shipment_allocation
     WHERE shipment_id = t.u(706)) <> 'lost' THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$);

-- =====================================================================
-- N · Gates, each shown able to fail
-- =====================================================================
CREATE FUNCTION t.gate_names() RETURNS text[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(n ORDER BY n), '{}') FROM (
    SELECT c.conname AS n FROM pg_constraint c JOIN pg_class r ON r.oid = c.conrelid
     WHERE r.relnamespace = 'app'::regnamespace AND c.contype IN ('c','u','p','f','x')
       AND c.conname ~ '(_check|_key|_pkey|_fkey)$'
    UNION ALL
    SELECT i.relname FROM pg_class i WHERE i.relnamespace = 'app'::regnamespace
       AND i.relkind IN ('i','I') AND i.relname ~ '(_idx|_pkey|_key)$') x $$;
CREATE FUNCTION t.gate_shape() RETURNS text[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(table_name || '.' || column_name ORDER BY 1), '{}')
    FROM information_schema.columns WHERE table_schema = 'app'
     AND (column_name ~ '((^|_)(available|qty|on_hand|in_stock|remaining|stock)|_count$)'
       OR column_name ~ '(^|_)(lat|lng|latitude|longitude|geo)(_|$)'
       OR (column_name ~ '(^|_)quantity$' AND (table_name, column_name) NOT IN
           (('cart_line', 'requested_quantity'), ('order_line', 'quantity'))))
     AND (table_name, column_name) NOT IN (('outbox', 'attempt_count')) $$;
SELECT t.ok('N01 Gate 4: no generated constraint or index name',
  $q$DO $d$ BEGIN IF t.gate_names() <> '{}' THEN RAISE EXCEPTION 'T.FAIL %', t.gate_names();
  END IF; END $d$$q$, NULL);
SELECT t.ok('N02 Gate 4 names a planted one',
  $q$ALTER TABLE app.shipment ADD UNIQUE (courier_awb);
  DO $d$ BEGIN IF t.gate_names() <> '{shipment_courier_awb_key,shipment_courier_awb_key}'
  THEN RAISE EXCEPTION 'T.FAIL %', t.gate_names(); END IF; END $d$$q$, NULL);
SELECT t.ok('N03 D-05 and no coordinates: quantity only on the two buyer-chosen lines',
  $q$DO $d$ BEGIN IF t.gate_shape() <> '{}' THEN RAISE EXCEPTION 'T.FAIL %', t.gate_shape();
  END IF; END $d$$q$, NULL);
SELECT t.ok('N04 the shape gate names a planted quantity and a planted coordinate',
  $q$ALTER TABLE app.allocation ADD COLUMN quantity integer;
  ALTER TABLE app.address ADD COLUMN latitude numeric;
  DO $d$ BEGIN IF t.gate_shape() <> '{address.latitude,allocation.quantity}'
  THEN RAISE EXCEPTION 'T.FAIL %', t.gate_shape(); END IF; END $d$$q$, NULL);
SELECT t.ok('N05 no floating point, no varchar(n), no naive timestamp',
  $q$DO $d$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'app'
  AND data_type IN ('real', 'double precision', 'character varying',
  'timestamp without time zone')) THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$, NULL);
SELECT t.ok('N06 no table owned by a login role',
  $q$DO $d$ BEGIN IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner
  WHERE c.relnamespace = 'app'::regnamespace AND c.relkind IN ('r','p') AND r.rolcanlogin)
  THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$, NULL);
SELECT t.ok('N07 no login role can mutate processed_event',
  $q$DO $d$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.role_table_grants g
  LEFT JOIN pg_roles r ON r.rolname = g.grantee WHERE g.table_schema = 'app'
  AND g.table_name LIKE 'processed_event%' AND g.privilege_type IN ('UPDATE','DELETE','TRUNCATE')
  AND (g.grantee = 'PUBLIC' OR r.rolcanlogin)) THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$,
  NULL);
SELECT t.ok('N08 all eight guards are ENABLE ALWAYS',
  $q$DO $d$ BEGIN IF (SELECT count(*) FROM pg_trigger WHERE tgrelid IN
  (SELECT oid FROM pg_class WHERE relnamespace = 'app'::regnamespace) AND NOT tgisinternal
  AND tgenabled = 'A') <> 8 THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$, NULL);

-- =====================================================================
-- Revision 1.1 · C · the errata, each refusal attributed to one cause
-- t.sole runs the refusal through t.no, then drops the constraint or unique
-- index it names and runs the same statement again: it must now be
-- accepted, deferred checks included, or the assertion fails — a refusal
-- with a second cause proves nothing about the first. Every helper below is
-- plpgsql, so this block also loads against revision 1.0's schema, where
-- each C assertion that tests a change fails.
-- =====================================================================
CREATE FUNCTION t.sole(tid text, expect text, q text,
                       as_role text DEFAULT 'kalakar_order_app') RETURNS void
LANGUAGE plpgsql AS $$
DECLARE msg text; con text; rel regclass;
BEGIN
  PERFORM t.no(tid, expect, q, as_role);
  IF NOT (SELECT pass FROM t.result WHERE id = tid) THEN RETURN; END IF;
  SELECT c.conrelid::regclass INTO rel FROM pg_constraint c
   WHERE c.conname = expect AND c.connamespace = 'app'::regnamespace LIMIT 1;
  BEGIN
    IF rel IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', rel, expect);
    ELSE
      EXECUTE format('DROP INDEX app.%I', expect);
    END IF;
    IF as_role IS NOT NULL THEN EXECUTE format('SET LOCAL ROLE %I', as_role); END IF;
    EXECUTE q;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'T.ROLLBACK';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT, con = CONSTRAINT_NAME;
  END;
  IF msg <> 'T.ROLLBACK' THEN
    UPDATE t.result SET pass = false,
           got = got || ' · without it: ' || coalesce(nullif(con, ''), msg)
     WHERE id = tid;
  END IF;
END $$;

-- An event ID of a given instant.
CREATE FUNCTION t.evat(ts timestamptz, n int) RETURNS uuid LANGUAGE sql AS
$$ SELECT (substr(app.uuidv7_floor(ts)::text, 1, 14)
           || '7000-8000-' || lpad(to_hex(n), 12, '0'))::uuid $$;

-- An order of one line, every field a parameter. By default a full
-- commission: no listing, no piece, no reservation, its comm_ named, and a
-- promise with no slowest piece yet (ENG-04 records "none yet").
CREATE FUNCTION t.comm(o int, kind text DEFAULT 'commission', listing int DEFAULT NULL,
                       piece int DEFAULT NULL, resv int DEFAULT NULL,
                       cref text DEFAULT 'auto', qty int DEFAULT 1,
                       slowest int DEFAULT NULL, opts text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE k int;
BEGIN
  INSERT INTO app.address (address_id, principal_id, address_token, pincode, state_code,
    country_code) VALUES (t.u(200 + o), t.u(100 + o), t.ref('tok', 200 + o), '175101', '02', 'IN');
  INSERT INTO app.cart (cart_id, owner_principal_id, status, closed_at)
  VALUES (t.u(600 + o), t.u(100 + o), 'checked_out', t.ts('10:00'));
  INSERT INTO app.customer_order (order_id, order_ref, state, cart_id, buyer_principal_id,
    delivery_address_id, currency_code, items_total_minor, discount_minor, payable_minor,
    placed_at)
  VALUES (t.u(500 + o), t.ref('order', 500 + o), 'placed', t.u(600 + o), t.u(100 + o),
    t.u(200 + o), 'INR', 500000 * qty, 0, 500000 * qty, t.ts('10:00'));
  INSERT INTO app.order_line (order_line_id, order_id, line_no, line_kind, listing_id,
    piece_id, quantity, unit_price_minor, line_total_minor, personalisation_options)
  VALUES (t.u(20000 + o * 100 + 1), t.u(500 + o), 1, kind,
    CASE WHEN listing IS NOT NULL THEN t.u(950 + listing) END,
    CASE WHEN kind = 'piece' THEN t.u(300 + piece) END, qty, 500000, 500000 * qty,
    opts::jsonb);
  FOR k IN 1 .. qty LOOP
    INSERT INTO app.allocation (allocation_id, order_line_id, order_id, piece_id,
      reservation_id, state, commission_ref)
    VALUES (t.u(10000 + o * 100 + k), t.u(20000 + o * 100 + 1), t.u(500 + o),
      CASE WHEN piece IS NOT NULL THEN t.u(300 + piece) END,
      CASE WHEN resv IS NOT NULL THEN t.u(400 + resv) END, 'awaiting_confirmation',
      CASE WHEN cref = 'auto' THEN t.u(800 + o) ELSE cref::uuid END);
  END LOOP;
  INSERT INTO app.order_promise (order_promise_id, order_id, revision_no, dispatch_by_date,
    delivery_earliest_date, delivery_latest_date, slowest_piece_id, displayed_text,
    engine_rule_ref, serviceability_sync_id, computed_at, promise_computation_id)
  VALUES (t.u(30000 + o * 10 + 1), t.u(500 + o), 1, '2026-11-20', '2026-11-23',
    '2026-11-26', CASE WHEN slowest IS NOT NULL THEN t.u(300 + slowest) END,
    'Made for you; arrives 23–26 November', 'promise.policy@1', t.u(9), t.ts('09:59'),
    t.u(31000 + o * 10 + 1));
END $$;
-- CommissionAccepted names each unit's piece: the object is bound and confirmed.
CREATE FUNCTION t.bindc(o int, p int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  UPDATE app.allocation SET piece_id = t.u(300 + p), state = 'confirmed',
    confirmation_event_id = t.ev(200 + o), confirmed_at = t.ts('10:30')
   WHERE order_id = t.u(500 + o) AND commission_ref IS NOT NULL;
END $$;
-- A commission delivered and returned with a claim, then approved.
CREATE FUNCTION t.cret(o int, claim text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM t.comm(o); PERFORM t.pay(o); PERFORM t.bindc(o, o);
  PERFORM t.ship(o); PERFORM t.deliver(o);
  INSERT INTO app.return_request (return_request_id, order_id, allocation_id, shipment_id,
    delivered_at, requested_at, claim_reason_code, state)
  VALUES (t.u(40000 + o), t.u(500 + o), t.u(10000 + o * 100 + 1), t.u(700 + o),
    t.tsd('09', '15:00'), '2026-10-10 09:00+05:30', claim, 'requested');
  UPDATE app.return_request SET state = 'approved', decided_at = t.tsd('10', '12:00'),
    decided_by = 'user_x', decision_reasoning = 'Photographs reviewed against the brief'
   WHERE return_request_id = t.u(40000 + o);
END $$;
-- A second revision of order 1's promise.
CREATE FUNCTION t.rev(rule text DEFAULT 'promise.policy@1', conf int DEFAULT NULL,
                      comp int DEFAULT 38001) RETURNS text LANGUAGE sql AS
$f$ SELECT format($q$INSERT INTO app.order_promise (order_promise_id, order_id,
  revision_no, supersedes_promise_id, supersedes_revision_no, revision_reason_code,
  dispatch_by_date, delivery_earliest_date, delivery_latest_date, slowest_piece_id,
  displayed_text, engine_rule_ref, serviceability_sync_id, computed_at,
  promise_computation_id, promise_confidence_bp) VALUES (t.u(39001), t.u(501), 2,
  t.u(30011), 1, 'PROMISE.RESOURCED', '2026-10-09', '2026-10-12', '2026-10-14', t.u(301),
  'Now arrives 12–14 October', %L, t.u(9), now(), %s, %s)$q$,
  rule, coalesce('t.u(' || comp || ')', 'NULL'), coalesce(conf::text, 'NULL')) $f$;
CREATE FUNCTION t.gate_names_wide() RETURNS text[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(n ORDER BY n), '{}') FROM (
    SELECT c.conname AS n FROM pg_constraint c JOIN pg_class r ON r.oid = c.conrelid
     WHERE r.relnamespace = 'app'::regnamespace AND c.contype IN ('c','u','p','f','x')
       AND c.conname ~ '(_check|_key|_pkey|_fkey)[0-9]*$'
    UNION ALL
    SELECT i.relname FROM pg_class i WHERE i.relnamespace = 'app'::regnamespace
       AND i.relkind IN ('i','I') AND i.relname ~ '(_idx|_pkey|_key)[0-9]*$') x $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO kalakar_order_app;

-- C01–C06 · the outbox: its own AuditRecorded, OrderClosed, keys that decode
SELECT t.ok('C01 app writes this service''s own AuditRecorded onto the audit topic',
  $q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic,
     envelope) VALUES (t.ev(140), 'audit_record', t.ref('audit', 140), 'AuditRecorded',
     'kalakar.platform.audit.v1', '{}')$q$);
SELECT t.sole('C02 the audit topic carries AuditRecorded and nothing else', 'outbox_topic',
  $q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic,
     envelope) VALUES (t.ev(141), 'order', t.ref('order', 501), 'OrderPaid',
     'kalakar.platform.audit.v1', '{}')$q$);
SELECT t.sole('C03 AuditRecorded is not one of this topic''s seven events', 'outbox_event_type',
  $q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic,
     envelope) VALUES (t.ev(142), 'audit_record', t.ref('audit', 142), 'AuditRecorded',
     'kalakar.demand.order.v1', '{}')$q$);
SELECT t.sole('C04 an audit key that decodes to no UUID is refused', 'outbox_topic',
  $q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic,
     envelope) VALUES (t.ev(143), 'audit_record', 'audit_8' || repeat('0', 25),
     'AuditRecorded', 'kalakar.platform.audit.v1', '{}')$q$);
SELECT t.sole('C05 an order key that decodes to no UUID is refused', 'outbox_keyed_by_order',
  $q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic,
     envelope) VALUES (t.ev(144), 'order', 'order_8' || repeat('0', 25), 'OrderPaid',
     'kalakar.demand.order.v1', '{}')$q$);
SELECT t.ok('C06 app publishes OrderClosed when the return window is over (amendment 45)',
  $q$UPDATE app.customer_order SET state = 'closed', closed_at = t.tsd('16', '15:00')
     WHERE order_id = t.u(503);
     INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic,
     envelope) VALUES (t.ev(145), 'order', t.ref('order', 503), 'OrderClosed',
     'kalakar.demand.order.v1', '{}')$q$);

-- C07–C09 · processed_event to December 2027, and Gate 4 widened
SELECT t.ok('C07 a consumer records events of January and December 2027',
  $q$INSERT INTO app.processed_event (consumer_group, event_id, topic) VALUES
     ('order.payment', t.evat('2027-01-01 00:00+05:30', 1), 'kalakar.money.payment.v1'),
     ('order.shipment', t.evat('2027-12-31 23:59+05:30', 2), 'kalakar.supply.batch.v1')$q$);
SELECT t.ok('C08 fifteen months to December 2027, each partition''s key named by the block',
  $q$DO $d$ BEGIN IF to_regclass('app.processed_event_2027_12') IS NULL
     OR to_regclass('app.processed_event_2028_01') IS NOT NULL
     OR to_regclass('app.processed_event_2027_12_pk') IS NULL
     OR (SELECT count(*) FROM pg_inherits
          WHERE inhparent = 'app.processed_event'::regclass) <> 15
     THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$, NULL);
SELECT t.ok('C09 Gate 4, widened to numbered clones: no generated name',
  $q$DO $d$ BEGIN IF t.gate_names_wide() <> '{}'
     THEN RAISE EXCEPTION 'T.FAIL %', t.gate_names_wide(); END IF; END $d$$q$, NULL);

-- C10–C11 · display IDs that decode
SELECT t.sole('C10 guard off: an order display ID that decodes to no UUID',
  'customer_order_ref_format',
  $q$ALTER TABLE app.customer_order DISABLE TRIGGER customer_order_guard;
     UPDATE app.customer_order SET order_ref = 'order_8' || repeat('0', 25)
     WHERE order_id = t.u(501)$q$, NULL);
SELECT t.sole('C11 guard off: a shipment display ID that decodes to no UUID',
  'shipment_ref_format',
  $q$ALTER TABLE app.shipment DISABLE TRIGGER shipment_guard;
     UPDATE app.shipment SET shipment_ref = 'shipment_8' || repeat('0', 25)
     WHERE shipment_id = t.u(703)$q$, NULL);

-- C12–C32 · the commission line and personalisation (DM-18 §11)
SELECT t.ok('C12 app places a commission: no listing, no reservation, no piece yet',
  $q$SELECT t.comm(30)$q$);
SELECT t.ok('C13 paid while the commissioned object awaits the acceptance it causes',
  $q$SELECT t.comm(31); SELECT t.pay(31);
     DO $d$ BEGIN IF (SELECT state FROM app.customer_order WHERE order_id = t.u(531))
       <> 'paid' THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$);
SELECT t.ok('C14 CommissionAccepted binds the piece and confirms the object',
  $q$SELECT t.comm(32); SELECT t.pay(32); SELECT t.bindc(32, 32);
     DO $d$ BEGIN IF (SELECT state = 'confirmed' AND piece_id = t.u(332)
       FROM app.allocation WHERE allocation_id = t.u(13201)) IS NOT TRUE
       THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$);
SELECT t.no('C15 a bound piece is never re-bound', 'KLK.ALLOCATION_IMMUTABLE',
  $q$SELECT t.comm(33); SELECT t.pay(33); SELECT t.bindc(33, 33);
     UPDATE app.allocation SET piece_id = t.u(399) WHERE allocation_id = t.u(13301)$q$);
SELECT t.no('C16 not delivered while a commissioned object was never bound',
  'KLK.ORDER_UNDELIVERED_ALLOCATION',
  $q$SELECT t.comm(34); SELECT t.pay(34);
     UPDATE app.customer_order SET state = 'fulfilling' WHERE order_id = t.u(534);
     UPDATE app.customer_order SET state = 'delivered', delivered_at = now()
     WHERE order_id = t.u(534)$q$);
SELECT t.sole('C17 an object is reserved or commissioned', 'allocation_reserved_or_commissioned',
  $q$SELECT t.comm(35, kind => 'piece', listing => 35, piece => 35, cref => NULL,
     slowest => 35)$q$);
SELECT t.sole('C18 a commissioned object holds no reservation', 'allocation_commission_unreserved',
  $q$SELECT t.comm(36, resv => 36)$q$);
SELECT t.sole('C19 a commission reference is a UUIDv7', 'allocation_commission_is_v7',
  $q$SELECT t.comm(37, cref => '01920000-0000-4000-8000-000000000837')$q$);
SELECT t.sole('C20 a commissioned object is confirmed only with its piece',
  'allocation_piece_bound',
  $q$SELECT t.comm(38); SELECT t.pay(38);
     UPDATE app.allocation SET state = 'confirmed', confirmation_event_id = t.ev(238),
     confirmed_at = t.ts('10:30') WHERE allocation_id = t.u(13801)$q$);
SELECT t.sole('C21 a piece line names its listing', 'order_line_listed_unless_commission',
  $q$SELECT t.comm(39, kind => 'piece', piece => 39, resv => 39, cref => NULL,
     slowest => 39)$q$);
SELECT t.sole('C22 a commission line names no listing, piece or set',
  'order_line_commission_shape', $q$SELECT t.comm(40, listing => 40)$q$);
SELECT t.sole('C23 a buyer''s commission is one unit', 'order_line_commission_is_one',
  $q$SELECT t.comm(41, qty => 2)$q$);
SELECT t.sole('C24 options belong on a listed piece, not a commission',
  'order_line_options_on_piece', $q$SELECT t.comm(42, opts => '{"glaze": "indigo"}')$q$);
SELECT t.sole('C25 an inscription is words, not an option', 'order_line_options_are_fixed',
  $q$SELECT t.comm(43, kind => 'piece', listing => 43, piece => 43, resv => 43,
     cref => NULL, slowest => 43, opts => '{"inscription": "For Ma, from Ravi"}')$q$);
SELECT t.sole('C26 an empty option set is refused, not passed as NULL',
  'order_line_options_are_fixed',
  $q$SELECT t.comm(44, kind => 'piece', listing => 44, piece => 44, resv => 44,
     cref => NULL, slowest => 44, opts => '{}')$q$);
SELECT t.ok('C27 a personalisation: a listed piece with two fixed choices',
  $q$SELECT t.comm(45, kind => 'piece', listing => 45, piece => 45, resv => 45,
     cref => NULL, slowest => 45, opts => '{"glaze": "indigo", "size": "large"}')$q$);
SELECT t.no('C28 commit: a commission line''s object is commissioned',
  'KLK.ALLOCATION_COMMISSION_MISMATCH',
  $q$SELECT t.comm(46, piece => 46, resv => 46, cref => NULL, slowest => 46)$q$);
SELECT t.no('C29 commit: a piece line''s object is not commissioned',
  'KLK.ALLOCATION_COMMISSION_MISMATCH',
  $q$SELECT t.comm(47, kind => 'piece', listing => 47, piece => 47, slowest => 47)$q$);
SELECT t.no('C30 commit: a promise names its slowest piece unless it waits on a commission',
  'KLK.PROMISE_SLOWEST_UNNAMED',
  $q$SELECT t.comm(48, kind => 'piece', listing => 48, piece => 48, resv => 48,
     cref => NULL)$q$);
SELECT t.no('C31 a commissioned object is not returned as misdescribed',
  'KLK.RETURN_COMMISSION_DAMAGE_ONLY', $q$SELECT t.cret(49, 'RET.MISDESCRIBED')$q$);
SELECT t.ok('C32 a commissioned object damaged in transit is returned',
  $q$SELECT t.cret(50, 'RET.DAMAGED_IN_TRANSIT')$q$);

-- C33–C37 · the promise: its computation, rule form and confidence (DM-18 §09)
SELECT t.sole('C33 the rule reference reads promise.policy@n', 'order_promise_rule_ref_form',
  t.rev('eng04.promise.v1'));
SELECT t.sole('C34 a confidence is 0–10,000 basis points', 'order_promise_confidence_range',
  t.rev(conf => 10001));
SELECT t.sole('C35 one computation, one promise', 'order_promise_computation_once_uq',
  t.rev(comp => 31011));
SELECT t.no('C36 a promise names the computation it was', '23502', t.rev(comp => NULL));
SELECT t.ok('C37 a revision carries ENG-04''s confidence and its own computation',
  t.rev(conf => 7200, comp => 38002));

-- C38 · the refused overrun (DM-18 §11's OVERRUN_REFUSED)
SELECT t.ok('C38 a commission overrun the buyer refuses cancels with its own reason',
  $q$UPDATE app.customer_order SET state = 'cancelled', cancelled_at = now(),
     cancel_reason_code = 'ORDER.COMMISSION_OVERRUN_REFUND' WHERE order_id = t.u(506)$q$);

-- =====================================================================
-- Revision 1.1 · U · rules no assertion named. The coverage check — every
-- constraint, unique index and KLK code against this file — found these.
-- The rest of its list are primary keys, the seven pin keys that exist only
-- to be referenced, the three commit-time triggers (named by their KLK
-- codes), plain lookup indexes, and shipment_order_fk, which cannot be the
-- only refusal while shipment_v1_single_destination_fk holds (it is the
-- rule that remains when multi-address shipping drops that one).
-- =====================================================================
SELECT t.sole('U01 an address status outside two is refused', 'address_status',
  $q$UPDATE app.address SET status = 'deleted' WHERE address_id = t.u(201)$q$);
SELECT t.sole('U02 a replacement is a rebind or a substitution', 'allocation_replacement_kind',
  t.repl('swap', 20, 2, 20));
SELECT t.sole('U03 a replacement kind names the row it replaces',
  'allocation_replacement_names_row',
  $q$UPDATE app.allocation SET state = 'superseded', closed_at = now(),
     close_reason_code = 'ALLOC.REPLACED' WHERE allocation_id = t.u(10202);
     INSERT INTO app.allocation (allocation_id, order_line_id, order_id, piece_id,
     reservation_id, state, confirmation_event_id, confirmed_at, replacement_kind)
     VALUES (t.u(10299), t.u(20201), t.u(502), t.u(320), t.u(420), 'confirmed', t.ev(99),
     now(), 'substitution')$q$);
SELECT t.sole('U04 an active cart has no closing time', 'cart_active_has_no_time',
  $q$UPDATE app.cart SET closed_at = now() WHERE cart_id = t.u(651)$q$);
SELECT t.sole('U05 a cart status outside three is refused', 'cart_status',
  $q$UPDATE app.cart SET status = 'expired', closed_at = now() WHERE cart_id = t.u(651)$q$);
SELECT t.sole('U06 guard off: an order of nothing is refused',
  'customer_order_amounts_nonnegative',
  $q$ALTER TABLE app.customer_order DISABLE TRIGGER customer_order_guard;
     UPDATE app.customer_order SET items_total_minor = 0, payable_minor = 0
     WHERE order_id = t.u(501)$q$, NULL);
SELECT t.sole('U07 a closed order records when', 'customer_order_closed_has_time',
  $q$UPDATE app.customer_order SET state = 'closed' WHERE order_id = t.u(503)$q$);
SELECT t.sole('U08 guard off: a delivered order records when',
  'customer_order_delivered_has_time',
  $q$ALTER TABLE app.customer_order DISABLE TRIGGER customer_order_guard;
     UPDATE app.customer_order SET delivered_at = NULL WHERE order_id = t.u(503)$q$, NULL);
SELECT t.sole('U09 a line kind outside three is refused', 'order_line_kind',
  $q$UPDATE app.order_line SET line_kind = 'bundle' WHERE order_line_id = t.u(20101)$q$);
SELECT t.sole('U10 line numbers start at one', 'order_line_no_positive',
  $q$UPDATE app.order_line SET line_no = 0 WHERE order_line_id = t.u(20101)$q$);
SELECT t.sole('U11 commit check off: a line of nothing is refused',
  'order_line_quantity_positive',
  $q$ALTER TABLE app.order_line DISABLE TRIGGER order_line_complete;
     UPDATE app.order_line SET quantity = 0, line_total_minor = 0
     WHERE order_line_id = t.u(20401)$q$, NULL);
SELECT t.sole('U12 revision numbers start at one', 'order_promise_revision_positive',
  $q$INSERT INTO app.order_promise (order_promise_id, order_id, revision_no,
     supersedes_promise_id, revision_reason_code, dispatch_by_date,
     delivery_earliest_date, delivery_latest_date, slowest_piece_id, displayed_text,
     engine_rule_ref, serviceability_sync_id, computed_at, promise_computation_id)
     VALUES (t.u(39002), t.u(501), 0, t.u(30011), 'PROMISE.RESOURCED', '2026-10-08',
     '2026-10-10', '2026-10-14', t.u(301), 'Arrives soon', 'promise.policy@1', t.u(9),
     now(), t.u(38003))$q$);
SELECT t.sole('U13 one promise per revision number', 'order_promise_revision_uq',
  $q$INSERT INTO app.order_promise (order_promise_id, order_id, revision_no,
     dispatch_by_date, delivery_earliest_date, delivery_latest_date, slowest_piece_id,
     displayed_text, engine_rule_ref, serviceability_sync_id, computed_at,
     promise_computation_id) VALUES (t.u(39003), t.u(501), 1, '2026-10-08', '2026-10-10',
     '2026-10-14', t.u(301), 'Arrives soon', 'promise.policy@1', t.u(9), now(),
     t.u(38004))$q$);
SELECT t.sole('U14 a sent row records when', 'outbox_sent_at',
  $q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic,
     envelope, status) VALUES (t.ev(146), 'order', t.ref('order', 501), 'OrderPaid',
     'kalakar.demand.order.v1', '{}', 'sent')$q$);
SELECT t.sole('U15 an outbox status outside three is refused', 'outbox_status',
  $q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic,
     envelope, status) VALUES (t.ev(147), 'order', t.ref('order', 501), 'OrderPaid',
     'kalakar.demand.order.v1', '{}', 'queued')$q$);
SELECT t.sole('U16 one event is written to the outbox once', 'outbox_event_uq',
  $q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic,
     envelope) VALUES (t.ev(148), 'order', t.ref('order', 501), 'OrderPaid',
     'kalakar.demand.order.v1', '{}'), (t.ev(148), 'order', t.ref('order', 502),
     'OrderPaid', 'kalakar.demand.order.v1', '{}')$q$);
SELECT t.sole('U17 an inspection outcome outside two is refused', 'return_request_inspection',
  t.ret() || t.approve() || $q$; UPDATE app.return_request SET state = 'received',
  received_at = now(), inspection_outcome = 'unclear'
  WHERE return_request_id = t.u(40001)$q$);
SELECT t.sole('U18 guard off: a return state outside six is refused', 'return_request_state',
  $q$ALTER TABLE app.return_request DISABLE TRIGGER return_request_guard;$q$ || t.ret() ||
  $q$; UPDATE app.return_request SET state = 'withdrawn', decided_at = now(),
  decided_by = 'user_x', decision_reasoning = 'Buyer withdrew'
  WHERE return_request_id = t.u(40001)$q$, NULL);
SELECT t.sole('U19 guard off: only a delivered parcel has a delivery time',
  'shipment_delivery_only_when_delivered',
  $q$ALTER TABLE app.shipment DISABLE TRIGGER shipment_guard;
     UPDATE app.shipment SET delivered_at = t.tsd('09', '15:00')
     WHERE shipment_id = t.u(706)$q$, NULL);
SELECT t.sole('U20 a dispatched parcel records when', 'shipment_dispatched_has_time',
  $q$SELECT t.ship(2); UPDATE app.shipment SET state = 'dispatched'
     WHERE shipment_id = t.u(702)$q$);
SELECT t.sole('U21 a live parcel carries no closing reason',
  'shipment_reason_only_when_terminal',
  $q$SELECT t.ship(2); UPDATE app.shipment SET closed_reason_code = 'SHIP.LOST_IN_TRANSIT'
     WHERE shipment_id = t.u(702)$q$);
SELECT t.sole('U22 a re-ship states what it replaced', 'shipment_reship_has_state',
  $q$INSERT INTO app.shipment (shipment_id, shipment_ref, order_id, address_id, state,
     reship_of_shipment_id) VALUES (t.u(757), t.ref('shipment', 757), t.u(506), t.u(206),
     'preparing', t.u(706))$q$);
SELECT t.sole('U23 a timeline confidence outside three is refused', 'timeline_entry_confidence',
  t.tl('in_transit', 'courier_scan', 'sure', 'city', 'Delhi', NULL));
SELECT t.sole('U24 a granularity outside four is refused', 'timeline_entry_granularity',
  t.tl('in_transit', 'courier_scan', 'confirmed', 'street', 'Delhi', NULL));
SELECT t.sole('U25 an entry kind outside twenty is refused', 'timeline_entry_kind',
  t.tl('teleported', 'courier_scan', 'confirmed', 'city', 'Delhi', NULL));
SELECT t.sole('U26 a source outside five is refused', 'timeline_entry_source',
  t.tl('in_transit', 'drone', 'confirmed', 'city', 'Delhi', NULL));
SELECT t.sole('U27 an entry names a shipment of this service', 'timeline_entry_shipment_fk',
  $q$INSERT INTO app.timeline_entry (timeline_entry_id, order_id, shipment_id, entry_kind,
     source, timeline_source_confidence, location_granularity, occurred_at,
     source_event_id) VALUES (t.u(50090), t.u(503), t.u(799), 'in_transit',
     'courier_scan', 'confirmed', 'none', now(), t.ev(190))$q$);
SELECT t.sole('U28 a correction supersedes an entry that exists',
  'timeline_entry_supersedes_fk',
  $q$INSERT INTO app.timeline_entry (timeline_entry_id, order_id, entry_kind, source,
     timeline_source_confidence, location_granularity, occurred_at, source_event_id,
     supersedes_entry_id) VALUES (t.u(50091), t.u(503), 'in_transit', 'courier_scan',
     'confirmed', 'none', now(), t.ev(191), t.u(50099))$q$);
SELECT t.sole('U29 an entry names an order of this service', 'timeline_entry_order_fk',
  $q$INSERT INTO app.timeline_entry (timeline_entry_id, order_id, entry_kind, source,
     timeline_source_confidence, location_granularity, occurred_at, source_event_id)
     VALUES (t.u(50092), t.u(599), 'in_transit', 'courier_scan', 'confirmed', 'none',
     now(), t.ev(192))$q$);
SELECT t.no('U30 a confirmed object does not go back to awaiting',
  'KLK.ALLOCATION_TRANSITION',
  $q$UPDATE app.allocation SET state = 'awaiting_confirmation', confirmation_event_id = NULL,
     confirmed_at = NULL WHERE allocation_id = t.u(10202)$q$);
SELECT t.no('U31 a shipment''s reference is fixed', 'KLK.SHIPMENT_IMMUTABLE',
  $q$UPDATE app.shipment SET shipment_ref = t.ref('shipment', 799)
     WHERE shipment_id = t.u(703)$q$);
SELECT t.sole('U32 a cart line belongs to a cart of this service', 'cart_line_cart_fk',
  $q$INSERT INTO app.cart_line (cart_line_id, cart_id, line_kind, listing_id, piece_id,
     requested_quantity) VALUES (t.u(60099), t.u(699), 'piece', t.u(950), t.u(301), 1)$q$);
SELECT t.sole('U33 a guest cart merges into a cart of this service', 'cart_merge_into_fk',
  $q$INSERT INTO app.cart_merge (guest_cart_id, into_cart_id, merged_at, had_capped_line)
     VALUES (t.u(662), t.u(699), now(), false)$q$);
SELECT t.sole('U34 guard off: an order ships to an address of this service',
  'customer_order_address_fk',
  $q$ALTER TABLE app.customer_order DISABLE TRIGGER customer_order_guard;
     UPDATE app.customer_order SET delivery_address_id = t.u(299)
     WHERE order_id = t.u(501)$q$, NULL);
SELECT t.sole('U35 guard off: an order comes from a cart of this service',
  'customer_order_cart_fk',
  $q$ALTER TABLE app.customer_order DISABLE TRIGGER customer_order_guard;
     UPDATE app.customer_order SET cart_id = t.u(699) WHERE order_id = t.u(501)$q$, NULL);
SELECT t.sole('U36 guard off: two orders cannot share a display ID', 'customer_order_ref_uq',
  $q$ALTER TABLE app.customer_order DISABLE TRIGGER customer_order_guard;
     UPDATE app.customer_order SET order_ref = t.ref('order', 502)
     WHERE order_id = t.u(501)$q$, NULL);
SELECT t.sole('U37 a line belongs to an order of this service', 'order_line_order_fk',
  $q$INSERT INTO app.order_line (order_line_id, order_id, line_no, line_kind, listing_id,
     piece_id, quantity, unit_price_minor, line_total_minor) VALUES (t.u(29001), t.u(599),
     1, 'piece', t.u(950), t.u(399), 1, 100000, 100000)$q$);
SELECT t.sole('U38 a promise belongs to an order of this service', 'order_promise_order_fk',
  $q$INSERT INTO app.order_promise (order_promise_id, order_id, revision_no,
     dispatch_by_date, delivery_earliest_date, delivery_latest_date, slowest_piece_id,
     displayed_text, engine_rule_ref, serviceability_sync_id, computed_at,
     promise_computation_id) VALUES (t.u(39004), t.u(599), 1, '2026-10-08', '2026-10-10',
     '2026-10-14', t.u(301), 'Arrives soon', 'promise.policy@1', t.u(9), now(),
     t.u(38005))$q$);
SELECT t.sole('U39 a return names this order''s object', 'return_request_allocation_fk',
  replace(t.ret(), 't.u(10303)', 't.u(19999)'));
SELECT t.sole('U40 a membership carries its parcel''s real state',
  'shipment_allocation_shipment_fk',
  $q$INSERT INTO app.shipment (shipment_id, shipment_ref, order_id, address_id, state)
     VALUES (t.u(704), t.ref('shipment', 704), t.u(504), t.u(204), 'preparing');
     INSERT INTO app.shipment_allocation (shipment_id, allocation_id, order_id,
     shipment_state) VALUES (t.u(704), t.u(10404), t.u(504), 'dispatched')$q$);
SELECT t.sole('U41 guard off: two shipments cannot share a display ID', 'shipment_ref_uq',
  $q$ALTER TABLE app.shipment DISABLE TRIGGER shipment_guard;
     UPDATE app.shipment SET shipment_ref = t.ref('shipment', 703)
     WHERE shipment_id = t.u(706)$q$, NULL);

-- =====================================================================
-- Revision 1.2 · V · the commission is referenced by its UUID (DM-00 §09)
-- =====================================================================
SELECT t.ok('V01 the column is a uuid, as every cross-service reference is',
  $q$DO $d$ BEGIN IF (SELECT data_type FROM information_schema.columns
     WHERE table_schema = 'app' AND table_name = 'allocation'
       AND column_name = 'commission_ref') IS DISTINCT FROM 'uuid'
     THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$, NULL);
SELECT t.no('V02 a display ID is not a reference', '22P02',
  $q$SELECT t.comm(60, cref => 'comm_00000000000000000000000000')$q$);
SELECT t.sole('V03 the nil UUID is no commission', 'allocation_commission_is_v7',
  $q$SELECT t.comm(61, cref => '00000000-0000-0000-0000-000000000000')$q$);
SELECT t.ok('V04 and a commission''s v7 is accepted',
  $q$SELECT t.comm(62, cref => t.u(862)::text)$q$, NULL);

-- =====================================================================
-- Revision 1.1 · Z · the audit, shown a wrong claim and a right one
-- Each probe is recorded, read, and removed from the count.
-- =====================================================================
SELECT t.sole('Zp1', 'allocation_commission_is_v7',
  $q$SELECT t.comm(51, resv => 51, cref => '01920000-0000-4000-8000-000000000851')$q$);
SELECT t.sole('Zp2', 'allocation_commission_unreserved',
  $q$SELECT t.comm(52, cref => '01920000-0000-4000-8000-000000000852')$q$);
SELECT t.sole('Zp3', 'allocation_commission_unreserved', $q$SELECT t.comm(53)$q$);
SELECT t.sole('Zp4', 'allocation_commission_unreserved', $q$SELECT t.comm(54, resv => 54)$q$);
CREATE TABLE t.probe AS SELECT id, pass FROM t.result WHERE id LIKE 'Zp_';
DELETE FROM t.result WHERE id LIKE 'Zp_';
SELECT t.ok('Z01 a refusal with two causes is recorded as a failure',
  $q$DO $d$ BEGIN IF (SELECT pass FROM t.probe WHERE id = 'Zp1') IS DISTINCT FROM false
     THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$, NULL);
SELECT t.ok('Z02 a refusal claimed for the wrong constraint is recorded as a failure',
  $q$DO $d$ BEGIN IF (SELECT pass FROM t.probe WHERE id = 'Zp2') IS DISTINCT FROM false
     THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$, NULL);
SELECT t.ok('Z03 an accepted statement claimed as a refusal is recorded as a failure',
  $q$DO $d$ BEGIN IF (SELECT pass FROM t.probe WHERE id = 'Zp3') IS DISTINCT FROM false
     THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$, NULL);
SELECT t.ok('Z04 a sole cause, rightly claimed, passes',
  $q$DO $d$ BEGIN IF (SELECT pass FROM t.probe WHERE id = 'Zp4') IS DISTINCT FROM true
     THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$, NULL);

-- =====================================================================
\o
\pset footer off
SELECT count(*) FILTER (WHERE pass) AS passed, count(*) FILTER (WHERE NOT pass) AS failed,
       count(*) AS total FROM t.result;
SELECT id, expect, got FROM t.result WHERE NOT pass ORDER BY n;
