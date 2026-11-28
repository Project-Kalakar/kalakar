-- =====================================================================
-- DM-11 · Availability & Reservation · SVC-08 · kalakar_availability
-- PostgreSQL 16 · pg-money · STRONG — REFUSE (CP)
-- Instantiates DM-00 revision 2.4 (revision 1.1 of this file; 1.0 instantiated
-- 1.6). Revision 1.1: the outbox carries this service's own AuditRecorded (DM-00
-- 2.2 §15) and every key decodes to a UUID (2.2 §06); processed_event has
-- partitions to December 2027, each guarded (v1.0's ran out on 1 January 2027);
-- and a fourth reservation origin, F-09's corporate commitment (amendment 27).
-- Run connected to kalakar_availability,
-- created per DM-00 §10:
--   CREATE DATABASE kalakar_availability
--     ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0;
-- =====================================================================

-- 1 · Bootstrap (DM-00 §10, verbatim shape) ---------------------------
CREATE ROLE kalakar_availability_owner    NOLOGIN NOINHERIT;
CREATE ROLE kalakar_availability_migrator LOGIN NOINHERIT IN ROLE kalakar_availability_owner;
CREATE ROLE kalakar_availability_app      LOGIN NOINHERIT;

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE SCHEMA app AUTHORIZATION kalakar_availability_owner;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO kalakar_availability_app, kalakar_availability_migrator;
ALTER DEFAULT PRIVILEGES FOR ROLE kalakar_availability_owner IN SCHEMA app
  REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE kalakar_availability_owner IN SCHEMA app
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

SET ROLE kalakar_availability_owner;

-- Revision 1.1. Refuses every UPDATE and DELETE on the table it guards, for
-- any role, the owner included (ENABLE ALWAYS): processed_event is a record
-- of what was done, and its purge is a partition drop.
CREATE FUNCTION app.deny_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'KLK.APPEND_ONLY_VIOLATION: % on app.%', TG_OP, TG_TABLE_NAME
    USING ERRCODE = '0A000';
END $$;

-- 2 · rule_version (DM-00 §19 primitive) ------------------------------
-- Two rule sets, and the name is constrained to this service's namespace.
CREATE TABLE app.rule_version (
  rule_version_id uuid        NOT NULL,
  rule_set        text        COLLATE "C" NOT NULL,
  version_no      integer     NOT NULL,
  effective_from  timestamptz NOT NULL,
  effective_to    timestamptz NULL,       -- null = currently open-ended
  body            jsonb       NOT NULL,
  status          text        COLLATE "C" NOT NULL DEFAULT 'draft',
  created_by      text        COLLATE "C" NOT NULL,
  approved_by     text        COLLATE "C" NULL,
  created_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT rule_version_pk PRIMARY KEY (rule_version_id),
  CONSTRAINT rule_version_no_uq UNIQUE (rule_set, version_no),
  -- The composite target that lets a consumer pin a version AND its set.
  CONSTRAINT rule_version_set_pin_uq UNIQUE (rule_version_id, rule_set),
  CONSTRAINT rule_version_status CHECK (status IN ('draft','active','superseded')),
  CONSTRAINT rule_version_window
    CHECK (effective_to IS NULL OR effective_to > effective_from),
  CONSTRAINT rule_version_approval
    CHECK (status <> 'active' OR approved_by IS NOT NULL),
  CONSTRAINT rule_version_namespace CHECK (rule_set IN
    ('availability.confidence', 'availability.village_staleness')),
  -- The staleness window must be a positive whole number of days. Declines
  -- every other rule set rather than answering for it.
  CONSTRAINT rule_version_staleness_shape CHECK (
    rule_set <> 'availability.village_staleness'
    OR (jsonb_typeof(body -> 'window_days') = 'number'
        AND (body ->> 'window_days') ~ '^[1-9][0-9]{0,3}$')),
  CONSTRAINT rule_version_no_overlap_ex EXCLUDE USING gist (
    rule_set WITH =,
    tstzrange(effective_from, effective_to) WITH &&
  ) WHERE (status <> 'draft')
);

-- Blueprint §10: "automatic delisting of village stock unconfirmed for sixty
-- days". The value is the blueprint's, so it is seeded, not invented. Read
-- live (DM-00 §19): a staleness rule governs behaviour now, not a past choice.
INSERT INTO app.rule_version (rule_version_id, rule_set, version_no,
  effective_from, effective_to, body, status, created_by, approved_by)
VALUES ('01920000-0000-7000-8000-000000000001', 'availability.village_staleness', 1,
  '-infinity', NULL, '{"window_days": 60}', 'active',
  'seed:blueprint.SVC-08', 'seed:blueprint.SVC-08')
ON CONFLICT DO NOTHING;

-- 3 · Reference tables: the machine and its vocabulary ---------------
CREATE TABLE app.reservation_transition (
  from_state text COLLATE "C" NOT NULL,
  to_state   text COLLATE "C" NOT NULL,
  CONSTRAINT reservation_transition_pk PRIMARY KEY (from_state, to_state)
);
INSERT INTO app.reservation_transition (from_state, to_state) VALUES
  ('held', 'payment_pending'), ('held', 'expired'), ('held', 'released'),
  ('payment_pending', 'confirmed'), ('payment_pending', 'released'),
  ('confirmed', 'released')
ON CONFLICT DO NOTHING;

-- Every way a reservation can end, with the state it ends from and to.
-- The app reads it and cannot add a reason, so a new way of ending a
-- reservation is a migration someone reviews, not a string someone types.
CREATE TABLE app.reservation_close_reason (
  reason_code text COLLATE "C" NOT NULL,
  from_state  text COLLATE "C" NOT NULL,
  to_state    text COLLATE "C" NOT NULL,
  CONSTRAINT reservation_close_reason_pk PRIMARY KEY (reason_code, from_state, to_state),
  CONSTRAINT reservation_close_reason_format CHECK (reason_code ~ '^RESV\.[A-Z_]+$')
);
INSERT INTO app.reservation_close_reason (reason_code, from_state, to_state) VALUES
  ('RESV.HOLD_TTL',        'held',            'expired'),
  ('RESV.CART_REMOVED',    'held',            'released'),
  ('RESV.PIECE_WITHDRAWN', 'held',            'released'),
  ('RESV.PIECE_LAPSED',    'held',            'released'),
  ('RESV.FORCE_RELEASED',  'held',            'released'),
  ('RESV.PAYMENT_FAILED',  'payment_pending', 'released'),
  ('RESV.PAYMENT_ABANDONED',    'payment_pending', 'released'),
  ('RESV.FORCE_RELEASED',  'payment_pending', 'released'),
  ('RESV.ORDER_CANCELLED', 'confirmed',       'released')
ON CONFLICT DO NOTHING;

-- 4 · sibling_set_aggregate: a confidence, never a count --------------
CREATE TABLE app.sibling_set_aggregate (
  sibling_set_id             uuid        NOT NULL,  -- cross-service → SVC-03, no FK
  sibling_set_ref            text        COLLATE "C" NOT NULL,
  aggregate_confidence_bp    integer     NULL,      -- null = not assessed
  confidence_rule_version_id uuid        NULL,
  confidence_rule_set        text        COLLATE "C" NOT NULL
                             GENERATED ALWAYS AS ('availability.confidence') STORED,
  assessed_at                timestamptz NULL,
  is_synthetic               boolean     NOT NULL DEFAULT false,
  CONSTRAINT sibling_set_aggregate_pk PRIMARY KEY (sibling_set_id),
  CONSTRAINT sibling_set_aggregate_ref_uq UNIQUE (sibling_set_ref),
  CONSTRAINT sibling_set_aggregate_ref_format
    CHECK (sibling_set_ref ~ '^sibset_[0-9A-HJKMNP-TV-Z]{26}$'),
  CONSTRAINT sibling_set_aggregate_confidence_range
    CHECK (aggregate_confidence_bp BETWEEN 0 AND 10000),
  CONSTRAINT sibling_set_aggregate_score_has_rule CHECK (aggregate_confidence_bp IS NULL
    OR (confidence_rule_version_id IS NOT NULL AND assessed_at IS NOT NULL)),
  CONSTRAINT sibling_set_aggregate_rule_has_score
    CHECK (confidence_rule_version_id IS NULL OR aggregate_confidence_bp IS NOT NULL),
  CONSTRAINT sibling_set_aggregate_rule_version_fk
    FOREIGN KEY (confidence_rule_version_id, confidence_rule_set)
    REFERENCES app.rule_version (rule_version_id, rule_set)
);

-- 5 · artisan_reliability: DM-05's score, mirrored --------------------
CREATE TABLE app.artisan_reliability (
  artisan_id           uuid        NOT NULL,  -- cross-service ref → SVC-02, no FK
  reliability_score_bp integer     NOT NULL,
  pieces_in_window     integer     NOT NULL,
  recomputed_at        timestamptz NOT NULL,  -- occurred_at of ReliabilityRecomputed
  source_event_id      uuid        NOT NULL,
  CONSTRAINT artisan_reliability_pk PRIMARY KEY (artisan_id),
  CONSTRAINT artisan_reliability_score_range
    CHECK (reliability_score_bp BETWEEN 0 AND 10000),
  CONSTRAINT artisan_reliability_window_nonnegative CHECK (pieces_in_window >= 0),
  -- DM-05 §09's rule, kept in the mirror: a score over no pieces is no evidence.
  CONSTRAINT artisan_reliability_needs_evidence
    CHECK (pieces_in_window > 0 OR reliability_score_bp = 0)
);

-- 6 · reservation_candidate: the lock record ---------------------------
-- One row per piece this service may sell. The row DM-00 §22 locks
-- FOR UPDATE in piece_id order, and the only place a binding can live.
CREATE TABLE app.reservation_candidate (
  piece_id                   uuid        NOT NULL,  -- cross-service → SVC-03, no FK
  piece_ref                  text        COLLATE "C" NOT NULL,
  artisan_id                 uuid        NOT NULL,  -- cross-service → SVC-02, no FK
  sibling_set_id             uuid        NULL,      -- null = a one-of-one listing
  stock_posture              text        COLLATE "C" NOT NULL,
  piece_state                text        COLLATE "C" NOT NULL,  -- SVC-03's, mirrored
  is_at_hub                  boolean     NOT NULL,
  last_confirmed_at          timestamptz NOT NULL,
  confidence_bp              integer     NULL,      -- null = not assessed
  confidence_rule_version_id uuid        NULL,
  confidence_rule_set        text        COLLATE "C" NOT NULL
                             GENERATED ALWAYS AS ('availability.confidence') STORED,
  confidence_assessed_at     timestamptz NULL,
  is_lapsed                  boolean     NOT NULL DEFAULT false,
  lapsed_at                  timestamptz NULL,
  lapsed_window_days         integer     NULL,      -- pinned from the rule that fired
  lapsed_rule_version_id     uuid        NULL,
  lapsed_rule_set            text        COLLATE "C" NOT NULL
                             GENERATED ALWAYS AS ('availability.village_staleness') STORED,
  bound_reservation_id       uuid        NULL,
  bound_reservation_state    text        COLLATE "C" NULL,
  availability_event_seq     bigint      NOT NULL DEFAULT 0,
  is_synthetic               boolean     NOT NULL DEFAULT false,
  CONSTRAINT reservation_candidate_pk PRIMARY KEY (piece_id),
  CONSTRAINT reservation_candidate_piece_ref_uq UNIQUE (piece_ref),
  CONSTRAINT reservation_candidate_piece_ref_format
    CHECK (piece_ref ~ '^piece_[0-9A-HJKMNP-TV-Z]{26}$'),
  CONSTRAINT reservation_candidate_posture
    CHECK (stock_posture IN ('hub_held', 'village_held', 'made_to_order')),
  CONSTRAINT reservation_candidate_piece_state CHECK (piece_state IN
    ('draft', 'documented', 'listed', 'reserved', 'sold', 'in_fulfilment',
     'dispatched', 'delivered', 'returned', 'rejected', 'written_off', 'retired')),
  CONSTRAINT reservation_candidate_sibling_set_fk FOREIGN KEY (sibling_set_id)
    REFERENCES app.sibling_set_aggregate (sibling_set_id),
  -- Confidence: present with its rule, or absent with it. Two directions.
  CONSTRAINT reservation_candidate_confidence_range
    CHECK (confidence_bp BETWEEN 0 AND 10000),
  CONSTRAINT reservation_candidate_score_has_rule CHECK (confidence_bp IS NULL
    OR (confidence_rule_version_id IS NOT NULL AND confidence_assessed_at IS NOT NULL)),
  CONSTRAINT reservation_candidate_rule_has_score
    CHECK (confidence_rule_version_id IS NULL OR confidence_bp IS NOT NULL),
  CONSTRAINT reservation_candidate_confidence_rule_fk
    FOREIGN KEY (confidence_rule_version_id, confidence_rule_set)
    REFERENCES app.rule_version (rule_version_id, rule_set),
  -- The sixty-day delisting: village stock only, never while at the hub,
  -- with the evidence of which rule fired, and never before its window.
  CONSTRAINT reservation_candidate_lapse_is_village
    CHECK (NOT is_lapsed OR stock_posture = 'village_held'),
  CONSTRAINT reservation_candidate_lapse_not_at_hub
    CHECK (NOT is_lapsed OR NOT is_at_hub),
  CONSTRAINT reservation_candidate_lapse_evidence CHECK (NOT is_lapsed
    OR (lapsed_at IS NOT NULL AND lapsed_window_days IS NOT NULL
        AND lapsed_rule_version_id IS NOT NULL)),
  CONSTRAINT reservation_candidate_lapse_after_window CHECK (NOT is_lapsed
    OR lapsed_at >= last_confirmed_at + make_interval(days => lapsed_window_days)),
  CONSTRAINT reservation_candidate_unlapsed_is_clean CHECK (is_lapsed
    OR (lapsed_at IS NULL AND lapsed_window_days IS NULL
        AND lapsed_rule_version_id IS NULL)),
  CONSTRAINT reservation_candidate_lapse_rule_fk
    FOREIGN KEY (lapsed_rule_version_id, lapsed_rule_set)
    REFERENCES app.rule_version (rule_version_id, rule_set),
  -- The binding: an id and the state it is pinned to, together or not at all.
  CONSTRAINT reservation_candidate_binding_has_state
    CHECK (bound_reservation_id IS NULL OR bound_reservation_state IS NOT NULL),
  CONSTRAINT reservation_candidate_state_has_binding
    CHECK (bound_reservation_state IS NULL OR bound_reservation_id IS NOT NULL),
  CONSTRAINT reservation_candidate_binding_live CHECK (bound_reservation_state IN
    ('held', 'payment_pending', 'confirmed')),
  CONSTRAINT reservation_candidate_seq_nonnegative CHECK (availability_event_seq >= 0)
);

-- Correction to the mirror's vocabulary: SVC-03's reserved and sold are
-- echoes of this service's own events. The mirror never records a fact this
-- service wrote, so the consumer must skip them and cannot lag behind itself.
ALTER TABLE app.reservation_candidate
  DROP CONSTRAINT reservation_candidate_piece_state,
  ADD CONSTRAINT reservation_candidate_piece_state CHECK (piece_state IN
    ('draft', 'documented', 'listed', 'in_fulfilment', 'dispatched', 'delivered',
     'returned', 'rejected', 'written_off', 'retired'));

-- 7 · reservation ------------------------------------------------------
CREATE TABLE app.reservation (
  reservation_id             uuid        NOT NULL,
  reservation_ref            text        COLLATE "C" NOT NULL,
  state                      text        COLLATE "C" NOT NULL,
  origin                     text        COLLATE "C" NOT NULL,
  holder_cart_id             uuid        NULL,      -- cross-service ref → SVC-09, no FK
  holder_corporate_order_id  uuid        NULL,      -- cross-service ref → SVC-14, no FK
  transferred_from_cart_id   uuid        NULL,      -- cross-service ref → SVC-09, no FK
  transferred_at             timestamptz NULL,
  sibling_set_id             uuid        NULL,      -- null = a one-of-one listing
  requested_piece_count      integer     NOT NULL,
  held_at                    timestamptz NULL,
  hold_expires_at            timestamptz NULL,
  order_id                   uuid        NULL,      -- cross-service ref → SVC-09, no FK
  payment_intent_id          uuid        NULL,      -- cross-service ref → SVC-10, no FK
  payment_initiated_at       timestamptz NULL,
  confirmed_at               timestamptz NULL,
  capture_event_id           uuid        NULL,      -- the PaymentCaptured that confirmed
  rebind_of_reservation_id   uuid        NULL,
  substitutes_reservation_id uuid        NULL,
  substitutes_piece_id       uuid        NULL,
  closed_at                  timestamptz NULL,
  closed_from                text        COLLATE "C" NULL,
  close_reason_code          text        COLLATE "C" NULL,
  payment_failure_class      text        COLLATE "C" NULL,
  break_glass_ref            text        COLLATE "C" NULL,  -- SVC-01 elevation, forced release
  created_by                 text        COLLATE "C" NOT NULL,
  closed_by                  text        COLLATE "C" NULL,
  is_synthetic               boolean     NOT NULL DEFAULT false,
  created_at                 timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT reservation_pk PRIMARY KEY (reservation_id),
  CONSTRAINT reservation_ref_uq UNIQUE (reservation_ref),
  CONSTRAINT reservation_state_pin_uq UNIQUE (reservation_id, state),
  CONSTRAINT reservation_rebind_pin_uq UNIQUE (reservation_id, rebind_of_reservation_id),
  CONSTRAINT reservation_ref_format
    CHECK (reservation_ref ~ '^resv_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  CONSTRAINT reservation_state CHECK (state IN
    ('held', 'payment_pending', 'confirmed', 'released', 'expired')),
  CONSTRAINT reservation_origin CHECK (origin IN
    ('cart_hold', 'late_capture_rebind', 'substitution', 'corporate_commitment')),
  -- Revision 1.1, amendment 27: F-09's bulk commitment is held by a corporate
  -- order, never a cart; every other reservation by a cart, never an order.
  CONSTRAINT reservation_cart_holder
    CHECK ((holder_cart_id IS NULL) = (origin = 'corporate_commitment')),
  CONSTRAINT reservation_corporate_holder
    CHECK ((holder_corporate_order_id IS NOT NULL) = (origin = 'corporate_commitment')),
  -- It is confirmed by the corporate order's advance capture, so it names that
  -- intent and no consumer order.
  CONSTRAINT reservation_corporate_names_no_order
    CHECK (origin <> 'corporate_commitment' OR order_id IS NULL),
  -- D-05: a one-of-one listing is one piece; only a sibling set has a quantity.
  CONSTRAINT reservation_piece_count_positive CHECK (requested_piece_count >= 1),
  CONSTRAINT reservation_one_of_one_is_one
    CHECK (sibling_set_id IS NOT NULL OR requested_piece_count = 1),
  -- D-29: fifteen minutes while browsing — a decision, not configuration.
  CONSTRAINT reservation_cart_hold_has_timer CHECK (origin <> 'cart_hold'
    OR (held_at IS NOT NULL AND hold_expires_at = held_at + interval '15 minutes')),
  CONSTRAINT reservation_only_cart_holds_have_timer
    CHECK (origin = 'cart_hold' OR (held_at IS NULL AND hold_expires_at IS NULL)),
  -- Payment: the order and the intent, once paying has begun.
  CONSTRAINT reservation_paying_names_intent
    CHECK (state NOT IN ('payment_pending', 'confirmed')
           OR (payment_intent_id IS NOT NULL
               AND (order_id IS NOT NULL OR origin = 'corporate_commitment'))),
  CONSTRAINT reservation_pending_has_initiation
    CHECK (state <> 'payment_pending' OR payment_initiated_at IS NOT NULL),
  -- DM-00 §25's guard "reservation not expired", as arithmetic.
  CONSTRAINT reservation_paid_before_expiry
    CHECK (payment_initiated_at IS NULL OR payment_initiated_at < hold_expires_at),
  CONSTRAINT reservation_confirmed_has_capture
    CHECK (state <> 'confirmed' OR (confirmed_at IS NOT NULL AND capture_event_id IS NOT NULL)),
  -- Births that are not cart holds cite what they were born from.
  CONSTRAINT reservation_rebind_names_original
    CHECK (origin <> 'late_capture_rebind' OR rebind_of_reservation_id IS NOT NULL),
  CONSTRAINT reservation_original_only_on_rebind
    CHECK (rebind_of_reservation_id IS NULL OR origin = 'late_capture_rebind'),
  CONSTRAINT reservation_substitution_names_original CHECK (origin <> 'substitution'
    OR (substitutes_reservation_id IS NOT NULL AND substitutes_piece_id IS NOT NULL)),
  CONSTRAINT reservation_substituted_only_on_substitution CHECK (origin = 'substitution'
    OR (substitutes_reservation_id IS NULL AND substitutes_piece_id IS NULL)),
  CONSTRAINT reservation_rebind_of_fk FOREIGN KEY (rebind_of_reservation_id)
    REFERENCES app.reservation (reservation_id),
  CONSTRAINT reservation_substitutes_fk FOREIGN KEY (substitutes_reservation_id)
    REFERENCES app.reservation (reservation_id),
  -- Terminal states carry a reason, a time, an origin state and an actor;
  -- live ones carry none of them.
  CONSTRAINT reservation_terminal_is_explained CHECK (state NOT IN ('released', 'expired')
    OR (closed_at IS NOT NULL AND closed_from IS NOT NULL
        AND close_reason_code IS NOT NULL AND closed_by IS NOT NULL)),
  CONSTRAINT reservation_live_is_unexplained CHECK (state IN ('released', 'expired')
    OR (closed_at IS NULL AND closed_from IS NULL
        AND close_reason_code IS NULL AND closed_by IS NULL)),
  CONSTRAINT reservation_close_reason_fk
    FOREIGN KEY (close_reason_code, closed_from, state)
    REFERENCES app.reservation_close_reason (reason_code, from_state, to_state),
  CONSTRAINT reservation_expiry_after_ttl
    CHECK (state <> 'expired' OR closed_at >= hold_expires_at),
  -- A payment-side release must cite the gateway's terminal answer —
  -- unless it is a break-glass release, which cites the elevation instead.
  CONSTRAINT reservation_failure_class CHECK (payment_failure_class IN
    ('user_abandoned', 'user_declined', 'insufficient_funds',
     'gateway_timeout', 'gateway_error', 'fraud_blocked')),
  CONSTRAINT reservation_timeout_never_releases
    CHECK (payment_failure_class IS DISTINCT FROM 'gateway_timeout'),
  CONSTRAINT reservation_payment_release_is_terminal
    CHECK (closed_from IS DISTINCT FROM 'payment_pending'
           OR payment_failure_class IS NOT NULL
           OR close_reason_code = 'RESV.FORCE_RELEASED'),
  CONSTRAINT reservation_failure_class_only_on_payment_release
    CHECK (payment_failure_class IS NULL OR closed_from = 'payment_pending'),
  CONSTRAINT reservation_abandonment_waits_two_hours
    CHECK (close_reason_code IS DISTINCT FROM 'RESV.PAYMENT_ABANDONED'
           OR closed_at >= payment_initiated_at + interval '2 hours'),
  CONSTRAINT reservation_force_is_break_glass
    CHECK (close_reason_code IS DISTINCT FROM 'RESV.FORCE_RELEASED'
           OR break_glass_ref IS NOT NULL),
  CONSTRAINT reservation_break_glass_only_to_force
    CHECK (break_glass_ref IS NULL OR close_reason_code = 'RESV.FORCE_RELEASED'),
  -- D-20's transfer: recorded with its time, and never to the same cart.
  CONSTRAINT reservation_transfer_has_time
    CHECK (transferred_from_cart_id IS NULL OR transferred_at IS NOT NULL),
  CONSTRAINT reservation_transfer_time_has_source
    CHECK (transferred_at IS NULL OR transferred_from_cart_id IS NOT NULL),
  -- Revision 1.1: a transfer moves a cart's hold, so only a cart-held
  -- reservation records one. Revision 1.0 wrote this as IS DISTINCT FROM
  -- alone, which refused every reservation with neither a cart nor a
  -- transfer: harmless while every reservation had a cart, fatal to F-09.
  CONSTRAINT reservation_transfer_moves
    CHECK (transferred_from_cart_id IS NULL
           OR transferred_from_cart_id IS DISTINCT FROM holder_cart_id),
  CONSTRAINT reservation_transfer_is_cart
    CHECK (transferred_from_cart_id IS NULL OR holder_cart_id IS NOT NULL)
);

-- 8 · reservation_piece: which pieces, pinned to the reservation's state --
CREATE TABLE app.reservation_piece (
  reservation_id    uuid        NOT NULL,
  piece_id          uuid        NOT NULL,
  reservation_state text        COLLATE "C" NOT NULL,
  reserved_seq      bigint      NOT NULL,  -- the piece's seq on PiecesReserved
  CONSTRAINT reservation_piece_pk PRIMARY KEY (reservation_id, piece_id),
  CONSTRAINT reservation_piece_state_pin_uq
    UNIQUE (reservation_id, piece_id, reservation_state),
  CONSTRAINT reservation_piece_seq_positive CHECK (reserved_seq >= 1),
  CONSTRAINT reservation_piece_reservation_fk
    FOREIGN KEY (reservation_id, reservation_state)
    REFERENCES app.reservation (reservation_id, state) ON UPDATE CASCADE,
  CONSTRAINT reservation_piece_candidate_fk FOREIGN KEY (piece_id)
    REFERENCES app.reservation_candidate (piece_id)
);

-- The binding points at a reservation_piece row and carries its state; the
-- cascade moves the state, and the candidate's CHECK refuses a dead one.
ALTER TABLE app.reservation_candidate
  ADD CONSTRAINT reservation_candidate_reservation_piece_fk
  FOREIGN KEY (bound_reservation_id, piece_id, bound_reservation_state)
  REFERENCES app.reservation_piece (reservation_id, piece_id, reservation_state)
  ON UPDATE CASCADE;

-- 9 · Guards ----------------------------------------------------------
CREATE FUNCTION app.reservation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.origin = 'cart_hold' AND NEW.state <> 'held' THEN
      RAISE EXCEPTION 'KLK.RESERVATION_BIRTH: a cart hold is born held, not %',
        NEW.state;
    ELSIF NEW.origin <> 'cart_hold' AND NEW.state <> 'confirmed' THEN
      RAISE EXCEPTION 'KLK.RESERVATION_BIRTH: a % is born confirmed, not %',
        NEW.origin, NEW.state;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.state IN ('released', 'expired') THEN
    RAISE EXCEPTION 'KLK.RESERVATION_TERMINAL: % is %',
      OLD.reservation_ref, OLD.state;
  END IF;
  IF NEW.state <> OLD.state AND NOT EXISTS (SELECT 1 FROM app.reservation_transition t
       WHERE t.from_state = OLD.state AND t.to_state = NEW.state) THEN
    RAISE EXCEPTION 'KLK.RESERVATION_TRANSITION: % -> % for %',
      OLD.state, NEW.state, OLD.reservation_ref;
  END IF;
  FOREACH c IN ARRAY ARRAY['reservation_id', 'reservation_ref', 'origin',
      'holder_corporate_order_id', 'sibling_set_id',
      'requested_piece_count', 'held_at', 'hold_expires_at',
      'rebind_of_reservation_id', 'substitutes_reservation_id',
      'substitutes_piece_id', 'created_by', 'is_synthetic', 'created_at'] LOOP
    IF to_jsonb(NEW) -> c IS DISTINCT FROM to_jsonb(OLD) -> c THEN
      RAISE EXCEPTION 'KLK.RESERVATION_IMMUTABLE: % on %', c, OLD.reservation_ref;
    END IF;
  END LOOP;
  FOREACH c IN ARRAY ARRAY['order_id', 'payment_intent_id', 'payment_initiated_at',
      'confirmed_at', 'capture_event_id'] LOOP     -- set once, then fixed
    IF to_jsonb(OLD) -> c <> 'null'::jsonb
       AND to_jsonb(NEW) -> c IS DISTINCT FROM to_jsonb(OLD) -> c THEN
      RAISE EXCEPTION 'KLK.RESERVATION_IMMUTABLE: % on %', c, OLD.reservation_ref;
    END IF;
  END LOOP;
  IF NEW.holder_cart_id <> OLD.holder_cart_id THEN
    IF NOT (OLD.state = 'held' AND NEW.state = 'held') THEN
      RAISE EXCEPTION 'KLK.TRANSFER_NOT_HELD: % is %', OLD.reservation_ref, OLD.state;
    ELSIF NEW.transferred_from_cart_id IS DISTINCT FROM OLD.holder_cart_id THEN
      RAISE EXCEPTION 'KLK.TRANSFER_UNRECORDED: % must record the cart it left',
        OLD.reservation_ref;
    END IF;
  ELSIF NEW.transferred_from_cart_id IS DISTINCT FROM OLD.transferred_from_cart_id
     OR NEW.transferred_at IS DISTINCT FROM OLD.transferred_at THEN
    RAISE EXCEPTION 'KLK.RESERVATION_IMMUTABLE: transfer record on %', OLD.reservation_ref;
  END IF;
  IF NEW.state IN ('released', 'expired')
     AND NEW.closed_from IS DISTINCT FROM OLD.state THEN
    RAISE EXCEPTION 'KLK.RESERVATION_CLOSED_FROM: % left % but records %',
      OLD.reservation_ref, OLD.state, NEW.closed_from;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER reservation_guard BEFORE INSERT OR UPDATE ON app.reservation
  FOR EACH ROW EXECUTE FUNCTION app.reservation_guard();
ALTER TABLE app.reservation ENABLE ALWAYS TRIGGER reservation_guard;

-- The double sale, refused at the row: a bound piece cannot be re-pointed,
-- and nothing binds a piece SVC-03 has not listed or that has lapsed.
CREATE FUNCTION app.candidate_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.bound_reservation_id IS NOT NULL AND NEW.bound_reservation_id IS NOT NULL
     AND NEW.bound_reservation_id <> OLD.bound_reservation_id THEN
    RAISE EXCEPTION 'KLK.PIECE_ALREADY_BOUND: % is held by another reservation',
      OLD.piece_ref;
  END IF;
  IF OLD.bound_reservation_id IS NULL AND NEW.bound_reservation_id IS NOT NULL THEN
    IF NEW.piece_state <> 'listed' THEN
      RAISE EXCEPTION 'KLK.PIECE_NOT_RESERVABLE: % is %', NEW.piece_ref, NEW.piece_state;
    ELSIF NEW.is_lapsed THEN
      RAISE EXCEPTION 'KLK.PIECE_NOT_RESERVABLE: % lapsed at %', NEW.piece_ref, NEW.lapsed_at;
    END IF;
  END IF;
  IF NEW.availability_event_seq NOT IN (OLD.availability_event_seq,
                                        OLD.availability_event_seq + 1) THEN
    RAISE EXCEPTION 'KLK.AVAILABILITY_SEQ_STEP: % from % to %', OLD.piece_ref,
      OLD.availability_event_seq, NEW.availability_event_seq;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER reservation_candidate_guard BEFORE UPDATE ON app.reservation_candidate
  FOR EACH ROW EXECUTE FUNCTION app.candidate_guard();
ALTER TABLE app.reservation_candidate ENABLE ALWAYS TRIGGER reservation_candidate_guard;

-- All-or-nothing, checked at commit: every reservation holds exactly the
-- pieces it asked for, each bound to it, each a member of its set, and a
-- village piece is never chosen while a hub-held member was free (§05).
CREATE FUNCTION app.reservation_complete() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r app.reservation%ROWTYPE; n int; bad text; free_hub text;
BEGIN
  SELECT * INTO r FROM app.reservation WHERE reservation_id = NEW.reservation_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT count(*) INTO n FROM app.reservation_piece WHERE reservation_id = r.reservation_id;
  IF n <> r.requested_piece_count THEN
    RAISE EXCEPTION 'KLK.RESERVATION_PIECE_COUNT: % holds % of % pieces',
      r.reservation_ref, n, r.requested_piece_count;
  END IF;
  SELECT c.piece_ref INTO bad FROM app.reservation_piece rp
    JOIN app.reservation_candidate c ON c.piece_id = rp.piece_id
   WHERE rp.reservation_id = r.reservation_id
     AND c.bound_reservation_id IS DISTINCT FROM r.reservation_id
   ORDER BY c.piece_id LIMIT 1;
  IF bad IS NOT NULL AND r.state IN ('held', 'payment_pending', 'confirmed') THEN
    RAISE EXCEPTION 'KLK.RESERVATION_PIECE_UNBOUND: % in % is not bound to it',
      bad, r.reservation_ref;
  END IF;
  -- Revision 1.1, F-09: a corporate commitment names specific pieces, never
  -- village-held ones.
  IF r.origin = 'corporate_commitment' THEN
    SELECT c.piece_ref INTO bad FROM app.reservation_piece rp
      JOIN app.reservation_candidate c ON c.piece_id = rp.piece_id
     WHERE rp.reservation_id = r.reservation_id AND c.stock_posture = 'village_held'
     ORDER BY c.piece_id LIMIT 1;
    IF bad IS NOT NULL THEN
      RAISE EXCEPTION 'KLK.CORPORATE_VILLAGE_HELD: % is village-held; % commits it',
        bad, r.reservation_ref;
    END IF;
  END IF;
  IF r.sibling_set_id IS NOT NULL THEN
    SELECT c.piece_ref INTO bad FROM app.reservation_piece rp
      JOIN app.reservation_candidate c ON c.piece_id = rp.piece_id
     WHERE rp.reservation_id = r.reservation_id
       AND c.sibling_set_id IS DISTINCT FROM r.sibling_set_id
     ORDER BY c.piece_id LIMIT 1;
    IF bad IS NOT NULL THEN
      RAISE EXCEPTION 'KLK.NOT_A_SET_MEMBER: % is not in the set % reserved from',
        bad, r.reservation_ref;
    END IF;
    IF r.origin = 'cart_hold' THEN
      SELECT c.piece_ref INTO bad FROM app.reservation_piece rp
        JOIN app.reservation_candidate c ON c.piece_id = rp.piece_id
       WHERE rp.reservation_id = r.reservation_id AND c.stock_posture <> 'hub_held'
       ORDER BY c.piece_id LIMIT 1;
      SELECT c.piece_ref INTO free_hub FROM app.reservation_candidate c
       WHERE c.sibling_set_id = r.sibling_set_id AND c.stock_posture = 'hub_held'
         AND c.piece_state = 'listed' AND NOT c.is_lapsed
         AND c.bound_reservation_id IS NULL
       ORDER BY c.piece_id LIMIT 1;
      IF bad IS NOT NULL AND free_hub IS NOT NULL THEN
        RAISE EXCEPTION 'KLK.HUB_FIRST_VIOLATION: % chosen while hub-held % was free',
          bad, free_hub;
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER reservation_complete_on_reservation
  AFTER INSERT ON app.reservation DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION app.reservation_complete();
CREATE CONSTRAINT TRIGGER reservation_complete_on_piece
  AFTER INSERT ON app.reservation_piece DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION app.reservation_complete();
ALTER TABLE app.reservation ENABLE ALWAYS TRIGGER reservation_complete_on_reservation;
ALTER TABLE app.reservation_piece ENABLE ALWAYS TRIGGER reservation_complete_on_piece;

-- A piece may leave a reservation only once that reservation has ended,
-- or once it was confirmed (a sold piece relisted after a return).
CREATE FUNCTION app.candidate_unbind_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s text; ref text; now_bound uuid;
BEGIN
  SELECT bound_reservation_id INTO now_bound FROM app.reservation_candidate
   WHERE piece_id = OLD.piece_id;
  IF now_bound IS NOT DISTINCT FROM OLD.bound_reservation_id THEN RETURN NULL; END IF;
  SELECT state, reservation_ref INTO s, ref FROM app.reservation
   WHERE reservation_id = OLD.bound_reservation_id;
  IF s IN ('held', 'payment_pending') THEN
    RAISE EXCEPTION 'KLK.UNBOUND_WHILE_LIVE: % left % while it is still %',
      OLD.piece_ref, ref, s;
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER reservation_candidate_unbind_check
  AFTER UPDATE OF bound_reservation_id ON app.reservation_candidate
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD.bound_reservation_id IS NOT NULL
        AND NEW.bound_reservation_id IS DISTINCT FROM OLD.bound_reservation_id)
  EXECUTE FUNCTION app.candidate_unbind_check();
