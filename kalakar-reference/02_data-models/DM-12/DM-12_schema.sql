-- =====================================================================
-- DM-12 · Order · SVC-09 · kalakar_order
-- PostgreSQL 16 · pg-money · STRONG — REFUSE
-- Instantiates DM-00 revision 2.4 (revision 1.1 of this file; 1.0 instantiated
-- 1.7). Revision 1.1: processed_event has partitions to December 2027 (1.0's
-- ran out on 1 January 2027); the outbox carries this service's own
-- AuditRecorded and OrderClosed, keyed by IDs that decode; a commission line,
-- personalisation options, and the promise's computation and confidence
-- (DM-18 §09, §11, §15). Revision 1.2: the commission is referenced by its
-- UUIDv7, not its comm_ display ID (DM-00 §09). Run connected to kalakar_order, created
-- per DM-00 §10:
--   CREATE DATABASE kalakar_order
--     ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0;
-- =====================================================================

-- 1 · Bootstrap -------------------------------------------------------
CREATE ROLE kalakar_order_owner    NOLOGIN NOINHERIT;
CREATE ROLE kalakar_order_migrator LOGIN NOINHERIT IN ROLE kalakar_order_owner;
CREATE ROLE kalakar_order_app      LOGIN NOINHERIT;

CREATE SCHEMA app AUTHORIZATION kalakar_order_owner;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO kalakar_order_app, kalakar_order_migrator;
ALTER DEFAULT PRIVILEGES FOR ROLE kalakar_order_owner IN SCHEMA app
  REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE kalakar_order_owner IN SCHEMA app
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

SET ROLE kalakar_order_owner;

-- 2 · The order machine, as data --------------------------------------
CREATE TABLE app.order_transition (
  from_state text COLLATE "C" NOT NULL,
  to_state   text COLLATE "C" NOT NULL,
  CONSTRAINT order_transition_pk PRIMARY KEY (from_state, to_state)
);
INSERT INTO app.order_transition (from_state, to_state) VALUES
  ('placed', 'paid'), ('placed', 'cancelled'),
  ('paid', 'fulfilling'), ('paid', 'cancelled'),
  ('fulfilling', 'delivered'), ('fulfilling', 'cancelled'),
  ('delivered', 'closed')
ON CONFLICT DO NOTHING;

-- 3 · address: a vault token, and the two facts that are not personal --
CREATE TABLE app.address (
  address_id         uuid        NOT NULL,
  principal_id       uuid        NOT NULL,  -- cross-service → SVC-01, no FK
  address_token      text        COLLATE "C" NOT NULL,  -- vault: name, lines, phone
  pincode            text        COLLATE "C" NOT NULL,  -- a postal area, not a person
  state_code         text        COLLATE "C" NOT NULL,  -- GST state code (open item)
  country_code       text        COLLATE "C" NOT NULL,
  status             text        COLLATE "C" NOT NULL DEFAULT 'active',
  created_at         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT address_pk PRIMARY KEY (address_id),
  CONSTRAINT address_token_shape
    CHECK (address_token ~ '^tok_[0-9A-HJKMNP-TV-Z]{26}$'),
  CONSTRAINT address_pincode_shape CHECK (pincode ~ '^[1-9][0-9]{5}$'),
  CONSTRAINT address_state_code_shape
    CHECK (state_code ~ '^(0[1-9]|[12][0-9]|3[0-8])$'),
  -- D-28: export is deferred with schema readiness. One CHECK to drop.
  CONSTRAINT address_domestic_v1 CHECK (country_code = 'IN'),
  CONSTRAINT address_status CHECK (status IN ('active', 'retired'))
);

-- 4 · cart, cart_line, cart_merge ---------------------------------------
-- Signed-in carts only. A guest cart lives in Redis with a UUIDv7 of its
-- own (DM-11 §09) and reaches this database only by being merged.
CREATE TABLE app.cart (
  cart_id            uuid        NOT NULL,
  owner_principal_id uuid        NOT NULL,  -- cross-service → SVC-01, no FK
  status             text        COLLATE "C" NOT NULL DEFAULT 'active',
  created_at         timestamptz NOT NULL DEFAULT clock_timestamp(),
  closed_at          timestamptz NULL,
  CONSTRAINT cart_pk PRIMARY KEY (cart_id),
  CONSTRAINT cart_status CHECK (status IN ('active', 'checked_out', 'abandoned')),
  CONSTRAINT cart_closed_has_time CHECK (status = 'active' OR closed_at IS NOT NULL),
  CONSTRAINT cart_active_has_no_time CHECK (status <> 'active' OR closed_at IS NULL)
);
CREATE UNIQUE INDEX cart_one_active_per_principal ON app.cart (owner_principal_id)
  WHERE status = 'active';

CREATE TABLE app.cart_line (
  cart_line_id       uuid        NOT NULL,
  cart_id            uuid        NOT NULL,
  line_kind          text        COLLATE "C" NOT NULL,
  listing_id         uuid        NOT NULL,  -- cross-service → SVC-05, no FK
  piece_id           uuid        NULL,      -- cross-service → SVC-03, no FK
  sibling_set_id     uuid        NULL,      -- cross-service → SVC-03, no FK
  requested_quantity integer     NOT NULL,
  added_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT cart_line_pk PRIMARY KEY (cart_line_id),
  CONSTRAINT cart_line_cart_fk FOREIGN KEY (cart_id) REFERENCES app.cart (cart_id),
  CONSTRAINT cart_line_kind CHECK (line_kind IN ('piece', 'sibling_set')),
  CONSTRAINT cart_line_piece_shape CHECK (line_kind <> 'piece'
    OR (piece_id IS NOT NULL AND sibling_set_id IS NULL)),
  CONSTRAINT cart_line_set_shape CHECK (line_kind <> 'sibling_set'
    OR (sibling_set_id IS NOT NULL AND piece_id IS NULL)),
  CONSTRAINT cart_line_quantity_positive CHECK (requested_quantity >= 1),
  -- D-05: a one-of-one has no quantity to choose.
  CONSTRAINT cart_line_one_of_one_is_one
    CHECK (line_kind <> 'piece' OR requested_quantity = 1),
  -- D-20: the same unique piece, or the same set, is one line per cart.
  CONSTRAINT cart_line_piece_once_uq UNIQUE (cart_id, piece_id),
  CONSTRAINT cart_line_set_once_uq UNIQUE (cart_id, sibling_set_id)
);

-- A guest cart is merged once. A retried login must not sum quantities twice.
CREATE TABLE app.cart_merge (
  guest_cart_id      uuid        NOT NULL,  -- the Redis cart's UUIDv7
  into_cart_id       uuid        NOT NULL,
  merged_at          timestamptz NOT NULL,
  had_capped_line    boolean     NOT NULL,  -- D-20's "with notice"
  CONSTRAINT cart_merge_pk PRIMARY KEY (guest_cart_id),
  CONSTRAINT cart_merge_into_fk
    FOREIGN KEY (into_cart_id) REFERENCES app.cart (cart_id),
  CONSTRAINT cart_merge_not_self CHECK (guest_cart_id <> into_cart_id)
);

