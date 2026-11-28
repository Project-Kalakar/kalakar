-- =====================================================================
-- DM-11 · behavioural tests · revision 1.1 · run against a freshly built kalakar_availability
-- as a superuser:  psql -d kalakar_availability -f DM-11_behavioural_tests.sql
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
                     as_role text DEFAULT 'kalakar_availability_app') RETURNS void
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
                     as_role text DEFAULT 'kalakar_availability_app') RETURNS void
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
CREATE FUNCTION t.cand(n int, posture text, set_n int DEFAULT NULL,
                       st text DEFAULT 'listed', hub boolean DEFAULT false) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO app.reservation_candidate (piece_id, piece_ref, artisan_id, sibling_set_id,
    stock_posture, piece_state, is_at_hub, last_confirmed_at)
  VALUES (t.u(100 + n), t.ref('piece', 100 + n), t.u(300), t.u(900 + set_n),
    posture, st, hub, '2026-09-01 10:00+05:30')
$$;

-- Hold: insert the reservation, then for each piece in ascending order take
-- the next sequence number, record the membership, and bind.
CREATE FUNCTION t.hold(r int, pieces int[], set_n int DEFAULT NULL, cart int DEFAULT 1,
                       asked int DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE p int; q bigint;
BEGIN
  INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin,
    holder_cart_id, sibling_set_id, requested_piece_count, held_at, hold_expires_at,
    created_by)
  VALUES (t.u(500 + r), t.ref('resv', 500 + r), 'held', 'cart_hold', t.u(700 + cart),
    t.u(900 + set_n), coalesce(asked, array_length(pieces, 1)),
    t.ts('10:00'), t.ts('10:15'), t.ref('user', 1));
  FOREACH p IN ARRAY (SELECT coalesce(array_agg(x ORDER BY x), '{}') FROM unnest(pieces) x) LOOP
    UPDATE app.reservation_candidate SET availability_event_seq = availability_event_seq + 1
     WHERE piece_id = t.u(100 + p) RETURNING availability_event_seq INTO q;
    INSERT INTO app.reservation_piece (reservation_id, piece_id, reservation_state, reserved_seq)
    VALUES (t.u(500 + r), t.u(100 + p), 'held', q);
    UPDATE app.reservation_candidate
       SET bound_reservation_id = t.u(500 + r), bound_reservation_state = 'held'
     WHERE piece_id = t.u(100 + p);
  END LOOP;
END $$;

CREATE FUNCTION t.pay(r int) RETURNS void LANGUAGE sql AS $$
  UPDATE app.reservation SET state = 'payment_pending', order_id = t.u(800 + r),
    payment_intent_id = t.u(850 + r), payment_initiated_at = t.ts('10:05')
   WHERE reservation_id = t.u(500 + r)
$$;
CREATE FUNCTION t.confirm(r int) RETURNS void LANGUAGE sql AS $$
  UPDATE app.reservation_candidate SET availability_event_seq = availability_event_seq + 1
   WHERE bound_reservation_id = t.u(500 + r);
  UPDATE app.reservation SET state = 'confirmed', confirmed_at = t.ts('10:07'),
    capture_event_id = t.ev(r) WHERE reservation_id = t.u(500 + r)
$$;
-- Release done properly: unbind and step the sequence first, then close.
CREATE FUNCTION t.unbind(r int) RETURNS void LANGUAGE sql AS $$
  UPDATE app.reservation_candidate
     SET bound_reservation_id = NULL, bound_reservation_state = NULL,
         availability_event_seq = availability_event_seq + 1
   WHERE bound_reservation_id = t.u(500 + r)
$$;

GRANT USAGE ON SCHEMA t TO kalakar_availability_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO kalakar_availability_app;
GRANT EXECUTE ON FUNCTION app.uuidv7_floor(timestamptz) TO kalakar_availability_app;

-- ---------------------------------------------------------------------
-- Committed fixtures. Sets 1 and 2; pieces 1–3 in set 1 (1 hub-held),
-- 4–5 in set 2; one-of-ones 6–12; 11 documented, 12 lapsed.
-- ---------------------------------------------------------------------
SET ROLE kalakar_availability_app;
INSERT INTO app.sibling_set_aggregate (sibling_set_id, sibling_set_ref)
VALUES (t.u(901), t.ref('sibset', 901)), (t.u(902), t.ref('sibset', 902));
SELECT t.cand(1, 'hub_held', 1, hub => true), t.cand(2, 'village_held', 1),
       t.cand(3, 'village_held', 1), t.cand(4, 'village_held', 2),
       t.cand(5, 'village_held', 2), t.cand(6, 'village_held'),
       t.cand(7, 'village_held'), t.cand(8, 'hub_held', hub => true),
       t.cand(9, 'village_held'), t.cand(10, 'village_held'),
       t.cand(11, 'village_held', st => 'documented'), t.cand(12, 'village_held'),
       t.cand(13, 'village_held'), t.cand(14, 'hub_held', hub => true);
UPDATE app.reservation_candidate SET is_lapsed = true, lapsed_at = '2026-11-01 02:00+05:30',
  lapsed_window_days = 60, lapsed_rule_version_id = '01920000-0000-7000-8000-000000000001'
 WHERE piece_id = t.u(112);
INSERT INTO app.artisan_reliability (artisan_id, reliability_score_bp, pieces_in_window,
  recomputed_at, source_event_id) VALUES (t.u(300), 8200, 14, t.ts('09:00'), t.ev(9000));

-- R1 held on 6 · R2 payment_pending on 7 · R3 confirmed on 8
-- R4 released from payment_pending on 9 (user_declined) · R5 expired on 10
BEGIN; SELECT t.hold(1, '{6}'); COMMIT;
BEGIN; SELECT t.hold(2, '{7}'); SELECT t.pay(2); COMMIT;
BEGIN; SELECT t.hold(3, '{8}'); SELECT t.pay(3); SELECT t.confirm(3); COMMIT;
BEGIN; SELECT t.hold(4, '{9}'); SELECT t.pay(4); SELECT t.unbind(4);
  UPDATE app.reservation SET state = 'released', closed_at = t.ts('10:30'),
    closed_from = 'payment_pending', close_reason_code = 'RESV.PAYMENT_FAILED',
    payment_failure_class = 'user_declined', closed_by = 'system:payment.webhook'
   WHERE reservation_id = t.u(504); COMMIT;
BEGIN; SELECT t.hold(5, '{10}'); SELECT t.unbind(5);
  UPDATE app.reservation SET state = 'expired', closed_at = t.ts('10:16'),
    closed_from = 'held', close_reason_code = 'RESV.HOLD_TTL',
    closed_by = 'system:availability.hold_sweeper' WHERE reservation_id = t.u(505); COMMIT;
RESET ROLE;

-- =====================================================================
-- G · Grants: the app can do its job, and nothing more
-- =====================================================================
SELECT t.no('G01 app cannot add a rule version', '42501',
  $q$INSERT INTO app.rule_version (rule_version_id, rule_set, version_no, effective_from,
     body, created_by) VALUES (t.u(1), 'availability.confidence', 1, now(), '{}', 'x')$q$);
SELECT t.no('G02 app cannot widen the state machine', '42501',
  $q$INSERT INTO app.reservation_transition VALUES ('expired', 'held')$q$);
SELECT t.no('G03 app cannot invent a way to end a reservation', '42501',
  $q$INSERT INTO app.reservation_close_reason VALUES ('RESV.WHATEVER', 'held', 'released')$q$);
SELECT t.no('G04 app cannot edit the staleness window', '42501',
  $q$UPDATE app.rule_version SET body = '{"window_days": 600}'$q$);
SELECT t.no('G05 app cannot rewrite a dedup row', '42501',
  $q$UPDATE app.processed_event SET topic = 'x'$q$);
SELECT t.no('G06 app cannot delete a dedup row', '42501',
  $q$DELETE FROM app.processed_event$q$);
SELECT t.no('G07 app cannot truncate the outbox', '42501',
  $q$TRUNCATE app.outbox$q$);
SELECT t.no('G08 app cannot delete a close reason', '42501',
  $q$DELETE FROM app.reservation_close_reason$q$);
SELECT t.ok('G09 app reads the staleness rule by explicit instant',
  $q$DO $d$ BEGIN IF (SELECT (body->>'window_days')::int FROM app.rule_version
     WHERE rule_set = 'availability.village_staleness' AND status = 'active'
       AND effective_from <= '2026-10-07' AND (effective_to IS NULL OR effective_to > '2026-10-07'))
     <> 60 THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$);
SELECT t.ok('G10 app mirrors a newly listed piece', $q$SELECT t.cand(40, 'village_held')$q$);
SELECT t.ok('G11 app holds a one-of-one', $q$SELECT t.hold(11, '{13}')$q$);
SELECT t.ok('G12 app holds two from a set, hub-held first', $q$SELECT t.hold(12, '{1,2}', 1)$q$);
SELECT t.ok('G13 app begins payment on a held reservation', $q$SELECT t.pay(1)$q$);
SELECT t.ok('G14 app confirms on capture', $q$SELECT t.confirm(2)$q$);
SELECT t.ok('G15 app releases a hold after unbinding it',
  $q$SELECT t.unbind(1); UPDATE app.reservation SET state = 'released',
     closed_at = t.ts('10:10'), closed_from = 'held', close_reason_code = 'RESV.CART_REMOVED',
     closed_by = t.ref('user', 1) WHERE reservation_id = t.u(501)$q$);
SELECT t.ok('G16 app expires a hold at its TTL',
  $q$SELECT t.unbind(1); UPDATE app.reservation SET state = 'expired',
     closed_at = t.ts('10:15'), closed_from = 'held', close_reason_code = 'RESV.HOLD_TTL',
     closed_by = 'system:availability.hold_sweeper' WHERE reservation_id = t.u(501)$q$);
SELECT t.ok('G17 app transfers a guest hold to the signed-in cart (D-20)',
  $q$UPDATE app.reservation SET holder_cart_id = t.u(702), transferred_from_cart_id = t.u(701),
     transferred_at = t.ts('10:03') WHERE holder_cart_id = t.u(701) AND state = 'held'$q$);
SELECT t.ok('G18 app writes an outbox row',
  $q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic, envelope)
     VALUES (t.ev(1), 'reservation', t.ref('resv', 501), 'PiecesReserved',
             'kalakar.demand.availability.v1', '{}')$q$);
