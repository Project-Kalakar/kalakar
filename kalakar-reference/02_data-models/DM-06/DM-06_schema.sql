-- ===========================================================================
-- KALAKAR · DM-06 PIECE & SIBLING SETS · SVC-03 · database kalakar_piece
-- Executed against PostgreSQL 16. Conventions: DM-00 revision 2.4.
-- Revision 1.1 of this file: §15 processed_event in its 1.6 form; the outbox's
-- audit exception, its seven events and their keys; partition names Gate 4 can
-- pass; a made-to-order piece created on ENG-06's command with a way to reach
-- dispatch; the availability mirror applied, skipped or held by DM-11's gapless
-- per-piece sequence; and a listed piece's photograph approved by Media.
-- Run as a superuser or as kalakar_piece_migrator against an empty database.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 00 · BOOTSTRAP  (DM-00 §10, verbatim shape)
-- ---------------------------------------------------------------------------
CREATE ROLE kalakar_piece_owner NOLOGIN NOINHERIT;
CREATE ROLE kalakar_piece_migrator LOGIN NOINHERIT IN ROLE kalakar_piece_owner;
CREATE ROLE kalakar_piece_app LOGIN NOINHERIT;

CREATE SCHEMA app AUTHORIZATION kalakar_piece_owner;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO kalakar_piece_app, kalakar_piece_migrator;
ALTER DEFAULT PRIVILEGES FOR ROLE kalakar_piece_owner IN SCHEMA app
  REVOKE ALL ON TABLES FROM PUBLIC;

CREATE EXTENSION IF NOT EXISTS btree_gist;

SET ROLE kalakar_piece_owner;

-- The append-only guard (DM-00 §11). One function, every guarded relation.
CREATE FUNCTION app.deny_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'KLK.APPEND_ONLY_VIOLATION: % on %', TG_OP, TG_TABLE_NAME
    USING ERRCODE = '42501';
END $$;

-- ---------------------------------------------------------------------------
-- T-06.01 · piece_state  ·  reference, seeded  ·  §03
-- The twelve commercial states of blueprint §12. Three booleans travel onto
-- the piece row by composite FK, so rules about a state are CHECKs there.
-- ---------------------------------------------------------------------------
CREATE TABLE app.piece_state (
  state                text COLLATE "C" NOT NULL,
  ordinal              integer NOT NULL,        -- happy-path reading order only
  is_terminal          boolean NOT NULL,        -- no outgoing transition exists
  requires_reason      boolean NOT NULL,        -- reason code mandatory on entry
  requires_publication boolean NOT NULL,        -- ref + asset + price must exist
  description          text NOT NULL,
  CONSTRAINT piece_state_pk PRIMARY KEY (state),
  CONSTRAINT piece_state_ordinal_uq UNIQUE (ordinal),
  -- Targets for the composite foreign keys the piece row uses.
  CONSTRAINT piece_state_rules_uq
    UNIQUE (state, requires_reason, requires_publication),
  CONSTRAINT piece_state_terminal_uq UNIQUE (state, is_terminal),
  CONSTRAINT piece_state_lower CHECK (state = lower(state)),
  -- A terminal state that demanded publication would be unreachable nonsense.
  CONSTRAINT piece_state_terminal_not_published
    CHECK (NOT (is_terminal AND requires_publication))
);

-- ---------------------------------------------------------------------------
-- T-06.02 · piece_state_transition  ·  reference, seeded  ·  §03
-- The transition matrix as data. The app role holds SELECT only, so the state
-- machine cannot be widened at runtime by the service that obeys it.
-- ---------------------------------------------------------------------------
CREATE TABLE app.piece_state_transition (
  from_state       text COLLATE "C" NOT NULL,
  to_state         text COLLATE "C" NOT NULL,
  from_is_terminal boolean NOT NULL,     -- pinned by composite FK below
  trigger_event    text COLLATE "C" NOT NULL,   -- what causes it, for reading
  guard_key        text COLLATE "C" NULL,       -- dispatched in the trigger
  emits            text COLLATE "C" NOT NULL,   -- event type published (§04)
  note             text NOT NULL,
  CONSTRAINT piece_state_transition_pk PRIMARY KEY (from_state, to_state),
  CONSTRAINT piece_state_transition_from_fk
    FOREIGN KEY (from_state, from_is_terminal)
    REFERENCES app.piece_state (state, is_terminal) ON UPDATE CASCADE,
  CONSTRAINT piece_state_transition_to_fk
    FOREIGN KEY (to_state) REFERENCES app.piece_state (state) ON UPDATE CASCADE,
  -- The matrix cannot contain a way out of a terminal state.
  CONSTRAINT piece_state_transition_from_not_terminal
    CHECK (NOT from_is_terminal),
  CONSTRAINT piece_state_transition_not_self CHECK (from_state <> to_state),
  CONSTRAINT piece_state_transition_guard
    CHECK (guard_key IS NULL OR guard_key IN
      ('reservation_evidence', 'hub_return_cycle', 'commission_bound')),
  CONSTRAINT piece_state_transition_emits
    CHECK (emits ~ '^[A-Z][A-Za-z]+$')
);

-- ---------------------------------------------------------------------------
-- T-06.03 · piece_location_transition  ·  reference, seeded  ·  §04
-- The location axis, independent of state by rule. No value here names a
-- commercial outcome and no state names a place; that is the whole design.
-- ---------------------------------------------------------------------------
CREATE TABLE app.piece_location_transition (
  from_location text COLLATE "C" NOT NULL,
  to_location   text COLLATE "C" NOT NULL,
  leg           text COLLATE "C" NOT NULL,
  note          text NOT NULL,
  CONSTRAINT piece_location_transition_pk PRIMARY KEY (from_location, to_location),
  CONSTRAINT piece_location_transition_not_self
    CHECK (from_location <> to_location),
  CONSTRAINT piece_location_transition_from CHECK (from_location IN
    ('with_artisan', 'in_transit_inbound', 'at_hub', 'with_courier',
     'with_customer', 'in_transit_return', 'unknown')),
  CONSTRAINT piece_location_transition_to CHECK (to_location IN
    ('with_artisan', 'in_transit_inbound', 'at_hub', 'with_courier',
     'with_customer', 'in_transit_return', 'unknown')),
  CONSTRAINT piece_location_transition_leg CHECK (leg IN
    ('inbound', 'outbound', 'return', 'rejection', 'loss', 'recovery'))
);

-- ---------------------------------------------------------------------------
-- T-06.04 · rule_version  ·  DM-00 §19 primitive  ·  §09
-- Instantiated here for rule_set 'hold.rules' only: the four hub-hold rules
-- and their precedence. SVC-03 owns the classification, so it owns the rules.
-- ---------------------------------------------------------------------------
CREATE TABLE app.rule_version (
  rule_version_id uuid NOT NULL,
  rule_set        text COLLATE "C" NOT NULL,
  version_no      integer NOT NULL,
  effective_from  timestamptz NOT NULL,
  effective_to    timestamptz NULL,
  body            jsonb NOT NULL,
  status          text COLLATE "C" NOT NULL DEFAULT 'draft',
  created_by      text COLLATE "C" NOT NULL,
  approved_by     text COLLATE "C" NULL,
  created_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT rule_version_pk PRIMARY KEY (rule_version_id),
  CONSTRAINT rule_version_no_uq UNIQUE (rule_set, version_no),
  CONSTRAINT rule_version_status
    CHECK (status IN ('draft', 'active', 'superseded')),
  CONSTRAINT rule_version_window
    CHECK (effective_to IS NULL OR effective_to > effective_from),
  CONSTRAINT rule_version_approval
    CHECK (status <> 'active' OR approved_by IS NOT NULL),
  CONSTRAINT rule_version_set CHECK (rule_set IN ('hold.rules')),
  CONSTRAINT rule_version_no_overlap_ex EXCLUDE USING gist (
    rule_set WITH =,
    tstzrange(effective_from, effective_to) WITH &&
  ) WHERE (status <> 'draft')
);