ALTER TABLE app.reservation_candidate ENABLE ALWAYS TRIGGER reservation_candidate_unbind_check;

-- 10 · late_capture: F-16, never improvised ---------------------------
CREATE TABLE app.late_capture (
  late_capture_id        uuid        NOT NULL,
  reservation_id         uuid        NOT NULL,  -- the released original
  reservation_state      text        COLLATE "C" NOT NULL,
  payment_intent_id      uuid        NOT NULL,  -- cross-service ref → SVC-10, no FK
  capture_event_id       uuid        NOT NULL,  -- the late PaymentCaptured
  outcome                text        COLLATE "C" NOT NULL,
  rebound_reservation_id uuid        NULL,
  unavailable_piece_id   uuid        NULL,      -- the first piece found taken
  resolved_at            timestamptz NOT NULL,
  resolved_by            text        COLLATE "C" NOT NULL,
  CONSTRAINT late_capture_pk PRIMARY KEY (late_capture_id),
  CONSTRAINT late_capture_once_per_reservation_uq UNIQUE (reservation_id),
  CONSTRAINT late_capture_original_released CHECK (reservation_state = 'released'),
  CONSTRAINT late_capture_original_fk FOREIGN KEY (reservation_id, reservation_state)
    REFERENCES app.reservation (reservation_id, state),
  CONSTRAINT late_capture_outcome CHECK (outcome IN ('rebound', 'refund_required')),
  CONSTRAINT late_capture_rebound_names_reservation
    CHECK (outcome <> 'rebound' OR rebound_reservation_id IS NOT NULL),
  CONSTRAINT late_capture_reservation_only_if_rebound
    CHECK (outcome = 'rebound' OR rebound_reservation_id IS NULL),
  CONSTRAINT late_capture_refund_names_taken_piece
    CHECK (outcome <> 'refund_required' OR unavailable_piece_id IS NOT NULL),
  CONSTRAINT late_capture_taken_piece_only_if_refund
    CHECK (outcome = 'refund_required' OR unavailable_piece_id IS NULL),
  -- The rebind it names must be a rebind of THIS reservation.
  CONSTRAINT late_capture_rebind_fk
    FOREIGN KEY (rebound_reservation_id, reservation_id)
    REFERENCES app.reservation (reservation_id, rebind_of_reservation_id),
  CONSTRAINT late_capture_taken_piece_fk FOREIGN KEY (unavailable_piece_id)
    REFERENCES app.reservation_candidate (piece_id)
);