SELECT t.ok('G19 app records a delegated confirmation',
  $q$INSERT INTO app.availability_confirmation (availability_confirmation_id, piece_id,
     artisan_id, actor, on_behalf_of, is_delegated, observation_confidence, source_event_id,
     occurred_at) VALUES (t.u(1), t.u(106), t.u(300), t.ref('user', 9),
     t.ref('artisan', 300), true, 'reported', t.ev(2), t.ts('09:00'))$q$);
SELECT t.ok('G20 app removes a dead cart hold after the dedup window',
  $q$DELETE FROM app.reservation_piece WHERE reservation_id = t.u(505);
     DELETE FROM app.reservation WHERE reservation_id = t.u(505)$q$);

-- =====================================================================
-- P · processed_event, as corrected in DM-00 revision 1.6
-- =====================================================================
SELECT t.no('P01 a second delivery is refused, and the error names the partition',
  'processed_event_2026_10_pk',
  $q$INSERT INTO app.processed_event (consumer_group, event_id, topic)
     VALUES ('availability.piece_mirror', t.ev(10), 'kalakar.supply.piece.v1');
     INSERT INTO app.processed_event (consumer_group, event_id, topic)
     VALUES ('availability.piece_mirror', t.ev(10), 'kalakar.supply.piece.v1')$q$);
SELECT t.ok('P02 ON CONFLICT DO NOTHING leaves exactly one row',
  $q$INSERT INTO app.processed_event (consumer_group, event_id, topic)
     VALUES ('g', t.ev(11), 'x') ON CONFLICT DO NOTHING;
     INSERT INTO app.processed_event (consumer_group, event_id, topic)
     VALUES ('g', t.ev(11), 'x') ON CONFLICT DO NOTHING;
     DO $d$ BEGIN IF (SELECT count(*) FROM app.processed_event WHERE event_id = t.ev(11)) <> 1
       THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$);
SELECT t.ok('P03 one event, two consumer groups, two rows',
  $q$INSERT INTO app.processed_event (consumer_group, event_id, topic)
     VALUES ('a', t.ev(12), 'x'), ('b', t.ev(12), 'x')$q$);
SELECT t.no('P04 an id that is not UUIDv7 is refused', 'processed_event_uuidv7',
  $q$INSERT INTO app.processed_event (consumer_group, event_id, topic)
     VALUES ('g', overlay(t.ev(13)::text placing '4' from 15)::uuid, 'x')$q$);
SELECT t.no('P05 an event older than every partition is refused, not misfiled', '23514',
  $q$INSERT INTO app.processed_event (consumer_group, event_id, topic)
     VALUES ('g', t.u(14), 'x')$q$);

-- =====================================================================
-- C · reservation_candidate: the mirror and the binding
-- =====================================================================
SELECT t.no('C01 piece reference must be a piece_ display ID', 'reservation_candidate_piece_ref_format',
  $q$UPDATE app.reservation_candidate SET piece_ref = 'piece_0000000000000000000000000I'
     WHERE piece_id = t.u(106)$q$);
SELECT t.no('C02 posture outside D-26 is refused', 'reservation_candidate_posture',
  $q$UPDATE app.reservation_candidate SET stock_posture = 'warehouse' WHERE piece_id = t.u(106)$q$);
SELECT t.no('C03 the mirror refuses to hold its own echo', 'reservation_candidate_piece_state',
  $q$UPDATE app.reservation_candidate SET piece_state = 'reserved' WHERE piece_id = t.u(103)$q$);
SELECT t.no('C04 confidence above 10,000 bp is refused', 'reservation_candidate_confidence_range',
  $q$UPDATE app.reservation_candidate SET confidence_bp = 10001 WHERE piece_id = t.u(103)$q$);
SELECT t.no('C05 a score with no rule behind it is refused', 'reservation_candidate_score_has_rule',
  $q$UPDATE app.reservation_candidate SET confidence_bp = 7000 WHERE piece_id = t.u(103)$q$);
SELECT t.no('C06 a rule with no score is refused', 'reservation_candidate_rule_has_score',
  $q$UPDATE app.reservation_candidate SET confidence_rule_version_id =
     '01920000-0000-7000-8000-000000000001' WHERE piece_id = t.u(103)$q$);
SELECT t.no('C07 confidence pinned to the staleness rule is refused',
  'reservation_candidate_confidence_rule_fk',
  $q$UPDATE app.reservation_candidate SET confidence_bp = 7000, confidence_assessed_at = now(),
     confidence_rule_version_id = '01920000-0000-7000-8000-000000000001'
     WHERE piece_id = t.u(103)$q$);
SELECT t.no('C08 hub-held stock does not lapse', 'reservation_candidate_lapse_is_village',
  $q$UPDATE app.reservation_candidate SET stock_posture = 'hub_held' WHERE piece_id = t.u(112)$q$);
SELECT t.no('C09 a village piece at the hub does not lapse', 'reservation_candidate_lapse_not_at_hub',
  $q$UPDATE app.reservation_candidate SET is_at_hub = true WHERE piece_id = t.u(112)$q$);
SELECT t.no('C10 a lapse without the rule that fired is refused', 'reservation_candidate_lapse_evidence',
  $q$UPDATE app.reservation_candidate SET is_lapsed = true, lapsed_at = '2026-12-01'
     WHERE piece_id = t.u(103)$q$);
SELECT t.no('C11 a lapse inside its window is refused', 'reservation_candidate_lapse_after_window',
  $q$UPDATE app.reservation_candidate SET is_lapsed = true, lapsed_at = '2026-10-20',
     lapsed_window_days = 60, lapsed_rule_version_id = '01920000-0000-7000-8000-000000000001'
     WHERE piece_id = t.u(103)$q$);
SELECT t.no('C12 re-confirming must clear the lapse evidence', 'reservation_candidate_unlapsed_is_clean',
  $q$UPDATE app.reservation_candidate SET is_lapsed = false WHERE piece_id = t.u(112)$q$);
SELECT t.ok('C13 re-confirming relists a lapsed piece',
  $q$UPDATE app.reservation_candidate SET is_lapsed = false, lapsed_at = NULL,
     lapsed_window_days = NULL, lapsed_rule_version_id = NULL, last_confirmed_at = now()
     WHERE piece_id = t.u(112)$q$);
SELECT t.no('C14 a binding without its state is refused', 'reservation_candidate_binding_has_state',
  $q$UPDATE app.reservation_candidate SET bound_reservation_state = NULL WHERE piece_id = t.u(106)$q$);
SELECT t.no('C15 a state without a binding is refused', 'reservation_candidate_state_has_binding',
  $q$UPDATE app.reservation_candidate SET bound_reservation_id = NULL WHERE piece_id = t.u(106)$q$);
SELECT t.no('C16 the double sale: re-pointing a bound piece', 'KLK.PIECE_ALREADY_BOUND',
  $q$UPDATE app.reservation_candidate SET bound_reservation_id = t.u(502),
     bound_reservation_state = 'payment_pending' WHERE piece_id = t.u(106)$q$);
SELECT t.no('C17 the double sale: a second hold on a held piece', 'KLK.PIECE_ALREADY_BOUND',
  $q$SELECT t.hold(17, '{6}')$q$);
SELECT t.no('C18 a piece SVC-03 has not listed cannot be held', 'KLK.PIECE_NOT_RESERVABLE',
  $q$SELECT t.hold(18, '{11}')$q$);
SELECT t.no('C19 a lapsed piece cannot be held', 'KLK.PIECE_NOT_RESERVABLE',
  $q$SELECT t.hold(19, '{12}')$q$);
SELECT t.no('C20 the sequence never moves backwards', 'KLK.AVAILABILITY_SEQ_STEP',
  $q$UPDATE app.reservation_candidate SET availability_event_seq = 0 WHERE piece_id = t.u(106)$q$);
SELECT t.no('C21 the sequence never skips', 'KLK.AVAILABILITY_SEQ_STEP',
  $q$UPDATE app.reservation_candidate SET availability_event_seq = availability_event_seq + 2
     WHERE piece_id = t.u(106)$q$);
SELECT t.no('C22 releasing without unbinding is refused by the pinned state',
  'reservation_candidate_binding_live',
  $q$UPDATE app.reservation SET state = 'released', closed_at = t.ts('10:10'),
     closed_from = 'held', close_reason_code = 'RESV.CART_REMOVED',
     closed_by = t.ref('user', 1) WHERE reservation_id = t.u(501)$q$);
SELECT t.no('C23 a member of an unknown set is refused', 'reservation_candidate_sibling_set_fk',
  $q$SELECT t.cand(41, 'village_held', 7)$q$);
SELECT t.no('C24 a binding to a reservation that does not hold the piece is refused',
  'reservation_candidate_reservation_piece_fk',
  $q$UPDATE app.reservation_candidate SET bound_reservation_id = t.u(501),
     bound_reservation_state = 'held' WHERE piece_id = t.u(103)$q$);

-- =====================================================================
-- A · All-or-nothing, checked at commit
-- =====================================================================
SELECT t.no('A01 two asked, one held: refused at commit', 'KLK.RESERVATION_PIECE_COUNT',
  $q$SELECT t.hold(21, '{4}', 2, asked => 2)$q$);
SELECT t.no('A02 a reservation with no pieces is refused', 'KLK.RESERVATION_PIECE_COUNT',
  $q$SELECT t.hold(22, '{}'::int[], 2, asked => 1)$q$);
SELECT t.no('A03 a piece added to a reservation later is refused', 'KLK.RESERVATION_PIECE_COUNT',
  $q$UPDATE app.reservation_candidate SET availability_event_seq = availability_event_seq + 1
     WHERE piece_id = t.u(113);
     INSERT INTO app.reservation_piece (reservation_id, piece_id, reservation_state, reserved_seq)
     VALUES (t.u(501), t.u(113), 'held', 1)$q$);
SELECT t.no('A04 a held piece left unbound is refused', 'KLK.RESERVATION_PIECE_UNBOUND',
  $q$INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin, holder_cart_id,
     requested_piece_count, held_at, hold_expires_at, created_by)
     VALUES (t.u(524), t.ref('resv', 524), 'held', 'cart_hold', t.u(701), 1,
             t.ts('10:00'), t.ts('10:15'), t.ref('user', 1));
     INSERT INTO app.reservation_piece (reservation_id, piece_id, reservation_state, reserved_seq)
     VALUES (t.u(524), t.u(113), 'held', 1)$q$);
SELECT t.no('A05 a piece from another set is refused', 'KLK.NOT_A_SET_MEMBER',
  $q$SELECT t.hold(25, '{3,4}', 1)$q$);
SELECT t.no('A06 a village member chosen while the hub member is free', 'KLK.HUB_FIRST_VIOLATION',
  $q$SELECT t.hold(26, '{2,3}', 1)$q$);