-- ---------------------------------------------------------------------------
-- T-06.05 · sibling_set  ·  mutable  ·  §06
-- A group of near-identical pieces by one artisan in one craft, carrying the
-- single price a quantity listing needs. Deliberately carries NO member count
-- (DM-00 §12 rule 2): "N available" is SVC-08's to compute, never ours.
-- ---------------------------------------------------------------------------
CREATE TABLE app.sibling_set (
  sibling_set_id   uuid NOT NULL,
  display_id       text COLLATE "C" NOT NULL,      -- sibset_… (DM-00 §06)
  artisan_id       uuid NOT NULL,     -- cross-service ref → SVC-02, no FK (§9)
  craft_id         uuid NOT NULL,     -- cross-service ref → SVC-05, no FK (§9)
  design_label     text COLLATE "C" NOT NULL,      -- internal, ops-facing only
  shop_price_minor bigint NOT NULL,               -- the one price for the set
  currency_code    text COLLATE "C" NOT NULL DEFAULT 'INR',
  status           text COLLATE "C" NOT NULL DEFAULT 'open',
  is_synthetic     boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at       timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT sibling_set_pk PRIMARY KEY (sibling_set_id),
  CONSTRAINT sibling_set_display_uq UNIQUE (display_id),
  CONSTRAINT sibling_set_display_prefix CHECK (display_id LIKE 'sibset\_%'),
  CONSTRAINT sibling_set_status CHECK (status IN ('open', 'closed')),
  CONSTRAINT sibling_set_currency CHECK (char_length(currency_code) = 3),
  CONSTRAINT sibling_set_price_positive CHECK (shop_price_minor > 0),
  CONSTRAINT sibling_set_price_whole_rupees
    CHECK (shop_price_minor % 100 = 0),
  CONSTRAINT sibling_set_label_present CHECK (btrim(design_label) <> ''),
  -- The target of the piece's composite foreign key. Every column in it is a
  -- fact a member may not disagree with.
  CONSTRAINT sibling_set_membership_uq UNIQUE
    (sibling_set_id, artisan_id, craft_id, shop_price_minor,
     currency_code, is_synthetic)
);

