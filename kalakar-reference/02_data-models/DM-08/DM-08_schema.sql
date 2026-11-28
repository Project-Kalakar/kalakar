-- ===========================================================================
-- KALAKAR · DM-08 Batch & Logistics · SVC-11
-- PostgreSQL 16 · database kalakar_logistics · schema app
-- Conventions per DM-00 revision 1.4 (§04 naming, §05 types, §07 time,
-- §09 cross-service refs, §11 append-only, §15 outbox, §19 rule versions).
-- Revision 1.1 (DM-00 2.3): §15 processed_event in its 1.6 form; the outbox
-- gains the topic rule it lacked, with the audit exception, and the keys of
-- seven events; a consignment may belong to a corporate delivery (DM-13 §08)
-- and publishes ConsignmentStatusChanged (amendment 25).
-- Revision 1.2 (DM-00 2.5): tracking_event's months by one function, to December
-- 2027, and a carrier callback deduplicated by tracking_event_once.
-- Run as a superuser against an empty database created by:
--   CREATE DATABASE kalakar_logistics ENCODING 'UTF8'
--     LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0;
-- ===========================================================================

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- --- 1 · The role trio (DM-00 §10, §11) -----------------------------------
CREATE ROLE kalakar_logistics_owner     NOLOGIN;
CREATE ROLE kalakar_logistics_migrator  LOGIN NOINHERIT PASSWORD 'migrator_pw';
CREATE ROLE kalakar_logistics_app       LOGIN NOINHERIT PASSWORD 'app_pw';

GRANT kalakar_logistics_owner TO kalakar_logistics_migrator;

CREATE SCHEMA app AUTHORIZATION kalakar_logistics_owner;
-- CREATE SCHEMA ... AUTHORIZATION does not make tables inside it owned by that
-- role. Only SET ROLE does (DM-00 §11). Every migration begins here.
SET ROLE kalakar_logistics_owner;

GRANT USAGE ON SCHEMA app TO kalakar_logistics_app, kalakar_logistics_migrator;

-- --- 2 · The append-only guard (DM-00 §11, layer 2) ------------------------
CREATE FUNCTION app.deny_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'KLK.APPEND_ONLY_VIOLATION: % on append-only relation %',
    TG_OP, TG_TABLE_NAME
    USING ERRCODE = '42501';
END $$;

-- ===========================================================================
-- T-08.01 · app.courier — reference, seeded. The aggregator's carriers.
-- ===========================================================================
CREATE TABLE app.courier (
  courier_id        uuid NOT NULL,
  courier_code      text COLLATE "C" NOT NULL,
  display_name      text NOT NULL,
  is_active         boolean NOT NULL DEFAULT true,
  supports_ground   boolean NOT NULL,
  recorded_at       timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT courier_pk PRIMARY KEY (courier_id),
  CONSTRAINT courier_code_uq UNIQUE (courier_code),
  CONSTRAINT courier_code_shape CHECK (courier_code ~ '^[A-Z][A-Z0-9_]{1,15}$')
);

-- ===========================================================================
-- T-08.02 · app.cluster_closure — D-27's closure windows.
-- The data the promise engine reads, so the promise does not lie every January.
-- ===========================================================================
CREATE TABLE app.cluster_closure (
  cluster_closure_id uuid NOT NULL,
  cluster_id         uuid NOT NULL,            -- cross-service ref -> SVC-02, no FK
  closed_from        date NOT NULL,            -- inclusive, IST calendar day
  closed_to          date NOT NULL,            -- exclusive
  reason_code        text COLLATE "C" NOT NULL,
  note               text NOT NULL,
  recorded_by        text COLLATE "C" NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT cluster_closure_pk PRIMARY KEY (cluster_closure_id),
  CONSTRAINT cluster_closure_window CHECK (closed_to > closed_from),
  CONSTRAINT cluster_closure_reason
    CHECK (reason_code ~ '^CAL\.[A-Z_]+$'),
  -- One cluster cannot be closed twice over the same day. Two overlapping
  -- windows would make "is Kullu open on 14 January" have two answers, and the
  -- promise engine would take whichever the planner returned first.
  CONSTRAINT cluster_closure_no_overlap_ex EXCLUDE USING gist (
    cluster_id WITH =,
    daterange(closed_from, closed_to, '[)') WITH &&
  )
);

CREATE INDEX cluster_closure_by_cluster_date
  ON app.cluster_closure (cluster_id, closed_from);

-- ===========================================================================
-- T-08.03 · app.batch_departure — the calendar.
-- DM-05 owns cluster.batch_weekday; this table owns the dates it generates.
-- The weekday is pinned onto every row so a later change to the cluster's
-- rhythm cannot silently re-date a departure a promise was quoted against.
-- ===========================================================================
CREATE TABLE app.batch_departure (
  batch_departure_id  uuid NOT NULL,
  cluster_id          uuid NOT NULL,           -- cross-service ref -> SVC-02, no FK
  departure_date      date NOT NULL,           -- IST calendar day
  generated_from_weekday integer NOT NULL,     -- pinned copy of SVC-02's value
  status              text COLLATE "C" NOT NULL DEFAULT 'planned',
  suppressed_by_closure_id uuid NULL,
  suppression_reason  text COLLATE "C" NULL,
  generated_at        timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT batch_departure_pk PRIMARY KEY (batch_departure_id),
  CONSTRAINT batch_departure_slot_uq UNIQUE (cluster_id, departure_date),
  CONSTRAINT batch_departure_weekday
    CHECK (generated_from_weekday BETWEEN 1 AND 7),
  -- The date must actually fall on the weekday it claims to have come from.
  -- Without this the calendar can drift from the cluster's rhythm silently.
  CONSTRAINT batch_departure_weekday_agrees
    CHECK (EXTRACT(ISODOW FROM departure_date)::integer = generated_from_weekday),
  CONSTRAINT batch_departure_status
    CHECK (status IN ('planned','suppressed','used')),
  -- A suppressed slot names the closure that suppressed it and a reason.
  -- A planned or used slot carries neither. Null never means "no closure".
  CONSTRAINT batch_departure_suppression
    CHECK ((status = 'suppressed')
           = (suppressed_by_closure_id IS NOT NULL
              AND suppression_reason IS NOT NULL)),
  CONSTRAINT batch_departure_suppression_reason
    CHECK (suppression_reason IS NULL OR suppression_reason ~ '^CAL\.[A-Z_]+$'),
  CONSTRAINT batch_departure_closure_fk
    FOREIGN KEY (suppressed_by_closure_id)
    REFERENCES app.cluster_closure (cluster_closure_id)
);

-- The promise engine's only question: when does this cluster next leave.
CREATE INDEX batch_departure_next_for_cluster
  ON app.batch_departure (cluster_id, departure_date)
  WHERE status = 'planned';