SELECT t.ok('A07 village members are fine once the hub member is taken',
  $q$SELECT t.hold(27, '{1}', 1); SELECT t.hold(28, '{2,3}', 1, cart => 2)$q$);
SELECT t.ok('A08 a set with no hub member allocates from the village',
  $q$SELECT t.hold(29, '{4,5}', 2)$q$);
SELECT t.no('A09 unbinding a live reservation is refused at commit', 'KLK.UNBOUND_WHILE_LIVE',
  $q$SELECT t.unbind(1)$q$);
SELECT t.no('A10 unbinding from a payment in flight is refused at commit', 'KLK.UNBOUND_WHILE_LIVE',
  $q$SELECT t.unbind(2)$q$);
SELECT t.ok('A11 a sold piece relisted after a return leaves its confirmed reservation',
  $q$SELECT t.unbind(3)$q$);

-- =====================================================================
-- R · reservation: shape, payment, terminal states
-- =====================================================================
SELECT t.no('R01 reservation reference must be resv_', 'reservation_ref_format',
  $q$INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin, holder_cart_id,
     requested_piece_count, held_at, hold_expires_at, created_by)
     VALUES (t.u(531), 'order_00000000000000000000000531', 'held', 'cart_hold', t.u(701), 1,
             t.ts('10:00'), t.ts('10:15'), 'u')$q$);
SELECT t.no('R02 guard off: requested is never a committed state', 'reservation_state',
  $q$ALTER TABLE app.reservation DISABLE TRIGGER reservation_guard;
     UPDATE app.reservation SET state = 'requested' WHERE reservation_id = t.u(501)$q$, NULL);
SELECT t.no('R03 unknown origin is refused', 'reservation_origin',
  $q$INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin, holder_cart_id,
     requested_piece_count, order_id, payment_intent_id, confirmed_at, capture_event_id, created_by)
     VALUES (t.u(533), t.ref('resv', 533), 'confirmed', 'admin_override', t.u(701), 1,
             t.u(803), t.u(853), now(), t.ev(3), 'u')$q$);
SELECT t.no('R04 a one-of-one listing cannot ask for two (D-05)', 'reservation_one_of_one_is_one',
  $q$SELECT t.hold(34, '{13,14}')$q$);
SELECT t.no('R05 a cart hold is fifteen minutes, not sixteen (D-29)',
  'reservation_cart_hold_has_timer',
  $q$INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin, holder_cart_id,
     requested_piece_count, held_at, hold_expires_at, created_by)
     VALUES (t.u(535), t.ref('resv', 535), 'held', 'cart_hold', t.u(701), 1,
             t.ts('10:00'), t.ts('10:16'), 'u')$q$);
SELECT t.no('R06 a born-confirmed reservation carries no timer',
  'reservation_only_cart_holds_have_timer',
  $q$INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin, holder_cart_id,
     requested_piece_count, held_at, hold_expires_at, order_id, payment_intent_id,
     confirmed_at, capture_event_id, substitutes_reservation_id, substitutes_piece_id, created_by)
     VALUES (t.u(536), t.ref('resv', 536), 'confirmed', 'substitution', t.u(701), 1,
             t.ts('10:00'), t.ts('10:15'), t.u(803), t.u(853), now(), t.ev(3),
             t.u(503), t.u(108), 'u')$q$);
SELECT t.no('R07 paying without an intent is refused', 'reservation_paying_names_intent',
  $q$UPDATE app.reservation SET state = 'payment_pending', payment_initiated_at = t.ts('10:05'),
     order_id = t.u(801) WHERE reservation_id = t.u(501)$q$);
SELECT t.no('R08 payment_pending without the moment it began', 'reservation_pending_has_initiation',
  $q$UPDATE app.reservation SET state = 'payment_pending', order_id = t.u(801),
     payment_intent_id = t.u(851) WHERE reservation_id = t.u(501)$q$);
SELECT t.no('R09 payment begun after the hold expired is refused (DM-00 §25 guard)',
  'reservation_paid_before_expiry',
  $q$UPDATE app.reservation SET state = 'payment_pending', order_id = t.u(801),
     payment_intent_id = t.u(851), payment_initiated_at = t.ts('10:15')
     WHERE reservation_id = t.u(501)$q$);
SELECT t.no('R10 confirmed without the capture that confirmed it', 'reservation_confirmed_has_capture',
  $q$UPDATE app.reservation SET state = 'confirmed', confirmed_at = now()
     WHERE reservation_id = t.u(502)$q$);
SELECT t.no('R11 a rebind that names no original is refused', 'reservation_rebind_names_original',
  $q$INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin, holder_cart_id,
     requested_piece_count, order_id, payment_intent_id, confirmed_at, capture_event_id, created_by)
     VALUES (t.u(541), t.ref('resv', 541), 'confirmed', 'late_capture_rebind', t.u(701), 1,
             t.u(804), t.u(854), now(), t.ev(4), 'u')$q$);
SELECT t.no('R12 a cart hold that claims to be a rebind is refused',
  'reservation_original_only_on_rebind',
  $q$INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin, holder_cart_id,
     requested_piece_count, held_at, hold_expires_at, rebind_of_reservation_id, created_by)
     VALUES (t.u(542), t.ref('resv', 542), 'held', 'cart_hold', t.u(701), 1,
             t.ts('10:00'), t.ts('10:15'), t.u(504), 'u')$q$);
SELECT t.no('R13 a substitution must name the piece it replaces (F-03)',
  'reservation_substitution_names_original',
  $q$INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin, holder_cart_id,
     requested_piece_count, order_id, payment_intent_id, confirmed_at, capture_event_id,
     substitutes_reservation_id, created_by)
     VALUES (t.u(543), t.ref('resv', 543), 'confirmed', 'substitution', t.u(701), 1,
             t.u(803), t.u(853), now(), t.ev(3), t.u(503), 'u')$q$);
SELECT t.no('R14 a terminal state with no reason is refused', 'reservation_terminal_is_explained',
  $q$SELECT t.unbind(1); UPDATE app.reservation SET state = 'released', closed_from = 'held',
     closed_at = t.ts('10:10'), closed_by = 'u' WHERE reservation_id = t.u(501)$q$);
SELECT t.no('R15 a live reservation carrying a reason is refused', 'reservation_live_is_unexplained',
  $q$UPDATE app.reservation SET close_reason_code = 'RESV.CART_REMOVED'
     WHERE reservation_id = t.u(501)$q$);
SELECT t.no('R16 expiry is not a way to release', 'reservation_close_reason_fk',
  $q$SELECT t.unbind(1); UPDATE app.reservation SET state = 'released', closed_from = 'held',
     closed_at = t.ts('10:20'), close_reason_code = 'RESV.HOLD_TTL', closed_by = 'u'
     WHERE reservation_id = t.u(501)$q$);
SELECT t.no('R17 a sale is only undone by cancellation', 'reservation_close_reason_fk',
  $q$SELECT t.unbind(3); UPDATE app.reservation SET state = 'released', closed_from = 'confirmed',
     closed_at = t.ts('11:00'), close_reason_code = 'RESV.CART_REMOVED', closed_by = 'u'
     WHERE reservation_id = t.u(503)$q$);
SELECT t.no('R18 an unregistered reason is refused', 'reservation_close_reason_fk',
  $q$SELECT t.unbind(1); UPDATE app.reservation SET state = 'released', closed_from = 'held',
     closed_at = t.ts('10:10'), close_reason_code = 'RESV.CHANGED_MIND', closed_by = 'u'
     WHERE reservation_id = t.u(501)$q$);
SELECT t.no('R19 a hold cannot be expired early', 'reservation_expiry_after_ttl',
  $q$SELECT t.unbind(1); UPDATE app.reservation SET state = 'expired', closed_from = 'held',
     closed_at = t.ts('10:14'), close_reason_code = 'RESV.HOLD_TTL', closed_by = 'u'
     WHERE reservation_id = t.u(501)$q$);
SELECT t.no('R20 a payment release must cite the gateway', 'reservation_payment_release_is_terminal',
  $q$SELECT t.unbind(2); UPDATE app.reservation SET state = 'released',
     closed_from = 'payment_pending', closed_at = t.ts('12:30'),
     close_reason_code = 'RESV.PAYMENT_FAILED', closed_by = 'u' WHERE reservation_id = t.u(502)$q$);
SELECT t.no('R21 a gateway timeout never releases a reservation', 'reservation_timeout_never_releases',
  $q$SELECT t.unbind(2); UPDATE app.reservation SET state = 'released',
     closed_from = 'payment_pending', closed_at = t.ts('12:30'),
     close_reason_code = 'RESV.PAYMENT_FAILED', payment_failure_class = 'gateway_timeout',
     closed_by = 'u' WHERE reservation_id = t.u(502)$q$);
SELECT t.no('R22 an unknown failure class is refused', 'reservation_failure_class',
  $q$SELECT t.unbind(2); UPDATE app.reservation SET state = 'released',
     closed_from = 'payment_pending', closed_at = t.ts('12:30'),
     close_reason_code = 'RESV.PAYMENT_FAILED', payment_failure_class = 'card_problem',
     closed_by = 'u' WHERE reservation_id = t.u(502)$q$);
SELECT t.no('R23 a failure class on a cart release is refused',
  'reservation_failure_class_only_on_payment_release',
  $q$SELECT t.unbind(1); UPDATE app.reservation SET state = 'released', closed_from = 'held',
     closed_at = t.ts('10:10'), close_reason_code = 'RESV.CART_REMOVED',
     payment_failure_class = 'user_abandoned', closed_by = 'u' WHERE reservation_id = t.u(501)$q$);
SELECT t.no('R24 the abandonment sweep waits two hours', 'reservation_abandonment_waits_two_hours',
  $q$SELECT t.unbind(2); UPDATE app.reservation SET state = 'released',
     closed_from = 'payment_pending', closed_at = t.ts('12:04'),
     close_reason_code = 'RESV.PAYMENT_ABANDONED', payment_failure_class = 'user_abandoned',
     closed_by = 'system:availability.hold_sweeper' WHERE reservation_id = t.u(502)$q$);
SELECT t.ok('R25 the sweep releases once the gateway says terminal and two hours have passed',
  $q$SELECT t.unbind(2); UPDATE app.reservation SET state = 'released',
     closed_from = 'payment_pending', closed_at = t.ts('12:05'),
     close_reason_code = 'RESV.PAYMENT_ABANDONED', payment_failure_class = 'user_abandoned',
     closed_by = 'system:availability.hold_sweeper' WHERE reservation_id = t.u(502)$q$);