-- 11 · availability_confirmation: who did it, and who it counts for ----
CREATE TABLE app.availability_confirmation (
  availability_confirmation_id uuid     NOT NULL,
  piece_id               uuid        NOT NULL,
  artisan_id             uuid        NOT NULL,  -- attributed maker → SVC-02, no FK
  actor                  text        COLLATE "C" NOT NULL,  -- who performed it
  on_behalf_of           text        COLLATE "C" NULL,  -- the maker, if delegated
  is_delegated           boolean     NOT NULL,
  observation_confidence text        COLLATE "C" NOT NULL,
  source_event_id        uuid        NOT NULL,  -- the PieceReadyReported consumed
  occurred_at            timestamptz NOT NULL,
  recorded_at            timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT availability_confirmation_pk PRIMARY KEY (availability_confirmation_id),
  CONSTRAINT availability_confirmation_source_uq UNIQUE (source_event_id),
  CONSTRAINT availability_confirmation_candidate_fk FOREIGN KEY (piece_id)
    REFERENCES app.reservation_candidate (piece_id),
  CONSTRAINT availability_confirmation_actor_is_person
    CHECK (actor ~ '^user_[0-9A-HJKMNP-TV-Z]{26}$'),
  CONSTRAINT availability_confirmation_subject_is_artisan
    CHECK (on_behalf_of ~ '^artisan_[0-9A-HJKMNP-TV-Z]{26}$'),
  CONSTRAINT availability_confirmation_delegation_names_maker
    CHECK (NOT is_delegated OR on_behalf_of IS NOT NULL),
  CONSTRAINT availability_confirmation_direct_names_nobody
    CHECK (is_delegated OR on_behalf_of IS NULL),
  CONSTRAINT availability_confirmation_confidence
    CHECK (observation_confidence IN ('reported', 'confirmed'))
);