-- ===========================================================================
-- T-08.04 · app.batch — the aggregate. MANIFESTS STRONG.
-- ===========================================================================
CREATE TABLE app.batch (
  batch_id            uuid NOT NULL,
  batch_ref           text COLLATE "C" NOT NULL,   -- display ID (DM-00 §06)
  cluster_id          uuid NOT NULL,               -- cross-service ref -> SVC-02
  batch_departure_id  uuid NOT NULL,
  state               text COLLATE "C" NOT NULL DEFAULT 'draft',
  terminal_reason     text COLLATE "C" NULL,
  transport_mode      text COLLATE "C" NOT NULL,
  carrier_note        text NOT NULL,               -- "bus parcel, Kullu-Delhi 07:10"
  manifest_line_count integer NOT NULL DEFAULT 0,  -- trigger-maintained
  open_discrepancy_count integer NOT NULL DEFAULT 0, -- trigger-maintained
  freight_total_minor bigint NOT NULL DEFAULT 0,   -- trigger-maintained
  freight_allocated_minor bigint NOT NULL DEFAULT 0, -- trigger-maintained
  currency_code       text COLLATE "C" NOT NULL DEFAULT 'INR',
  sealed_at           timestamptz NULL,
  dispatched_at       timestamptz NULL,
  dispatch_client_occurred_at timestamptz NULL,    -- field-observed (DM-00 §07)
  dispatch_clock_offset_ms    bigint NULL,
  observation_confidence text COLLATE "C" NOT NULL DEFAULT 'confirmed',
  arrived_at          timestamptz NULL,
  reconciled_at       timestamptz NULL,
  closed_at           timestamptz NULL,
  recorded_at         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT batch_pk PRIMARY KEY (batch_id),
  CONSTRAINT batch_ref_uq UNIQUE (batch_ref),
  CONSTRAINT batch_departure_uq UNIQUE (batch_departure_id),
  CONSTRAINT batch_departure_fk
    FOREIGN KEY (batch_departure_id)
    REFERENCES app.batch_departure (batch_departure_id),
  CONSTRAINT batch_ref_shape
    CHECK (batch_ref ~ '^batch_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$'),
  CONSTRAINT batch_state CHECK (state IN
    ('draft','open','sealed','dispatched','in_transit','arrived',
     'reconciling','disputed','reconciled','closed','cancelled')),
  -- D-27: ground transport. Air is not a mode this platform offers inbound.
  CONSTRAINT batch_transport_mode CHECK (transport_mode IN
    ('bus_parcel','shared_tempo','dedicated_tempo','rail_parcel')),
  CONSTRAINT batch_counts_nonneg
    CHECK (manifest_line_count >= 0 AND open_discrepancy_count >= 0),
  CONSTRAINT batch_freight_nonneg
    CHECK (freight_total_minor >= 0 AND freight_allocated_minor >= 0),
  CONSTRAINT batch_currency CHECK (currency_code = 'INR'),
  CONSTRAINT batch_confidence
    CHECK (observation_confidence IN ('reported','confirmed')),
  -- A sealed batch has a seal time; an unsealed one does not. The manifest
  -- freeze in app.manifest_line reads this column, so it must be honest.
  CONSTRAINT batch_sealed_at
    CHECK ((state IN ('draft','open','cancelled')) = (sealed_at IS NULL)),
  CONSTRAINT batch_seal_needs_lines
    CHECK (state IN ('draft','open','cancelled') OR manifest_line_count > 0),
  CONSTRAINT batch_dispatched_at
    CHECK ((state IN ('draft','open','sealed','cancelled'))
           = (dispatched_at IS NULL)),
  -- BatchDispatched is on DM-00 §07's closed field-observed allowlist: a phone
  -- in a cluster reports it, so it carries a device claim and reads 'reported'.
  CONSTRAINT batch_dispatch_observation
    CHECK ((dispatch_client_occurred_at IS NOT NULL)
           = (observation_confidence = 'reported')),
  CONSTRAINT batch_dispatch_offset
    CHECK ((dispatch_client_occurred_at IS NULL)
           = (dispatch_clock_offset_ms IS NULL)),
  -- +/- 72 h skew window (DM-00 §07). Outside it the row is refused to the ops
  -- exception queue with TIME.SKEW_EXCEEDED, never clamped.
  CONSTRAINT batch_dispatch_skew_window
    CHECK (dispatch_client_occurred_at IS NULL
           OR (dispatch_client_occurred_at > recorded_at - interval '72 hours'
           AND dispatch_client_occurred_at < recorded_at + interval '72 hours')),
  CONSTRAINT batch_arrived_at
    CHECK ((state IN ('arrived','reconciling','disputed','reconciled','closed'))
           = (arrived_at IS NOT NULL)),
  CONSTRAINT batch_reconciled_at
    CHECK ((state IN ('reconciled','closed')) = (reconciled_at IS NOT NULL)),
  CONSTRAINT batch_closed_at CHECK ((state = 'closed') = (closed_at IS NOT NULL)),
  -- The constraint the blueprint's §05 names: a batch cannot reach reconciled
  -- or closed while any discrepancy is open. This is what stops a small loss
  -- becoming an invisible one.
  CONSTRAINT batch_no_close_with_open_discrepancy
    CHECK (state NOT IN ('reconciled','closed') OR open_discrepancy_count = 0),
  -- The verdict must agree with its own numbers (DM-03's pattern): a closed
  -- batch has amortised every rupee of inbound freight onto its lines.
  CONSTRAINT batch_freight_fully_allocated
    CHECK (state <> 'closed' OR freight_allocated_minor = freight_total_minor),
  -- Reason codes mandatory on every terminal state (DM-00 §04).
  CONSTRAINT batch_terminal_reason
    CHECK ((state IN ('closed','cancelled')) = (terminal_reason IS NOT NULL)),
  CONSTRAINT batch_terminal_reason_shape
    CHECK (terminal_reason IS NULL OR terminal_reason ~ '^BATCH\.[A-Z_]+$')
);

CREATE INDEX batch_open_for_cluster ON app.batch (cluster_id, state);
CREATE INDEX batch_awaiting_reconciliation ON app.batch (arrived_at)
  WHERE state IN ('arrived','reconciling','disputed');

-- ===========================================================================
-- T-08.05 · app.manifest_line — the custody record.
-- D-05: item-level, never quantity. There is no quantity column and there
-- never will be; a fungible supply item is DM-09's ledger, not a manifest line.
-- ===========================================================================
CREATE TABLE app.manifest_line (
  manifest_line_id  uuid NOT NULL,
  batch_id          uuid NOT NULL,
  piece_id          uuid NOT NULL,              -- cross-service ref -> SVC-03, no FK
  piece_ref         text COLLATE "C" NOT NULL,  -- display ID, so ops can read it
  line_kind         text COLLATE "C" NOT NULL,
  artisan_id        uuid NOT NULL,              -- cross-service ref -> SVC-02, no FK
  order_id          uuid NULL,                  -- cross-service ref -> SVC-09, no FK
  declared_weight_g integer NOT NULL,
  receipt_ref       text COLLATE "C" NOT NULL,  -- the signed paper receipt
  added_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Arrival block. Null until reconciliation writes it, once.
  arrival_outcome   text COLLATE "C" NULL,
  arrived_at        timestamptz NULL,
  arrival_note      text NULL,
  -- Freight amortisation, written at reconciliation (DM-00 §13 allocation).
  freight_share_minor bigint NULL,
  CONSTRAINT manifest_line_pk PRIMARY KEY (manifest_line_id),
  CONSTRAINT manifest_line_piece_uq UNIQUE (batch_id, piece_id),
  CONSTRAINT manifest_line_batch_fk
    FOREIGN KEY (batch_id) REFERENCES app.batch (batch_id),
  CONSTRAINT manifest_line_kind
    CHECK (line_kind IN ('sold_piece','new_stock','return_to_maker')),
  -- A sold piece names its order; new stock does not have one. Null never
  -- means "some order we did not record".
  CONSTRAINT manifest_line_order_presence
    CHECK ((line_kind = 'sold_piece') = (order_id IS NOT NULL)),
  CONSTRAINT manifest_line_weight CHECK (declared_weight_g > 0),
  CONSTRAINT manifest_line_piece_ref_shape
    CHECK (piece_ref ~ '^piece_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$'),
  CONSTRAINT manifest_line_outcome CHECK (arrival_outcome IS NULL
    OR arrival_outcome IN ('matched','missing','damaged','misidentified')),
  CONSTRAINT manifest_line_arrival_pair
    CHECK ((arrival_outcome IS NULL) = (arrived_at IS NULL)),
  -- Anything other than a clean match must say what was wrong, in prose, on
  -- the row a dispute will read.
  CONSTRAINT manifest_line_note_when_not_matched
    CHECK (arrival_outcome IS NULL OR arrival_outcome = 'matched'
           OR arrival_note IS NOT NULL),
  CONSTRAINT manifest_line_freight_nonneg
    CHECK (freight_share_minor IS NULL OR freight_share_minor >= 0),
  -- Freight cannot be amortised onto a line that has not arrived.
  CONSTRAINT manifest_line_freight_after_arrival
    CHECK (freight_share_minor IS NULL OR arrival_outcome IS NOT NULL)
);

CREATE INDEX manifest_line_by_batch ON app.manifest_line (batch_id, line_kind);
CREATE INDEX manifest_line_by_piece ON app.manifest_line (piece_id, added_at DESC);
CREATE INDEX manifest_line_unreconciled ON app.manifest_line (batch_id)
  WHERE arrival_outcome IS NULL;

-- ===========================================================================
-- T-08.06 · app.discrepancy — expected against arrived, with an owner and SLA.
-- An unexpected arrival has no manifest line by definition, which is why
-- manifest_line_id is nullable and why the kind decides whether it may be.
-- ===========================================================================
CREATE TABLE app.discrepancy (
  discrepancy_id    uuid NOT NULL,
  batch_id          uuid NOT NULL,
  manifest_line_id  uuid NULL,
  kind              text COLLATE "C" NOT NULL,
  unexpected_piece_ref text COLLATE "C" NULL,
  raised_reason     text COLLATE "C" NOT NULL,
  owner_principal   text COLLATE "C" NOT NULL,
  sla_due_at        timestamptz NOT NULL,
  status            text COLLATE "C" NOT NULL DEFAULT 'open',
  resolution_reason text COLLATE "C" NULL,
  resolved_by       text COLLATE "C" NULL,
  resolved_at       timestamptz NULL,
  loss_minor        bigint NULL,
  currency_code     text COLLATE "C" NOT NULL DEFAULT 'INR',
  raised_at         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT discrepancy_pk PRIMARY KEY (discrepancy_id),
  CONSTRAINT discrepancy_batch_fk
    FOREIGN KEY (batch_id) REFERENCES app.batch (batch_id),
  CONSTRAINT discrepancy_line_fk
    FOREIGN KEY (manifest_line_id)
    REFERENCES app.manifest_line (manifest_line_id),
  CONSTRAINT discrepancy_kind
    CHECK (kind IN ('missing','unexpected','damaged','misidentified')),
  -- An unexpected arrival is the one kind with no line; every other kind must
  -- name the line it contradicts.
  CONSTRAINT discrepancy_line_presence
    CHECK ((kind = 'unexpected') = (manifest_line_id IS NULL)),
  CONSTRAINT discrepancy_unexpected_ref
    CHECK ((kind = 'unexpected') = (unexpected_piece_ref IS NOT NULL)),
  CONSTRAINT discrepancy_reason_shape
    CHECK (raised_reason ~ '^DISC\.[A-Z_]+$'),
  CONSTRAINT discrepancy_status CHECK (status IN ('open','resolved','written_off')),
  CONSTRAINT discrepancy_resolution_shape
    CHECK (resolution_reason IS NULL OR resolution_reason ~ '^DISC\.[A-Z_]+$'),
  -- One constraint, one job. Written as a single biconditional this passes a
  -- row that is two-thirds resolved, because "not all null" satisfies "not
  -- open" without requiring "all present". Two directions, two constraints.
  CONSTRAINT discrepancy_open_carries_no_resolution
    CHECK (status <> 'open'
           OR (resolution_reason IS NULL AND resolved_by IS NULL
               AND resolved_at IS NULL)),
  CONSTRAINT discrepancy_resolution_complete
    CHECK (status = 'open'
           OR (resolution_reason IS NOT NULL AND resolved_by IS NOT NULL
               AND resolved_at IS NOT NULL)),
  -- Requester != approver, on the row (DM-01, DM-02, DM-03, DM-05, DM-06).
  CONSTRAINT discrepancy_resolver_differs
    CHECK (resolved_by IS NULL OR resolved_by <> owner_principal),
  -- A write-off is money leaving the platform and must name the amount.
  CONSTRAINT discrepancy_write_off_amount
    CHECK ((status = 'written_off') = (loss_minor IS NOT NULL)),
  CONSTRAINT discrepancy_loss_nonneg CHECK (loss_minor IS NULL OR loss_minor > 0),
  CONSTRAINT discrepancy_currency CHECK (currency_code = 'INR')
);

CREATE INDEX discrepancy_open_queue ON app.discrepancy (sla_due_at)
  WHERE status = 'open';
CREATE INDEX discrepancy_by_batch ON app.discrepancy (batch_id, status);

-- ===========================================================================
-- T-08.07 · app.inbound_freight — what the batch cost to move.
-- Several rows per batch: bus fare, porterage, the tempo from the bus stand.
-- ===========================================================================
CREATE TABLE app.inbound_freight (
  inbound_freight_id uuid NOT NULL,
  batch_id           uuid NOT NULL,
  cost_kind          text COLLATE "C" NOT NULL,
  amount_minor       bigint NOT NULL,
  currency_code      text COLLATE "C" NOT NULL DEFAULT 'INR',
  vendor_note        text NOT NULL,
  document_ref       text COLLATE "C" NOT NULL,
  recorded_by        text COLLATE "C" NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT inbound_freight_pk PRIMARY KEY (inbound_freight_id),
  CONSTRAINT inbound_freight_batch_fk
    FOREIGN KEY (batch_id) REFERENCES app.batch (batch_id),
  CONSTRAINT inbound_freight_kind CHECK (cost_kind IN
    ('line_haul','porterage','local_cartage','packing_material','other')),
  CONSTRAINT inbound_freight_amount CHECK (amount_minor > 0),
  CONSTRAINT inbound_freight_currency CHECK (currency_code = 'INR'),
  CONSTRAINT inbound_freight_document_uq UNIQUE (batch_id, cost_kind, document_ref)
);

CREATE INDEX inbound_freight_by_batch ON app.inbound_freight (batch_id);

-- ===========================================================================
-- T-08.08 · app.rate_card_version — DM-00 §19's primitive, instantiated for
-- rule sets logistics.rate_card.<courier> and logistics.serviceability.
-- ===========================================================================
CREATE TABLE app.rate_card_version (
  rule_version_id uuid        NOT NULL,
  rule_set        text COLLATE "C" NOT NULL,
  version_no      integer     NOT NULL,
  effective_from  timestamptz NOT NULL,
  effective_to    timestamptz NULL,
  body            jsonb       NOT NULL,
  status          text COLLATE "C" NOT NULL DEFAULT 'draft',
  created_by      text COLLATE "C" NOT NULL,
  approved_by     text COLLATE "C" NULL,
  created_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT rate_card_version_pk PRIMARY KEY (rule_version_id),
  CONSTRAINT rate_card_version_no_uq UNIQUE (rule_set, version_no),
  CONSTRAINT rate_card_version_status
    CHECK (status IN ('draft','active','superseded')),
  CONSTRAINT rate_card_version_window
    CHECK (effective_to IS NULL OR effective_to > effective_from),
  CONSTRAINT rate_card_version_approval
    CHECK (status <> 'active' OR approved_by IS NOT NULL),
  CONSTRAINT rate_card_version_rule_set
    CHECK (rule_set ~ '^logistics\.(rate_card\.[a-z0-9_]+|serviceability)$'),
  CONSTRAINT rate_card_version_no_overlap_ex EXCLUDE USING gist (
    rule_set WITH =,
    tstzrange(effective_from, effective_to) WITH &&
  ) WHERE (status <> 'draft')
);

-- ===========================================================================
-- T-08.09 · app.serviceability_sync — APPEND-ONLY, unpartitioned.
-- A row is written only when a sync completes. "No sync finished last night"
-- is therefore the absence of a row, which cannot be satisfied by a row
-- claiming to be in progress. DM-00 §11 register, added in revision 1.4.
-- ===========================================================================
CREATE TABLE app.serviceability_sync (
  serviceability_sync_id uuid NOT NULL,
  source_system      text COLLATE "C" NOT NULL,
  pincodes_seen      integer NOT NULL,
  pincodes_changed   integer NOT NULL,
  pincodes_withdrawn integer NOT NULL,
  couriers_covered   integer NOT NULL,
  started_at         timestamptz NOT NULL,
  completed_at       timestamptz NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT serviceability_sync_pk PRIMARY KEY (serviceability_sync_id),
  CONSTRAINT serviceability_sync_counts
    CHECK (pincodes_seen > 0 AND pincodes_changed >= 0
           AND pincodes_withdrawn >= 0 AND couriers_covered > 0),
  -- A sync cannot have changed more pincodes than it looked at. A run whose
  -- own counters disagree should not be believed about coverage either.
  CONSTRAINT serviceability_sync_changed_le_seen
    CHECK (pincodes_changed <= pincodes_seen),
  CONSTRAINT serviceability_sync_withdrawn_le_changed
    CHECK (pincodes_withdrawn <= pincodes_changed),
  CONSTRAINT serviceability_sync_duration CHECK (completed_at >= started_at)
);

CREATE INDEX serviceability_sync_latest
  ON app.serviceability_sync (completed_at DESC);

CREATE TRIGGER serviceability_sync_ao
  BEFORE UPDATE OR DELETE ON app.serviceability_sync
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.serviceability_sync ENABLE ALWAYS TRIGGER serviceability_sync_ao;

-- ===========================================================================
-- T-08.10 · app.pincode_serviceability — the local master checkout reads.
-- Every row names the sync it came from, so staleness is a property of the
-- row rather than of a job somebody has to remember to check.
-- ===========================================================================
CREATE TABLE app.pincode_serviceability (
  pincode_serviceability_id uuid NOT NULL,
  pincode           text COLLATE "C" NOT NULL,
  courier_id        uuid NOT NULL,
  is_serviceable    boolean NOT NULL,
  is_oda            boolean NOT NULL,          -- out of delivery area, surcharged
  transit_days_min  integer NOT NULL,
  transit_days_max  integer NOT NULL,
  zone_code         text COLLATE "C" NOT NULL,
  sourced_from_sync_id uuid NOT NULL,
  last_confirmed_at timestamptz NOT NULL,
  CONSTRAINT pincode_serviceability_pk PRIMARY KEY (pincode_serviceability_id),
  CONSTRAINT pincode_serviceability_uq UNIQUE (pincode, courier_id),
  CONSTRAINT pincode_serviceability_courier_fk
    FOREIGN KEY (courier_id) REFERENCES app.courier (courier_id),
  CONSTRAINT pincode_serviceability_sync_fk
    FOREIGN KEY (sourced_from_sync_id)
    REFERENCES app.serviceability_sync (serviceability_sync_id),
  CONSTRAINT pincode_serviceability_pincode_shape
    CHECK (pincode ~ '^[1-9][0-9]{5}$'),
  CONSTRAINT pincode_serviceability_transit_order
    CHECK (transit_days_max >= transit_days_min),
  -- A serviceable pincode has a real transit estimate; an unserviceable one
  -- must not carry a number that a promise could be computed from.
  CONSTRAINT pincode_serviceability_transit_when_serviceable
    CHECK ((is_serviceable AND transit_days_min >= 1)
           OR (NOT is_serviceable AND transit_days_min = 0 AND transit_days_max = 0)),
  CONSTRAINT pincode_serviceability_zone_shape
    CHECK (zone_code ~ '^[A-Z]{1,4}$')
);

CREATE INDEX pincode_serviceability_lookup
  ON app.pincode_serviceability (pincode)
  WHERE is_serviceable;

-- ===========================================================================
-- T-08.11 · app.consignment — the carrier-facing record.
-- SVC-09 owns the customer-facing shipment; this row is what the aggregator
-- knows. Natural key is (courier_id, awb) because that identifier is the
-- carrier's, not ours. Revision 1.1: its owner is a shipment or a corporate
-- delivery (DM-13 §08), and its status changes are published keyed by the
-- owner's display ID (amendment 25), so it still needs no prefix of its own.
-- ===========================================================================
CREATE TABLE app.consignment (
  consignment_id     uuid NOT NULL,
  shipment_id        uuid NULL,                 -- cross-service ref -> SVC-09, no FK
  shipment_ref       text COLLATE "C" NULL,     -- display ID, ops-readable
  corporate_delivery_id uuid NULL,              -- cross-service ref -> SVC-14, no FK
  corporate_order_ref text COLLATE "C" NULL,    -- the owner's display ID
  courier_id         uuid NOT NULL,
  awb                text COLLATE "C" NOT NULL,
  destination_pincode text COLLATE "C" NOT NULL,
  serviceability_checked_sync_id uuid NOT NULL,
  serviceability_check_mode text COLLATE "C" NOT NULL,
  rate_card_version_id uuid NOT NULL,        -- pinned; no later sync reprices
  length_mm          integer NOT NULL,
  width_mm           integer NOT NULL,
  height_mm          integer NOT NULL,
  actual_weight_g    integer NOT NULL,
  volumetric_divisor integer NOT NULL,          -- pinned from the rate card
  volumetric_weight_g integer NOT NULL,
  chargeable_weight_g integer NOT NULL,
  quoted_freight_minor bigint NOT NULL,
  currency_code      text COLLATE "C" NOT NULL DEFAULT 'INR',
  status             text COLLATE "C" NOT NULL DEFAULT 'label_generated',
  terminal_reason    text COLLATE "C" NULL,
  label_generated_at timestamptz NOT NULL,
  handed_over_at     timestamptz NULL,
  recorded_at        timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT consignment_pk PRIMARY KEY (consignment_id),
  CONSTRAINT consignment_awb_uq UNIQUE (courier_id, awb),
  CONSTRAINT consignment_shipment_uq UNIQUE (shipment_id),
  CONSTRAINT consignment_corporate_delivery_uq UNIQUE (corporate_delivery_id),
  -- Exactly one owner, and each named by both its id and its display ID: a
  -- parcel nobody owns cannot be reconciled, one with two owners is two
  -- customers' complaint about the same box.
  CONSTRAINT consignment_one_owner CHECK (
    (shipment_id IS NOT NULL AND shipment_ref IS NOT NULL
     AND corporate_delivery_id IS NULL AND corporate_order_ref IS NULL)
    OR (shipment_id IS NULL AND shipment_ref IS NULL
        AND corporate_delivery_id IS NOT NULL AND corporate_order_ref IS NOT NULL)),
  CONSTRAINT consignment_corporate_ref_shape CHECK (
    corporate_order_ref ~ '^corpord_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$'),
  CONSTRAINT consignment_courier_fk
    FOREIGN KEY (courier_id) REFERENCES app.courier (courier_id),
  CONSTRAINT consignment_sync_fk
    FOREIGN KEY (serviceability_checked_sync_id)
    REFERENCES app.serviceability_sync (serviceability_sync_id),
  CONSTRAINT consignment_rate_card_fk
    FOREIGN KEY (rate_card_version_id)
    REFERENCES app.rate_card_version (rule_version_id),
  CONSTRAINT consignment_shipment_ref_shape
    CHECK (shipment_ref ~ '^shipment_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$'),
  CONSTRAINT consignment_awb_shape CHECK (awb ~ '^[A-Z0-9-]{6,24}$'),
  CONSTRAINT consignment_pincode_shape
    CHECK (destination_pincode ~ '^[1-9][0-9]{5}$'),
  CONSTRAINT consignment_check_mode
    CHECK (serviceability_check_mode IN ('local_master','live_reconfirm')),
  CONSTRAINT consignment_dims
    CHECK (length_mm > 0 AND width_mm > 0 AND height_mm > 0),
  CONSTRAINT consignment_weights
    CHECK (actual_weight_g > 0 AND volumetric_weight_g > 0),
  CONSTRAINT consignment_divisor CHECK (volumetric_divisor > 0),
  -- Volumetric weight recomputed as a constraint (DM-04's pattern), in integer
  -- millimetres so there is no floating point anywhere: mm^3 / divisor is grams
  -- exactly, and the +divisor-1 makes it a ceiling rather than a truncation.
  CONSTRAINT consignment_volumetric_recomputed
    CHECK (volumetric_weight_g =
      ((length_mm::bigint * width_mm * height_mm) + volumetric_divisor - 1)
      / volumetric_divisor),
  CONSTRAINT consignment_chargeable_is_greater
    CHECK (chargeable_weight_g = GREATEST(actual_weight_g, volumetric_weight_g)),
  CONSTRAINT consignment_freight CHECK (quoted_freight_minor > 0),
  CONSTRAINT consignment_currency CHECK (currency_code = 'INR'),
  CONSTRAINT consignment_status CHECK (status IN
    ('label_generated','handed_over','in_transit','delivered',
     'returned','lost','cancelled')),
  CONSTRAINT consignment_handed_over_at
    CHECK ((status = 'label_generated') = (handed_over_at IS NULL)),
  CONSTRAINT consignment_terminal_reason
    CHECK ((status IN ('returned','lost','cancelled'))
           = (terminal_reason IS NOT NULL)),
  CONSTRAINT consignment_terminal_reason_shape
    CHECK (terminal_reason IS NULL OR terminal_reason ~ '^SHIP\.[A-Z_]+$')
);

CREATE INDEX consignment_by_awb ON app.consignment (awb);
CREATE INDEX consignment_in_flight ON app.consignment (label_generated_at)
  WHERE status IN ('label_generated','handed_over','in_transit');

-- ===========================================================================
-- T-08.12 · app.tracking_status_map — reference, seeded.
-- The app role reads this and cannot write it, so a state vocabulary cannot
-- be widened at runtime by the service that must obey it.
-- ===========================================================================
CREATE TABLE app.tracking_status_map (
  tracking_status_map_id uuid NOT NULL,
  courier_id         uuid NOT NULL,
  carrier_status_raw text COLLATE "C" NOT NULL,
  normalised_status  text COLLATE "C" NOT NULL,
  implied_granularity text COLLATE "C" NOT NULL,
  is_terminal        boolean NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT tracking_status_map_pk PRIMARY KEY (tracking_status_map_id),
  CONSTRAINT tracking_status_map_uq UNIQUE (courier_id, carrier_status_raw),
  CONSTRAINT tracking_status_map_courier_fk
    FOREIGN KEY (courier_id) REFERENCES app.courier (courier_id),
  CONSTRAINT tracking_status_map_normalised CHECK (normalised_status IN
    ('label_generated','picked_up','in_transit','out_for_delivery',
     'delivered','delivery_attempted','returned','lost')),
  CONSTRAINT tracking_status_map_granularity CHECK (implied_granularity IN
    ('none','city','facility','cluster_departure')),
  CONSTRAINT tracking_status_map_terminal_set
    CHECK (is_terminal = (normalised_status IN ('delivered','returned','lost')))
);

-- ===========================================================================
-- T-08.13 · app.tracking_event — APPEND-ONLY, Shape B, monthly by IST midnight.
-- TRACKING EVENTUAL. A courier's feed is a third party's opinion arriving late
-- and out of order, so this table records what was said and when we heard it,
-- and refuses to record a precision nobody has.
-- There is no latitude column and no longitude column. That absence is the
-- constraint: a fabricated GPS dot has nowhere to be written.
-- DM-00 §11 register, added in revision 1.4.
-- ===========================================================================
CREATE TABLE app.tracking_event (
  tracking_event_id  uuid NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT clock_timestamp(),
  consignment_id     uuid NULL,                 -- null for the village leg
  batch_id           uuid NULL,                 -- null for the courier leg
  source             text COLLATE "C" NOT NULL,
  carrier_status_raw text COLLATE "C" NULL,
  normalised_status  text COLLATE "C" NOT NULL,
  location_granularity text COLLATE "C" NOT NULL,
  location_label     text NULL,
  occurred_at        timestamptz NOT NULL,
  source_event_id    text COLLATE "C" NULL,     -- the carrier's own id, if any
  is_out_of_order    boolean NOT NULL DEFAULT false,
  observation_confidence text COLLATE "C" NOT NULL DEFAULT 'confirmed',
  CONSTRAINT tracking_event_pk PRIMARY KEY (recorded_at, tracking_event_id),
  CONSTRAINT tracking_event_source
    CHECK (source IN ('carrier_feed','platform_batch','ops_manual')),
  -- Exactly one leg. A tracking event belongs to a courier consignment or to a
  -- cluster batch, never to both and never to neither.
  CONSTRAINT tracking_event_one_leg
    CHECK ((consignment_id IS NULL) <> (batch_id IS NULL)),
  -- One constraint, one job (DM-00 §04). This one answers only "is this source
  -- on the leg it can possibly have observed"; the biconditional above answers
  -- "does it carry a carrier string", and neither can shadow the other.
  CONSTRAINT tracking_event_carrier_leg
    CHECK (source <> 'carrier_feed' OR consignment_id IS NOT NULL),
  CONSTRAINT tracking_event_platform_leg
    CHECK (source <> 'platform_batch' OR batch_id IS NOT NULL),
  -- Only a carrier feed carries a carrier string. A platform-generated village
  -- leg event must not be dressed up as one.
  CONSTRAINT tracking_event_raw_only_from_carrier
    CHECK ((carrier_status_raw IS NOT NULL) = (source = 'carrier_feed')),
  CONSTRAINT tracking_event_normalised CHECK (normalised_status IN
    ('label_generated','picked_up','in_transit','out_for_delivery',
     'delivered','delivery_attempted','returned','lost',
     'left_cluster','arrived_at_hub')),
  CONSTRAINT tracking_event_granularity CHECK (location_granularity IN
    ('none','city','facility','cluster_departure')),
  -- A label exists iff there is a granularity to attach it to. This is the
  -- whole honest-tracking position expressed as one biconditional.
  CONSTRAINT tracking_event_label_matches_granularity
    CHECK ((location_granularity = 'none') = (location_label IS NULL)),
  -- The village leg has no courier scanning anything, so the only precision it
  -- may ever claim is the cluster it left from.
  CONSTRAINT tracking_event_village_leg_granularity
    CHECK (batch_id IS NULL
           OR location_granularity IN ('none','cluster_departure')),
  -- and conversely the courier leg never claims a cluster departure it did not
  -- witness.
  CONSTRAINT tracking_event_courier_leg_granularity
    CHECK (consignment_id IS NULL OR location_granularity <> 'cluster_departure'),
  CONSTRAINT tracking_event_confidence
    CHECK (observation_confidence IN ('reported','confirmed'))
) PARTITION BY RANGE (recorded_at);

CREATE INDEX tracking_event_by_consignment
  ON app.tracking_event (consignment_id, occurred_at DESC);
CREATE INDEX tracking_event_by_batch
  ON app.tracking_event (batch_id, occurred_at DESC);

CREATE TRIGGER tracking_event_ao BEFORE UPDATE OR DELETE ON app.tracking_event
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.tracking_event ENABLE ALWAYS TRIGGER tracking_event_ao;

-- A duplicate carrier callback appends rather than overwrites, so dedup in
-- processed_event is not enough: the duplicate would be a valid row and a false
-- fact (DM-07's pattern). Until v1.2 this was a unique index on
-- (consignment_id, source_event_id, recorded_at) — recorded_at being both the
-- partition key and a clock read at insert, a callback redelivered a moment
-- later carried a new value and never conflicted. The guarantee lives instead
-- in one unpartitioned row per carrier event, written by the log's own insert
-- (DM-04's gateway_event_seen, made unforgettable by a trigger): a redelivery is
-- refused by tracking_event_once_pk, across any month boundary.
CREATE TABLE app.tracking_event_once (
  consignment_id    uuid NOT NULL,
  source_event_id   text COLLATE "C" NOT NULL,
  tracking_event_id uuid NOT NULL,
  CONSTRAINT tracking_event_once_pk PRIMARY KEY (consignment_id, source_event_id)
);
CREATE TRIGGER tracking_event_once_ao BEFORE UPDATE OR DELETE
  ON app.tracking_event_once
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.tracking_event_once ENABLE ALWAYS TRIGGER tracking_event_once_ao;

CREATE FUNCTION app.tracking_event_once_record() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.consignment_id IS NOT NULL AND NEW.source_event_id IS NOT NULL THEN
    INSERT INTO app.tracking_event_once (consignment_id, source_event_id,
                                         tracking_event_id)
    VALUES (NEW.consignment_id, NEW.source_event_id, NEW.tracking_event_id);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER tracking_event_once_t AFTER INSERT ON app.tracking_event
  FOR EACH ROW EXECUTE FUNCTION app.tracking_event_once_record();
ALTER TABLE app.tracking_event ENABLE ALWAYS TRIGGER tracking_event_once_t;

-- One IST month of the log, with everything a month needs in one statement:
-- the owner (whoever runs the job), the key named for the partition (DM-00 §11),
-- every index named likewise, the application's grant, the append-only guard
-- and the dedup trigger's clone, both ENABLE ALWAYS. Until v1.2 four months were
-- typed by hand and the last ended on 31 October 2026: from then no courier scan
-- could be recorded, so no parcel could be delivered. The factory creates July
-- 2026 to December 2027; DM-00 §24's scheduled job calls this function for each
-- later month. Owner only: it is DDL.
CREATE FUNCTION app.add_tracking_event_month(m date) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE p text := 'tracking_event_' || to_char(m, 'YYYY_MM'); r record;
BEGIN
  IF m <> date_trunc('month', m)::date THEN
    RAISE EXCEPTION 'KLK.PARTITION_NOT_A_MONTH: % is not the first of a month', m
      USING ERRCODE = '22023';
  END IF;
  EXECUTE format('CREATE TABLE app.%I PARTITION OF app.tracking_event '
    'FOR VALUES FROM (%L) TO (%L)', p,
    m::timestamp AT TIME ZONE 'Asia/Kolkata',
    (m + interval '1 month')::timestamp AT TIME ZONE 'Asia/Kolkata');
  EXECUTE format('ALTER TABLE app.%I OWNER TO kalakar_logistics_owner', p);
  FOR r IN
    SELECT ci.relname AS child_index, cp.relname AS parent_index
      FROM pg_inherits ix
      JOIN pg_class ci ON ci.oid = ix.inhrelid
      JOIN pg_class cp ON cp.oid = ix.inhparent
      JOIN pg_index i  ON i.indexrelid = ci.oid
     WHERE i.indrelid = format('app.%I', p)::regclass
  LOOP
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', r.child_index,
      p || '_' || regexp_replace(r.parent_index, '^tracking_event_', ''));
  END LOOP;
  EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_logistics_app', p);
  EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I '
    'FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()', p || '_ao', p);
  EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', p, p || '_ao');
  EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER tracking_event_once_t', p);
  RETURN p;
END $$;
REVOKE EXECUTE ON FUNCTION app.add_tracking_event_month(date) FROM PUBLIC;

SELECT app.add_tracking_event_month(m::date)
  FROM generate_series(date '2026-07-01', date '2027-12-01', interval '1 month') m;

-- ===========================================================================
-- DM-00 §15 · outbox and processed_event, instantiated verbatim.
-- ===========================================================================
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
  -- Revision 1.1. Revision 1.0 instantiated §15 with no topic rule at all, so
  -- a handler copied from another service could publish on its topic. Its own
  -- topic, and the audit topic for AuditRecorded alone (DM-00 2.2 §15).
  CONSTRAINT outbox_topic CHECK (
    topic = 'kalakar.supply.batch.v1'
    OR (topic = 'kalakar.platform.audit.v1'
        AND event_type = 'AuditRecorded' AND aggregate_type = 'audit_record'
        AND aggregate_id ~ '^audit_[0-7][0-9A-HJKMNP-TV-Z]{25}$')),
  -- Six batch events keyed by the batch; a consignment's status keyed by its
  -- owner, a shipment or a corporate order (DM-00 §16, amendment 25).
  CONSTRAINT outbox_event_keyed CHECK (
    topic <> 'kalakar.supply.batch.v1'
    OR (event_type IN ('BatchSealed','BatchDispatched','BatchArrived',
                       'BatchReconciled','DiscrepancyRaised',
                       'ClusterCalendarChanged')
        AND aggregate_id ~ '^batch_[0-7][0-9A-HJKMNP-TV-Z]{25}$')
    OR (event_type = 'ConsignmentStatusChanged'
        AND aggregate_id ~ '^(shipment|corpord)_[0-7][0-9A-HJKMNP-TV-Z]{25}$'))
);

CREATE INDEX outbox_sweep ON app.outbox (aggregate_id, outbox_id)
  WHERE status = 'unsent';

-- DM-00 §15 in its revision 1.6 form. Until v1.1 this table was partitioned
-- by processed_at, a clock_timestamp() default inside the primary key: a
-- redelivered PieceReadyReported never conflicted and a piece could be put on
-- two manifests' worth of work. Partitioned by the event's own UUIDv7 time, a
-- redelivery always lands on its first copy.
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

-- One partition per IST month, August 2026 to December 2027, bounded by the
-- first UUIDv7 of its IST midnight; each key renamed as it is made (§11).
DO $$ DECLARE m date := DATE '2026-08-01'; p text; BEGIN
  WHILE m <= DATE '2027-12-01' LOOP
    p := 'processed_event_' || to_char(m, 'YYYY_MM');
    EXECUTE format('CREATE TABLE app.%I PARTITION OF app.processed_event '
      'FOR VALUES FROM (%L) TO (%L)', p,
      app.uuidv7_floor(m::timestamp AT TIME ZONE 'Asia/Kolkata'),
      app.uuidv7_floor((m + interval '1 month')::timestamp
                       AT TIME ZONE 'Asia/Kolkata'));
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', p || '_pkey', p || '_pk');
    m := m + interval '1 month';
  END LOOP; END $$;

-- ===========================================================================
-- Triggers · counters, freezes and set-once columns
-- ===========================================================================

-- The manifest freeze. A sealed manifest is what makes reconciliation mean
-- anything; if lines can still be added, "expected" is whatever somebody typed
-- after the fact. The expected block freezes at seal; the arrival block is
-- written afterwards, once. This is DM-07's gi_registration pattern applied to
-- a row whose two halves have different lifetimes.
CREATE FUNCTION app.manifest_line_freeze() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE parent_state text;
BEGIN
  SELECT b.state INTO parent_state FROM app.batch b
   WHERE b.batch_id = COALESCE(NEW.batch_id, OLD.batch_id);

  IF TG_OP = 'INSERT' THEN
    IF parent_state NOT IN ('draft','open') THEN
      RAISE EXCEPTION
        'KLK.MANIFEST_SEALED: cannot add a line to a batch in state %',
        parent_state USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF parent_state NOT IN ('draft','open') THEN
      RAISE EXCEPTION
        'KLK.MANIFEST_SEALED: cannot remove a line from a batch in state %',
        parent_state USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;

  -- UPDATE. Every expected-block column is frozen once the batch leaves 'open'.
  IF parent_state NOT IN ('draft','open') THEN
    IF (NEW.batch_id, NEW.piece_id, NEW.piece_ref, NEW.line_kind, NEW.artisan_id,
        NEW.order_id, NEW.declared_weight_g, NEW.receipt_ref)
       IS DISTINCT FROM
       (OLD.batch_id, OLD.piece_id, OLD.piece_ref, OLD.line_kind, OLD.artisan_id,
        OLD.order_id, OLD.declared_weight_g, OLD.receipt_ref) THEN
      RAISE EXCEPTION
        'KLK.MANIFEST_SEALED: the expected block is frozen at seal (batch state %)',
        parent_state USING ERRCODE = '23514';
    END IF;
  END IF;

  -- The arrival outcome is set once. A reconciliation that can be re-run to a
  -- different answer is not evidence of anything.
  IF OLD.arrival_outcome IS NOT NULL
     AND NEW.arrival_outcome IS DISTINCT FROM OLD.arrival_outcome THEN
    RAISE EXCEPTION
      'KLK.ARRIVAL_SET_ONCE: arrival outcome % cannot be changed to %',
      OLD.arrival_outcome, NEW.arrival_outcome USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END $$;

CREATE TRIGGER manifest_line_freeze_t
  BEFORE INSERT OR UPDATE OR DELETE ON app.manifest_line
  FOR EACH ROW EXECUTE FUNCTION app.manifest_line_freeze();
ALTER TABLE app.manifest_line ENABLE ALWAYS TRIGGER manifest_line_freeze_t;

-- manifest_line_count, so "a batch cannot be sealed empty" is a CHECK.
CREATE FUNCTION app.manifest_line_count_sync() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE app.batch SET manifest_line_count = manifest_line_count + 1
     WHERE batch_id = NEW.batch_id;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 0 THEN
      RAISE EXCEPTION 'KLK.COUNTER_MISSING: no batch row for %', NEW.batch_id
        USING ERRCODE = '23503';
    END IF;
    RETURN NEW;
  ELSE
    UPDATE app.batch SET manifest_line_count = manifest_line_count - 1
     WHERE batch_id = OLD.batch_id;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 0 THEN
      RAISE EXCEPTION 'KLK.COUNTER_MISSING: no batch row for %', OLD.batch_id
        USING ERRCODE = '23503';
    END IF;
    RETURN OLD;
  END IF;
END $$;

CREATE TRIGGER manifest_line_count_t
  AFTER INSERT OR DELETE ON app.manifest_line
  FOR EACH ROW EXECUTE FUNCTION app.manifest_line_count_sync();
ALTER TABLE app.manifest_line ENABLE ALWAYS TRIGGER manifest_line_count_t;

-- open_discrepancy_count, so "cannot close with an open discrepancy" is a CHECK
-- on the batch rather than a query somebody has to remember to run.
CREATE FUNCTION app.discrepancy_count_sync() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE delta integer := 0; n integer;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status = 'open' THEN
    delta := 1;
  ELSIF TG_OP = 'UPDATE' THEN
    delta := (CASE WHEN NEW.status = 'open' THEN 1 ELSE 0 END)
           - (CASE WHEN OLD.status = 'open' THEN 1 ELSE 0 END);
  ELSIF TG_OP = 'DELETE' AND OLD.status = 'open' THEN
    delta := -1;
  END IF;

  IF delta <> 0 THEN
    UPDATE app.batch
       SET open_discrepancy_count = open_discrepancy_count + delta
     WHERE batch_id = COALESCE(NEW.batch_id, OLD.batch_id);
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 0 THEN
      RAISE EXCEPTION 'KLK.COUNTER_MISSING: no batch row for discrepancy'
        USING ERRCODE = '23503';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

CREATE TRIGGER discrepancy_count_t
  AFTER INSERT OR UPDATE OR DELETE ON app.discrepancy
  FOR EACH ROW EXECUTE FUNCTION app.discrepancy_count_sync();
ALTER TABLE app.discrepancy ENABLE ALWAYS TRIGGER discrepancy_count_t;

-- freight_total_minor and freight_allocated_minor, the two numbers the close
-- CHECK compares.
CREATE FUNCTION app.freight_total_sync() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE n integer; add_minor bigint := 0; sub_minor bigint := 0; target uuid;
BEGIN
  -- NEW is unassigned on DELETE and OLD on INSERT; referencing the wrong one
  -- raises inside plpgsql rather than evaluating to null, so branch first.
  IF TG_OP IN ('INSERT','UPDATE') THEN
    add_minor := NEW.amount_minor; target := NEW.batch_id;
  END IF;
  IF TG_OP IN ('UPDATE','DELETE') THEN
    sub_minor := OLD.amount_minor; target := OLD.batch_id;
  END IF;
  UPDATE app.batch
     SET freight_total_minor = freight_total_minor + add_minor - sub_minor
   WHERE batch_id = target;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN
    RAISE EXCEPTION 'KLK.COUNTER_MISSING: no batch row for freight'
      USING ERRCODE = '23503';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

CREATE TRIGGER freight_total_t
  AFTER INSERT OR UPDATE OR DELETE ON app.inbound_freight
  FOR EACH ROW EXECUTE FUNCTION app.freight_total_sync();
ALTER TABLE app.inbound_freight ENABLE ALWAYS TRIGGER freight_total_t;

CREATE FUNCTION app.freight_allocated_sync() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE n integer; add_minor bigint := 0; sub_minor bigint := 0; target uuid;
BEGIN
  IF TG_OP IN ('INSERT','UPDATE') THEN
    add_minor := COALESCE(NEW.freight_share_minor, 0); target := NEW.batch_id;
  END IF;
  IF TG_OP IN ('UPDATE','DELETE') THEN
    sub_minor := COALESCE(OLD.freight_share_minor, 0); target := OLD.batch_id;
  END IF;
  IF add_minor = sub_minor THEN RETURN COALESCE(NEW, OLD); END IF;
  UPDATE app.batch
     SET freight_allocated_minor = freight_allocated_minor + add_minor - sub_minor
   WHERE batch_id = target;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN
    RAISE EXCEPTION 'KLK.COUNTER_MISSING: no batch row for allocation'
      USING ERRCODE = '23503';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

CREATE TRIGGER freight_allocated_t
  AFTER INSERT OR UPDATE OR DELETE ON app.manifest_line
  FOR EACH ROW EXECUTE FUNCTION app.freight_allocated_sync();
ALTER TABLE app.manifest_line ENABLE ALWAYS TRIGGER freight_allocated_t;

-- The batch transition guard. The matrix in §06 of the document, enforced.
CREATE FUNCTION app.batch_transition_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE ok boolean;
BEGIN
  IF NEW.state = OLD.state THEN RETURN NEW; END IF;
  ok := (OLD.state, NEW.state) IN (
    ('draft','open'), ('draft','cancelled'), ('open','sealed'),
    ('open','cancelled'), ('sealed','dispatched'), ('dispatched','in_transit'),
    ('in_transit','arrived'), ('arrived','reconciling'),
    ('reconciling','disputed'), ('disputed','reconciling'),
    ('reconciling','reconciled'), ('reconciled','closed')
  );
  IF NOT ok THEN
    RAISE EXCEPTION 'KLK.BATCH_TRANSITION: % -> % is not a transition',
      OLD.state, NEW.state USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER batch_transition_t
  BEFORE UPDATE OF state ON app.batch
  FOR EACH ROW EXECUTE FUNCTION app.batch_transition_guard();
ALTER TABLE app.batch ENABLE ALWAYS TRIGGER batch_transition_t;

-- A departure slot is consumed by at most one batch, and a suppressed slot
-- cannot host one at all. The unique constraint gives the first half; this
-- gives the second, which is D-27's closure windows made non-negotiable.
CREATE FUNCTION app.batch_departure_usable() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE d record;
BEGIN
  SELECT * INTO d FROM app.batch_departure
   WHERE batch_departure_id = NEW.batch_departure_id;
  IF d.status = 'suppressed' THEN
    RAISE EXCEPTION
      'KLK.CLUSTER_CLOSED: departure % is suppressed (%)',
      d.departure_date, d.suppression_reason USING ERRCODE = '23514';
  END IF;
  IF d.cluster_id <> NEW.cluster_id THEN
    RAISE EXCEPTION
      'KLK.DEPARTURE_CLUSTER_MISMATCH: slot belongs to another cluster'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER batch_departure_usable_t
  BEFORE INSERT OR UPDATE OF batch_departure_id, cluster_id ON app.batch
  FOR EACH ROW EXECUTE FUNCTION app.batch_departure_usable();
ALTER TABLE app.batch ENABLE ALWAYS TRIGGER batch_departure_usable_t;

-- ===========================================================================
-- Grants (DM-00 §11's matrix by table class)
-- ===========================================================================
-- mutable
GRANT SELECT, INSERT, UPDATE, DELETE ON
  app.cluster_closure, app.batch_departure, app.batch, app.manifest_line,
  app.discrepancy, app.inbound_freight, app.pincode_serviceability,
  app.consignment
TO kalakar_logistics_app;

-- reference: the app reads and cannot write. A courier list or a status
-- vocabulary widened at runtime by the service that must obey it is not a
-- vocabulary.
GRANT SELECT ON app.courier, app.tracking_status_map, app.rate_card_version
TO kalakar_logistics_app;

-- append_only
GRANT SELECT, INSERT ON app.serviceability_sync, app.tracking_event
TO kalakar_logistics_app;
GRANT SELECT, INSERT ON app.tracking_event_once TO kalakar_logistics_app;
-- Each tracking_event month is granted by app.add_tracking_event_month.

-- outbox: explicitly exempt from §11's revocation.
GRANT SELECT, INSERT, UPDATE, DELETE ON app.outbox TO kalakar_logistics_app;

-- processed_event: insert and select only; the purge is a partition drop.
GRANT SELECT, INSERT ON app.processed_event TO kalakar_logistics_app;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT c.relname FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
            WHERE i.inhparent = 'app.processed_event'::regclass LOOP
    EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_logistics_app',
                   r.relname);
  END LOOP; END $$;

REVOKE UPDATE, DELETE, TRUNCATE ON app.serviceability_sync, app.tracking_event
  FROM PUBLIC, kalakar_logistics_app, kalakar_logistics_migrator;
REVOKE UPDATE, DELETE, TRUNCATE ON app.tracking_event_once
  FROM PUBLIC, kalakar_logistics_app, kalakar_logistics_migrator;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON
  app.courier, app.tracking_status_map, app.rate_card_version
  FROM PUBLIC, kalakar_logistics_app;

GRANT USAGE ON SCHEMA app TO kalakar_logistics_app;

RESET ROLE;