SELECT t.no('R26 a forced release needs a break-glass elevation', 'reservation_force_is_break_glass',
  $q$SELECT t.unbind(2); UPDATE app.reservation SET state = 'released',
     closed_from = 'payment_pending', closed_at = t.ts('12:30'),
     close_reason_code = 'RESV.FORCE_RELEASED', closed_by = t.ref('user', 5)
     WHERE reservation_id = t.u(502)$q$);
SELECT t.ok('R27 a forced release under break glass needs no gateway answer',
  $q$SELECT t.unbind(2); UPDATE app.reservation SET state = 'released',
     closed_from = 'payment_pending', closed_at = t.ts('12:30'),
     close_reason_code = 'RESV.FORCE_RELEASED', break_glass_ref = 'elev_0001',
     closed_by = t.ref('user', 5) WHERE reservation_id = t.u(502)$q$);
SELECT t.no('R28 break glass cannot decorate an ordinary release',
  'reservation_break_glass_only_to_force',
  $q$SELECT t.unbind(1); UPDATE app.reservation SET state = 'released', closed_from = 'held',
     closed_at = t.ts('10:10'), close_reason_code = 'RESV.CART_REMOVED',
     break_glass_ref = 'elev_0001', closed_by = 'u' WHERE reservation_id = t.u(501)$q$);
SELECT t.no('R29 a transfer must record when', 'reservation_transfer_has_time',
  $q$UPDATE app.reservation SET holder_cart_id = t.u(702), transferred_from_cart_id = t.u(701)
     WHERE reservation_id = t.u(501)$q$);
SELECT t.no('R30 guard off: a transfer time without a source cart',
  'reservation_transfer_time_has_source',
  $q$ALTER TABLE app.reservation DISABLE TRIGGER reservation_guard; UPDATE app.reservation SET transferred_at = now() WHERE reservation_id = t.u(501)$q$, NULL);
SELECT t.no('R31 guard off: a transfer to the cart it is already in',
  'reservation_transfer_moves',
  $q$ALTER TABLE app.reservation DISABLE TRIGGER reservation_guard; UPDATE app.reservation SET transferred_from_cart_id = holder_cart_id, transferred_at = now()
     WHERE reservation_id = t.u(501)$q$, NULL);
SELECT t.ok('R32 the order is cancelled before fulfilment: the sale is undone',
  $q$SELECT t.unbind(3); UPDATE app.reservation SET state = 'released', closed_from = 'confirmed',
     closed_at = t.ts('11:00'), close_reason_code = 'RESV.ORDER_CANCELLED',
     closed_by = 'system:eng_order.saga' WHERE reservation_id = t.u(503)$q$);

-- =====================================================================
-- T · The transition guard (BEFORE ROW, ENABLE ALWAYS)
-- =====================================================================
SELECT t.no('T01 a terminal reservation never moves again', 'KLK.RESERVATION_TERMINAL',
  $q$UPDATE app.reservation SET state = 'held' WHERE reservation_id = t.u(504)$q$);
SELECT t.no('T02 a hold cannot skip payment to confirmed', 'KLK.RESERVATION_TRANSITION',
  $q$UPDATE app.reservation SET state = 'confirmed' WHERE reservation_id = t.u(501)$q$);
SELECT t.no('T03 a payment in flight has no timer to expire', 'KLK.RESERVATION_TRANSITION',
  $q$UPDATE app.reservation SET state = 'expired' WHERE reservation_id = t.u(502)$q$);
SELECT t.no('T04 a confirmed sale does not go back to paying', 'KLK.RESERVATION_TRANSITION',
  $q$UPDATE app.reservation SET state = 'payment_pending' WHERE reservation_id = t.u(503)$q$);
SELECT t.no('T05 a hold cannot be extended', 'KLK.RESERVATION_IMMUTABLE',
  $q$UPDATE app.reservation SET hold_expires_at = hold_expires_at + interval '15 minutes',
     held_at = held_at + interval '15 minutes' WHERE reservation_id = t.u(501)$q$);
SELECT t.no('T06 the quantity asked for is fixed', 'KLK.RESERVATION_IMMUTABLE',
  $q$UPDATE app.reservation SET requested_piece_count = 2, sibling_set_id = t.u(901)
     WHERE reservation_id = t.u(501)$q$);
SELECT t.no('T07 the payment intent is set once', 'KLK.RESERVATION_IMMUTABLE',
  $q$UPDATE app.reservation SET payment_intent_id = t.u(899) WHERE reservation_id = t.u(502)$q$);
SELECT t.no('T08 a reservation in payment cannot change carts', 'KLK.TRANSFER_NOT_HELD',
  $q$UPDATE app.reservation SET holder_cart_id = t.u(709), transferred_from_cart_id = t.u(701),
     transferred_at = now() WHERE reservation_id = t.u(502)$q$);
SELECT t.no('T09 a transfer must record the cart it left', 'KLK.TRANSFER_UNRECORDED',
  $q$UPDATE app.reservation SET holder_cart_id = t.u(709), transferred_from_cart_id = t.u(708),
     transferred_at = now() WHERE reservation_id = t.u(501)$q$);
SELECT t.no('T10 a closure must record the state it left', 'KLK.RESERVATION_CLOSED_FROM',
  $q$SELECT t.unbind(1); UPDATE app.reservation SET state = 'released',
     closed_from = 'payment_pending', closed_at = t.ts('12:30'),
     close_reason_code = 'RESV.PAYMENT_FAILED', payment_failure_class = 'user_declined',
     closed_by = 'u' WHERE reservation_id = t.u(501)$q$);
SELECT t.no('T11 a cart hold is born held', 'KLK.RESERVATION_BIRTH',
  $q$INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin, holder_cart_id,
     requested_piece_count, held_at, hold_expires_at, order_id, payment_intent_id,
     payment_initiated_at, created_by) VALUES (t.u(561), t.ref('resv', 561), 'payment_pending',
     'cart_hold', t.u(701), 1, t.ts('10:00'), t.ts('10:15'), t.u(1), t.u(2), t.ts('10:01'), 'u')$q$);
SELECT t.no('T12 a rebind is born confirmed', 'KLK.RESERVATION_BIRTH',
  $q$INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin, holder_cart_id,
     requested_piece_count, rebind_of_reservation_id, created_by)
     VALUES (t.u(562), t.ref('resv', 562), 'held', 'late_capture_rebind', t.u(701), 1,
             t.u(504), 'u')$q$);
SELECT t.ok('T13 the guard is ENABLE ALWAYS on all four triggers',
  $q$DO $d$ BEGIN IF (SELECT count(*) FROM pg_trigger WHERE tgrelid IN
     ('app.reservation'::regclass, 'app.reservation_candidate'::regclass,
      'app.reservation_piece'::regclass) AND NOT tgisinternal AND tgenabled = 'A') <> 5
     THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$, NULL);

-- CHECKs that the guard shadows, proved with the guard disabled — the one
-- state in which a migration could leave them standing alone.
SELECT t.no('T14 guard off: a cart hold born paying still needs its intent',
  'reservation_paying_names_intent',
  $q$ALTER TABLE app.reservation DISABLE TRIGGER reservation_guard;
     INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin, holder_cart_id,
     requested_piece_count, held_at, hold_expires_at, payment_initiated_at, created_by)
     VALUES (t.u(564), t.ref('resv', 564), 'payment_pending', 'cart_hold', t.u(701), 1,
             t.ts('10:00'), t.ts('10:15'), t.ts('10:01'), 'u')$q$, NULL);
SELECT t.no('T15 guard off: stealing a held piece is still refused at commit',
  'KLK.UNBOUND_WHILE_LIVE',
  $q$ALTER TABLE app.reservation_candidate DISABLE TRIGGER reservation_candidate_guard;
     SELECT t.hold(17, '{6}')$q$, NULL);

-- =====================================================================
-- L · Late capture (D-30, F-16)
-- =====================================================================
CREATE FUNCTION t.rebind_sql() RETURNS text LANGUAGE sql AS $f$ SELECT $q$
  INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin, holder_cart_id,
    requested_piece_count, order_id, payment_intent_id, confirmed_at, capture_event_id,
    rebind_of_reservation_id, created_by)
  VALUES (t.u(571), t.ref('resv', 571), 'confirmed', 'late_capture_rebind', t.u(701), 1,
          t.u(804), t.u(854), t.ts('13:00'), t.ev(71), t.u(504), 'system:eng_order.saga');
  UPDATE app.reservation_candidate SET availability_event_seq = availability_event_seq + 1
   WHERE piece_id = t.u(109);
  INSERT INTO app.reservation_piece VALUES (t.u(571), t.u(109), 'confirmed',
    (SELECT availability_event_seq FROM app.reservation_candidate WHERE piece_id = t.u(109)));
  UPDATE app.reservation_candidate SET bound_reservation_id = t.u(571),
    bound_reservation_state = 'confirmed', availability_event_seq = availability_event_seq + 1
   WHERE piece_id = t.u(109);
$q$ $f$;
GRANT EXECUTE ON FUNCTION t.rebind_sql() TO kalakar_availability_app;

SELECT t.ok('L01 piece still free: a new reservation is born confirmed and recorded',
  t.rebind_sql() || $q$ INSERT INTO app.late_capture (late_capture_id, reservation_id,
    reservation_state, payment_intent_id, capture_event_id, outcome, rebound_reservation_id,
    resolved_at, resolved_by) VALUES (t.u(1), t.u(504), 'released', t.u(854), t.ev(71),
    'rebound', t.u(571), t.ts('13:00'), 'system:eng_order.saga')$q$);
SELECT t.ok('L02 piece taken: the refund is recorded with the piece that was gone',
  $q$SELECT t.hold(72, '{9}', cart => 3);
     INSERT INTO app.late_capture (late_capture_id, reservation_id, reservation_state,
     payment_intent_id, capture_event_id, outcome, unavailable_piece_id, resolved_at, resolved_by)
     VALUES (t.u(2), t.u(504), 'released', t.u(854), t.ev(72), 'refund_required', t.u(109),
             t.ts('13:00'), 'system:eng_order.saga')$q$);
SELECT t.no('L03 a late capture against a live reservation is refused', 'late_capture_original_released',
  $q$INSERT INTO app.late_capture (late_capture_id, reservation_id, reservation_state,
     payment_intent_id, capture_event_id, outcome, unavailable_piece_id, resolved_at, resolved_by)
     VALUES (t.u(3), t.u(502), 'payment_pending', t.u(852), t.ev(73), 'refund_required',
             t.u(107), now(), 'x')$q$);