-- 12 · outbox (DM-00 §15, verbatim, with this service's four CHECKs) ---
CREATE TABLE app.outbox (
  outbox_id      bigint      GENERATED ALWAYS AS IDENTITY,
  event_id       uuid        NOT NULL,
  aggregate_type text        NOT NULL,
  aggregate_id   text        NOT NULL,
  event_type     text        NOT NULL,
  event_version  integer     NOT NULL DEFAULT 1,
  topic          text        NOT NULL,
  envelope       jsonb       NOT NULL,
  status         text        NOT NULL DEFAULT 'unsent',
  attempt_count  integer     NOT NULL DEFAULT 0,
  last_error     text        NULL,
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at        timestamptz NULL,
  CONSTRAINT outbox_pk PRIMARY KEY (outbox_id),
  CONSTRAINT outbox_event_uq UNIQUE (event_id),
  CONSTRAINT outbox_status CHECK (status IN ('unsent','sent','parked')),
  CONSTRAINT outbox_sent_at CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  -- Its own topic, and the audit topic for AuditRecorded alone (DM-00 2.2
  -- §15): revision 1.0's closed rule refused the one event every service
  -- must write (blueprint §09, DM-17 §03).
  CONSTRAINT outbox_topic CHECK (
    topic = 'kalakar.demand.availability.v1'
    OR (topic = 'kalakar.platform.audit.v1'
        AND event_type = 'AuditRecorded' AND aggregate_type = 'audit_record'
        AND aggregate_id ~ '^audit_[0-7][0-9A-HJKMNP-TV-Z]{25}$')),
  -- The five events, on this service's topic; the audit topic is outbox_topic's
  -- question, so this declines it.
  CONSTRAINT outbox_event_type CHECK (
    topic <> 'kalakar.demand.availability.v1' OR event_type IN ('PiecesReserved',
    'ReservationConfirmed', 'ReservationExpired', 'ReservationReleased',
    'ConfidenceChanged')),
  -- Reservation events partition by the reservation; confidence by its subject.
  -- Revision 1.1: by a whole display ID that decodes to a UUID, not a prefix;
  -- each CHECK judges only its own events.
  CONSTRAINT outbox_reservation_events_keyed_by_reservation
    CHECK (event_type NOT IN ('PiecesReserved', 'ReservationConfirmed',
                              'ReservationExpired', 'ReservationReleased')
           OR (aggregate_type = 'reservation'
               AND aggregate_id ~ '^resv_[0-7][0-9A-HJKMNP-TV-Z]{25}$')),
  CONSTRAINT outbox_confidence_keyed_by_subject
    CHECK (event_type <> 'ConfidenceChanged'
           OR (aggregate_type = 'piece'
               AND aggregate_id ~ '^piece_[0-7][0-9A-HJKMNP-TV-Z]{25}$')
           OR (aggregate_type = 'sibling_set'
               AND aggregate_id ~ '^sibset_[0-7][0-9A-HJKMNP-TV-Z]{25}$'))
);
CREATE INDEX outbox_sweep ON app.outbox (aggregate_id, outbox_id) WHERE status = 'unsent';

-- 13 · processed_event (DM-00 §15 as corrected in revision 1.6) --------
-- Partitioned by the event's own UUIDv7 time, so (consumer_group, event_id)
-- contains the partition key and a redelivery lands in the same partition.
CREATE FUNCTION app.uuidv7_floor(ts timestamptz) RETURNS uuid
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4)
          || '-0000-0000-000000000000')::uuid
    FROM (SELECT lpad(to_hex((extract(epoch FROM ts) * 1000)::bigint), 12, '0')
            AS h) x