-- ---------------------------------------------------------------------------
-- T-06.06 · piece  ·  mutable, state machine  ·  §05
-- The entity everything else keys off (D-05).
-- ---------------------------------------------------------------------------
CREATE TABLE app.piece (
  piece_id                 uuid NOT NULL,           -- UUIDv7, app-generated
  display_id               text COLLATE "C" NOT NULL,        -- piece_…
  verification_ref         text COLLATE "C" NULL,   -- projection ← SVC-04 §07
  artisan_id               uuid NOT NULL,   -- cross-service ref → SVC-02
  craft_id                 uuid NOT NULL,   -- cross-service ref → SVC-05
  cluster_id               uuid NOT NULL,   -- cross-service ref → SVC-02
  sibling_set_id           uuid NULL,       -- same database, real FK (§9)

  state                    text COLLATE "C" NOT NULL DEFAULT 'draft',
  state_requires_reason      boolean NOT NULL DEFAULT false,   -- pinned by FK
  state_requires_publication boolean NOT NULL DEFAULT false,   -- pinned by FK
  state_reason_code        text COLLATE "C" NULL,
  state_changed_at         timestamptz NOT NULL DEFAULT clock_timestamp(),

  location                 text COLLATE "C" NOT NULL DEFAULT 'with_artisan',
  location_changed_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  has_been_at_hub          boolean NOT NULL DEFAULT false,     -- set once, D-25
  last_with_artisan_at     timestamptz NULL,   -- proves the rework cycle (§03)

  stock_posture            text COLLATE "C" NOT NULL,
  hold_rule                text COLLATE "C" NULL,
  hold_rule_version_ref    uuid NULL,          -- same database, real FK (§09)

  agreed_payout_minor      bigint NULL,        -- null = not yet agreed (§8)
  payout_rate_version_ref  uuid NULL,          -- cross-service ref → SVC-02
  shop_price_minor         bigint NULL,
  pricing_rule_version_ref uuid NULL,          -- cross-service ref → ENG-03
  currency_code            text COLLATE "C" NOT NULL DEFAULT 'INR',

  length_mm                integer NULL,
  width_mm                 integer NULL,
  height_mm                integer NULL,
  weight_g                 integer NULL,

  primary_asset_ref        uuid NULL,          -- cross-service ref → SVC-07
  reservation_ref          uuid NULL,          -- cross-service ref → SVC-08
  availability_event_id    uuid NULL,          -- the event that moved it
  availability_event_seq   bigint NOT NULL DEFAULT 0,   -- mirror high-water
  last_ready_reported_at   timestamptz NULL,

  is_synthetic             boolean NOT NULL DEFAULT false,
  created_at               timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at               timestamptz NOT NULL DEFAULT clock_timestamp(),

  CONSTRAINT piece_pk PRIMARY KEY (piece_id),
  CONSTRAINT piece_display_uq UNIQUE (display_id),
  CONSTRAINT piece_display_prefix CHECK (display_id LIKE 'piece\_%'),

  -- The state's own rules travel onto the row, so they can be CHECKed here.
  CONSTRAINT piece_state_fk
    FOREIGN KEY (state, state_requires_reason, state_requires_publication)
    REFERENCES app.piece_state (state, requires_reason, requires_publication)
    ON UPDATE CASCADE,
  CONSTRAINT piece_terminal_reason
    CHECK (NOT state_requires_reason OR state_reason_code IS NOT NULL),
  CONSTRAINT piece_reason_code_form
    CHECK (state_reason_code IS NULL OR state_reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  -- A listed or later piece has a resolving reference, a photograph, a price.
  CONSTRAINT piece_publication_ready
    CHECK (NOT state_requires_publication OR (verification_ref IS NOT NULL
       AND primary_asset_ref IS NOT NULL AND shop_price_minor IS NOT NULL)),

  CONSTRAINT piece_location CHECK (location IN
    ('with_artisan', 'in_transit_inbound', 'at_hub', 'with_courier',
     'with_customer', 'in_transit_return', 'unknown')),
  -- D-25: every piece passes through the hub. No exceptions.
  CONSTRAINT piece_hub_before_dispatch
    CHECK (state NOT IN ('dispatched', 'delivered', 'returned')
           OR has_been_at_hub),

  CONSTRAINT piece_stock_posture CHECK (stock_posture IN
    ('hub_held', 'village_held', 'made_to_order')),
  CONSTRAINT piece_hold_rule CHECK (hold_rule IS NULL OR hold_rule IN
    ('proven_seller', 'corporate_stock', 'fragile', 'high_value')),
  -- Hub-held exactly when a hub-hold rule fired, and never otherwise.
  CONSTRAINT piece_hold_matches_posture
    CHECK ((hold_rule IS NOT NULL) = (stock_posture = 'hub_held')),
  CONSTRAINT piece_hold_pinned
    CHECK ((hold_rule IS NULL) = (hold_rule_version_ref IS NULL)),
  CONSTRAINT piece_hold_rule_fk FOREIGN KEY (hold_rule_version_ref)
    REFERENCES app.rule_version (rule_version_id),

  CONSTRAINT piece_currency CHECK (char_length(currency_code) = 3),
  CONSTRAINT piece_payout_whole_rupees
    CHECK (agreed_payout_minor IS NULL OR agreed_payout_minor % 100 = 0),
  CONSTRAINT piece_payout_positive
    CHECK (agreed_payout_minor IS NULL OR agreed_payout_minor > 0),
  CONSTRAINT piece_price_whole_rupees
    CHECK (shop_price_minor IS NULL OR shop_price_minor % 100 = 0),
  CONSTRAINT piece_price_positive
    CHECK (shop_price_minor IS NULL OR shop_price_minor > 0),
  CONSTRAINT piece_payout_pinned
    CHECK ((agreed_payout_minor IS NULL) = (payout_rate_version_ref IS NULL)),
  CONSTRAINT piece_price_pinned
    CHECK ((shop_price_minor IS NULL) = (pricing_rule_version_ref IS NULL)),
  -- A piece is never offered for less than the maker is owed for it.
  CONSTRAINT piece_price_covers_payout
    CHECK (shop_price_minor IS NULL OR agreed_payout_minor IS NULL
           OR shop_price_minor >= agreed_payout_minor),

  CONSTRAINT piece_dimensions_together CHECK (
    (length_mm IS NULL) = (width_mm IS NULL)
    AND (width_mm IS NULL) = (height_mm IS NULL)),
  CONSTRAINT piece_dimensions_positive CHECK (
    (length_mm IS NULL OR length_mm > 0) AND (width_mm IS NULL OR width_mm > 0)
    AND (height_mm IS NULL OR height_mm > 0)),
  CONSTRAINT piece_weight_positive CHECK (weight_g IS NULL OR weight_g > 0),

  -- DM-00 §12 rule 1: reserved and sold are mirrored, never authored.
  CONSTRAINT piece_reservation_binding CHECK (CASE
    WHEN state IN ('reserved', 'sold') THEN reservation_ref IS NOT NULL
    WHEN state IN ('draft', 'documented', 'listed') THEN reservation_ref IS NULL
    ELSE true END),
  CONSTRAINT piece_reservation_evidence
    CHECK (reservation_ref IS NULL OR availability_event_id IS NOT NULL),
  CONSTRAINT piece_availability_seq CHECK (availability_event_seq >= 0),
  CONSTRAINT piece_availability_seq_present
    CHECK ((availability_event_id IS NULL) = (availability_event_seq = 0)),

  -- A member may not disagree with its set about maker, craft, price or class.
  CONSTRAINT piece_sibling_priced
    CHECK (sibling_set_id IS NULL OR shop_price_minor IS NOT NULL),
  CONSTRAINT piece_sibling_set_fk FOREIGN KEY
    (sibling_set_id, artisan_id, craft_id, shop_price_minor,
     currency_code, is_synthetic)
    REFERENCES app.sibling_set
    (sibling_set_id, artisan_id, craft_id, shop_price_minor,
     currency_code, is_synthetic) ON UPDATE CASCADE
);

CREATE UNIQUE INDEX piece_verification_ref_uq
  ON app.piece (verification_ref) WHERE verification_ref IS NOT NULL;

-- Revision 1.1. DM-18 §11: a made-to-order piece is created on ENG-06's
-- create_pieces command at acceptance, in draft, with the artisan, one per
-- unit, and is never listed or reserved: the commission is its binding. Added
-- last so the column order of revision 1.0 is unchanged. One-directional
-- rules, never a biconditional over two columns (DM-08).
ALTER TABLE app.piece
  ADD COLUMN commission_id      uuid    NULL,  -- cross-service ref -> ENG-06, no FK
  ADD COLUMN commission_unit_no integer NULL,  -- which unit of the commission
  ADD CONSTRAINT piece_commission_has_unit
    CHECK (commission_id IS NULL OR commission_unit_no IS NOT NULL),
  ADD CONSTRAINT piece_unit_has_commission
    CHECK (commission_unit_no IS NULL OR commission_id IS NOT NULL),
  ADD CONSTRAINT piece_commission_unit_positive
    CHECK (commission_unit_no IS NULL OR commission_unit_no >= 1),
  ADD CONSTRAINT piece_commission_is_made_to_order
    CHECK (commission_id IS NULL OR stock_posture = 'made_to_order'),
  ADD CONSTRAINT piece_made_to_order_has_commission
    CHECK (stock_posture <> 'made_to_order' OR commission_id IS NOT NULL),
  -- Never offered to anyone else (DM-18 §11): no catalogue state, ever.
  ADD CONSTRAINT piece_commission_never_offered
    CHECK (commission_id IS NULL OR state NOT IN ('listed', 'reserved', 'sold'));

-- A resumed create_pieces re-sends its key; unit n of a commission is one
-- piece however often the command arrives (DM-03 v1.1's advance precedent).
CREATE UNIQUE INDEX piece_one_per_commission_unit_uq
  ON app.piece (commission_id, commission_unit_no) WHERE commission_id IS NOT NULL;

-- Revision 1.1. DM-15 §11: the primary photograph must have passed Media's
-- review before the piece is offered. AssetApproved records which asset was
-- approved and by which event; AssetWithdrawn and AssetErased clear both, and
-- a listed piece is unlisted in the same transaction, because a listed piece
-- with no approved photograph is refused.
ALTER TABLE app.piece
  ADD COLUMN primary_asset_approved_id       uuid NULL,  -- the asset approved
  ADD COLUMN primary_asset_approval_event_id uuid NULL,  -- AssetApproved
  ADD CONSTRAINT piece_asset_approval_is_current
    CHECK (primary_asset_approved_id IS NULL
           OR primary_asset_approved_id = primary_asset_ref),
  ADD CONSTRAINT piece_asset_approval_has_event
    CHECK (primary_asset_approved_id IS NULL
           OR primary_asset_approval_event_id IS NOT NULL),
  ADD CONSTRAINT piece_asset_event_has_approval
    CHECK (primary_asset_approval_event_id IS NULL
           OR primary_asset_approved_id IS NOT NULL),
  ADD CONSTRAINT piece_listed_asset_approved
    CHECK (state <> 'listed' OR primary_asset_approved_id IS NOT NULL);

-- Indexes. Each names the question it answers (DM-00 §04).
CREATE INDEX piece_by_sibling_set ON app.piece (sibling_set_id, state)
  WHERE sibling_set_id IS NOT NULL;         -- members of this set, and states
CREATE INDEX piece_by_artisan ON app.piece (artisan_id, state);
CREATE INDEX piece_by_state_and_location ON app.piece (state, location);
CREATE INDEX piece_village_stock_staleness
  ON app.piece (cluster_id, last_ready_reported_at)
  WHERE stock_posture = 'village_held';     -- the sixty-day unconfirmed sweep
CREATE INDEX piece_by_verification_lookup ON app.piece (craft_id)
  WHERE state = 'listed';                   -- catalogue rebuild by craft

-- ---------------------------------------------------------------------------
-- The transition guard. A guard needs the old row, so it cannot be a CHECK.
-- ENABLE ALWAYS, and asserted by the guard-trigger gate (DM-00 §11).
-- ---------------------------------------------------------------------------
CREATE FUNCTION app.enforce_piece_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE t record; s record;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'draft' THEN
      RAISE EXCEPTION 'KLK.PIECE_BAD_INITIAL_STATE: %', NEW.state
        USING ERRCODE = '23514';
    END IF;
    -- DM-18 §11: a commissioned piece is born with its maker.
    IF NEW.commission_id IS NOT NULL AND NEW.location <> 'with_artisan' THEN
      RAISE EXCEPTION 'KLK.COMMISSION_PIECE_NOT_WITH_ARTISAN: %', NEW.location
        USING ERRCODE = '23514';
    END IF;
    SELECT requires_reason, requires_publication INTO s
      FROM app.piece_state WHERE state = NEW.state;
    NEW.state_requires_reason      := s.requires_reason;
    NEW.state_requires_publication := s.requires_publication;
    IF NEW.location = 'at_hub' THEN NEW.has_been_at_hub := true; END IF;
    IF NEW.location = 'with_artisan' THEN
      NEW.last_with_artisan_at := clock_timestamp();
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.piece_id <> OLD.piece_id OR NEW.display_id <> OLD.display_id THEN
    RAISE EXCEPTION 'KLK.PIECE_IDENTITY_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  IF (NEW.commission_id, NEW.commission_unit_no) IS DISTINCT FROM
     (OLD.commission_id, OLD.commission_unit_no) THEN
    RAISE EXCEPTION 'KLK.PIECE_COMMISSION_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  IF OLD.verification_ref IS NOT NULL
     AND NEW.verification_ref IS DISTINCT FROM OLD.verification_ref THEN
    RAISE EXCEPTION 'KLK.VERIFICATION_REF_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  IF OLD.has_been_at_hub AND NOT NEW.has_been_at_hub THEN
    RAISE EXCEPTION 'KLK.HUB_HISTORY_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  -- Revision 1.1. DM-11's sequence is per piece and gapless, and one piece's
  -- events travel on several partitions (they are keyed by the reservation).
  -- The consumer applies the event at +1, skips one at or below, and holds one
  -- above in availability_event_held. Each failure has its own runbook.
  IF NEW.availability_event_seq < OLD.availability_event_seq THEN
    RAISE EXCEPTION 'KLK.AVAILABILITY_MIRROR_REGRESSION: % < %',
      NEW.availability_event_seq, OLD.availability_event_seq
      USING ERRCODE = '23514';
  END IF;
  IF NEW.availability_event_seq > OLD.availability_event_seq + 1 THEN
    RAISE EXCEPTION 'KLK.AVAILABILITY_SEQ_GAP: % after %; hold it until % arrives',
      NEW.availability_event_seq, OLD.availability_event_seq,
      OLD.availability_event_seq + 1 USING ERRCODE = '23514';
  END IF;
  IF (NEW.availability_event_seq = OLD.availability_event_seq + 1)
     <> (NEW.availability_event_id IS DISTINCT FROM OLD.availability_event_id) THEN
    RAISE EXCEPTION 'KLK.AVAILABILITY_EVENT_UNSEQUENCED: seq % event %',
      NEW.availability_event_seq, NEW.availability_event_id
      USING ERRCODE = '23514';
  END IF;

  IF NEW.location <> OLD.location THEN
    IF NOT EXISTS (SELECT 1 FROM app.piece_location_transition
                   WHERE from_location = OLD.location
                     AND to_location   = NEW.location) THEN
      RAISE EXCEPTION 'KLK.PIECE_LOCATION_FORBIDDEN: % -> %',
        OLD.location, NEW.location USING ERRCODE = '23514';
    END IF;
    NEW.location_changed_at := clock_timestamp();
    IF NEW.location = 'at_hub' THEN NEW.has_been_at_hub := true; END IF;
    IF NEW.location = 'with_artisan' THEN
      NEW.last_with_artisan_at := clock_timestamp();
    END IF;
  END IF;

  IF NEW.state <> OLD.state THEN
    SELECT * INTO t FROM app.piece_state_transition
      WHERE from_state = OLD.state AND to_state = NEW.state;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'KLK.PIECE_TRANSITION_FORBIDDEN: % -> %',
        OLD.state, NEW.state USING ERRCODE = '23514';
    END IF;
    IF t.guard_key = 'reservation_evidence'
       AND NEW.availability_event_id IS NOT DISTINCT FROM
           OLD.availability_event_id THEN
      RAISE EXCEPTION 'KLK.RESERVATION_EVIDENCE_REQUIRED: % -> %',
        OLD.state, NEW.state USING ERRCODE = '23514';
    END IF;
    IF t.guard_key = 'hub_return_cycle'
       AND NOT (NEW.location = 'at_hub'
                AND OLD.last_with_artisan_at IS NOT NULL
                AND OLD.last_with_artisan_at > OLD.state_changed_at) THEN
      RAISE EXCEPTION 'KLK.HUB_RETURN_CYCLE_REQUIRED: % -> %',
        OLD.state, NEW.state USING ERRCODE = '23514';
    END IF;
    IF t.guard_key = 'commission_bound' AND NEW.commission_id IS NULL THEN
      RAISE EXCEPTION 'KLK.COMMISSION_PIECE_REQUIRED: % -> %',
        OLD.state, NEW.state USING ERRCODE = '23514';
    END IF;
    SELECT requires_reason, requires_publication INTO s
      FROM app.piece_state WHERE state = NEW.state;
    NEW.state_requires_reason      := s.requires_reason;
    NEW.state_requires_publication := s.requires_publication;
    NEW.state_changed_at := clock_timestamp();
  END IF;

  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END $$;

CREATE TRIGGER piece_transition_guard BEFORE INSERT OR UPDATE ON app.piece
  FOR EACH ROW EXECUTE FUNCTION app.enforce_piece_transition();
ALTER TABLE app.piece ENABLE ALWAYS TRIGGER piece_transition_guard;

-- ---------------------------------------------------------------------------
-- T-06.07 · piece_tag  ·  mutable  ·  §07
-- The QR tag's physical lifecycle only. A tag carries no identifier of its
-- own; it encodes a URL containing piece.verification_ref, which never changes.
-- ---------------------------------------------------------------------------
CREATE TABLE app.piece_tag (
  piece_tag_id       uuid NOT NULL,
  piece_id           uuid NOT NULL,          -- same database, real FK (§09)
  tag_seq            integer NOT NULL,
  status             text COLLATE "C" NOT NULL DEFAULT 'active',
  printed_at         timestamptz NOT NULL DEFAULT clock_timestamp(),
  printed_by         text COLLATE "C" NOT NULL,
  retired_at         timestamptz NULL,
  retired_reason_code text COLLATE "C" NULL,
  CONSTRAINT piece_tag_pk PRIMARY KEY (piece_tag_id),
  CONSTRAINT piece_tag_seq_uq UNIQUE (piece_id, tag_seq),
  CONSTRAINT piece_tag_piece_fk FOREIGN KEY (piece_id)
    REFERENCES app.piece (piece_id),
  CONSTRAINT piece_tag_seq_positive CHECK (tag_seq >= 1),
  CONSTRAINT piece_tag_status CHECK (status IN
    ('active', 'replaced', 'damaged', 'destroyed')),
  CONSTRAINT piece_tag_retirement
    CHECK ((status = 'active') = (retired_at IS NULL)),
  CONSTRAINT piece_tag_retire_reason
    CHECK ((retired_at IS NULL) = (retired_reason_code IS NULL)),
  CONSTRAINT piece_tag_reason_form CHECK (retired_reason_code IS NULL
    OR retired_reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  CONSTRAINT piece_tag_retire_after_print
    CHECK (retired_at IS NULL OR retired_at >= printed_at)
);

-- One live tag per object. A reprint retires the old row and inserts a new one.
CREATE UNIQUE INDEX piece_tag_one_active
  ON app.piece_tag (piece_id) WHERE status = 'active';

-- ---------------------------------------------------------------------------
-- T-06.08 · piece_ready_report  ·  append-only, Shape A, hash on piece_id · §08
-- The artisan's own report that a village-held object is ready. Field-observed
-- (DM-00 §07): the device's claim is kept beside the server's, never instead.
-- ---------------------------------------------------------------------------
CREATE TABLE app.piece_ready_report (
  piece_ready_report_id uuid NOT NULL,
  piece_id              uuid NOT NULL,
  report_seq            integer NOT NULL,
  is_confirmed          boolean NOT NULL,   -- ready, or explicitly not ready
  reason_code           text COLLATE "C" NULL,
  cluster_id            uuid NOT NULL,
  actor                 text COLLATE "C" NOT NULL,   -- who performed it
  on_behalf_of          text COLLATE "C" NULL,       -- the artisan, if delegated
  observation_confidence text COLLATE "C" NOT NULL DEFAULT 'reported',
  occurred_at           timestamptz NOT NULL,
  client_occurred_at    timestamptz NULL,
  clock_offset_ms       bigint NULL,
  recorded_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT piece_ready_report_pk
    PRIMARY KEY (piece_id, piece_ready_report_id),
  CONSTRAINT piece_ready_report_seq_uq UNIQUE (piece_id, report_seq),
  CONSTRAINT piece_ready_report_seq_positive CHECK (report_seq >= 1),
  CONSTRAINT piece_ready_report_confidence
    CHECK (observation_confidence IN ('reported', 'confirmed')),
  -- A device time is exactly what makes a report 'reported' rather than
  -- 'confirmed'. The two may not be set independently of each other.
  CONSTRAINT piece_ready_report_confidence_pairing
    CHECK ((observation_confidence = 'reported') = (client_occurred_at IS NOT NULL)),
  CONSTRAINT piece_ready_report_offset_pairing
    CHECK ((client_occurred_at IS NULL) = (clock_offset_ms IS NULL)),
  -- DM-00 §07: ±72 hours around recorded_at. Outside it the report belongs in
  -- the ops exception queue with TIME.SKEW_EXCEEDED, never in this table.
  CONSTRAINT piece_ready_report_skew_window CHECK (
    occurred_at >= recorded_at - interval '72 hours'
    AND occurred_at <= recorded_at + interval '72 hours'),
  CONSTRAINT piece_ready_report_not_ready_reason
    CHECK (is_confirmed OR reason_code IS NOT NULL),
  CONSTRAINT piece_ready_report_reason_form CHECK (reason_code IS NULL
    OR reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  CONSTRAINT piece_ready_report_actor_form
    CHECK (actor ~ '^(user_|system:)'),
  CONSTRAINT piece_ready_report_delegation
    CHECK (on_behalf_of IS NULL OR on_behalf_of LIKE 'artisan\_%')
) PARTITION BY HASH (piece_id);

-- ---------------------------------------------------------------------------
-- T-06.09 · piece_condition_note · append-only, Shape A, hash on piece_id · §08
-- What was observed about the physical condition of this object, and when.
-- The record a return dispute turns on, so it is never edited: a correction
-- is a new row citing the one it supersedes (DM-00 §11).
-- ---------------------------------------------------------------------------
CREATE TABLE app.piece_condition_note (
  condition_note_id  uuid NOT NULL,
  piece_id           uuid NOT NULL,
  note_seq           integer NOT NULL,
  note_type          text COLLATE "C" NOT NULL,
  severity           text COLLATE "C" NOT NULL,
  reason_code        text COLLATE "C" NOT NULL,   -- structured, never free text
  detail             jsonb NOT NULL DEFAULT '{}'::jsonb,
  asset_ref          uuid NULL,          -- cross-service ref → SVC-07, no FK
  supersedes_note_id uuid NULL,          -- the correction chain (DM-00 §11)
  recorded_by        text COLLATE "C" NOT NULL,
  on_behalf_of       text COLLATE "C" NULL,
  observation_confidence text COLLATE "C" NOT NULL DEFAULT 'confirmed',
  occurred_at        timestamptz NOT NULL,
  recorded_at        timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT piece_condition_note_pk PRIMARY KEY (piece_id, condition_note_id),
  CONSTRAINT piece_condition_note_seq_uq UNIQUE (piece_id, note_seq),
  CONSTRAINT piece_condition_note_seq_positive CHECK (note_seq >= 1),
  CONSTRAINT piece_condition_note_type CHECK (note_type IN
    ('intake', 'damage', 'natural_variation', 'repair', 'return_inspection')),
  CONSTRAINT piece_condition_note_severity CHECK (severity IN
    ('none', 'cosmetic', 'minor', 'major')),
  CONSTRAINT piece_condition_note_reason_form
    CHECK (reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  CONSTRAINT piece_condition_note_no_self_supersede
    CHECK (supersedes_note_id IS NULL OR supersedes_note_id <> condition_note_id),
  -- Damage claimed without a photograph is an assertion, not evidence.
  CONSTRAINT piece_condition_note_damage_evidence
    CHECK (note_type <> 'damage' OR asset_ref IS NOT NULL),
  -- Natural variation is the thing the platform sells; it is never a defect.
  CONSTRAINT piece_condition_note_variation_not_defect
    CHECK (note_type <> 'natural_variation' OR severity = 'none'),
  CONSTRAINT piece_condition_note_confidence
    CHECK (observation_confidence IN ('reported', 'confirmed')),
  CONSTRAINT piece_condition_note_recorder_form
    CHECK (recorded_by ~ '^(user_|system:)')
) PARTITION BY HASH (piece_id);

-- A supersession must cite a note on the same object. PostgreSQL 12 and later
-- permit a foreign key onto a partitioned table when it carries the key.
ALTER TABLE app.piece_condition_note
  ADD CONSTRAINT piece_condition_note_supersedes_fk
  FOREIGN KEY (piece_id, supersedes_note_id)
  REFERENCES app.piece_condition_note (piece_id, condition_note_id);

-- The partition factory. All sixteen exist from the first migration: with hash
-- partitioning a missing remainder fails inserts unpredictably (DM-00 §11).
DO $$
DECLARE i int; n text; p text;
BEGIN
  FOREACH p IN ARRAY ARRAY['piece_ready_report', 'piece_condition_note'] LOOP
    FOR i IN 0..15 LOOP
      n := format('%s_p%s', p, lpad(i::text, 2, '0'));
      EXECUTE format('CREATE TABLE app.%I PARTITION OF app.%I
        FOR VALUES WITH (MODULUS 16, REMAINDER %s)', n, p, i);
      EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_piece_app', n);
      EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I
        FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()', n||'_ao', n);
      EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', n, n||'_ao');
    END LOOP;
    -- The parent needs its own guard. A statement trigger fires only for DML
    -- naming the relation it sits on, in both directions (DM-00 §11, App. A).
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I
      FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()', p||'_ao', p);
    EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', p, p||'_ao');
    EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_piece_app', p);
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON app.%I
      FROM PUBLIC, kalakar_piece_app, kalakar_piece_migrator', p);
  END LOOP;
END $$;

CREATE INDEX piece_ready_report_by_piece
  ON app.piece_ready_report (piece_id, report_seq DESC);
CREATE INDEX piece_condition_note_by_piece
  ON app.piece_condition_note (piece_id, note_seq DESC);

-- ---------- partition names (DM-00 §11) ----------
-- Revision 1.1. PostgreSQL names each partition's copy of a parent index
-- itself (piece_ready_report_p00_pkey, ..._piece_id_report_seq_key, ..._idx),
-- so the error a developer meets names nothing this document declares. Each
-- copy becomes <partition><the parent index's own suffix>:
-- piece_ready_report_p00_pk, _seq_uq, _by_piece. Renaming an index renames the
-- constraint it backs.
DO $nm$ DECLARE p record; BEGIN
  FOR p IN
    SELECT ci.relname AS child_index, cp.relname AS parent_index,
           ct.relname AS child_table, pt.relname AS parent_table
      FROM pg_inherits ix
      JOIN pg_class ci ON ci.oid = ix.inhrelid
      JOIN pg_class cp ON cp.oid = ix.inhparent
      JOIN pg_index i  ON i.indexrelid = ci.oid
      JOIN pg_class ct ON ct.oid = i.indrelid
      JOIN pg_index pi ON pi.indexrelid = cp.oid
      JOIN pg_class pt ON pt.oid = pi.indrelid
     WHERE cp.relnamespace = 'app'::regnamespace
       AND pt.relname IN ('piece_ready_report', 'piece_condition_note')
  LOOP
    IF left(p.parent_index, length(p.parent_table) + 1)
       <> p.parent_table || '_' THEN
      RAISE EXCEPTION 'index % is not named for its table', p.parent_index;
    END IF;
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', p.child_index,
      p.child_table || substr(p.parent_index, length(p.parent_table) + 1));
  END LOOP;
END $nm$;

-- The supersession key references a partitioned table, so PostgreSQL clones
-- it once per referenced partition and numbers the clones: _fkey, _fkey1 ...
-- _fkey15 (DM-00 2.3 §11). Each is named for the partition it references, so
-- the name says which one fired.
DO $fk$ DECLARE c record; BEGIN
  FOR c IN
    SELECT con.conname, r.relname AS target
      FROM pg_constraint con JOIN pg_class r ON r.oid = con.confrelid
     WHERE con.conrelid = 'app.piece_condition_note'::regclass
       AND con.contype = 'f' AND con.conname ~ '_fkey[0-9]*$'
  LOOP
    EXECUTE format('ALTER TABLE app.piece_condition_note RENAME CONSTRAINT %I TO %I',
      c.conname, 'piece_condition_note_supersedes_fk_'
        || regexp_replace(c.target, '^piece_condition_note_', ''));
  END LOOP;
END $fk$;

-- ---------------------------------------------------------------------------
-- T-06.10 · piece_submission  ·  mutable, state machine  ·  §12
-- D-28 schema readiness. Unused at launch; specified now so artisan
-- self-listing needs no surgery later.
-- ---------------------------------------------------------------------------
CREATE TABLE app.piece_submission (
  submission_id       uuid NOT NULL,
  artisan_id          uuid NOT NULL,     -- cross-service ref → SVC-02, no FK
  craft_id            uuid NOT NULL,     -- cross-service ref → SVC-05, no FK
  cluster_id          uuid NOT NULL,     -- cross-service ref → SVC-02, no FK
  status              text COLLATE "C" NOT NULL DEFAULT 'submitted',
  submitted_by        text COLLATE "C" NOT NULL,
  reviewed_by         text COLLATE "C" NULL,
  reason_code         text COLLATE "C" NULL,
  proposed_payout_minor bigint NULL,
  currency_code       text COLLATE "C" NOT NULL DEFAULT 'INR',
  asset_refs          jsonb NOT NULL DEFAULT '[]'::jsonb,
  piece_id            uuid NULL,         -- set on acceptance; same database FK
  is_synthetic        boolean NOT NULL DEFAULT false,
  submitted_at        timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT piece_submission_pk PRIMARY KEY (submission_id),
  CONSTRAINT piece_submission_piece_fk FOREIGN KEY (piece_id)
    REFERENCES app.piece (piece_id),
  CONSTRAINT piece_submission_piece_uq UNIQUE (piece_id),
  CONSTRAINT piece_submission_status CHECK (status IN
    ('submitted', 'under_review', 'accepted', 'rejected', 'withdrawn')),
  CONSTRAINT piece_submission_accepted_piece
    CHECK ((status = 'accepted') = (piece_id IS NOT NULL)),
  CONSTRAINT piece_submission_decided_reason
    CHECK (status NOT IN ('accepted', 'rejected')
           OR (reason_code IS NOT NULL AND reviewed_by IS NOT NULL)),
  -- Requester is never approver. The same rule as DM-05 §03, on the row.
  CONSTRAINT piece_submission_reviewer_differs
    CHECK (reviewed_by IS NULL OR reviewed_by <> submitted_by),
  CONSTRAINT piece_submission_reason_form CHECK (reason_code IS NULL
    OR reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  CONSTRAINT piece_submission_payout_whole_rupees
    CHECK (proposed_payout_minor IS NULL OR proposed_payout_minor % 100 = 0),
  CONSTRAINT piece_submission_currency CHECK (char_length(currency_code) = 3),
  CONSTRAINT piece_submission_assets CHECK (jsonb_typeof(asset_refs) = 'array')
);

CREATE INDEX piece_submission_queue
  ON app.piece_submission (cluster_id, submitted_at)
  WHERE status IN ('submitted', 'under_review');

-- ---------------------------------------------------------------------------
-- T-06.11 · outbox   ·  DM-00 §15, instantiated verbatim  ·  §13
-- ---------------------------------------------------------------------------
CREATE TABLE app.outbox (
  outbox_id      bigint GENERATED ALWAYS AS IDENTITY,
  event_id       uuid NOT NULL,
  aggregate_type text COLLATE "C" NOT NULL,
  aggregate_id   text COLLATE "C" NOT NULL,
  event_type     text COLLATE "C" NOT NULL,
  event_version  integer NOT NULL DEFAULT 1,
  topic          text COLLATE "C" NOT NULL,
  envelope       jsonb NOT NULL,
  status         text COLLATE "C" NOT NULL DEFAULT 'unsent',
  attempt_count  integer NOT NULL DEFAULT 0,
  last_error     text NULL,
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at        timestamptz NULL,
  CONSTRAINT outbox_pk PRIMARY KEY (outbox_id),
  CONSTRAINT outbox_event_uq UNIQUE (event_id),
  CONSTRAINT outbox_status CHECK (status IN ('unsent', 'sent', 'parked')),
  CONSTRAINT outbox_sent_at CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  -- Its own topic, and the audit topic for AuditRecorded alone (DM-00 2.2
  -- §15): the closed rule refused the one event every service must write.
  CONSTRAINT outbox_topic CHECK (
    topic = 'kalakar.supply.piece.v1'
    OR (topic = 'kalakar.platform.audit.v1'
        AND event_type = 'AuditRecorded' AND aggregate_type = 'audit_record'
        AND aggregate_id ~ '^audit_[0-7][0-9A-HJKMNP-TV-Z]{25}$')),
  -- Revision 1.1: the seven events DM-18 §13 lists, PieceReadyReported
  -- (amendment 22) among them.
  CONSTRAINT outbox_event_type CHECK (
    topic <> 'kalakar.supply.piece.v1' OR event_type IN (
      'PieceCreated','PieceListed','PieceStateChanged',
      'PieceLocationChanged','PieceRetired','PieceReadyReported',
      'SiblingSetChanged')),
  -- Each keyed by its own aggregate's display ID (DM-18 §13), so one object's
  -- events are one partition. This replaces revision 1.0's outbox_aggregate,
  -- which every event's key now implies.
  CONSTRAINT outbox_key_form CHECK (CASE
    WHEN event_type = 'SiblingSetChanged'
      THEN aggregate_type = 'sibling_set' AND aggregate_id LIKE 'sibset\_%'
    WHEN event_type IN ('PieceCreated','PieceListed','PieceStateChanged',
      'PieceLocationChanged','PieceRetired','PieceReadyReported')
      THEN aggregate_type = 'piece' AND aggregate_id LIKE 'piece\_%'
    ELSE true END)
);

CREATE INDEX outbox_sweep ON app.outbox (aggregate_id, outbox_id)
  WHERE status = 'unsent';

-- ---------------------------------------------------------------------------
-- T-06.12 · processed_event  ·  DM-00 §15, in its revision 1.6 form  ·  §13
-- Until v1.1 this table was partitioned by processed_at, a clock_timestamp()
-- default inside the primary key: a redelivered event carried a new value,
-- never conflicted, and was applied twice. Partitioned by the event's own
-- UUIDv7 time, a redelivery always lands on its first copy.
-- ---------------------------------------------------------------------------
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

-- One partition per IST month, August 2026 to December 2027, each bounded by
-- the first UUIDv7 of its IST midnight; a scheduled migration adds each month
-- ahead. Each partition's key is renamed and its guard added in the same
-- statement (DM-00 §11), so Gate 4 and Gate 3 hold for every month.
DO $pe$ DECLARE m date := DATE '2026-08-01'; p text; BEGIN
  WHILE m <= DATE '2027-12-01' LOOP
    p := 'processed_event_' || to_char(m, 'YYYY_MM');
    EXECUTE format('CREATE TABLE app.%I PARTITION OF app.processed_event '
      'FOR VALUES FROM (%L) TO (%L)', p,
      app.uuidv7_floor(m::timestamp AT TIME ZONE 'Asia/Kolkata'),
      app.uuidv7_floor((m + interval '1 month')::timestamp
                       AT TIME ZONE 'Asia/Kolkata'));
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', p || '_pkey', p || '_pk');
    EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_piece_app', p);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I '
      'FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()', p || '_ao', p);
    EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', p, p || '_ao');
    m := m + interval '1 month';
  END LOOP;
END $pe$;

-- ---------------------------------------------------------------------------
-- T-06.13 · availability_event_held  ·  mutable, a queue  ·  §13
-- Revision 1.1. An availability event that arrives ahead of the piece's
-- mirror: DM-11 numbers each piece's events gaplessly, and PiecesReserved
-- names several pieces, so events are keyed by the reservation and one
-- piece's events cross partitions. Number n+2 can arrive before n+1. It is
-- recorded in processed_event on receipt and kept here until n+1 has been
-- applied, then applied and deleted in one transaction. The oldest row is
-- the stall alert: a gap that never fills stops loudly, not quietly.
-- ---------------------------------------------------------------------------
CREATE TABLE app.availability_event_held (
  piece_id               uuid        NOT NULL,   -- same database, real FK
  availability_event_seq bigint      NOT NULL,   -- the piece's number in DM-11
  event_id               uuid        NOT NULL,
  event_type             text        COLLATE "C" NOT NULL,
  reservation_ref        uuid        NULL,       -- cross-service ref -> SVC-08
  envelope               jsonb       NOT NULL,
  held_at                timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT availability_event_held_pk
    PRIMARY KEY (piece_id, availability_event_seq),
  CONSTRAINT availability_event_held_event_uq UNIQUE (piece_id, event_id),
  CONSTRAINT availability_event_held_piece_fk FOREIGN KEY (piece_id)
    REFERENCES app.piece (piece_id),
  -- Number 1 always follows 0, so it is applied and never held. Shadowed by
  -- the guard below; the layer that survives the guard being disabled.
  CONSTRAINT availability_event_held_never_first
    CHECK (availability_event_seq >= 2),
  CONSTRAINT availability_event_held_type CHECK (event_type IN
    ('PiecesReserved', 'ReservationConfirmed', 'ReservationExpired',
     'ReservationReleased')),
  CONSTRAINT availability_event_held_uuidv7
    CHECK (substr(event_id::text, 15, 1) = '7')
);

CREATE INDEX availability_event_held_stall
  ON app.availability_event_held (held_at);   -- the oldest gap, for the alert

-- Held only when ahead: at +1 the event is applied, at or below it is
-- skipped. Declines when the piece does not exist; that is the key's question.
CREATE FUNCTION app.hold_only_ahead() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE cur bigint;
BEGIN
  SELECT availability_event_seq INTO cur FROM app.piece
   WHERE piece_id = NEW.piece_id;
  IF FOUND AND NEW.availability_event_seq <= cur + 1 THEN
    RAISE EXCEPTION 'KLK.AVAILABILITY_HOLD_NOT_AHEAD: % at mirror %; % it',
      NEW.availability_event_seq, cur,
      CASE WHEN NEW.availability_event_seq = cur + 1 THEN 'apply' ELSE 'skip' END
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER availability_event_held_ahead
  BEFORE INSERT ON app.availability_event_held
  FOR EACH ROW EXECUTE FUNCTION app.hold_only_ahead();
ALTER TABLE app.availability_event_held
  ENABLE ALWAYS TRIGGER availability_event_held_ahead;

-- ---------------------------------------------------------------------------
-- GRANTS  (DM-00 §11 table-class matrix)
-- ---------------------------------------------------------------------------
-- Mutable: the application reads and writes.
GRANT SELECT, INSERT, UPDATE, DELETE ON
  app.sibling_set, app.piece, app.piece_tag, app.piece_submission
  TO kalakar_piece_app;
-- Outbox: explicitly exempt from revocation; marking sent is its purpose.
GRANT SELECT, INSERT, UPDATE, DELETE ON app.outbox TO kalakar_piece_app;
-- Dedup: never updated, purged by partition drop, so no DELETE is issued.
-- Each month's partition is granted where the factory creates it.
GRANT SELECT, INSERT ON app.processed_event TO kalakar_piece_app;
-- Held availability events: inserted on arrival, deleted when applied, never
-- edited — a held event is the event as it came.
GRANT SELECT, INSERT, DELETE ON app.availability_event_held TO kalakar_piece_app;
-- Reference: read only. The state machine cannot be widened by the service
-- that has to obey it; changing the matrix is a migration.
GRANT SELECT ON app.piece_state, app.piece_state_transition,
  app.piece_location_transition TO kalakar_piece_app;
-- Rule configuration: read by the classifier, written under review.
GRANT SELECT ON app.rule_version TO kalakar_piece_app;

REVOKE UPDATE, DELETE, TRUNCATE ON app.piece_state, app.piece_state_transition,
  app.piece_location_transition, app.rule_version
  FROM PUBLIC, kalakar_piece_app;

-- ---------------------------------------------------------------------------
-- SEED  ·  the state vocabulary (blueprint §12)
-- ---------------------------------------------------------------------------
INSERT INTO app.piece_state
  (state, ordinal, is_terminal, requires_reason, requires_publication, description)
VALUES
 ('draft',        1, false, false, false, 'Recorded; not yet documented'),
 ('documented',  2, false, false, false, 'Photographed and priced'),
 ('listed',      3, false, false, true,  'Offered for sale'),
 ('reserved',    4, false, false, true,  'Held or payment_pending in SVC-08'),
 ('sold',        5, false, false, true,  'Capture confirmed'),
 ('in_fulfilment', 6, false, false, true, 'Moving, checked, packed'),
 ('dispatched',  7, false, false, true,  'Handed to the courier'),
 ('delivered',   8, false, false, true,  'Return window open'),
 ('returned',    9, false, true,  true,  'Back and inspected'),
 ('rejected',   10, false, true,  false, 'Quality check failed, major'),
 ('retired',    11, true,  true,  false, 'Withdrawn or sold offline'),
 ('written_off',12, true,  true,  false, 'Lost, or damage settled')
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------
-- SEED  ·  the transition matrix (blueprint §12; §03 of DM-06)
-- ---------------------------------------------------------------------------
INSERT INTO app.piece_state_transition
  (from_state, to_state, from_is_terminal, trigger_event, guard_key, emits, note)
VALUES
 ('draft','documented',false,'DocumentationCompleted',NULL,'PieceStateChanged',
  'Photograph and price recorded'),
 ('draft','retired',false,'WithdrawnBeforeListing',NULL,'PieceRetired',
  'Never offered'),
 ('documented','listed',false,'ListingPublished',NULL,'PieceListed',
  'Publication prerequisites are a CHECK, not a guard'),
 ('documented','retired',false,'Withdrawn',NULL,'PieceRetired',
  'Withdrawn or sold offline before listing'),
 ('documented','rejected',false,'QualityCheckFailedMajor',NULL,
  'PieceStateChanged','Hub stock inspected at intake, before listing'),
 ('documented','written_off',false,'LostBeforeListing',NULL,'PieceStateChanged',
  'Missing at reconciliation'),
 ('listed','documented',false,'Unlisted',NULL,'PieceStateChanged',
  'Withdrawn from sale, still saleable later'),
 ('listed','reserved',false,'PiecesReserved','reservation_evidence',
  'PieceStateChanged','SVC-08 owns this fact (D-29)'),
 ('listed','retired',false,'Withdrawn',NULL,'PieceRetired','Withdrawn'),
 ('listed','written_off',false,'LostAtHub',NULL,'PieceStateChanged',
  'Lost or destroyed while listed'),
 ('reserved','listed',false,'ReservationReleased','reservation_evidence',
  'PieceStateChanged','Expiry, cart abandon, or terminal payment failure'),
 ('reserved','sold',false,'ReservationConfirmed','reservation_evidence',
  'PieceStateChanged','Capture confirmed'),
 ('sold','listed',false,'OrderCancelledBeforeFulfilment','reservation_evidence',
  'PieceStateChanged','Refund before the object moved (D-30, F-16)'),
 ('sold','in_fulfilment',false,'FulfilmentStarted',NULL,'PieceStateChanged',
  'ENG-01 takes it'),
 ('documented','in_fulfilment',false,'CommissionCompleted','commission_bound',
  'PieceStateChanged','Made to order: never listed, ENG-01 takes it (DM-18 §11)'),
 ('in_fulfilment','rejected',false,'QualityCheckFailedMajor',NULL,
  'PieceStateChanged','The ranked hard case (F-03)'),
 ('in_fulfilment','dispatched',false,'Dispatched',NULL,'PieceStateChanged',
  'Requires has_been_at_hub (D-25)'),
 ('in_fulfilment','written_off',false,'MissingAtReconciliation',NULL,
  'PieceStateChanged','Exception, revised date, refund option'),
 ('dispatched','delivered',false,'Delivered',NULL,'PieceStateChanged',
  'Return window opens; payout scheduled at +7 days'),
 ('dispatched','written_off',false,'LostInTransit',NULL,'PieceStateChanged',
  'Courier claim; artisan paid in full'),
 ('delivered','returned',false,'ReturnReceived',NULL,'PieceStateChanged',
  'Back at the hub and inspected'),
 ('returned','listed',false,'Relisted',NULL,'PieceListed',
  'Same object, same reference, same provenance chain'),
 ('returned','retired',false,'Withdrawn',NULL,'PieceRetired','Not relisted'),
 ('returned','written_off',false,'DamageSettled',NULL,'PieceStateChanged',
  'Transit damage; the loss is the platform''s'),
 ('rejected','documented',false,'ReworkAccepted','hub_return_cycle',
  'PieceStateChanged','Only after going home and physically arriving again'),
 ('rejected','retired',false,'Withdrawn',NULL,'PieceRetired',
  'Returned to the maker and not re-offered'),
 ('rejected','written_off',false,'DamageSettled',NULL,'PieceStateChanged',
  'Unsaleable and settled')
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------
-- SEED  ·  the location axis (blueprint §12)
-- ---------------------------------------------------------------------------
INSERT INTO app.piece_location_transition
  (from_location, to_location, leg, note)
VALUES
 ('with_artisan','in_transit_inbound','inbound','Joined the cluster batch'),
 ('in_transit_inbound','at_hub','inbound','Arrived and reconciled'),
 ('at_hub','with_courier','outbound','Label scanned, collected'),
 ('with_courier','at_hub','outbound','Failed delivery, back to the hub'),
 ('with_courier','with_customer','outbound','Delivered'),
 ('with_customer','in_transit_return','return','Return leg'),
 ('in_transit_return','at_hub','return','Return intake'),
 ('at_hub','in_transit_return','rejection','Rejection leg, back to the maker'),
 ('in_transit_return','with_artisan','rejection','Home again'),
 ('with_artisan','unknown','loss','Lost before collection'),
 ('in_transit_inbound','unknown','loss','Lost on the inbound leg'),
 ('at_hub','unknown','loss','Lost at the hub'),
 ('with_courier','unknown','loss','Lost by the courier, claim pending'),
 ('with_customer','unknown','loss','Unreturned, claim pending'),
 ('in_transit_return','unknown','loss','Lost on the return leg'),
 ('unknown','at_hub','recovery','Found'),
 ('unknown','with_artisan','recovery','Found'),
 ('unknown','with_customer','recovery','Found')
ON CONFLICT DO NOTHING;

RESET ROLE;