SELECT t.no('L04 claiming the original was released when it was not', 'late_capture_original_fk',
  $q$INSERT INTO app.late_capture (late_capture_id, reservation_id, reservation_state,
     payment_intent_id, capture_event_id, outcome, unavailable_piece_id, resolved_at, resolved_by)
     VALUES (t.u(3), t.u(502), 'released', t.u(852), t.ev(73), 'refund_required',
             t.u(107), now(), 'x')$q$);
SELECT t.no('L05 a rebound outcome must name the new reservation',
  'late_capture_rebound_names_reservation',
  $q$INSERT INTO app.late_capture (late_capture_id, reservation_id, reservation_state,
     payment_intent_id, capture_event_id, outcome, resolved_at, resolved_by)
     VALUES (t.u(3), t.u(504), 'released', t.u(854), t.ev(73), 'rebound', now(), 'x')$q$);
SELECT t.no('L06 a refund must name the piece that was taken',
  'late_capture_refund_names_taken_piece',
  $q$INSERT INTO app.late_capture (late_capture_id, reservation_id, reservation_state,
     payment_intent_id, capture_event_id, outcome, resolved_at, resolved_by)
     VALUES (t.u(3), t.u(504), 'released', t.u(854), t.ev(73), 'refund_required', now(), 'x')$q$);
SELECT t.no('L07 a refund cannot also claim a rebind', 'late_capture_reservation_only_if_rebound',
  t.rebind_sql() || $q$ INSERT INTO app.late_capture (late_capture_id, reservation_id,
    reservation_state, payment_intent_id, capture_event_id, outcome, rebound_reservation_id,
    unavailable_piece_id, resolved_at, resolved_by) VALUES (t.u(3), t.u(504), 'released',
    t.u(854), t.ev(71), 'refund_required', t.u(571), t.u(109), now(), 'x')$q$);
SELECT t.no('L08 a rebind cannot carry a taken piece', 'late_capture_taken_piece_only_if_refund',
  t.rebind_sql() || $q$ INSERT INTO app.late_capture (late_capture_id, reservation_id,
    reservation_state, payment_intent_id, capture_event_id, outcome, rebound_reservation_id,
    unavailable_piece_id, resolved_at, resolved_by) VALUES (t.u(3), t.u(504), 'released',
    t.u(854), t.ev(71), 'rebound', t.u(571), t.u(109), now(), 'x')$q$);
SELECT t.no('L09 the rebind named must be a rebind of this reservation', 'late_capture_rebind_fk',
  $q$INSERT INTO app.late_capture (late_capture_id, reservation_id, reservation_state,
     payment_intent_id, capture_event_id, outcome, rebound_reservation_id, resolved_at, resolved_by)
     VALUES (t.u(3), t.u(504), 'released', t.u(854), t.ev(73), 'rebound', t.u(503), now(), 'x')$q$);
SELECT t.no('L10 one late capture is resolved once', 'late_capture_once_per_reservation_uq',
  $q$INSERT INTO app.late_capture (late_capture_id, reservation_id, reservation_state,
     payment_intent_id, capture_event_id, outcome, unavailable_piece_id, resolved_at, resolved_by)
     VALUES (t.u(3), t.u(504), 'released', t.u(854), t.ev(73), 'refund_required', t.u(109), now(), 'x'),
            (t.u(4), t.u(504), 'released', t.u(854), t.ev(74), 'refund_required', t.u(109), now(), 'x')$q$);
SELECT t.no('L11 a rebind onto a piece someone else now holds', 'KLK.PIECE_ALREADY_BOUND',
  $q$SELECT t.hold(72, '{9}', cart => 3);$q$ || t.rebind_sql());

-- =====================================================================
-- F · availability_confirmation, reliability, the aggregate, rules, outbox
-- =====================================================================
CREATE FUNCTION t.conf(actor text, obo text, deleg boolean, oc text DEFAULT 'reported',
                       ev int DEFAULT 20) RETURNS text LANGUAGE sql AS $f$
  SELECT format($q$INSERT INTO app.availability_confirmation (availability_confirmation_id,
    piece_id, artisan_id, actor, on_behalf_of, is_delegated, observation_confidence,
    source_event_id, occurred_at) VALUES (t.u(%s), t.u(106), t.u(300), %L, %L, %L, %L,
    t.ev(%s), t.ts('09:00'))$q$, ev, actor, obo, deleg, oc, ev) $f$;
SELECT t.no('F01 a delegated confirmation must name the maker',
  'availability_confirmation_delegation_names_maker', t.conf(t.ref('user', 9), NULL, true));
SELECT t.no('F02 a direct confirmation names nobody else',
  'availability_confirmation_direct_names_nobody',
  t.conf(t.ref('user', 9), t.ref('artisan', 300), false));
SELECT t.no('F03 a system principal cannot confirm a piece exists',
  'availability_confirmation_actor_is_person',
  t.conf('system:availability.hold_sweeper', NULL, false));
SELECT t.no('F04 on_behalf_of must be an artisan', 'availability_confirmation_subject_is_artisan',
  t.conf(t.ref('user', 9), t.ref('user', 8), true));
SELECT t.no('F05 one ready report is consumed once', 'availability_confirmation_source_uq',
  t.conf(t.ref('user', 9), NULL, false) || ';' ||
  replace(t.conf(t.ref('user', 9), NULL, false), 't.u(20)', 't.u(21)'));
SELECT t.no('F06 observation confidence is reported or confirmed',
  'availability_confirmation_confidence', t.conf(t.ref('user', 9), NULL, false, 'certain'));
SELECT t.no('F07 a reliability score over no pieces is no evidence',
  'artisan_reliability_needs_evidence',
  $q$UPDATE app.artisan_reliability SET pieces_in_window = 0 WHERE artisan_id = t.u(300)$q$);
SELECT t.no('F08 the set aggregate must be a sibset_ reference',
  'sibling_set_aggregate_ref_format',
  $q$UPDATE app.sibling_set_aggregate SET sibling_set_ref = t.ref('set', 901)
     WHERE sibling_set_id = t.u(901)$q$);
SELECT t.no('F09 an aggregate score with no rule is refused', 'sibling_set_aggregate_score_has_rule',
  $q$UPDATE app.sibling_set_aggregate SET aggregate_confidence_bp = 6000
     WHERE sibling_set_id = t.u(901)$q$);
SELECT t.no('F10 another service''s rule set is refused here', 'rule_version_namespace',
  $q$INSERT INTO app.rule_version (rule_version_id, rule_set, version_no, effective_from, body,
     created_by) VALUES (t.u(5), 'qc.checklist.kangra', 1, now(), '{}', 'x')$q$, NULL);
SELECT t.no('F11 a staleness window must be whole days', 'rule_version_staleness_shape',
  $q$INSERT INTO app.rule_version (rule_version_id, rule_set, version_no, effective_from, body,
     created_by) VALUES (t.u(5), 'availability.village_staleness', 2, now(),
     '{"window_days": 59.5}', 'x')$q$, NULL);
SELECT t.no('F12 two active staleness rules may not overlap', 'rule_version_no_overlap_ex',
  $q$INSERT INTO app.rule_version (rule_version_id, rule_set, version_no, effective_from, body,
     status, created_by, approved_by) VALUES (t.u(5), 'availability.village_staleness', 2,
     '2027-01-01', '{"window_days": 45}', 'active', 'x', 'y')$q$, NULL);
SELECT t.no('F13 an active rule needs an approver', 'rule_version_approval',
  $q$INSERT INTO app.rule_version (rule_version_id, rule_set, version_no, effective_from, body,
     status, created_by) VALUES (t.u(5), 'availability.confidence', 1, now(), '{}', 'active', 'x')$q$,
  NULL);
SELECT t.no('F14 the outbox publishes on one topic', 'outbox_topic',
  $q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic, envelope)
     VALUES (t.ev(30), 'reservation', t.ref('resv', 501), 'PiecesReserved',
             'kalakar.supply.piece.v1', '{}')$q$);
SELECT t.no('F15 the outbox refuses an event not on the topic (ReservationHeld)', 'outbox_event_type',
  $q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic, envelope)
     VALUES (t.ev(31), 'reservation', t.ref('resv', 501), 'ReservationHeld',
             'kalakar.demand.availability.v1', '{}')$q$);
SELECT t.no('F16 a reservation event keyed by a piece is refused',
  'outbox_reservation_events_keyed_by_reservation',
  $q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic, envelope)
     VALUES (t.ev(32), 'piece', t.ref('piece', 106), 'ReservationReleased',
             'kalakar.demand.availability.v1', '{}')$q$);
SELECT t.no('F17 ConfidenceChanged keyed by a reservation is refused',
  'outbox_confidence_keyed_by_subject',
  $q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic, envelope)
     VALUES (t.ev(33), 'reservation', t.ref('resv', 501), 'ConfidenceChanged',
             'kalakar.demand.availability.v1', '{}')$q$);
SELECT t.no('F18 sent with no sent instant is refused', 'outbox_sent_at',
  $q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic, envelope,
     status) VALUES (t.ev(34), 'piece', t.ref('piece', 106), 'ConfidenceChanged',
             'kalakar.demand.availability.v1', '{}', 'sent')$q$);
SELECT t.ok('F19 ConfidenceChanged for a sibling set',
  $q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic, envelope)
     VALUES (t.ev(35), 'sibling_set', t.ref('sibset', 901), 'ConfidenceChanged',
             'kalakar.demand.availability.v1', '{}')$q$);

-- =====================================================================
-- D · Derived values read back after a sequence of operations
-- =====================================================================
SELECT t.ok('D01 hold, pay, confirm, cancel: three events, the piece free at sequence 3',
  $q$SELECT t.hold(81, '{13}'); SELECT t.pay(81); SELECT t.confirm(81); SELECT t.unbind(81);
     UPDATE app.reservation SET state = 'released', closed_from = 'confirmed',
       closed_at = t.ts('11:00'), close_reason_code = 'RESV.ORDER_CANCELLED', closed_by = 'x'
     WHERE reservation_id = t.u(581);
     DO $d$ BEGIN IF (SELECT (availability_event_seq, bound_reservation_id IS NULL)
       FROM app.reservation_candidate WHERE piece_id = t.u(113)) IS DISTINCT FROM (3::bigint, true)
       THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$);