$$;

CREATE TABLE app.processed_event (
  consumer_group text        COLLATE "C" NOT NULL,
  event_id       uuid        NOT NULL,
  topic          text        COLLATE "C" NOT NULL,
  processed_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT processed_event_pk PRIMARY KEY (consumer_group, event_id),
  CONSTRAINT processed_event_uuidv7 CHECK (substr(event_id::text, 15, 1) = '7')
) PARTITION BY RANGE (event_id);
CREATE TRIGGER processed_event_ao BEFORE UPDATE OR DELETE ON app.processed_event
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.processed_event ENABLE ALWAYS TRIGGER processed_event_ao;

-- Revision 1.1: October 2026 to December 2027. Revision 1.0 created three
-- months, so from 1 January 2027 every consumer insert would have failed with
-- "no partition found". A scheduled migration adds each month ahead, and each
-- partition carries its own guard: a statement trigger on the parent does not
-- fire for a statement addressed to a partition.
DO $$ DECLARE m date; n text; BEGIN
  FOR m IN SELECT generate_series(date '2026-10-01', date '2027-12-01', interval '1 month')
  LOOP
    n := format('processed_event_%s', to_char(m, 'YYYY_MM'));
    EXECUTE format('CREATE TABLE app.%I PARTITION OF app.processed_event
                    FOR VALUES FROM (%L) TO (%L)', n,
      app.uuidv7_floor((m::text || ' 00:00:00+05:30')::timestamptz),
      app.uuidv7_floor(((m + interval '1 month')::date::text || ' 00:00:00+05:30')::timestamptz));
    EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_availability_app', n);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I '
      'FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()', n || '_ao', n);
    EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', n, n || '_ao');
  END LOOP; END $$;