-- 5 · customer_order -----------------------------------------------------
-- ORDER is reserved in SQL. The table takes a qualifier; its key keeps the
-- name every other service already uses for it (DM-00 §04, revision 1.7).
CREATE TABLE app.customer_order (
  order_id               uuid        NOT NULL,
  order_ref              text        COLLATE "C" NOT NULL,
  state                  text        COLLATE "C" NOT NULL,
  cart_id                uuid        NOT NULL,
  buyer_principal_id     uuid        NOT NULL,  -- cross-service → SVC-01, no FK
  delivery_address_id    uuid        NOT NULL,
  currency_code          text        COLLATE "C" NOT NULL,
  items_total_minor      bigint      NOT NULL,
  discount_minor         bigint      NOT NULL,
  coupon_redemption_id   uuid        NULL,      -- cross-service → SVC-19, no FK
  payable_minor          bigint      NOT NULL,
  payment_intent_id      uuid        NULL,      -- cross-service → SVC-10, no FK
  capture_event_id       uuid        NULL,
  placed_at              timestamptz NOT NULL,
  paid_at                timestamptz NULL,
  delivered_at           timestamptz NULL,
  closed_at              timestamptz NULL,
  cancelled_at           timestamptz NULL,
  cancel_reason_code     text        COLLATE "C" NULL,
  is_synthetic           boolean     NOT NULL DEFAULT false,
  CONSTRAINT customer_order_pk PRIMARY KEY (order_id),
  CONSTRAINT customer_order_ref_uq UNIQUE (order_ref),
  CONSTRAINT customer_order_cart_once_uq UNIQUE (cart_id),
  CONSTRAINT customer_order_destination_pin_uq UNIQUE (order_id, delivery_address_id),
  CONSTRAINT customer_order_ref_format
    CHECK (order_ref ~ '^order_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  CONSTRAINT customer_order_state CHECK (state IN
    ('placed', 'paid', 'fulfilling', 'delivered', 'closed', 'cancelled')),
  CONSTRAINT customer_order_cart_fk
    FOREIGN KEY (cart_id) REFERENCES app.cart (cart_id),
  CONSTRAINT customer_order_address_fk FOREIGN KEY (delivery_address_id)
    REFERENCES app.address (address_id),
  CONSTRAINT customer_order_currency CHECK (currency_code = 'INR'),
  -- The payable is recomputed, never trusted (DM-04's pattern).
  CONSTRAINT customer_order_amounts_nonnegative
    CHECK (items_total_minor > 0 AND discount_minor >= 0),
  CONSTRAINT customer_order_discount_within_items
    CHECK (discount_minor <= items_total_minor),
  CONSTRAINT customer_order_payable_recomputed
    CHECK (payable_minor = items_total_minor - discount_minor),
  CONSTRAINT customer_order_discount_names_coupon
    CHECK (discount_minor = 0 OR coupon_redemption_id IS NOT NULL),
  CONSTRAINT customer_order_coupon_has_discount
    CHECK (coupon_redemption_id IS NULL OR discount_minor > 0),
  -- Money states carry the capture that made them money states.
  CONSTRAINT customer_order_paid_has_capture
    CHECK (state NOT IN ('paid', 'fulfilling', 'delivered', 'closed')
      OR (payment_intent_id IS NOT NULL AND capture_event_id IS NOT NULL
          AND paid_at IS NOT NULL)),
  CONSTRAINT customer_order_delivered_has_time
    CHECK (state NOT IN ('delivered', 'closed') OR delivered_at IS NOT NULL),
  -- F-14: an order closes only once its seven-day return window is over.
  CONSTRAINT customer_order_closed_after_window CHECK (state <> 'closed'
    OR closed_at >= delivered_at + interval '7 days'),
  CONSTRAINT customer_order_closed_has_time
    CHECK (state <> 'closed' OR closed_at IS NOT NULL),
  CONSTRAINT customer_order_cancel_is_explained CHECK (state <> 'cancelled'
    OR (cancelled_at IS NOT NULL AND cancel_reason_code IS NOT NULL)),
  CONSTRAINT customer_order_only_cancelled_has_reason
    CHECK (state = 'cancelled'
      OR (cancelled_at IS NULL AND cancel_reason_code IS NULL)),
  CONSTRAINT customer_order_cancel_reason CHECK (cancel_reason_code IN
    ('ORDER.PAYMENT_FAILED', 'ORDER.LATE_CAPTURE_REFUND', 'ORDER.CUSTOMER_CANCELLED',
     'ORDER.QC_FULL_REFUND', 'ORDER.NOT_RECONCILED_REFUND',
     'ORDER.COMMISSION_OVERRUN_REFUND'))
);

-- 6 · order_line -------------------------------------------------------
-- Revision 1.1. Total: false for anything that is not a non-empty object of
-- slug keys to slug strings, never NULL (DM-00 2.3 §19: an aggregate over
-- nothing is NULL, and a NULL CHECK passes).
CREATE FUNCTION app.options_are_fixed(o jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(CASE
    WHEN o IS NULL OR jsonb_typeof(o) <> 'object' OR o = '{}'::jsonb THEN false
    ELSE NOT EXISTS (SELECT 1 FROM jsonb_each(o) e
                      WHERE e.key !~ '^[a-z][a-z0-9_]{0,39}$'
                         OR jsonb_typeof(e.value) <> 'string'
                         OR (e.value #>> '{}') !~ '^[a-z0-9][a-z0-9_]{0,39}$')
  END, false)
$$;
CREATE TABLE app.order_line (
  order_line_id      uuid        NOT NULL,
  order_id           uuid        NOT NULL,
  line_no            integer     NOT NULL,
  line_kind          text        COLLATE "C" NOT NULL,
  listing_id         uuid        NULL,      -- cross-service → SVC-05, no FK
  piece_id           uuid        NULL,      -- cross-service → SVC-03, no FK
  sibling_set_id     uuid        NULL,      -- cross-service → SVC-03, no FK
  quantity           integer     NOT NULL,
  unit_price_minor   bigint      NOT NULL,
  line_total_minor   bigint      NOT NULL,
  personalisation_options jsonb  NULL,      -- D-23: fixed choices, never words
  CONSTRAINT order_line_pk PRIMARY KEY (order_line_id),
  CONSTRAINT order_line_no_uq UNIQUE (order_id, line_no),
  CONSTRAINT order_line_order_pin_uq UNIQUE (order_line_id, order_id),
  CONSTRAINT order_line_order_fk FOREIGN KEY (order_id)
    REFERENCES app.customer_order (order_id),
  CONSTRAINT order_line_no_positive CHECK (line_no >= 1),
  CONSTRAINT order_line_kind
    CHECK (line_kind IN ('piece', 'sibling_set', 'commission')),
  -- Revision 1.1, DM-18 §11: a full commission is bought before its piece
  -- exists, from a brief, so it has no listing; everything else has one.
  CONSTRAINT order_line_listed_unless_commission
    CHECK (line_kind = 'commission' OR listing_id IS NOT NULL),
  CONSTRAINT order_line_commission_shape CHECK (line_kind <> 'commission'
    OR (listing_id IS NULL AND piece_id IS NULL AND sibling_set_id IS NULL)),
  -- A buyer's commission is one unit (DM-18 §11, CM16).
  CONSTRAINT order_line_commission_is_one
    CHECK (line_kind <> 'commission' OR quantity = 1),
  -- Personalisation is fixed options on a listed design: a piece line only,
  -- and only keys and values from an inert alphabet, so no inscription (a
  -- buyer's words, and possibly a person) can be stored as an option.
  CONSTRAINT order_line_options_on_piece
    CHECK (personalisation_options IS NULL OR line_kind = 'piece'),
  CONSTRAINT order_line_options_are_fixed CHECK (personalisation_options IS NULL
    OR app.options_are_fixed(personalisation_options)),
  CONSTRAINT order_line_piece_shape CHECK (line_kind <> 'piece'
    OR (piece_id IS NOT NULL AND sibling_set_id IS NULL)),
  CONSTRAINT order_line_set_shape CHECK (line_kind <> 'sibling_set'
    OR (sibling_set_id IS NOT NULL AND piece_id IS NULL)),
  CONSTRAINT order_line_quantity_positive CHECK (quantity >= 1),
  CONSTRAINT order_line_one_of_one_is_one
    CHECK (line_kind <> 'piece' OR quantity = 1),
  -- DM-00 §05: a shop price is whole rupees.
  CONSTRAINT order_line_price_whole_rupees
    CHECK (unit_price_minor > 0 AND unit_price_minor % 100 = 0),
  CONSTRAINT order_line_total_recomputed
    CHECK (line_total_minor = unit_price_minor * quantity)
);

-- 7 · allocation: one row per named object --------------------------------
CREATE TABLE app.allocation (
  allocation_id          uuid        NOT NULL,
  order_line_id          uuid        NOT NULL,
  order_id               uuid        NOT NULL,  -- pinned from the line
  piece_id               uuid        NULL,      -- cross-service → SVC-03, no FK
  reservation_id         uuid        NULL,      -- cross-service → SVC-08, no FK
  state                  text        COLLATE "C" NOT NULL,
  confirmation_event_id  uuid        NULL,      -- the ReservationConfirmed
  confirmed_at           timestamptz NULL,
  replaces_allocation_id uuid        NULL,
  replaced_piece_id      uuid        NULL,      -- pinned from the row replaced
  replacement_kind       text        COLLATE "C" NULL,
  closed_at              timestamptz NULL,
  close_reason_code      text        COLLATE "C" NULL,
  commission_ref         uuid        NULL,  -- ENG-06's commission_id, no FK (v1.2)
  CONSTRAINT allocation_pk PRIMARY KEY (allocation_id),
  CONSTRAINT allocation_order_pin_uq UNIQUE (allocation_id, order_id),
  CONSTRAINT allocation_piece_pin_uq UNIQUE (allocation_id, piece_id),
  -- DM-11 §09: an allocation binds the pair, and the pair binds once.
  CONSTRAINT allocation_reservation_piece_uq UNIQUE (reservation_id, piece_id),
  CONSTRAINT allocation_replaced_once_uq UNIQUE (replaces_allocation_id),
  CONSTRAINT allocation_line_fk FOREIGN KEY (order_line_id, order_id)
    REFERENCES app.order_line (order_line_id, order_id),
  -- Revision 1.1, DM-18 §11: an object is reserved (DM-11's pair) or
  -- commissioned (ENG-06's comm_), never both and never neither. A
  -- commissioned object has no piece until the commission is accepted.
  CONSTRAINT allocation_reserved_or_commissioned
    CHECK (reservation_id IS NOT NULL OR commission_ref IS NOT NULL),
  CONSTRAINT allocation_commission_unreserved
    CHECK (commission_ref IS NULL OR reservation_id IS NULL),
  -- Revision 1.2 (DM-00 §09, DM-13 1.1): the UUIDv7, whose display form is
  -- comm_. Revision 1.1 stored the display form, as text.
  CONSTRAINT allocation_commission_is_v7 CHECK (commission_ref IS NULL
    OR substr(commission_ref::text, 15, 1) = '7'),
  CONSTRAINT allocation_piece_bound CHECK (piece_id IS NOT NULL
    OR (commission_ref IS NOT NULL
        AND state IN ('awaiting_confirmation', 'released'))),
  CONSTRAINT allocation_state CHECK (state IN
    ('awaiting_confirmation', 'confirmed', 'superseded', 'released', 'returned')),
  CONSTRAINT allocation_confirmed_has_evidence
    CHECK (state NOT IN ('confirmed', 'returned')
      OR (confirmation_event_id IS NOT NULL AND confirmed_at IS NOT NULL)),
  CONSTRAINT allocation_awaiting_has_no_evidence
    CHECK (state <> 'awaiting_confirmation'
    OR (confirmation_event_id IS NULL AND confirmed_at IS NULL)),
  CONSTRAINT allocation_closed_is_explained
    CHECK (state NOT IN ('superseded', 'released', 'returned')
      OR (closed_at IS NOT NULL AND close_reason_code IS NOT NULL)),
  CONSTRAINT allocation_live_is_unexplained
    CHECK (state IN ('superseded', 'released', 'returned')
      OR (closed_at IS NULL AND close_reason_code IS NULL)),
  CONSTRAINT allocation_close_reason_format
    CHECK (close_reason_code ~ '^ALLOC\.[A-Z_]+$'),
  -- F-03 and F-16: the replacement names the row and the piece it replaced,
  -- and the piece is pinned so the two provenance cards are explainable.
  CONSTRAINT allocation_replacement_is_complete CHECK (replaces_allocation_id IS NULL
    OR (replaced_piece_id IS NOT NULL AND replacement_kind IS NOT NULL)),
  CONSTRAINT allocation_replacement_names_row
    CHECK (replacement_kind IS NULL OR replaces_allocation_id IS NOT NULL),
  CONSTRAINT allocation_replacement_kind
    CHECK (replacement_kind IN ('rebind', 'substitution')),
  CONSTRAINT allocation_rebind_keeps_piece
    CHECK (replacement_kind <> 'rebind' OR piece_id = replaced_piece_id),
  CONSTRAINT allocation_substitution_changes_piece
    CHECK (replacement_kind <> 'substitution' OR piece_id <> replaced_piece_id),
  CONSTRAINT allocation_replaces_fk
    FOREIGN KEY (replaces_allocation_id, replaced_piece_id)
    REFERENCES app.allocation (allocation_id, piece_id)
);
-- One-of-one, on this side: a piece is live in at most one order at a time.
CREATE UNIQUE INDEX allocation_piece_live_once ON app.allocation (piece_id)
  WHERE state IN ('awaiting_confirmation', 'confirmed');

-- 8 · order_promise: stored as computed and displayed (F-12) ----------------
CREATE TABLE app.order_promise (
  order_promise_id        uuid        NOT NULL,
  order_id                uuid        NOT NULL,
  revision_no             integer     NOT NULL,
  supersedes_promise_id   uuid        NULL,
  supersedes_revision_no  integer     NULL,
  revision_reason_code    text        COLLATE "C" NULL,
  dispatch_by_date        date        NOT NULL,  -- IST calendar days
  delivery_earliest_date  date        NOT NULL,
  delivery_latest_date    date        NOT NULL,
  slowest_piece_id        uuid        NULL,      -- cross-service → SVC-03, no FK
  displayed_text          text        NOT NULL,  -- exactly what the buyer read
  engine_rule_ref         text        COLLATE "C" NOT NULL,  -- ENG-04's version
  serviceability_sync_id  uuid        NOT NULL,  -- cross-service → SVC-11, no FK
  computed_at             timestamptz NOT NULL,
  accepted_by_customer_at timestamptz NULL,
  promise_computation_id  uuid        NOT NULL,  -- cross-service → ENG-04, no FK
  promise_confidence_bp   integer     NULL,      -- DM-00 §05; null = not assessed
  CONSTRAINT order_promise_pk PRIMARY KEY (order_promise_id),
  CONSTRAINT order_promise_revision_uq UNIQUE (order_id, revision_no),
  CONSTRAINT order_promise_chain_pin_uq
    UNIQUE (order_promise_id, order_id, revision_no),
  CONSTRAINT order_promise_order_fk FOREIGN KEY (order_id)
    REFERENCES app.customer_order (order_id),
  CONSTRAINT order_promise_dates_ordered
    CHECK (dispatch_by_date <= delivery_earliest_date
    AND delivery_earliest_date <= delivery_latest_date),
  CONSTRAINT order_promise_text_present CHECK (length(btrim(displayed_text)) > 0),
  -- The first promise stands alone; every later one names its predecessor,
  -- which must be the previous revision of the same order, and says why.
  CONSTRAINT order_promise_first_stands_alone CHECK (revision_no <> 1
    OR (supersedes_promise_id IS NULL AND revision_reason_code IS NULL)),
  CONSTRAINT order_promise_revision_is_explained CHECK (revision_no = 1
    OR (supersedes_promise_id IS NOT NULL AND revision_reason_code IS NOT NULL)),
  CONSTRAINT order_promise_revision_positive CHECK (revision_no >= 1),
  CONSTRAINT order_promise_previous_revision
    CHECK (supersedes_revision_no = revision_no - 1),
  CONSTRAINT order_promise_supersedes_fk
    FOREIGN KEY (supersedes_promise_id, order_id, supersedes_revision_no)
    REFERENCES app.order_promise (order_promise_id, order_id, revision_no),
  CONSTRAINT order_promise_reason_format
    CHECK (revision_reason_code ~ '^PROMISE\.[A-Z_]+$'),
  -- Revision 1.1, DM-18 §09: each promise is one recorded computation, read
  -- under ENG-04's rule set in the form it generates; its confidence is the
  -- fourth, in basis points.
  CONSTRAINT order_promise_computation_once_uq UNIQUE (promise_computation_id),
  CONSTRAINT order_promise_rule_ref_form
    CHECK (engine_rule_ref ~ '^promise\.policy@[1-9][0-9]*$'),
  CONSTRAINT order_promise_confidence_range
    CHECK (promise_confidence_bp BETWEEN 0 AND 10000)
);

-- 9 · shipment and shipment_allocation ------------------------------------
CREATE TABLE app.shipment (
  shipment_id              uuid        NOT NULL,
  shipment_ref             text        COLLATE "C" NOT NULL,
  order_id                 uuid        NOT NULL,
  address_id               uuid        NOT NULL,
  state                    text        COLLATE "C" NOT NULL,
  reship_of_shipment_id    uuid        NULL,
  reship_of_state          text        COLLATE "C" NULL,
  courier_awb              text        COLLATE "C" NULL,  -- display copy of SVC-11's
  dispatched_at            timestamptz NULL,
  delivered_at             timestamptz NULL,
  delivery_evidence_event_id uuid      NULL,  -- the consignment status event
  closed_reason_code       text        COLLATE "C" NULL,
  created_at               timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT shipment_pk PRIMARY KEY (shipment_id),
  CONSTRAINT shipment_ref_uq UNIQUE (shipment_ref),
  CONSTRAINT shipment_state_pin_uq UNIQUE (shipment_id, order_id, state),
  CONSTRAINT shipment_delivery_pin_uq UNIQUE (shipment_id, delivered_at),
  CONSTRAINT shipment_ref_format
    CHECK (shipment_ref ~ '^shipment_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  CONSTRAINT shipment_order_fk FOREIGN KEY (order_id)
    REFERENCES app.customer_order (order_id),
  -- D-28, v1: every shipment goes to the order's one address. Multi-address
  -- shipping is this one constraint, dropped; nothing else changes.
  CONSTRAINT shipment_v1_single_destination_fk FOREIGN KEY (order_id, address_id)
    REFERENCES app.customer_order (order_id, delivery_address_id),
  CONSTRAINT shipment_state CHECK (state IN ('preparing', 'dispatched', 'in_transit',
    'delivered', 'returned_to_origin', 'lost', 'cancelled')),
  CONSTRAINT shipment_dispatched_has_time CHECK (state IN ('preparing', 'cancelled')
    OR dispatched_at IS NOT NULL),
  -- OrderDelivered starts revenue and the payout clock. It cites evidence.
  CONSTRAINT shipment_delivered_has_evidence CHECK (state <> 'delivered'
    OR (delivered_at IS NOT NULL AND delivery_evidence_event_id IS NOT NULL)),
  CONSTRAINT shipment_delivery_only_when_delivered
    CHECK (state = 'delivered' OR delivered_at IS NULL),
  CONSTRAINT shipment_delivered_after_dispatch
    CHECK (delivered_at IS NULL OR delivered_at >= dispatched_at),
  CONSTRAINT shipment_terminal_is_explained
    CHECK (state NOT IN ('returned_to_origin', 'lost', 'cancelled')
      OR closed_reason_code IS NOT NULL),
  CONSTRAINT shipment_reason_only_when_terminal
    CHECK (state IN ('returned_to_origin', 'lost', 'cancelled')
      OR closed_reason_code IS NULL),
  CONSTRAINT shipment_reason_format CHECK (closed_reason_code ~ '^SHIP\.[A-Z_]+$'),
  -- A re-ship replaces a shipment that failed, never one still moving.
  CONSTRAINT shipment_reship_of_failed
    CHECK (reship_of_state IN ('returned_to_origin', 'lost')),
  CONSTRAINT shipment_reship_has_state
    CHECK (reship_of_shipment_id IS NULL OR reship_of_state IS NOT NULL),
  CONSTRAINT shipment_reship_fk
    FOREIGN KEY (reship_of_shipment_id, order_id, reship_of_state)
    REFERENCES app.shipment (shipment_id, order_id, state)
);

CREATE TABLE app.shipment_allocation (
  shipment_id    uuid        NOT NULL,
  allocation_id  uuid        NOT NULL,
  order_id       uuid        NOT NULL,
  shipment_state text        COLLATE "C" NOT NULL,
  CONSTRAINT shipment_allocation_pk PRIMARY KEY (shipment_id, allocation_id),
  CONSTRAINT shipment_allocation_shipment_fk
    FOREIGN KEY (shipment_id, order_id, shipment_state)
    REFERENCES app.shipment (shipment_id, order_id, state) ON UPDATE CASCADE,
  CONSTRAINT shipment_allocation_allocation_fk FOREIGN KEY (allocation_id, order_id)
    REFERENCES app.allocation (allocation_id, order_id)
);
-- An object is in at most one shipment that can still reach the buyer.
CREATE UNIQUE INDEX shipment_allocation_live_once ON app.shipment_allocation
  (allocation_id)
  WHERE shipment_state NOT IN ('returned_to_origin', 'lost', 'cancelled');

-- 10 · timeline_entry: what the customer is told, and how sure we are ------
CREATE TABLE app.timeline_entry (
  timeline_entry_id          uuid        NOT NULL,
  order_id                   uuid        NOT NULL,
  shipment_id                uuid        NULL,
  entry_kind                 text        COLLATE "C" NOT NULL,
  source                     text        COLLATE "C" NOT NULL,
  timeline_source_confidence text        COLLATE "C" NOT NULL,
  location_granularity       text        COLLATE "C" NOT NULL,
  location_label             text        NULL,
  occurred_at                timestamptz NOT NULL,
  expected_on                date        NULL,
  source_event_id            uuid        NOT NULL,  -- derived idempotency key
  supersedes_entry_id        uuid        NULL,
  recorded_at                timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT timeline_entry_pk PRIMARY KEY (timeline_entry_id),
  CONSTRAINT timeline_entry_source_once_uq UNIQUE (source_event_id, entry_kind),
  CONSTRAINT timeline_entry_order_fk FOREIGN KEY (order_id)
    REFERENCES app.customer_order (order_id),
  CONSTRAINT timeline_entry_shipment_fk FOREIGN KEY (shipment_id)
    REFERENCES app.shipment (shipment_id),
  CONSTRAINT timeline_entry_supersedes_fk FOREIGN KEY (supersedes_entry_id)
    REFERENCES app.timeline_entry (timeline_entry_id),
  CONSTRAINT timeline_entry_kind CHECK (entry_kind IN ('order_placed',
    'payment_confirmed', 'artisan_confirmed', 'left_cluster', 'arrived_at_hub',
    'quality_checked', 'packed', 'handed_to_courier', 'in_transit',
    'out_for_delivery', 'delivery_attempted', 'delivered', 'expected_arrival',
    'expected_delivery', 'substitution_offered', 'date_revised', 'return_requested',
    'return_received', 'refunded', 'cancelled')),
  CONSTRAINT timeline_entry_source CHECK (source IN
    ('platform', 'hub', 'village_batch', 'courier_scan', 'ops_manual')),
  CONSTRAINT timeline_entry_confidence CHECK (timeline_source_confidence IN
    ('confirmed', 'reported', 'expected')),
  -- DM-00 §05: village-leg events are honestly weaker than courier scans.
  CONSTRAINT timeline_entry_village_leg_never_confirmed
    CHECK (source <> 'village_batch' OR timeline_source_confidence <> 'confirmed'),
  CONSTRAINT timeline_entry_village_leg_coarse CHECK (source <> 'village_batch'
    OR location_granularity IN ('none', 'cluster_departure')),
  CONSTRAINT timeline_entry_granularity CHECK (location_granularity IN
    ('none', 'city', 'facility', 'cluster_departure')),
  CONSTRAINT timeline_entry_label_needs_granularity
    CHECK (location_granularity <> 'none' OR location_label IS NULL),
  -- An expectation is a date, labelled as one; a fact is never "expected".
  CONSTRAINT timeline_entry_expected_has_date
    CHECK (timeline_source_confidence <> 'expected' OR expected_on IS NOT NULL),
  CONSTRAINT timeline_entry_date_only_when_expected
    CHECK (expected_on IS NULL OR timeline_source_confidence = 'expected'),
  CONSTRAINT timeline_entry_expectation_kinds
    CHECK ((timeline_source_confidence = 'expected')
    = (entry_kind IN ('expected_arrival', 'expected_delivery'))),
  CONSTRAINT timeline_entry_delivery_is_observed CHECK (entry_kind <> 'delivered'
    OR (source IN ('courier_scan', 'ops_manual')
        AND timeline_source_confidence = 'confirmed'))
);

-- 11 · return_request (F-14) -------------------------------------------
CREATE TABLE app.return_request (
  return_request_id     uuid        NOT NULL,
  order_id              uuid        NOT NULL,
  allocation_id         uuid        NOT NULL,
  shipment_id           uuid        NOT NULL,
  delivered_at          timestamptz NOT NULL,  -- pinned from the shipment
  requested_at          timestamptz NOT NULL,
  claim_reason_code     text        COLLATE "C" NOT NULL,
  state                 text        COLLATE "C" NOT NULL,
  decided_at            timestamptz NULL,
  decided_by            text        COLLATE "C" NULL,
  decision_reasoning    text        NULL,      -- logged as training data (F-14)
  received_at           timestamptz NULL,
  inspection_outcome    text        COLLATE "C" NULL,
  artisan_paid_in_full  boolean     NOT NULL DEFAULT false,
  credit_note_ref       text        COLLATE "C" NULL,  -- SVC-10's, cross-service
  refund_event_id       uuid        NULL,      -- the RefundCompleted
  CONSTRAINT return_request_pk PRIMARY KEY (return_request_id),
  CONSTRAINT return_request_once_per_object_uq UNIQUE (allocation_id),
  CONSTRAINT return_request_allocation_fk FOREIGN KEY (allocation_id, order_id)
    REFERENCES app.allocation (allocation_id, order_id),
  CONSTRAINT return_request_delivery_fk FOREIGN KEY (shipment_id, delivered_at)
    REFERENCES app.shipment (shipment_id, delivered_at),
  -- F-14: within seven days of delivery. A constant, because it is also the
  -- payout delay (delivery + 7); one cannot move without the other.
  CONSTRAINT return_request_within_window
    CHECK (requested_at < delivered_at + interval '7 days'),
  CONSTRAINT return_request_after_delivery CHECK (requested_at >= delivered_at),
  CONSTRAINT return_request_claim
    CHECK (claim_reason_code IN ('RET.DAMAGED_IN_TRANSIT',
    'RET.MISDESCRIBED', 'RET.NATURAL_VARIATION', 'RET.CHANGED_MIND')),
  CONSTRAINT return_request_state CHECK (state IN
    ('requested', 'approved', 'declined', 'received', 'refunded', 'closed')),
  -- Natural variation is the proof of handwork, not a defect: never approved.
  CONSTRAINT return_request_policy_excludes_variation
    CHECK (state IN ('requested', 'declined')
      OR claim_reason_code IN ('RET.DAMAGED_IN_TRANSIT', 'RET.MISDESCRIBED')),
  CONSTRAINT return_request_decision_is_reasoned CHECK (state = 'requested'
    OR (decided_at IS NOT NULL AND decided_by IS NOT NULL
        AND decision_reasoning IS NOT NULL
        AND length(btrim(decision_reasoning)) > 0)),
  CONSTRAINT return_request_undecided_is_clean CHECK (state <> 'requested'
    OR (decided_at IS NULL AND decided_by IS NULL AND decision_reasoning IS NULL)),
  CONSTRAINT return_request_received_is_inspected
    CHECK (state NOT IN ('received', 'refunded', 'closed')
      OR (received_at IS NOT NULL AND inspection_outcome IS NOT NULL)),
  CONSTRAINT return_request_inspection CHECK (inspection_outcome IN
    ('claim_confirmed', 'claim_not_confirmed')),
  -- F-14: a courier's failure is never the maker's problem.
  CONSTRAINT return_request_transit_damage_pays_maker
    CHECK (inspection_outcome IS DISTINCT FROM 'claim_confirmed'
      OR claim_reason_code <> 'RET.DAMAGED_IN_TRANSIT' OR artisan_paid_in_full),
  CONSTRAINT return_request_refund_needs_confirmed_claim CHECK (state <> 'refunded'
    OR inspection_outcome = 'claim_confirmed'),
  CONSTRAINT return_request_refund_has_credit_note CHECK (state <> 'refunded'
    OR (credit_note_ref IS NOT NULL AND refund_event_id IS NOT NULL))
);

-- 12 · Guards -------------------------------------------------------
CREATE FUNCTION app.order_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c text; bad uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'placed' THEN
      RAISE EXCEPTION 'KLK.ORDER_BIRTH: an order is born placed, not %', NEW.state;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.state IN ('closed', 'cancelled') THEN
    RAISE EXCEPTION 'KLK.ORDER_TERMINAL: % is %', OLD.order_ref, OLD.state;
  END IF;
  IF NEW.state <> OLD.state AND NOT EXISTS (SELECT 1 FROM app.order_transition t
       WHERE t.from_state = OLD.state AND t.to_state = NEW.state) THEN
    RAISE EXCEPTION 'KLK.ORDER_TRANSITION: % -> % for %',
      OLD.state, NEW.state, OLD.order_ref;
  END IF;
  FOREACH c IN ARRAY ARRAY['order_id', 'order_ref', 'cart_id', 'buyer_principal_id',
      'delivery_address_id', 'currency_code', 'items_total_minor', 'discount_minor',
      'coupon_redemption_id', 'payable_minor', 'placed_at', 'is_synthetic'] LOOP
    IF to_jsonb(NEW) -> c IS DISTINCT FROM to_jsonb(OLD) -> c THEN
      RAISE EXCEPTION 'KLK.ORDER_IMMUTABLE: % on %', c, OLD.order_ref;
    END IF;
  END LOOP;
  -- DM-11 §09: paid needs the capture AND every reserved object confirmed.
  -- A commissioned object is confirmed by the commission's acceptance, which
  -- this payment causes (DM-18 §11), so it is not waited for here.
  IF NEW.state = 'paid' AND OLD.state = 'placed' THEN
    SELECT a.piece_id INTO bad FROM app.allocation a
     WHERE a.order_id = NEW.order_id AND a.state = 'awaiting_confirmation'
       AND a.commission_ref IS NULL
     ORDER BY a.piece_id LIMIT 1;
    IF bad IS NOT NULL THEN
      RAISE EXCEPTION 'KLK.ORDER_UNCONFIRMED_ALLOCATION: % awaits confirmation of %',
        OLD.order_ref, bad;
    END IF;
  END IF;
  IF NEW.state = 'delivered' THEN
    -- Revision 1.1: nor while a commissioned object was never bound.
    SELECT a.commission_ref INTO c FROM app.allocation a
     WHERE a.order_id = NEW.order_id AND a.state = 'awaiting_confirmation'
     ORDER BY a.allocation_id LIMIT 1;
    IF c IS NOT NULL THEN
      RAISE EXCEPTION 'KLK.ORDER_UNDELIVERED_ALLOCATION: % still owes %',
        OLD.order_ref, c;
    END IF;
    SELECT a.piece_id INTO bad FROM app.allocation a
     WHERE a.order_id = NEW.order_id AND a.state = 'confirmed'
       AND NOT EXISTS (SELECT 1 FROM app.shipment_allocation sa
                        WHERE sa.allocation_id = a.allocation_id
                          AND sa.shipment_state = 'delivered')
     ORDER BY a.piece_id LIMIT 1;
    IF bad IS NOT NULL THEN
      RAISE EXCEPTION 'KLK.ORDER_UNDELIVERED_ALLOCATION: % still owes %',
        OLD.order_ref, bad;
    END IF;
  END IF;
  IF NEW.state = 'closed' AND EXISTS (SELECT 1 FROM app.return_request r
       WHERE r.order_id = NEW.order_id
         AND r.state IN ('requested', 'approved', 'received'))
  THEN
    RAISE EXCEPTION 'KLK.ORDER_OPEN_RETURN: % has a return in progress',
      OLD.order_ref;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER customer_order_guard BEFORE INSERT OR UPDATE ON app.customer_order
  FOR EACH ROW EXECUTE FUNCTION app.order_guard();
ALTER TABLE app.customer_order ENABLE ALWAYS TRIGGER customer_order_guard;

CREATE FUNCTION app.allocation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state NOT IN ('awaiting_confirmation', 'confirmed') THEN
      RAISE EXCEPTION 'KLK.ALLOCATION_BIRTH: born %', NEW.state;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.state IN ('superseded', 'released', 'returned') THEN
    RAISE EXCEPTION 'KLK.ALLOCATION_TERMINAL: % is %', OLD.allocation_id, OLD.state;
  END IF;
  IF NEW.state <> OLD.state AND NOT (
       (OLD.state = 'awaiting_confirmation'
          AND NEW.state IN ('confirmed', 'superseded', 'released'))
    OR (OLD.state = 'confirmed'
          AND NEW.state IN ('superseded', 'released', 'returned')))
  THEN
    RAISE EXCEPTION 'KLK.ALLOCATION_TRANSITION: % -> %', OLD.state, NEW.state;
  END IF;
  FOREACH c IN ARRAY ARRAY['allocation_id', 'order_line_id', 'order_id',
      'reservation_id', 'replaces_allocation_id', 'replaced_piece_id',
      'replacement_kind', 'commission_ref'] LOOP
    IF to_jsonb(NEW) -> c IS DISTINCT FROM to_jsonb(OLD) -> c THEN
      RAISE EXCEPTION 'KLK.ALLOCATION_IMMUTABLE: % on %', c, OLD.allocation_id;
    END IF;
  END LOOP;
  -- Revision 1.1: a piece is fixed once named. A commissioned object's piece
  -- is named once, at the commission's acceptance (DM-18 §11).
  IF OLD.piece_id IS NOT NULL AND NEW.piece_id IS DISTINCT FROM OLD.piece_id THEN
    RAISE EXCEPTION 'KLK.ALLOCATION_IMMUTABLE: piece_id on %', OLD.allocation_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER allocation_guard BEFORE INSERT OR UPDATE ON app.allocation
  FOR EACH ROW EXECUTE FUNCTION app.allocation_guard();
ALTER TABLE app.allocation ENABLE ALWAYS TRIGGER allocation_guard;

-- Shipment state moves forward only. Events arrive from three aggregates on
-- three partitions; a late one must not drag a delivered parcel backwards.
CREATE FUNCTION app.shipment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r_old int; r_new int;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'preparing' THEN
      RAISE EXCEPTION 'KLK.SHIPMENT_BIRTH: born %', NEW.state;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.state IN ('delivered', 'returned_to_origin', 'lost', 'cancelled')
     AND NEW.state <> OLD.state THEN
    RAISE EXCEPTION 'KLK.SHIPMENT_TERMINAL: % is %', OLD.shipment_ref, OLD.state;
  END IF;
  r_old := array_position(ARRAY['preparing','dispatched','in_transit'], OLD.state);
  r_new := array_position(ARRAY['preparing','dispatched','in_transit'], NEW.state);
  IF r_new IS NOT NULL AND r_new < r_old THEN
    RAISE EXCEPTION 'KLK.SHIPMENT_BACKWARDS: % -> % for %',
      OLD.state, NEW.state, OLD.shipment_ref;
  END IF;
  IF NEW.state = 'cancelled' AND OLD.state <> 'preparing' THEN
    RAISE EXCEPTION 'KLK.SHIPMENT_TRANSITION: a dispatched parcel is not cancelled';
  END IF;
  IF NEW.shipment_ref <> OLD.shipment_ref OR NEW.order_id <> OLD.order_id
     OR NEW.address_id <> OLD.address_id
     OR NEW.reship_of_shipment_id IS DISTINCT FROM OLD.reship_of_shipment_id THEN
    RAISE EXCEPTION 'KLK.SHIPMENT_IMMUTABLE: %', OLD.shipment_ref;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER shipment_guard BEFORE INSERT OR UPDATE ON app.shipment
  FOR EACH ROW EXECUTE FUNCTION app.shipment_guard();
ALTER TABLE app.shipment ENABLE ALWAYS TRIGGER shipment_guard;

-- What the buyer was told does not change; only their acceptance is added.
CREATE FUNCTION app.promise_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR to_jsonb(NEW) - 'accepted_by_customer_at'
       IS DISTINCT FROM to_jsonb(OLD) - 'accepted_by_customer_at'
     OR OLD.accepted_by_customer_at IS NOT NULL THEN
    RAISE EXCEPTION 'KLK.PROMISE_IMMUTABLE: revision % of a promise already shown',
      OLD.revision_no;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER order_promise_guard BEFORE UPDATE OR DELETE ON app.order_promise
  FOR EACH ROW EXECUTE FUNCTION app.promise_guard();
ALTER TABLE app.order_promise ENABLE ALWAYS TRIGGER order_promise_guard;

CREATE FUNCTION app.return_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'requested' THEN
      RAISE EXCEPTION 'KLK.RETURN_BIRTH: born %', NEW.state;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.state <> OLD.state AND NOT (
       (OLD.state = 'requested' AND NEW.state IN ('approved', 'declined'))
    OR (OLD.state = 'approved' AND NEW.state = 'received')
    OR (OLD.state = 'received' AND NEW.state IN ('refunded', 'closed'))) THEN
    RAISE EXCEPTION 'KLK.RETURN_TRANSITION: % -> %', OLD.state, NEW.state;
  END IF;
  IF NEW.claim_reason_code <> OLD.claim_reason_code
     OR NEW.requested_at <> OLD.requested_at
     OR NEW.delivered_at <> OLD.delivered_at THEN
    RAISE EXCEPTION 'KLK.RETURN_IMMUTABLE: the claim is what the buyer said';
  END IF;
  -- Revision 1.1, DM-18 §11: a commissioned object is non-returnable except
  -- for damage. The policy CHECK already refuses variation and a changed
  -- mind; this answers the one claim it would otherwise let through.
  IF NEW.state NOT IN ('requested', 'declined')
     AND NEW.claim_reason_code = 'RET.MISDESCRIBED'
     AND EXISTS (SELECT 1 FROM app.allocation a
                  WHERE a.allocation_id = NEW.allocation_id
                    AND a.commission_ref IS NOT NULL) THEN
    RAISE EXCEPTION 'KLK.RETURN_COMMISSION_DAMAGE_ONLY: % was made to order',
      NEW.allocation_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER return_request_guard BEFORE INSERT OR UPDATE ON app.return_request
  FOR EACH ROW EXECUTE FUNCTION app.return_guard();
ALTER TABLE app.return_request ENABLE ALWAYS TRIGGER return_request_guard;

-- At commit: an order's numbers agree, it carries the promise it was sold
-- under, and every line holds exactly its quantity of named objects.
CREATE FUNCTION app.order_complete() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o app.customer_order%ROWTYPE; s bigint; l record;
BEGIN
  SELECT * INTO o FROM app.customer_order WHERE order_id = NEW.order_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT coalesce(sum(line_total_minor), 0) INTO s FROM app.order_line
   WHERE order_id = o.order_id;
  IF s <> o.items_total_minor THEN
    RAISE EXCEPTION 'KLK.ORDER_TOTAL_MISMATCH: % lines sum to %, order says %',
      o.order_ref, s, o.items_total_minor;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app.order_promise p
                  WHERE p.order_id = o.order_id AND p.revision_no = 1) THEN
    RAISE EXCEPTION 'KLK.ORDER_WITHOUT_PROMISE: % was sold under no promise',
      o.order_ref;
  END IF;
  FOR l IN SELECT ol.line_no, ol.quantity,
                  (SELECT count(*) FROM app.allocation a
                    WHERE a.order_line_id = ol.order_line_id
                      AND a.state <> 'superseded') AS n,
                  (SELECT count(*) FROM app.allocation a
                    WHERE a.order_line_id = ol.order_line_id
                      AND (a.commission_ref IS NOT NULL)
                          <> (ol.line_kind = 'commission')) AS m
             FROM app.order_line ol WHERE ol.order_id = o.order_id LOOP
    IF l.n <> l.quantity THEN
      RAISE EXCEPTION 'KLK.ALLOCATION_COUNT: % line % holds % of % objects',
        o.order_ref, l.line_no, l.n, l.quantity;
    END IF;
    -- Revision 1.1: a commission line's objects are commissioned; no other
    -- line's are.
    IF l.m > 0 THEN
      RAISE EXCEPTION 'KLK.ALLOCATION_COMMISSION_MISMATCH: % line % mixes % in',
        o.order_ref, l.line_no, l.m;
    END IF;
  END LOOP;
  -- Revision 1.1: a promise may leave its slowest piece unnamed only when the
  -- slowest constituent is a commission whose piece does not exist yet.
  IF EXISTS (SELECT 1 FROM app.order_promise p
              WHERE p.order_id = o.order_id AND p.slowest_piece_id IS NULL)
     AND NOT EXISTS (SELECT 1 FROM app.allocation a
                      WHERE a.order_id = o.order_id AND a.commission_ref IS NOT NULL)
  THEN
    RAISE EXCEPTION 'KLK.PROMISE_SLOWEST_UNNAMED: % commissions nothing',
      o.order_ref;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER customer_order_complete AFTER INSERT ON app.customer_order
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.order_complete();
CREATE CONSTRAINT TRIGGER order_line_complete AFTER INSERT OR UPDATE ON app.order_line
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.order_complete();
CREATE CONSTRAINT TRIGGER allocation_complete AFTER INSERT OR UPDATE ON app.allocation
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.order_complete();
ALTER TABLE app.customer_order ENABLE ALWAYS TRIGGER customer_order_complete;
ALTER TABLE app.order_line ENABLE ALWAYS TRIGGER order_line_complete;
ALTER TABLE app.allocation ENABLE ALWAYS TRIGGER allocation_complete;

-- 13 · outbox (DM-00 §15) and processed_event (DM-00 §15, revision 1.6) -----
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
  -- Blueprint §09's name. DM-07 §10 said kalakar.commerce.order.v1: erratum.
  -- Revision 1.1: and the audit topic for AuditRecorded alone (DM-00 2.2 §15);
  -- revision 1.0's closed rule refused the one event every service must write.
  CONSTRAINT outbox_topic CHECK (
    topic = 'kalakar.demand.order.v1'
    OR (topic = 'kalakar.platform.audit.v1'
        AND event_type = 'AuditRecorded' AND aggregate_type = 'audit_record'
        AND aggregate_id ~ '^audit_[0-7][0-9A-HJKMNP-TV-Z]{25}$')),
  -- The seven events, on this service's topic; OrderClosed is amendment 45.
  -- The audit topic is outbox_topic's question, so this declines it.
  CONSTRAINT outbox_event_type CHECK (
    topic <> 'kalakar.demand.order.v1' OR event_type IN ('OrderPlaced',
    'OrderPaid', 'OrderCancelled', 'OrderDelivered', 'ReturnRequested',
    'ReturnReceived', 'OrderClosed')),
  -- Keyed by a whole order ID that decodes to a UUID; judges only its events.
  CONSTRAINT outbox_keyed_by_order CHECK (
    event_type NOT IN ('OrderPlaced', 'OrderPaid', 'OrderCancelled',
      'OrderDelivered', 'ReturnRequested', 'ReturnReceived', 'OrderClosed')
    OR (aggregate_type = 'order'
        AND aggregate_id ~ '^order_[0-7][0-9A-HJKMNP-TV-Z]{25}$'))
);
CREATE INDEX outbox_sweep ON app.outbox (aggregate_id, outbox_id)
  WHERE status = 'unsent';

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

-- Revision 1.1: October 2026 to December 2027. Revision 1.0 created three
-- months, so from 1 January 2027 every consumer insert would have failed with
-- "no partition found". A scheduled migration adds each month ahead.
DO $$ DECLARE m date; n text; BEGIN
  FOR m IN SELECT generate_series(date '2026-10-01', date '2027-12-01',
                                  interval '1 month')
  LOOP
    n := format('processed_event_%s', to_char(m, 'YYYY_MM'));
    EXECUTE format('CREATE TABLE app.%I PARTITION OF app.processed_event
                    FOR VALUES FROM (%L) TO (%L)', n,
      app.uuidv7_floor((m::text || ' 00:00:00+05:30')::timestamptz),
      app.uuidv7_floor(((m + interval '1 month')::date::text
                        || ' 00:00:00+05:30')::timestamptz));
    EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_order_app', n);
  END LOOP; END $$;

-- 14 · Indexes, each named for its question ------------------------------
CREATE INDEX address_by_principal ON app.address (principal_id)
  WHERE status = 'active';
CREATE INDEX cart_line_by_cart ON app.cart_line (cart_id);
CREATE INDEX customer_order_by_buyer
  ON app.customer_order (buyer_principal_id, placed_at);
CREATE INDEX customer_order_by_payment_intent
  ON app.customer_order (payment_intent_id)
  WHERE payment_intent_id IS NOT NULL;
CREATE INDEX customer_order_closable ON app.customer_order (delivered_at)
  WHERE state = 'delivered';
CREATE INDEX allocation_by_order ON app.allocation (order_id);
CREATE INDEX allocation_awaiting_by_reservation ON app.allocation (reservation_id)
  WHERE state = 'awaiting_confirmation';
CREATE INDEX shipment_by_order ON app.shipment (order_id);
CREATE INDEX shipment_in_flight ON app.shipment (dispatched_at)
  WHERE state IN ('dispatched', 'in_transit');
CREATE INDEX timeline_entry_for_order ON app.timeline_entry (order_id, occurred_at);
CREATE INDEX return_request_open ON app.return_request (requested_at)
  WHERE state IN ('requested', 'approved', 'received');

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
    nm := p.child_table || '_'
          || regexp_replace(p.parent_index, '^processed_event_', '');
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', p.child_index, nm);
  END LOOP;
END $$;

-- 16 · Grants ---------------------------------------------------------
GRANT SELECT ON app.order_transition TO kalakar_order_app;
-- A CHECK calls its function as the inserting role (DM-17's lesson).
GRANT EXECUTE ON FUNCTION app.options_are_fixed(jsonb) TO kalakar_order_app;
-- An address is immutable once written: an edit is a new address, so an
-- order and its shipments can never be re-pointed at different words.
GRANT SELECT, INSERT ON app.address TO kalakar_order_app;
GRANT UPDATE (status) ON app.address TO kalakar_order_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.cart, app.cart_line,
  app.customer_order, app.order_line, app.allocation, app.shipment,
  app.shipment_allocation, app.timeline_entry, app.return_request, app.outbox
  TO kalakar_order_app;
-- Mutable class (DM-00 §11). The merge's key is its idempotency; the promise
-- is frozen by its guard, not its grant, because acceptance is still written.
GRANT SELECT, INSERT, UPDATE, DELETE ON app.cart_merge, app.order_promise
  TO kalakar_order_app;
GRANT SELECT, INSERT ON app.processed_event TO kalakar_order_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.processed_event
  FROM PUBLIC, kalakar_order_app, kalakar_order_migrator;

RESET ROLE;