SELECT t.ok('D02 confirming moves the pinned state through both cascades',
  $q$SELECT t.confirm(2);
     DO $d$ BEGIN IF (SELECT bound_reservation_state FROM app.reservation_candidate
       WHERE piece_id = t.u(107)) <> 'confirmed' OR (SELECT reservation_state
       FROM app.reservation_piece WHERE reservation_id = t.u(502)) <> 'confirmed'
       THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$);
SELECT t.ok('D03 N available counts the free, listed, current members — and is not stored',
  $q$SELECT t.hold(83, '{1}', 1);
     DO $d$ BEGIN IF (SELECT count(*) FROM app.reservation_candidate WHERE sibling_set_id = t.u(901)
       AND piece_state = 'listed' AND NOT is_lapsed AND bound_reservation_id IS NULL) <> 2
       THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$);
SELECT t.ok('D04 the hold sweep finds expired holds and never a payment in flight',
  $q$DO $d$ BEGIN IF (SELECT array_agg(reservation_ref ORDER BY reservation_ref)
       FROM app.reservation WHERE state = 'held' AND hold_expires_at <= t.ts('23:00'))
       IS DISTINCT FROM ARRAY[t.ref('resv', 501)] THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$);
SELECT t.ok('D05 a merge moves every guest hold in one statement',
  $q$SELECT t.hold(85, '{14}');
     UPDATE app.reservation SET holder_cart_id = t.u(702), transferred_from_cart_id = t.u(701),
       transferred_at = t.ts('10:03') WHERE holder_cart_id = t.u(701) AND state = 'held';
     DO $d$ BEGIN IF EXISTS (SELECT 1 FROM app.reservation WHERE holder_cart_id = t.u(701)
       AND state = 'held') THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$);

-- =====================================================================
-- N · CI gates, each also shown able to fail
-- =====================================================================
CREATE FUNCTION t.gate_names() RETURNS text[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(n ORDER BY n), '{}') FROM (
    SELECT c.conname AS n FROM pg_constraint c JOIN pg_class r ON r.oid = c.conrelid
     WHERE r.relnamespace = 'app'::regnamespace AND c.contype IN ('c','u','p','f','x')
       AND c.conname ~ '(_check|_key|_pkey|_fkey)$'
    UNION ALL
    SELECT i.relname FROM pg_class i WHERE i.relnamespace = 'app'::regnamespace
       AND i.relkind IN ('i','I') AND i.relname ~ '(_idx|_pkey|_key)$') x $$;
CREATE FUNCTION t.gate_counts() RETURNS text[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(table_name || '.' || column_name ORDER BY 1), '{}')
    FROM information_schema.columns WHERE table_schema = 'app'
     AND column_name ~ '((^|_)(available|quantity|qty|on_hand|in_stock|remaining)|_count$)'
     AND (table_name, column_name) NOT IN (('reservation', 'requested_piece_count'),
                                           ('outbox', 'attempt_count')) $$;
SELECT t.ok('N01 Gate 4: no constraint or index carries a generated name',
  $q$DO $d$ BEGIN IF t.gate_names() <> '{}' THEN RAISE EXCEPTION 'T.FAIL %', t.gate_names();
     END IF; END $d$$q$, NULL);
SELECT t.ok('N02 Gate 4 names a planted generated name',
  $q$ALTER TABLE app.late_capture ADD UNIQUE (capture_event_id);
     DO $d$ BEGIN IF t.gate_names() <> '{late_capture_capture_event_id_key,late_capture_capture_event_id_key}'
     THEN RAISE EXCEPTION 'T.FAIL %', t.gate_names(); END IF; END $d$$q$, NULL);
SELECT t.ok('N03 no count of anything is stored but the quantity asked for (D-05, §12)',
  $q$DO $d$ BEGIN IF t.gate_counts() <> '{}' THEN RAISE EXCEPTION 'T.FAIL %', t.gate_counts();
     END IF; END $d$$q$, NULL);
SELECT t.ok('N04 the count gate names a planted available_count',
  $q$ALTER TABLE app.sibling_set_aggregate ADD COLUMN available_count integer;
     DO $d$ BEGIN IF t.gate_counts() <> '{sibling_set_aggregate.available_count}'
     THEN RAISE EXCEPTION 'T.FAIL %', t.gate_counts(); END IF; END $d$$q$, NULL);
SELECT t.ok('N05 no floating point, no varchar(n), no naive timestamp',
  $q$DO $d$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'app'
     AND data_type IN ('real', 'double precision', 'character varying',
                       'timestamp without time zone')) THEN RAISE EXCEPTION 'T.FAIL'; END IF;
     END $d$$q$, NULL);
SELECT t.ok('N06 no table is owned by a role that can log in',
  $q$DO $d$ BEGIN IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner
     WHERE c.relnamespace = 'app'::regnamespace AND c.relkind IN ('r','p') AND r.rolcanlogin)
     THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$, NULL);
SELECT t.ok('N07 no login role can mutate processed_event, parent or partition',
  $q$DO $d$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.role_table_grants g
     LEFT JOIN pg_roles r ON r.rolname = g.grantee WHERE g.table_schema = 'app'
     AND g.table_name LIKE 'processed_event%' AND g.privilege_type IN ('UPDATE','DELETE','TRUNCATE')
     AND (g.grantee = 'PUBLIC' OR r.rolcanlogin)) THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$,
  NULL);

-- =====================================================================
-- Revision 1.1 · E · the errata, each refusal attributed to one cause
-- t.sole runs the refusal, then drops the constraint it names and runs the
-- same statement again: it must now be accepted, deferred checks included,
-- or the assertion fails — a refusal with a second cause proves nothing
-- about the first. Helpers are plpgsql so that this file still loads
-- against revision 1.0's schema, where every E assertion below fails.
-- =====================================================================
CREATE FUNCTION t.sole(tid text, expect text, tbl text, q text,
                       as_role text DEFAULT 'kalakar_availability_app') RETURNS void
LANGUAGE plpgsql AS $$
DECLARE msg text; con text;
BEGIN
  PERFORM t.no(tid, expect, q, as_role);
  BEGIN
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', tbl, expect);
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

-- An event ID of a given instant, and one piece bound the way the service binds.
CREATE FUNCTION t.evat(ts timestamptz, n int) RETURNS uuid LANGUAGE sql AS
$$ SELECT (substr(app.uuidv7_floor(ts)::text, 1, 14)
           || '7000-8000-' || lpad(to_hex(n), 12, '0'))::uuid $$;
CREATE FUNCTION t.bind(r int, p int, st text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE q bigint;
BEGIN
  UPDATE app.reservation_candidate SET availability_event_seq = availability_event_seq + 1
   WHERE piece_id = t.u(100 + p) RETURNING availability_event_seq INTO q;
  INSERT INTO app.reservation_piece (reservation_id, piece_id, reservation_state, reserved_seq)
  VALUES (t.u(500 + r), t.u(100 + p), st, q);
  UPDATE app.reservation_candidate
     SET bound_reservation_id = t.u(500 + r), bound_reservation_state = st
   WHERE piece_id = t.u(100 + p);
  IF st = 'confirmed' THEN     -- born confirmed: PiecesReserved, then ReservationConfirmed
    UPDATE app.reservation_candidate SET availability_event_seq = availability_event_seq + 1
     WHERE piece_id = t.u(100 + p);
  END IF;
END $$;
-- F-09's commitment: one piece, held by a corporate order, confirmed by its advance.
CREATE FUNCTION t.corp(r int, p int, corp int DEFAULT 1, cart int DEFAULT NULL,
                       ord int DEFAULT NULL, intent int DEFAULT 1,
                       st text DEFAULT 'confirmed', ref text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin,
    holder_cart_id, holder_corporate_order_id, requested_piece_count, order_id,
    payment_intent_id, confirmed_at, capture_event_id, created_by)
  VALUES (t.u(500 + r), coalesce(ref, t.ref('resv', 500 + r)), st, 'corporate_commitment',
    t.u(700 + cart), t.u(950 + corp), 1, t.u(800 + ord), t.u(850 + intent),
    t.ts('10:07'), t.ev(600 + r), t.ref('user', 1));
  PERFORM t.bind(r, p, st);
END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO kalakar_availability_app;

-- E01–E06 · the outbox: its own AuditRecorded, and keys that decode
SELECT t.ok('E01 app writes this service''s own AuditRecorded onto the audit topic',
  $q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic, envelope)
     VALUES (t.ev(40), 'audit_record', t.ref('audit', 40), 'AuditRecorded',
             'kalakar.platform.audit.v1', '{}')$q$);
SELECT t.sole('E02 the audit topic carries AuditRecorded and nothing else', 'outbox_topic',
  'app.outbox',
  $q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic, envelope)
     VALUES (t.ev(41), 'reservation', t.ref('resv', 501), 'PiecesReserved',
             'kalakar.platform.audit.v1', '{}')$q$);
SELECT t.sole('E03 AuditRecorded is not one of this topic''s five events', 'outbox_event_type',
  'app.outbox',
  $q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic, envelope)
     VALUES (t.ev(42), 'audit_record', t.ref('audit', 42), 'AuditRecorded',
             'kalakar.demand.availability.v1', '{}')$q$);
SELECT t.sole('E04 an audit key that decodes to no UUID is refused', 'outbox_topic',
  'app.outbox',
  $q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic, envelope)
     VALUES (t.ev(43), 'audit_record', 'audit_8' || repeat('0', 25), 'AuditRecorded',
             'kalakar.platform.audit.v1', '{}')$q$);
SELECT t.sole('E05 a reservation key that decodes to no UUID is refused',
  'outbox_reservation_events_keyed_by_reservation', 'app.outbox',
  $q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic, envelope)
     VALUES (t.ev(44), 'reservation', 'resv_8' || repeat('0', 25), 'ReservationReleased',
             'kalakar.demand.availability.v1', '{}')$q$);
SELECT t.sole('E06 a confidence key that decodes to no UUID is refused',
  'outbox_confidence_keyed_by_subject', 'app.outbox',
  $q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic, envelope)
     VALUES (t.ev(45), 'piece', 'piece_Z' || repeat('0', 25), 'ConfidenceChanged',
             'kalakar.demand.availability.v1', '{}')$q$);

-- E07–E10 · processed_event: months to December 2027, and a guard on each
SELECT t.ok('E07 a consumer records events of January and December 2027',
  $q$INSERT INTO app.processed_event (consumer_group, event_id, topic) VALUES
     ('availability.corporate_release', t.evat('2027-01-01 00:00+05:30', 1),
      'kalakar.demand.corporate.v1'),
     ('availability.piece_mirror', t.evat('2027-12-31 23:59+05:30', 2),
      'kalakar.supply.piece.v1')$q$);