-- 14 · Indexes, each named for the question it answers ----------------
CREATE INDEX reservation_candidate_by_sibling_set ON app.reservation_candidate
  (sibling_set_id, piece_id) WHERE sibling_set_id IS NOT NULL;
CREATE INDEX reservation_candidate_village_staleness ON app.reservation_candidate
  (last_confirmed_at) WHERE stock_posture = 'village_held' AND NOT is_lapsed;
CREATE INDEX reservation_candidate_by_artisan ON app.reservation_candidate (artisan_id);
CREATE INDEX reservation_hold_expiry ON app.reservation (hold_expires_at)
  WHERE state = 'held';
CREATE INDEX reservation_abandonment ON app.reservation (payment_initiated_at)
  WHERE state = 'payment_pending';
CREATE INDEX reservation_by_holder_cart ON app.reservation (holder_cart_id)
  WHERE state IN ('held', 'payment_pending');
CREATE INDEX reservation_by_corporate_order ON app.reservation (holder_corporate_order_id)
  WHERE holder_corporate_order_id IS NOT NULL;
CREATE INDEX reservation_by_payment_intent ON app.reservation (payment_intent_id)
  WHERE payment_intent_id IS NOT NULL;
CREATE INDEX reservation_piece_by_piece ON app.reservation_piece (piece_id);
CREATE INDEX availability_confirmation_by_artisan
  ON app.availability_confirmation (artisan_id, occurred_at);