SELECT t.no('E08 not even the owner deletes a processed event', 'KLK.APPEND_ONLY_VIOLATION',
  $q$INSERT INTO app.processed_event (consumer_group, event_id, topic)
     VALUES ('availability.piece_mirror', '01a1c3b8-5540-7000-8000-000000000046',
             'kalakar.supply.piece.v1');
     DELETE FROM app.processed_event
      WHERE event_id = '01a1c3b8-5540-7000-8000-000000000046'$q$,
  'kalakar_availability_owner');
SELECT t.no('E09 a statement addressed to a partition meets that partition''s guard',
  'KLK.APPEND_ONLY_VIOLATION',
  $q$UPDATE app.processed_event_2027_06 SET topic = topic$q$, 'kalakar_availability_owner');
SELECT t.ok('E10 the parent and fifteen months to December 2027 each carry an ALWAYS guard',
  $q$DO $d$ BEGIN IF (SELECT count(*) FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid
     WHERE c.relnamespace = 'app'::regnamespace AND c.relname LIKE 'processed_event%'
       AND g.tgname = c.relname || '_ao' AND g.tgenabled = 'A') <> 16
     OR to_regclass('app.processed_event_2027_12') IS NULL
     OR to_regclass('app.processed_event_2028_01') IS NOT NULL
     THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$, NULL);

-- E11–E19, E22 · F-09's corporate commitment (amendment 27)
SELECT t.ok('E11 app commits a hub-held piece to a corporate order, born confirmed',
  $q$SELECT t.corp(71, 14);
     DO $d$ BEGIN IF (SELECT bound_reservation_state = 'confirmed'
       AND availability_event_seq = 2 FROM app.reservation_candidate
       WHERE piece_id = t.u(114)) IS NOT TRUE THEN RAISE EXCEPTION 'T.FAIL'; END IF;
     END $d$$q$);
SELECT t.sole('E12 a corporate commitment is held by no cart', 'reservation_cart_holder',
  'app.reservation', $q$SELECT t.corp(72, 14, cart => 1)$q$);
SELECT t.sole('E13 a corporate commitment names its corporate order',
  'reservation_corporate_holder', 'app.reservation', $q$SELECT t.corp(73, 14, corp => NULL)$q$);
SELECT t.sole('E14 a cart hold names no corporate order', 'reservation_corporate_holder',
  'app.reservation',
  $q$INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin,
     holder_cart_id, holder_corporate_order_id, requested_piece_count, held_at,
     hold_expires_at, created_by)
     VALUES (t.u(574), t.ref('resv', 574), 'held', 'cart_hold', t.u(701), t.u(951), 1,
             t.ts('10:00'), t.ts('10:15'), t.ref('user', 1));
     SELECT t.bind(74, 14, 'held')$q$);
SELECT t.sole('E15 a corporate commitment names no consumer order',
  'reservation_corporate_names_no_order', 'app.reservation',
  $q$SELECT t.corp(75, 14, ord => 75)$q$);
SELECT t.no('E16 a corporate commitment is born confirmed', 'KLK.RESERVATION_BIRTH',
  $q$SELECT t.corp(76, 14, st => 'held')$q$);
SELECT t.no('E17 a corporate commitment never takes a village-held piece (F-09)',
  'KLK.CORPORATE_VILLAGE_HELD', $q$SELECT t.corp(77, 13)$q$);
SELECT t.no('E18 the corporate order holding a commitment is fixed',
  'KLK.RESERVATION_IMMUTABLE',
  $q$SELECT t.corp(78, 14);
     UPDATE app.reservation SET holder_corporate_order_id = t.u(952)
      WHERE reservation_id = t.u(578)$q$);
SELECT t.ok('E19 CorporateOrderCancelled releases the commitment and frees the piece',
  $q$SELECT t.corp(79, 14); SELECT t.unbind(79);
     UPDATE app.reservation SET state = 'released', closed_from = 'confirmed',
       closed_at = t.ts('12:00'), close_reason_code = 'RESV.ORDER_CANCELLED',
       closed_by = 'system:availability.corporate_release' WHERE reservation_id = t.u(579);
     DO $d$ BEGIN IF (SELECT (availability_event_seq, bound_reservation_id IS NULL)
       FROM app.reservation_candidate WHERE piece_id = t.u(114))
       IS DISTINCT FROM (3::bigint, true) THEN RAISE EXCEPTION 'T.FAIL'; END IF; END $d$$q$);
SELECT t.sole('E22 a corporate commitment cites the advance it was confirmed by',
  'reservation_paying_names_intent', 'app.reservation',
  $q$SELECT t.corp(80, 14, intent => NULL)$q$);

SELECT t.sole('E23 only a cart-held reservation records a transfer',
  'reservation_transfer_is_cart', 'app.reservation',
  $q$INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin,
     holder_corporate_order_id, transferred_from_cart_id, transferred_at,
     requested_piece_count, payment_intent_id, confirmed_at, capture_event_id, created_by)
     VALUES (t.u(582), t.ref('resv', 582), 'confirmed', 'corporate_commitment', t.u(951),
             t.u(701), t.ts('10:03'), 1, t.u(851), t.ts('10:07'), t.ev(682),
             t.ref('user', 1));
     SELECT t.bind(82, 14, 'confirmed')$q$);

-- E20, E21 · a display ID that decodes, and Gate 4 widened
SELECT t.sole('E20 a reservation display ID that decodes to no UUID is refused',
  'reservation_ref_format', 'app.reservation',
  $q$SELECT t.corp(81, 14, ref => 'resv_8' || repeat('0', 25))$q$);
CREATE FUNCTION t.gate_names_wide() RETURNS text[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(n ORDER BY n), '{}') FROM (
    SELECT c.conname AS n FROM pg_constraint c JOIN pg_class r ON r.oid = c.conrelid
     WHERE r.relnamespace = 'app'::regnamespace AND c.contype IN ('c','u','p','f','x')
       AND c.conname ~ '(_check|_key|_pkey|_fkey)[0-9]*$'
    UNION ALL
    SELECT i.relname FROM pg_class i WHERE i.relnamespace = 'app'::regnamespace
       AND i.relkind IN ('i','I') AND i.relname ~ '(_idx|_pkey|_key)[0-9]*$') x $$;
SELECT t.ok('E21 Gate 4, widened to numbered clones: no generated name',
  $q$DO $d$ BEGIN IF t.gate_names_wide() <> '{}'
     THEN RAISE EXCEPTION 'T.FAIL %', t.gate_names_wide(); END IF; END $d$$q$, NULL);

-- =====================================================================
-- Revision 1.1 · U · rules no assertion named. The coverage check — every
-- constraint and KLK code against this file — found these; primary keys,
-- keys that exist only to be referenced, and the three constraint triggers
-- (whose codes A01–A11 name) are the rest of its list.
-- =====================================================================
SELECT t.sole('U01 a reliability score beyond 10,000 is refused',
  'artisan_reliability_score_range', 'app.artisan_reliability',
  $q$INSERT INTO app.artisan_reliability (artisan_id, reliability_score_bp,
     pieces_in_window, recomputed_at, source_event_id) VALUES (t.u(301), 10001, 5, t.ts('09:00'), t.ev(50))$q$);
SELECT t.sole('U02 a negative evidence window is refused',
  'artisan_reliability_window_nonnegative', 'app.artisan_reliability',
  $q$INSERT INTO app.artisan_reliability (artisan_id, reliability_score_bp,
     pieces_in_window, recomputed_at, source_event_id) VALUES (t.u(302), 0, -1, t.ts('09:00'), t.ev(51))$q$);
SELECT t.sole('U03 a confirmation of a piece this service does not know is refused',
  'availability_confirmation_candidate_fk', 'app.availability_confirmation',
  $q$INSERT INTO app.availability_confirmation (availability_confirmation_id, piece_id,
     artisan_id, actor, is_delegated, observation_confidence, source_event_id,
     occurred_at) VALUES (t.u(3), t.u(199), t.u(300), t.ref('user', 9), false,
     'reported', t.ev(52), t.ts('09:00'))$q$);
SELECT t.sole('U04 a late-capture outcome outside D-30''s two is refused',
  'late_capture_outcome', 'app.late_capture',
  $q$INSERT INTO app.late_capture (late_capture_id, reservation_id, reservation_state,
     payment_intent_id, capture_event_id, outcome, unavailable_piece_id, resolved_at,
     resolved_by) VALUES (t.u(4), t.u(504), 'released', t.u(854), t.ev(53), 'refunded',
     NULL, t.ts('11:00'), 'x')$q$);
SELECT t.sole('U05 a refund citing a piece this service does not know is refused',
  'late_capture_taken_piece_fk', 'app.late_capture',
  $q$INSERT INTO app.late_capture (late_capture_id, reservation_id, reservation_state,
     payment_intent_id, capture_event_id, outcome, unavailable_piece_id, resolved_at,
     resolved_by) VALUES (t.u(4), t.u(504), 'released', t.u(854), t.ev(53), 'refund_required',
     t.u(199), t.ts('11:00'), 'x')$q$);
SELECT t.sole('U06 one event is written to the outbox once',
  'outbox_event_uq', 'app.outbox',
  $q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic, envelope)
     VALUES (t.ev(54), 'piece', t.ref('piece', 106), 'ConfidenceChanged',
             'kalakar.demand.availability.v1', '{}'),
            (t.ev(54), 'piece', t.ref('piece', 107), 'ConfidenceChanged',
             'kalakar.demand.availability.v1', '{}')$q$);
SELECT t.sole('U07 an outbox status outside three is refused',
  'outbox_status', 'app.outbox',
  $q$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic, envelope, status)
     VALUES (t.ev(55), 'piece', t.ref('piece', 106), 'ConfidenceChanged',
             'kalakar.demand.availability.v1', '{}', 'queued')$q$);
SELECT t.sole('U08 a lapse citing a rule that does not exist is refused',
  'reservation_candidate_lapse_rule_fk', 'app.reservation_candidate',
  $q$UPDATE app.reservation_candidate SET is_lapsed = true,
     lapsed_at = '2026-11-01 02:00+05:30', lapsed_window_days = 60,
     lapsed_rule_version_id = t.u(9) WHERE piece_id = t.u(113)$q$);
SELECT t.sole('U09 two candidates cannot share a display ID',
  'reservation_candidate_piece_ref_uq', 'app.reservation_candidate',
  $q$INSERT INTO app.reservation_candidate (piece_id, piece_ref, artisan_id, stock_posture,
     piece_state, is_at_hub, last_confirmed_at, availability_event_seq) VALUES (t.u(115),
     t.ref('piece', 114), t.u(300), 'hub_held', 'listed', true, t.ts('09:00'), 0)$q$);
SELECT t.sole('U10 a sequence below zero is refused',
  'reservation_candidate_seq_nonnegative', 'app.reservation_candidate',
  $q$INSERT INTO app.reservation_candidate (piece_id, piece_ref, artisan_id, stock_posture,
     piece_state, is_at_hub, last_confirmed_at, availability_event_seq) VALUES (t.u(116),
     t.ref('piece', 116), t.u(300), 'hub_held', 'listed', true, t.ts('09:00'), -1)$q$);
SELECT t.sole('U11 a close reason outside the code pattern is refused',
  'reservation_close_reason_format', 'app.reservation_close_reason',
  $q$INSERT INTO app.reservation_close_reason (reason_code, from_state, to_state)
     VALUES ('RESV.bad', 'held', 'released')$q$, NULL);
SELECT t.sole('U12 a reservation of a piece this service does not know is refused',
  'reservation_piece_candidate_fk', 'app.reservation_piece',
  $q$INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin,
     holder_cart_id, requested_piece_count, held_at, hold_expires_at,
     created_by) VALUES (t.u(583), t.ref('resv', 583), 'held', 'cart_hold',
     t.u(701), 1, t.ts('10:00'), t.ts('10:15'), t.ref('user', 1));
     INSERT INTO app.reservation_piece (reservation_id, piece_id,
     reservation_state, reserved_seq) VALUES (t.u(583), t.u(199), 'held', 1)$q$);
SELECT t.sole('U13 a reservation asking for no pieces is refused',
  'reservation_piece_count_positive', 'app.reservation',
  $q$INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin,
     holder_cart_id, sibling_set_id, requested_piece_count, held_at, hold_expires_at,
     created_by) VALUES (t.u(584), t.ref('resv', 584), 'held', 'cart_hold',
     t.u(701), t.u(901), 0, t.ts('10:00'), t.ts('10:15'), t.ref('user', 1))$q$);
SELECT t.sole('U14 a membership pinned to a state its reservation is not in is refused',
  'reservation_piece_reservation_fk', 'app.reservation_piece',
  $q$INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin,
     holder_cart_id, requested_piece_count, held_at, hold_expires_at,
     created_by) VALUES (t.u(585), t.ref('resv', 585), 'held', 'cart_hold',
     t.u(701), 1, t.ts('10:00'), t.ts('10:15'), t.ref('user', 1));
     INSERT INTO app.reservation_piece (reservation_id, piece_id, reservation_state,
     reserved_seq) VALUES (t.u(585), t.u(113), 'confirmed', 1);
     UPDATE app.reservation_candidate SET bound_reservation_id = t.u(585),
     bound_reservation_state = 'confirmed' WHERE piece_id = t.u(113)$q$);
SELECT t.sole('U15 a membership with no sequence number is refused',
  'reservation_piece_seq_positive', 'app.reservation_piece',
  $q$INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin,
     holder_cart_id, requested_piece_count, held_at, hold_expires_at,
     created_by) VALUES (t.u(586), t.ref('resv', 586), 'held', 'cart_hold',
     t.u(701), 1, t.ts('10:00'), t.ts('10:15'), t.ref('user', 1));
     INSERT INTO app.reservation_piece (reservation_id, piece_id, reservation_state,
     reserved_seq) VALUES (t.u(586), t.u(113), 'held', 0);
     UPDATE app.reservation_candidate SET bound_reservation_id = t.u(586),
     bound_reservation_state = 'held' WHERE piece_id = t.u(113)$q$);
SELECT t.sole('U16 a rebind of a reservation that does not exist is refused',
  'reservation_rebind_of_fk', 'app.reservation',
  $q$INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin,
     holder_cart_id, requested_piece_count, order_id, payment_intent_id,
     confirmed_at, capture_event_id, created_by, rebind_of_reservation_id)
     VALUES (t.u(587), t.ref('resv', 587), 'confirmed', 'late_capture_rebind',
     t.u(701), 1, t.u(887), t.u(937), t.ts('10:07'), t.ev(687),
     t.ref('user', 1), t.u(599));
     SELECT t.bind(87, 14, 'confirmed')$q$);
SELECT t.sole('U17 two reservations cannot share a display ID',
  'reservation_ref_uq', 'app.reservation',
  $q$INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin,
     holder_cart_id, requested_piece_count, held_at, hold_expires_at,
     created_by) VALUES (t.u(588), t.ref('resv', 501), 'held', 'cart_hold',
     t.u(701), 1, t.ts('10:00'), t.ts('10:15'), t.ref('user', 1));
     SELECT t.bind(88, 13, 'held')$q$);
SELECT t.sole('U18 a cart hold substitutes nothing',
  'reservation_substituted_only_on_substitution', 'app.reservation',
  $q$INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin,
     holder_cart_id, requested_piece_count, held_at, hold_expires_at,
     created_by,
     substitutes_reservation_id, substitutes_piece_id) VALUES (t.u(589), t.ref('resv', 589), 'held', 'cart_hold',
     t.u(701), 1, t.ts('10:00'), t.ts('10:15'), t.ref('user', 1), t.u(503), t.u(108));
     SELECT t.bind(89, 13, 'held')$q$);
SELECT t.sole('U19 a substitution of a reservation that does not exist is refused',
  'reservation_substitutes_fk', 'app.reservation',
  $q$INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin,
     holder_cart_id, requested_piece_count, order_id, payment_intent_id,
     confirmed_at, capture_event_id, created_by, substitutes_reservation_id, substitutes_piece_id)
     VALUES (t.u(590), t.ref('resv', 590), 'confirmed', 'substitution',
     t.u(701), 1, t.u(890), t.u(940), t.ts('10:07'), t.ev(690),
     t.ref('user', 1), t.u(599), t.u(108));
     SELECT t.bind(90, 14, 'confirmed')$q$);
SELECT t.sole('U20 a rule set numbers each version once',
  'rule_version_no_uq', 'app.rule_version',
  $q$INSERT INTO app.rule_version (rule_version_id, rule_set, version_no, effective_from,
     effective_to, body, status, created_by) VALUES (t.u(6), 'availability.village_staleness', 1,
     '2027-01-01', NULL, '{"window_days": 30}', 'draft', 'x')$q$, NULL);
SELECT t.sole('U21 a rule status outside three is refused',
  'rule_version_status', 'app.rule_version',
  $q$INSERT INTO app.rule_version (rule_version_id, rule_set, version_no, effective_from,
     effective_to, body, status, created_by) VALUES (t.u(6), 'availability.confidence', 1,
     '2027-01-01', NULL, '{}', 'retired', 'x')$q$, NULL);
SELECT t.sole('U22 a rule that ends before it begins is refused',
  'rule_version_window', 'app.rule_version',
  $q$INSERT INTO app.rule_version (rule_version_id, rule_set, version_no, effective_from,
     effective_to, body, status, created_by) VALUES (t.u(6), 'availability.confidence', 1,
     '2027-01-01', '2026-12-01', '{}', 'draft', 'x')$q$, NULL);
SELECT t.sole('U23 a set confidence beyond 10,000 is refused',
  'sibling_set_aggregate_confidence_range', 'app.sibling_set_aggregate',
  $q$INSERT INTO app.rule_version (rule_version_id, rule_set, version_no, effective_from,
     effective_to, body, status, created_by) VALUES (t.u(7), 'availability.confidence', 1,
     '2027-01-01', NULL, '{}', 'draft', 'x');
     INSERT INTO app.sibling_set_aggregate (sibling_set_id, sibling_set_ref,
     aggregate_confidence_bp, confidence_rule_version_id, assessed_at) VALUES (t.u(903),
     t.ref('sibset', 903), 10001, t.u(7), t.ts('09:00'))$q$, NULL);
SELECT t.sole('U24 two sets cannot share a display ID',
  'sibling_set_aggregate_ref_uq', 'app.sibling_set_aggregate',
  $q$INSERT INTO app.sibling_set_aggregate (sibling_set_id, sibling_set_ref,
     aggregate_confidence_bp, confidence_rule_version_id, assessed_at) VALUES (t.u(904),
     t.ref('sibset', 901), NULL, NULL, NULL)$q$);
SELECT t.sole('U25 a set rule with no score is refused',
  'sibling_set_aggregate_rule_has_score', 'app.sibling_set_aggregate',
  $q$INSERT INTO app.rule_version (rule_version_id, rule_set, version_no, effective_from,
     effective_to, body, status, created_by) VALUES (t.u(8), 'availability.confidence', 1,
     '2027-01-01', NULL, '{}', 'draft', 'x');
     INSERT INTO app.sibling_set_aggregate (sibling_set_id, sibling_set_ref,
     aggregate_confidence_bp, confidence_rule_version_id, assessed_at) VALUES (t.u(905),
     t.ref('sibset', 905), NULL, t.u(8), NULL)$q$, NULL);
SELECT t.sole('U26 a set score cannot cite the staleness rule',
  'sibling_set_aggregate_rule_version_fk', 'app.sibling_set_aggregate',
  $q$INSERT INTO app.sibling_set_aggregate (sibling_set_id, sibling_set_ref,
     aggregate_confidence_bp, confidence_rule_version_id, assessed_at) VALUES (t.u(906),
     t.ref('sibset', 906), 5000, t.u(1), t.ts('09:00'))$q$, NULL);

-- =====================================================================
-- Revision 1.1 · Z · the audit, shown a wrong claim and a right one
-- Each probe is recorded, read, and removed from the count.
-- =====================================================================
SELECT t.sole('Zp1', 'reservation_cart_holder', 'app.reservation',
  $q$SELECT t.corp(91, 14, cart => 1, corp => NULL)$q$);
SELECT t.sole('Zp2', 'reservation_corporate_holder', 'app.reservation',
  $q$SELECT t.corp(92, 14, cart => 1)$q$);
SELECT t.sole('Zp3', 'reservation_cart_holder', 'app.reservation',
  $q$SELECT t.corp(93, 14)$q$);
SELECT t.sole('Zp4', 'reservation_cart_holder', 'app.reservation',
  $q$SELECT t.corp(94, 14, cart => 1)$q$);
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
-- Report
-- =====================================================================
\o
\pset footer off
SELECT count(*) FILTER (WHERE pass) AS passed, count(*) FILTER (WHERE NOT pass) AS failed,
       count(*) AS total FROM t.result;
SELECT id, expect, got FROM t.result WHERE NOT pass ORDER BY n;