-- 15 · DM-00 §11's naming block, for the one partitioned family --------
DO $$ DECLARE p record; nm text; BEGIN
  FOR p IN
    SELECT ci.relname AS child_index, cp.relname AS parent_index,
           ct.relname AS child_table
      FROM pg_inherits ix
      JOIN pg_class ci ON ci.oid = ix.inhrelid
      JOIN pg_class cp ON cp.oid = ix.inhparent
      JOIN pg_index i  ON i.indexrelid = ci.oid
      JOIN pg_class ct ON ct.oid = i.indrelid
     WHERE cp.relnamespace = 'app'::regnamespace
       AND cp.relname LIKE 'processed_event' || '%'
       AND ci.relname ~ '(_idx|_pkey|_key)$'
  LOOP
    nm := p.child_table || '_' || regexp_replace(p.parent_index, '^processed_event_', '');
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', p.child_index, nm);
  END LOOP;
END $$;

-- 16 · Grants (DM-00 §11's matrix by class) -------------------------
GRANT SELECT ON app.rule_version, app.reservation_transition,
  app.reservation_close_reason TO kalakar_availability_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.reservation_candidate,
  app.sibling_set_aggregate, app.artisan_reliability, app.availability_confirmation,
  app.reservation, app.reservation_piece, app.late_capture, app.outbox
  TO kalakar_availability_app;
GRANT SELECT, INSERT ON app.processed_event TO kalakar_availability_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.processed_event
  FROM PUBLIC, kalakar_availability_app, kalakar_availability_migrator;

RESET ROLE;
