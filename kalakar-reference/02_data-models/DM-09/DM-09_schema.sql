-- ===========================================================================
-- KALAKAR · DM-09 Hub Operations & Stock · SVC-12
-- PostgreSQL 16. Database kalakar_hub, schema app.
-- Posture: STRONG — REFUSE. QC results append-only (blueprint D-06).
-- Conventions: DM-00 revision 2.5. Revision 1.1 of this file: §15 processed_event
-- in its 1.6 form, the audit exception on the outbox, the lot commitment,
-- the QC photograph as an SVC-07 asset ID, and the QC finding foreign key
-- clones named. Revision 1.2: stock_movement keyed and partitioned by its own
-- UUIDv7, and its months created to December 2027 by one function.
-- ===========================================================================

CREATE ROLE kalakar_hub_owner NOLOGIN;
CREATE ROLE kalakar_hub_migrator LOGIN PASSWORD 'set-by-secret-manager';
CREATE ROLE kalakar_hub_app LOGIN PASSWORD 'set-by-secret-manager';
GRANT kalakar_hub_owner TO kalakar_hub_migrator;

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE SCHEMA app AUTHORIZATION kalakar_hub_owner;
SET ROLE kalakar_hub_owner;
SET search_path = app, public;

-- The append-only guard (DM-00 §11). One statement trigger per relation,
-- ENABLE ALWAYS so that a replica apply cannot slip past it.
CREATE FUNCTION app.deny_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'KLK.APPEND_ONLY_VIOLATION: % on append-only relation %',
    TG_OP, TG_TABLE_NAME USING ERRCODE = '42501';
END $$;

-- ===========================================================================
-- T-09.01 · hub — reference, seeded
-- ===========================================================================
CREATE TABLE app.hub (
  hub_id        uuid NOT NULL,
  hub_code      text COLLATE "C" NOT NULL,
  display_name  text NOT NULL,
  city          text NOT NULL,
  pincode       text COLLATE "C" NOT NULL,
  is_active     boolean NOT NULL DEFAULT true,
  recorded_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT hub_pk PRIMARY KEY (hub_id),
  CONSTRAINT hub_code_uq UNIQUE (hub_code),
  CONSTRAINT hub_code_shape CHECK (hub_code ~ '^[A-Z][A-Z0-9_]{1,15}$'),
  CONSTRAINT hub_pincode_shape CHECK (pincode ~ '^[1-9][0-9]{5}$')
);

-- ===========================================================================
-- T-09.02 · bin — where a physical object is, inside the hub
-- ===========================================================================
CREATE TABLE app.bin (
  bin_id        uuid NOT NULL,
  hub_id        uuid NOT NULL,
  bin_code      text COLLATE "C" NOT NULL,
  zone          text COLLATE "C" NOT NULL,
  bin_kind      text COLLATE "C" NOT NULL,
  capacity      integer NOT NULL,
  is_active     boolean NOT NULL DEFAULT true,
  recorded_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT bin_pk PRIMARY KEY (bin_id),
  CONSTRAINT bin_code_uq UNIQUE (hub_id, bin_code),
  CONSTRAINT bin_hub_fk FOREIGN KEY (hub_id) REFERENCES app.hub (hub_id),
  CONSTRAINT bin_code_shape CHECK (bin_code ~ '^[A-Z]{1,3}-[0-9]{2}-[0-9]{2}$'),
  CONSTRAINT bin_zone CHECK (zone IN ('intake','qc','ready','packing','dispatch',
                                      'quarantine','supply')),
  CONSTRAINT bin_kind CHECK (bin_kind IN ('shelf','pallet','cage','cabinet')),
  CONSTRAINT bin_capacity CHECK (capacity > 0),
  -- A quarantine bin is where a rejected or damaged object goes and it must
  -- never be in a zone that feeds packing. Enforced rather than trusted to the
  -- naming convention, because bins are created by hub staff, not engineers.
  CONSTRAINT bin_quarantine_zone
    CHECK (bin_kind <> 'cabinet' OR zone IN ('quarantine','supply'))
);

-- ===========================================================================
-- T-09.03 · rule_version — DM-00 §19, instantiated for two rule sets
-- ===========================================================================
CREATE TABLE app.rule_version (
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
  CONSTRAINT rule_version_pk PRIMARY KEY (rule_version_id),
  CONSTRAINT rule_version_no_uq UNIQUE (rule_set, version_no),
  CONSTRAINT rule_version_status
    CHECK (status IN ('draft','active','superseded')),
  CONSTRAINT rule_version_window
    CHECK (effective_to IS NULL OR effective_to > effective_from),
  CONSTRAINT rule_version_approval
    CHECK (status <> 'active' OR approved_by IS NOT NULL),
  -- Only this service's two rule sets. A checklist belongs to a craft ID that
  -- SVC-05 owns (D-35), and the craft ID is part of the rule-set name so that
  -- a merge or split of the taxonomy is visible here as a new rule set.
  CONSTRAINT rule_version_rule_set
    CHECK (rule_set ~ '^(qc\.checklist\.[a-z0-9_]+|packing\.spec)$'),
  CONSTRAINT rule_version_no_overlap_ex EXCLUDE USING gist (
    rule_set WITH =,
    tstzrange(effective_from, effective_to) WITH &&
  ) WHERE (status <> 'draft')
);

CREATE INDEX rule_version_active
  ON app.rule_version (rule_set, effective_from DESC)
  WHERE status = 'active';

-- ===========================================================================
-- T-09.04 · intake_record — what a hub assistant physically received
-- ===========================================================================
CREATE TABLE app.intake_record (
  intake_record_id uuid NOT NULL,
  hub_id           uuid NOT NULL,
  piece_id         uuid NOT NULL,           -- cross-service ref -> SVC-03, no FK
  piece_ref        text COLLATE "C" NOT NULL,
  batch_id         uuid NULL,               -- cross-service ref -> SVC-11, no FK
  batch_ref        text COLLATE "C" NULL,
  manifest_line_id uuid NULL,               -- cross-service ref -> SVC-11, no FK
  arrival_kind     text COLLATE "C" NOT NULL,
  bin_id           uuid NOT NULL,
  condition_on_arrival text COLLATE "C" NOT NULL,
  condition_note   text NULL,
  tag_applied      boolean NOT NULL,
  received_by      text COLLATE "C" NOT NULL,
  received_at      timestamptz NOT NULL,
  client_occurred_at timestamptz NULL,      -- field-observed (DM-00 §07)
  clock_offset_ms  bigint NULL,
  observation_confidence text COLLATE "C" NOT NULL DEFAULT 'confirmed',
  recorded_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT intake_record_pk PRIMARY KEY (intake_record_id),
  -- D-25: a piece passes through the hub, and it is received exactly once.
  -- A second intake for one piece is a scan error or a duplicate object.
  CONSTRAINT intake_record_piece_uq UNIQUE (piece_id),
  CONSTRAINT intake_record_hub_fk FOREIGN KEY (hub_id) REFERENCES app.hub (hub_id),
  CONSTRAINT intake_record_bin_fk FOREIGN KEY (bin_id) REFERENCES app.bin (bin_id),
  CONSTRAINT intake_record_piece_ref_shape
    CHECK (piece_ref ~ '^piece_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$'),
  CONSTRAINT intake_record_batch_ref_shape
    CHECK (batch_ref IS NULL
           OR batch_ref ~ '^batch_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$'),
  CONSTRAINT intake_record_arrival_kind
    CHECK (arrival_kind IN ('cluster_batch','direct_drop','courier_return',
                            'corporate_component')),
  -- An object that arrived on a cluster batch names the batch and the manifest
  -- line it reconciles against; one that did not must name neither, so that
  -- "no batch" cannot mean "we did not record which".
  CONSTRAINT intake_record_batch_presence
    CHECK ((arrival_kind = 'cluster_batch')
           = (batch_id IS NOT NULL AND batch_ref IS NOT NULL
              AND manifest_line_id IS NOT NULL)),
  CONSTRAINT intake_record_condition
    CHECK (condition_on_arrival IN ('sound','damaged','wrong_item')),
  CONSTRAINT intake_record_condition_note
    CHECK (condition_on_arrival = 'sound' OR condition_note IS NOT NULL),
  CONSTRAINT intake_record_confidence
    CHECK (observation_confidence IN ('reported','confirmed')),
  CONSTRAINT intake_record_observation
    CHECK ((client_occurred_at IS NOT NULL)
           = (observation_confidence = 'reported')),
  CONSTRAINT intake_record_offset
    CHECK ((client_occurred_at IS NULL) = (clock_offset_ms IS NULL)),
  -- +/- 72 h skew window (DM-00 §07). Refused to the exception queue with
  -- TIME.SKEW_EXCEEDED, never clamped.
  CONSTRAINT intake_record_skew_window
    CHECK (client_occurred_at IS NULL
           OR (client_occurred_at > recorded_at - interval '72 hours'
           AND client_occurred_at < recorded_at + interval '72 hours'))
);

CREATE INDEX intake_record_by_batch ON app.intake_record (batch_id, received_at)
  WHERE batch_id IS NOT NULL;
CREATE INDEX intake_record_by_bin ON app.intake_record (bin_id, received_at DESC);

-- ===========================================================================
-- T-09.05 · qc_finding_code — the structured vocabulary, seeded
-- ===========================================================================
CREATE TABLE app.qc_finding_code (
  qc_finding_code_id uuid NOT NULL,
  code           text COLLATE "C" NOT NULL,
  craft_id       uuid NULL,                 -- null = applies to every craft
  severity       text COLLATE "C" NOT NULL,
  display_label  text NOT NULL,
  is_active      boolean NOT NULL DEFAULT true,
  recorded_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT qc_finding_code_pk PRIMARY KEY (qc_finding_code_id),
  CONSTRAINT qc_finding_code_uq UNIQUE (code),
  CONSTRAINT qc_finding_code_shape CHECK (code ~ '^QC\.[A-Z_]+$'),
  -- Severity is a property of the code, not of the inspector's mood. This is
  -- what makes "elevated QC failure rate on one craft" (blueprint §17, P3) a
  -- query rather than a reading exercise.
  CONSTRAINT qc_finding_code_severity CHECK (severity IN ('minor','major'))
);

-- ===========================================================================
-- T-09.06 · qc_attempt — append-only, DM-00 §11 Shape A, hash on piece_id
-- ===========================================================================
CREATE TABLE app.qc_attempt (
  qc_attempt_id   uuid NOT NULL,
  piece_id        uuid NOT NULL,            -- cross-service ref -> SVC-03, no FK
  qc_ref          text COLLATE "C" NOT NULL,
  attempt_no      integer NOT NULL,
  hub_id          uuid NOT NULL,
  craft_id        uuid NOT NULL,            -- cross-service ref -> SVC-05, no FK
  checklist_rule_version_id uuid NOT NULL,  -- pinned (D-35)
  verdict         text COLLATE "C" NOT NULL,
  verdict_reason  text COLLATE "C" NOT NULL,
  items_checked   integer NOT NULL,
  inspector       text COLLATE "C" NOT NULL,
  photo_asset_id  uuid NULL,                -- cross-service ref -> SVC-07, no FK
  inspected_at    timestamptz NOT NULL,
  recorded_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT qc_attempt_pk PRIMARY KEY (piece_id, qc_attempt_id),
  CONSTRAINT qc_attempt_ref_uq UNIQUE (piece_id, qc_ref),
  CONSTRAINT qc_attempt_no_uq UNIQUE (piece_id, attempt_no),
  CONSTRAINT qc_attempt_ref_shape
    CHECK (qc_ref ~ '^qc_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$'),
  CONSTRAINT qc_attempt_no CHECK (attempt_no >= 1),
  CONSTRAINT qc_attempt_items CHECK (items_checked > 0),
  CONSTRAINT qc_attempt_verdict
    CHECK (verdict IN ('passed','failed_minor','failed_major')),
  CONSTRAINT qc_attempt_verdict_reason_shape
    CHECK (verdict_reason ~ '^QC\.[A-Z_]+$'),
  -- Blueprint: damage recording with photographic evidence. A major failure
  -- rejects a piece somebody made and expects to be paid for, so the evidence
  -- is mandatory on the row rather than requested by a screen.
  CONSTRAINT qc_attempt_photo_on_major
    CHECK (verdict <> 'failed_major' OR photo_asset_id IS NOT NULL)
) PARTITION BY HASH (piece_id);

DO $$ DECLARE i integer; BEGIN
  FOR i IN 0..7 LOOP
    EXECUTE format(
      'CREATE TABLE app.qc_attempt_p%s PARTITION OF app.qc_attempt
       FOR VALUES WITH (MODULUS 8, REMAINDER %s)', i, i);
    -- DM-00 §04 forbids generated constraint names, and PARTITION OF creates
    -- qc_attempt_p0_pkey regardless of what the parent's constraint is called.
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I
       FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()',
      'qc_attempt_p'||i||'_ao', 'qc_attempt_p'||i);
    EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I',
                   'qc_attempt_p'||i, 'qc_attempt_p'||i||'_ao');
  END LOOP; END $$;

-- DM-00 §04 forbids a generated constraint name. Revision 1.3 corrected Shape
-- A's factory for the primary key only; a UNIQUE declared on the parent has
-- exactly the same effect and produces qc_attempt_p0_piece_id_qc_ref_key. One
-- loop against pg_inherits covers every index the parent declares, so adding a
-- ninth partition or a fourth unique constraint cannot forget it.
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
       AND cp.relname LIKE 'qc_attempt%'
       AND ci.relname ~ '(_idx|_pkey|_key)$'
  LOOP
    nm := p.child_table || '_' ||
          regexp_replace(p.parent_index, '^qc_attempt_', '');
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', p.child_index, nm);
  END LOOP; END $$;

CREATE TRIGGER qc_attempt_ao BEFORE UPDATE OR DELETE ON app.qc_attempt
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.qc_attempt ENABLE ALWAYS TRIGGER qc_attempt_ao;

-- The attempt sequence is the whole QC state machine, and it lives across rows
-- rather than in a status column, because the table is append-only. Hash
-- partitioning on piece_id is what makes this readable in one partition.
CREATE FUNCTION app.qc_attempt_sequence() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE last_verdict text; last_no integer;
BEGIN
  SELECT verdict, attempt_no INTO last_verdict, last_no
    FROM app.qc_attempt
   WHERE piece_id = NEW.piece_id
   ORDER BY attempt_no DESC LIMIT 1;

  IF last_no IS NULL THEN
    IF NEW.attempt_no <> 1 THEN
      RAISE EXCEPTION 'KLK.QC_SEQUENCE: first attempt must be number 1, got %',
        NEW.attempt_no USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.attempt_no <> last_no + 1 THEN
    RAISE EXCEPTION 'KLK.QC_SEQUENCE: attempt % follows %, expected %',
      NEW.attempt_no, last_no, last_no + 1 USING ERRCODE = '23514';
  END IF;

  -- A passed piece is finished. Re-inspecting it could only ever be used to
  -- overwrite a pass with a fail or the reverse, which is what append-only
  -- exists to prevent.
  IF last_verdict = 'passed' THEN
    RAISE EXCEPTION 'KLK.QC_SETTLED: piece already passed at attempt %', last_no
      USING ERRCODE = '23514';
  END IF;

  -- F-03: a major failure rejects the piece. There is no rework path from it,
  -- and a second attempt would be somebody trying to find a better answer.
  IF last_verdict = 'failed_major' THEN
    RAISE EXCEPTION 'KLK.QC_SETTLED: piece was rejected at attempt %', last_no
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END $$;

CREATE TRIGGER qc_attempt_sequence_t BEFORE INSERT ON app.qc_attempt
  FOR EACH ROW EXECUTE FUNCTION app.qc_attempt_sequence();
ALTER TABLE app.qc_attempt ENABLE ALWAYS TRIGGER qc_attempt_sequence_t;

-- A piece cannot be inspected before it was received (D-25).
CREATE FUNCTION app.qc_needs_intake() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app.intake_record
                  WHERE piece_id = NEW.piece_id) THEN
    RAISE EXCEPTION
      'KLK.QC_WITHOUT_INTAKE: no intake record for this piece (D-25)'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER qc_needs_intake_t BEFORE INSERT ON app.qc_attempt
  FOR EACH ROW EXECUTE FUNCTION app.qc_needs_intake();
ALTER TABLE app.qc_attempt ENABLE ALWAYS TRIGGER qc_needs_intake_t;

-- ===========================================================================
-- T-09.07 · qc_finding — structured codes, never free text
-- ===========================================================================
CREATE TABLE app.qc_finding (
  qc_finding_id   uuid NOT NULL,
  piece_id        uuid NOT NULL,
  qc_attempt_id   uuid NOT NULL,
  qc_finding_code_id uuid NOT NULL,
  checklist_item  text COLLATE "C" NOT NULL,
  note            text NULL,
  recorded_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT qc_finding_pk PRIMARY KEY (qc_finding_id),
  CONSTRAINT qc_finding_uq UNIQUE (qc_attempt_id, qc_finding_code_id,
                                   checklist_item),
  CONSTRAINT qc_finding_attempt_fk
    FOREIGN KEY (piece_id, qc_attempt_id)
    REFERENCES app.qc_attempt (piece_id, qc_attempt_id),
  CONSTRAINT qc_finding_code_fk
    FOREIGN KEY (qc_finding_code_id)
    REFERENCES app.qc_finding_code (qc_finding_code_id),
  CONSTRAINT qc_finding_item_shape CHECK (checklist_item ~ '^[a-z0-9_.]{2,64}$')
);

CREATE TRIGGER qc_finding_ao BEFORE UPDATE OR DELETE ON app.qc_finding
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.qc_finding ENABLE ALWAYS TRIGGER qc_finding_ao;

CREATE INDEX qc_finding_by_code
  ON app.qc_finding (qc_finding_code_id, recorded_at DESC);

-- A foreign key referencing a partitioned table is enforced by one constraint
-- per referenced partition, and PostgreSQL names those itself no matter what
-- the declared constraint is called. §04 forbids the generated form, so they
-- are renamed here — the third place in this schema where a partitioned
-- parent quietly produces a name nobody chose.
DO $$ DECLARE c record; i integer := 0; BEGIN
  FOR c IN
    SELECT con.conname FROM pg_constraint con
      JOIN pg_class t ON t.oid = con.conrelid
     WHERE t.relname = 'qc_finding' AND con.contype = 'f'
       AND con.conname ~ '_fkey[0-9]*$'
     ORDER BY con.conname
  LOOP
    -- PostgreSQL names the first clone _fkey and the rest _fkey1, _fkey2...;
    -- the pattern must see a number (DM-00 2.3 §11). Each clone is named for
    -- the partition it references, so the name says which one fired.
    EXECUTE format('ALTER TABLE app.qc_finding RENAME CONSTRAINT %I TO %I',
      c.conname, 'qc_finding_attempt_fk_'
        || (SELECT regexp_replace(r.relname, '^qc_attempt_', '')
              FROM pg_constraint k JOIN pg_class r ON r.oid = k.confrelid
             WHERE k.conname = c.conname
               AND k.conrelid = 'app.qc_finding'::regclass));
    i := i + 1;
  END LOOP; END $$;

-- A verdict must agree with its own findings. This is DM-03's trial balance in
-- a third setting: the conclusion is checked against the evidence beside it.
CREATE FUNCTION app.qc_verdict_agrees() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v text; n_major integer;
BEGIN
  SELECT verdict INTO v FROM app.qc_attempt
   WHERE piece_id = NEW.piece_id AND qc_attempt_id = NEW.qc_attempt_id;

  IF v = 'passed' THEN
    RAISE EXCEPTION
      'KLK.QC_VERDICT_DISAGREES: a passed attempt cannot carry a finding'
      USING ERRCODE = '23514';
  END IF;

  SELECT count(*) INTO n_major
    FROM app.qc_finding f
    JOIN app.qc_finding_code c
      ON c.qc_finding_code_id = f.qc_finding_code_id
   WHERE f.qc_attempt_id = NEW.qc_attempt_id AND c.severity = 'major';

  IF v = 'failed_minor' AND n_major > 0 THEN
    RAISE EXCEPTION
      'KLK.QC_VERDICT_DISAGREES: % major finding(s) under a minor verdict',
      n_major USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER qc_verdict_agrees_t AFTER INSERT ON app.qc_finding
  FOR EACH ROW EXECUTE FUNCTION app.qc_verdict_agrees();
ALTER TABLE app.qc_finding ENABLE ALWAYS TRIGGER qc_verdict_agrees_t;

-- ===========================================================================
-- T-09.08 · supply_item — D-05's second home for quantity
-- ===========================================================================
CREATE TABLE app.supply_item (
  supply_item_id  uuid NOT NULL,
  supply_ref      text COLLATE "C" NOT NULL,   -- display ID, DM-00 §06 rev 1.4
  item_kind       text COLLATE "C" NOT NULL,
  display_name    text NOT NULL,
  uom             text COLLATE "C" NOT NULL,
  hsn_code        text COLLATE "C" NOT NULL,
  gst_rate_bp     integer NOT NULL,
  is_perishable   boolean NOT NULL,
  shelf_life_days integer NULL,
  reorder_point   integer NOT NULL,
  reorder_qty     integer NOT NULL,
  lead_time_days  integer NOT NULL,
  on_hand_qty     integer NOT NULL DEFAULT 0,  -- trigger-maintained
  is_active       boolean NOT NULL DEFAULT true,
  recorded_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT supply_item_pk PRIMARY KEY (supply_item_id),
  CONSTRAINT supply_item_ref_uq UNIQUE (supply_ref),
  CONSTRAINT supply_item_ref_shape
    CHECK (supply_ref ~ '^supply_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$'),
  CONSTRAINT supply_item_kind
    CHECK (item_kind IN ('packaging','branding_insert','gourmet','consumable')),
  CONSTRAINT supply_item_uom CHECK (uom IN ('each','gram','metre','sheet')),
  CONSTRAINT supply_item_hsn_shape CHECK (hsn_code ~ '^[0-9]{4,8}$'),
  -- Rates in basis points, integer (DM-00 §05). 5% is 500, not 0.05.
  CONSTRAINT supply_item_gst_rate
    CHECK (gst_rate_bp IN (0, 500, 1200, 1800, 2800)),
  -- A perishable item has a shelf life; a non-perishable one must not carry a
  -- number that a FEFO rule could accidentally read.
  CONSTRAINT supply_item_shelf_life
    CHECK (is_perishable = (shelf_life_days IS NOT NULL)),
  CONSTRAINT supply_item_shelf_life_positive
    CHECK (shelf_life_days IS NULL OR shelf_life_days > 0),
  CONSTRAINT supply_item_reorder
    CHECK (reorder_point >= 0 AND reorder_qty > 0 AND lead_time_days >= 0),
  CONSTRAINT supply_item_on_hand CHECK (on_hand_qty >= 0)
);

-- ===========================================================================
-- T-09.09 · supply_lot — expiry, and FEFO
-- ===========================================================================
CREATE TABLE app.supply_lot (
  supply_lot_id   uuid NOT NULL,
  lot_ref         text COLLATE "C" NOT NULL,   -- display ID, DM-00 §06
  supply_item_id  uuid NOT NULL,
  hub_id          uuid NOT NULL,
  bin_id          uuid NOT NULL,
  supplier_lot_code text COLLATE "C" NOT NULL,
  received_qty    integer NOT NULL,
  remaining_qty   integer NOT NULL,
  -- Held for a corporate order's earmark (DM-13 §07): still on hand, no longer
  -- free. Trigger-maintained from the ledger, like remaining_qty.
  committed_qty   integer NOT NULL DEFAULT 0,
  unit_cost_minor bigint NOT NULL,
  currency_code   text COLLATE "C" NOT NULL DEFAULT 'INR',
  expires_on      date NULL,
  status          text COLLATE "C" NOT NULL DEFAULT 'available',
  terminal_reason text COLLATE "C" NULL,
  received_at     timestamptz NOT NULL,
  recorded_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT supply_lot_pk PRIMARY KEY (supply_lot_id),
  CONSTRAINT supply_lot_ref_uq UNIQUE (lot_ref),
  CONSTRAINT supply_lot_supplier_uq
    UNIQUE (supply_item_id, supplier_lot_code),
  CONSTRAINT supply_lot_item_fk
    FOREIGN KEY (supply_item_id) REFERENCES app.supply_item (supply_item_id),
  CONSTRAINT supply_lot_hub_fk FOREIGN KEY (hub_id) REFERENCES app.hub (hub_id),
  CONSTRAINT supply_lot_bin_fk FOREIGN KEY (bin_id) REFERENCES app.bin (bin_id),
  CONSTRAINT supply_lot_ref_shape
    CHECK (lot_ref ~ '^lot_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$'),
  CONSTRAINT supply_lot_qty
    CHECK (received_qty > 0 AND remaining_qty >= 0
           AND remaining_qty <= received_qty),
  -- Two orders cannot both hold the same tin: what is committed is covered by
  -- what remains, so an over-commitment and an issue that would eat into a
  -- commitment are both refused here, by the counter the ledger maintains.
  CONSTRAINT supply_lot_commitment_covered
    CHECK (committed_qty >= 0 AND committed_qty <= remaining_qty),
  CONSTRAINT supply_lot_cost CHECK (unit_cost_minor >= 0),
  CONSTRAINT supply_lot_currency CHECK (currency_code = 'INR'),
  CONSTRAINT supply_lot_status
    CHECK (status IN ('available','depleted','expired','written_off')),
  CONSTRAINT supply_lot_terminal_reason
    CHECK ((status IN ('expired','written_off')) = (terminal_reason IS NOT NULL)),
  CONSTRAINT supply_lot_terminal_reason_shape
    CHECK (terminal_reason IS NULL OR terminal_reason ~ '^STOCK\.[A-Z_]+$'),
  -- A lot is depleted exactly when nothing is left. Two states meaning "empty"
  -- would let the FEFO sweep skip a lot that still had stock in it.
  CONSTRAINT supply_lot_depleted
    CHECK ((status = 'depleted') = (remaining_qty = 0 AND status <> 'available'))
);

CREATE INDEX supply_lot_fefo
  ON app.supply_lot (supply_item_id, expires_on NULLS LAST, received_at)
  WHERE status = 'available';

-- A perishable item's lots carry an expiry date and a non-perishable item's do
-- not. Enforced by trigger because the fact lives on the parent row.
CREATE FUNCTION app.supply_lot_expiry_matches_item() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE perishable boolean;
BEGIN
  SELECT is_perishable INTO perishable FROM app.supply_item
   WHERE supply_item_id = NEW.supply_item_id;
  IF perishable AND NEW.expires_on IS NULL THEN
    RAISE EXCEPTION
      'KLK.LOT_EXPIRY_REQUIRED: a perishable item''s lot must carry an expiry'
      USING ERRCODE = '23514';
  END IF;
  IF NOT perishable AND NEW.expires_on IS NOT NULL THEN
    RAISE EXCEPTION
      'KLK.LOT_EXPIRY_FORBIDDEN: a non-perishable item''s lot has no expiry'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

-- A counter is only derived if nothing else can write it. A lot created with
-- stock already in it puts quantity into the world without a movement, and the
-- item's on-hand total silently stops matching its lots. So a lot is born
-- empty and its receipt is a ledger row like every other change.
CREATE FUNCTION app.supply_lot_starts_empty() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.remaining_qty <> 0 OR NEW.committed_qty <> 0 THEN
    RAISE EXCEPTION
      'KLK.LOT_NOT_EMPTY: a lot is created empty; post a receipt movement'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER supply_lot_starts_empty_t BEFORE INSERT ON app.supply_lot
  FOR EACH ROW EXECUTE FUNCTION app.supply_lot_starts_empty();
ALTER TABLE app.supply_lot ENABLE ALWAYS TRIGGER supply_lot_starts_empty_t;

CREATE TRIGGER supply_lot_expiry_matches_item_t
  BEFORE INSERT OR UPDATE OF supply_item_id, expires_on ON app.supply_lot
  FOR EACH ROW EXECUTE FUNCTION app.supply_lot_expiry_matches_item();
ALTER TABLE app.supply_lot
  ENABLE ALWAYS TRIGGER supply_lot_expiry_matches_item_t;

-- ===========================================================================
-- T-09.10 · stock_movement — Shape B, range monthly by its own UUIDv7
-- ===========================================================================
-- The first UUIDv7 of an instant, for partition bounds (IST midnights), and the
-- millisecond a UUIDv7 carries. uuidv7_floor rounds a sub-millisecond instant;
-- a bound at midnight has none, and no row is ever compared with it.
CREATE FUNCTION app.uuidv7_floor(ts timestamptz) RETURNS uuid
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4)
          || '-0000-0000-000000000000')::uuid
    FROM (SELECT lpad(to_hex((extract(epoch FROM ts) * 1000)::bigint), 12, '0')
            AS h) x
$$;


CREATE FUNCTION app.uuidv7_ms(u uuid) RETURNS bigint
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT ('x' || substr(replace(u::text, '-', ''), 1, 12))::bit(48)::bigint
$$;

CREATE TABLE app.stock_movement (
  stock_movement_id uuid NOT NULL,  -- UUIDv7, minted before the write, reused
  occurred_at     timestamptz NOT NULL,  -- the movement: the ID's millisecond
  supply_item_id  uuid NOT NULL,
  supply_lot_id   uuid NOT NULL,
  movement_kind   text COLLATE "C" NOT NULL,
  qty_delta       integer NOT NULL,
  reason_code     text COLLATE "C" NOT NULL,
  packing_record_id uuid NULL,
  commitment_id   uuid NULL,     -- cross-service ref -> SVC-14 supply_commitment
  moved_by        text COLLATE "C" NOT NULL,
  approved_by     text COLLATE "C" NULL,
  note            text NULL,
  -- Until v1.2 the key was (occurred_at, stock_movement_id) with occurred_at
  -- read from the clock: a retry that did not repeat its instant was a second
  -- row, and a second posting on a seven-year ledger. The ID alone is the key,
  -- and the partition key, so a retry always meets its first copy.
  CONSTRAINT stock_movement_pk PRIMARY KEY (stock_movement_id),
  CONSTRAINT stock_movement_id_is_v7
    CHECK (substr(stock_movement_id::text, 15, 1) = '7'),
  -- One instant, not two clocks (DM-17's audit_record_id_is_occurrence).
  CONSTRAINT stock_movement_id_is_occurrence
    CHECK (app.uuidv7_ms(stock_movement_id)
           = floor(extract(epoch FROM occurred_at) * 1000)::bigint),
  CONSTRAINT stock_movement_kind CHECK (movement_kind IN
    ('receipt','issue','adjustment_up','adjustment_down','expiry_write_off',
     'commit','commit_release')),
  CONSTRAINT stock_movement_reason_shape
    CHECK (reason_code ~ '^STOCK\.[A-Z_]+$'),
  CONSTRAINT stock_movement_qty_nonzero CHECK (qty_delta <> 0),
  -- The sign is derived from the kind rather than trusted to the caller. A
  -- receipt that decremented would be invisible in every report that sums.
  -- A commitment's delta is the change to what is held, not to what is on
  -- hand: commit holds more, a release holds less, and neither moves a tin.
  CONSTRAINT stock_movement_sign_agrees CHECK (
    (movement_kind IN ('receipt','adjustment_up','commit') AND qty_delta > 0)
    OR (movement_kind IN ('issue','adjustment_down','expiry_write_off',
                          'commit_release') AND qty_delta < 0)),
  -- An adjustment is somebody asserting that the count is wrong. It needs a
  -- second name and a sentence; an issue against a packing record does not.
  CONSTRAINT stock_movement_adjustment_approval CHECK (
    movement_kind NOT IN ('adjustment_up','adjustment_down')
    OR (approved_by IS NOT NULL AND approved_by <> moved_by
        AND note IS NOT NULL)),
  CONSTRAINT stock_movement_issue_context
    CHECK (movement_kind <> 'issue' OR packing_record_id IS NOT NULL),
  -- A commitment names the earmark it serves; nothing else names one but an
  -- issue drawing on it.
  CONSTRAINT stock_movement_commitment_named
    CHECK (movement_kind NOT IN ('commit','commit_release')
           OR commitment_id IS NOT NULL),
  CONSTRAINT stock_movement_commitment_only_to_hold_or_draw
    CHECK (commitment_id IS NULL
           OR movement_kind IN ('commit','commit_release','issue')),
  CONSTRAINT stock_movement_commitment_packs_nothing
    CHECK (movement_kind NOT IN ('commit','commit_release')
           OR packing_record_id IS NULL)
) PARTITION BY RANGE (stock_movement_id);

CREATE INDEX stock_movement_by_lot
  ON app.stock_movement (supply_lot_id, occurred_at DESC);
CREATE INDEX stock_movement_by_item
  ON app.stock_movement (supply_item_id, occurred_at DESC);
CREATE INDEX stock_movement_by_commitment ON app.stock_movement (commitment_id)
  WHERE commitment_id IS NOT NULL;

CREATE TRIGGER stock_movement_ao BEFORE UPDATE OR DELETE ON app.stock_movement
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.stock_movement ENABLE ALWAYS TRIGGER stock_movement_ao;

-- One IST month of the ledger, bounded by the first UUIDv7 of each IST
-- midnight, with everything a month needs in the same statement: its
-- append-only guard (ENABLE ALWAYS), the application's grant, and every index
-- named for the partition (DM-00 §11). Until v1.2 three months were typed by
-- hand and the last ended on 30 September 2026; from then no stock could move.
-- The factory below creates July 2026 to December 2027, and DM-00 §24's
-- scheduled job calls this function for each later month, so a month made by
-- the job cannot differ from one made here. Owner only: it is DDL.
CREATE FUNCTION app.add_stock_movement_month(m date) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE p text := 'stock_movement_' || to_char(m, 'YYYY_MM'); r record;
BEGIN
  IF m <> date_trunc('month', m)::date THEN
    RAISE EXCEPTION 'KLK.PARTITION_NOT_A_MONTH: % is not the first of a month', m
      USING ERRCODE = '22023';
  END IF;
  EXECUTE format('CREATE TABLE app.%I PARTITION OF app.stock_movement '
    'FOR VALUES FROM (%L) TO (%L)', p,
    app.uuidv7_floor(m::timestamp AT TIME ZONE 'Asia/Kolkata'),
    app.uuidv7_floor((m + interval '1 month')::timestamp
                     AT TIME ZONE 'Asia/Kolkata'));
  -- Whoever runs the job, the month belongs to the owner (DM-00 §11 Gate 2): a
  -- month created by a login role would be a month its owner cannot guard.
  EXECUTE format('ALTER TABLE app.%I OWNER TO kalakar_hub_owner', p);
  EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I '
    'FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()', p || '_ao', p);
  EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', p, p || '_ao');
  EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_hub_app', p);
  FOR r IN
    SELECT ci.relname AS child_index, cp.relname AS parent_index
      FROM pg_inherits ix
      JOIN pg_class ci ON ci.oid = ix.inhrelid
      JOIN pg_class cp ON cp.oid = ix.inhparent
      JOIN pg_index i  ON i.indexrelid = ci.oid
     WHERE i.indrelid = format('app.%I', p)::regclass
  LOOP
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', r.child_index,
      p || '_' || regexp_replace(r.parent_index, '^stock_movement_', ''));
  END LOOP;
  RETURN p;
END $$;
REVOKE EXECUTE ON FUNCTION app.add_stock_movement_month(date) FROM PUBLIC;

SELECT app.add_stock_movement_month(m::date)
  FROM generate_series(date '2026-07-01', date '2027-12-01', interval '1 month') m;

-- ===========================================================================
-- T-09.11 · packing_record — packing spec by object type and fragility
-- ===========================================================================
CREATE TABLE app.packing_record (
  packing_record_id uuid NOT NULL,
  piece_id        uuid NOT NULL,            -- cross-service ref -> SVC-03, no FK
  piece_ref       text COLLATE "C" NOT NULL,
  hub_id          uuid NOT NULL,
  order_id        uuid NULL,                -- cross-service ref -> SVC-09, no FK
  fragility_class text COLLATE "C" NOT NULL,
  spec_rule_version_id uuid NOT NULL,       -- pinned
  gross_weight_g  integer NOT NULL,
  length_mm       integer NOT NULL,
  width_mm        integer NOT NULL,
  height_mm       integer NOT NULL,
  packed_by       text COLLATE "C" NOT NULL,
  packed_at       timestamptz NOT NULL,
  recorded_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT packing_record_pk PRIMARY KEY (packing_record_id),
  CONSTRAINT packing_record_piece_uq UNIQUE (piece_id),
  CONSTRAINT packing_record_hub_fk FOREIGN KEY (hub_id) REFERENCES app.hub (hub_id),
  CONSTRAINT packing_record_spec_fk
    FOREIGN KEY (spec_rule_version_id)
    REFERENCES app.rule_version (rule_version_id),
  CONSTRAINT packing_record_piece_ref_shape
    CHECK (piece_ref ~ '^piece_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$'),
  CONSTRAINT packing_record_fragility
    CHECK (fragility_class IN ('robust','moderate','fragile','very_fragile')),
  CONSTRAINT packing_record_weight CHECK (gross_weight_g > 0),
  CONSTRAINT packing_record_dims
    CHECK (length_mm > 0 AND width_mm > 0 AND height_mm > 0)
);

CREATE INDEX packing_record_by_order
  ON app.packing_record (order_id, packed_at) WHERE order_id IS NOT NULL;

-- A piece is packed only after it has passed. Nothing that failed inspection
-- may be put in a box, which is the operational half of D-25's claim.
CREATE FUNCTION app.packing_needs_pass() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  SELECT verdict INTO v FROM app.qc_attempt
   WHERE piece_id = NEW.piece_id ORDER BY attempt_no DESC LIMIT 1;
  IF v IS NULL THEN
    RAISE EXCEPTION 'KLK.PACK_WITHOUT_QC: no QC attempt for this piece'
      USING ERRCODE = '23503';
  END IF;
  IF v <> 'passed' THEN
    RAISE EXCEPTION 'KLK.PACK_WITHOUT_PASS: latest QC verdict is %', v
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER packing_needs_pass_t BEFORE INSERT ON app.packing_record
  FOR EACH ROW EXECUTE FUNCTION app.packing_needs_pass();
ALTER TABLE app.packing_record ENABLE ALWAYS TRIGGER packing_needs_pass_t;

ALTER TABLE app.stock_movement ADD CONSTRAINT stock_movement_packing_fk
  FOREIGN KEY (packing_record_id)
  REFERENCES app.packing_record (packing_record_id);

-- ===========================================================================
-- FEFO. First expiry, first out — enforced, not assumed.
-- ===========================================================================
-- A movement whose ID is already posted is a retry, and the key answers it:
-- refused by stock_movement_pk on a plain INSERT, or nothing at all under ON
-- CONFLICT (stock_movement_id) DO NOTHING. PostgreSQL fires BEFORE ROW triggers
-- before the key is consulted, so without this each guard below would judge a
-- retried receipt, commitment or issue against a lot its first copy had
-- already changed, and refuse it (KLK.LOT_ALREADY_RECEIVED) instead.
CREATE FUNCTION app.stock_movement_posted(id uuid) RETURNS boolean
LANGUAGE sql STABLE STRICT AS $$
  SELECT EXISTS (SELECT 1 FROM app.stock_movement WHERE stock_movement_id = id)
$$;

-- A lot is received once, for the quantity it says it holds. Two receipts, or
-- a receipt for a different number, would make received_qty a claim rather
-- than a fact and would break the remaining <= received CHECK later.
CREATE FUNCTION app.receipt_matches_lot() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE declared integer;
BEGIN
  IF NEW.movement_kind <> 'receipt' THEN RETURN NEW; END IF;
  IF app.stock_movement_posted(NEW.stock_movement_id) THEN RETURN NEW; END IF;

  SELECT received_qty INTO declared FROM app.supply_lot
   WHERE supply_lot_id = NEW.supply_lot_id;

  IF EXISTS (SELECT 1 FROM app.stock_movement
              WHERE supply_lot_id = NEW.supply_lot_id
                AND movement_kind = 'receipt') THEN
    RAISE EXCEPTION 'KLK.LOT_ALREADY_RECEIVED: this lot has a receipt already'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.qty_delta <> declared THEN
    RAISE EXCEPTION
      'KLK.RECEIPT_MISMATCH: lot declares % but the receipt is %',
      declared, NEW.qty_delta USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER receipt_matches_lot_t BEFORE INSERT ON app.stock_movement
  FOR EACH ROW EXECUTE FUNCTION app.receipt_matches_lot();
ALTER TABLE app.stock_movement ENABLE ALWAYS TRIGGER receipt_matches_lot_t;

CREATE FUNCTION app.fefo_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE this_expiry date; earlier record;
BEGIN
  IF NEW.movement_kind <> 'issue' THEN RETURN NEW; END IF;
  IF app.stock_movement_posted(NEW.stock_movement_id) THEN RETURN NEW; END IF;
  -- An issue drawing on a commitment takes the lot that was committed: the
  -- lot was chosen against the order's deadline when it was held (DM-13 §07).
  IF NEW.commitment_id IS NOT NULL THEN RETURN NEW; END IF;

  SELECT expires_on INTO this_expiry FROM app.supply_lot
   WHERE supply_lot_id = NEW.supply_lot_id;

  -- Non-perishable items have no expiry and therefore no FEFO order.
  IF this_expiry IS NULL THEN RETURN NEW; END IF;

  SELECT l.lot_ref, l.expires_on INTO earlier
    FROM app.supply_lot l
   WHERE l.supply_item_id = NEW.supply_item_id
     AND l.status = 'available'
     AND l.remaining_qty - l.committed_qty > 0   -- free, not merely on hand
     AND l.expires_on IS NOT NULL
     AND l.expires_on < this_expiry
   ORDER BY l.expires_on LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION
      'KLK.FEFO_VIOLATION: lot % expires % and must be issued first',
      earlier.lot_ref, earlier.expires_on USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER fefo_guard_t BEFORE INSERT ON app.stock_movement
  FOR EACH ROW EXECUTE FUNCTION app.fefo_guard();
ALTER TABLE app.stock_movement ENABLE ALWAYS TRIGGER fefo_guard_t;

-- The lot's remaining quantity and the item's on-hand total are derived from
-- the movement ledger, never written directly. DM-00 §18 trap 1: every update
-- asserts it matched a row.
CREATE FUNCTION app.stock_apply_movement() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE n integer; rem integer;
BEGIN
  -- A commitment moves what is held and nothing that is on hand.
  IF NEW.movement_kind IN ('commit','commit_release') THEN
    UPDATE app.supply_lot SET committed_qty = committed_qty + NEW.qty_delta
     WHERE supply_lot_id = NEW.supply_lot_id;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 0 THEN
      RAISE EXCEPTION 'KLK.COUNTER_MISSING: no lot row for movement'
        USING ERRCODE = '23503';
    END IF;
    RETURN NEW;
  END IF;

  -- An issue drawing on a commitment consumes the hold with the stock.
  UPDATE app.supply_lot
     SET remaining_qty = remaining_qty + NEW.qty_delta,
         committed_qty = committed_qty
           + CASE WHEN NEW.commitment_id IS NULL THEN 0 ELSE NEW.qty_delta END
   WHERE supply_lot_id = NEW.supply_lot_id
  RETURNING remaining_qty INTO rem;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN
    RAISE EXCEPTION 'KLK.COUNTER_MISSING: no lot row for movement'
      USING ERRCODE = '23503';
  END IF;

  UPDATE app.supply_item
     SET on_hand_qty = on_hand_qty + NEW.qty_delta
   WHERE supply_item_id = NEW.supply_item_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN
    RAISE EXCEPTION 'KLK.COUNTER_MISSING: no item row for movement'
      USING ERRCODE = '23503';
  END IF;

  IF rem = 0 THEN
    UPDATE app.supply_lot SET status = 'depleted'
     WHERE supply_lot_id = NEW.supply_lot_id AND status = 'available';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER stock_apply_movement_t AFTER INSERT ON app.stock_movement
  FOR EACH ROW EXECUTE FUNCTION app.stock_apply_movement();
ALTER TABLE app.stock_movement ENABLE ALWAYS TRIGGER stock_apply_movement_t;

-- One earmark, one lot, one hold. A commitment is made once, against a lot
-- that is available; a release or an issue may draw on it only what it holds.
-- The lot's own CHECK refuses holding more than remains; this refuses one
-- earmark spending another's hold.
CREATE FUNCTION app.commitment_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE held bigint; other uuid; st text;
BEGIN
  IF NEW.commitment_id IS NULL THEN RETURN NEW; END IF;
  IF app.stock_movement_posted(NEW.stock_movement_id) THEN RETURN NEW; END IF;
  SELECT m.supply_lot_id INTO other FROM app.stock_movement m
   WHERE m.commitment_id = NEW.commitment_id
     AND m.supply_lot_id <> NEW.supply_lot_id LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'KLK.COMMITMENT_OTHER_LOT: % holds lot %',
      NEW.commitment_id, other USING ERRCODE = '23514';
  END IF;
  SELECT coalesce(sum(m.qty_delta), 0) INTO held FROM app.stock_movement m
   WHERE m.commitment_id = NEW.commitment_id;
  IF NEW.movement_kind = 'commit' THEN
    IF EXISTS (SELECT 1 FROM app.stock_movement m
                WHERE m.commitment_id = NEW.commitment_id
                  AND m.movement_kind = 'commit') THEN
      RAISE EXCEPTION 'KLK.COMMITMENT_ALREADY_MADE: %', NEW.commitment_id
        USING ERRCODE = '23514';
    END IF;
    SELECT status INTO st FROM app.supply_lot
     WHERE supply_lot_id = NEW.supply_lot_id;
    IF st IS DISTINCT FROM 'available' THEN
      RAISE EXCEPTION 'KLK.COMMITMENT_LOT_UNAVAILABLE: lot is %', st
        USING ERRCODE = '23514';
    END IF;
  ELSIF held + NEW.qty_delta < 0 THEN
    RAISE EXCEPTION 'KLK.COMMITMENT_EXCEEDED: % holds % and % was drawn',
      NEW.commitment_id, held, -NEW.qty_delta USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER commitment_guard_t BEFORE INSERT ON app.stock_movement
  FOR EACH ROW EXECUTE FUNCTION app.commitment_guard();
ALTER TABLE app.stock_movement ENABLE ALWAYS TRIGGER commitment_guard_t;

-- ===========================================================================
-- T-09.12 · dispatch_record
-- ===========================================================================
CREATE TABLE app.dispatch_record (
  dispatch_record_id uuid NOT NULL,
  piece_id        uuid NOT NULL,
  piece_ref       text COLLATE "C" NOT NULL,
  packing_record_id uuid NOT NULL,
  hub_id          uuid NOT NULL,
  consignment_awb text COLLATE "C" NULL,    -- cross-service ref -> SVC-11
  courier_code    text COLLATE "C" NULL,
  handed_over_to  text NOT NULL,
  dispatched_by   text COLLATE "C" NOT NULL,
  dispatched_at   timestamptz NOT NULL,
  recorded_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT dispatch_record_pk PRIMARY KEY (dispatch_record_id),
  CONSTRAINT dispatch_record_piece_uq UNIQUE (piece_id),
  CONSTRAINT dispatch_record_packing_uq UNIQUE (packing_record_id),
  CONSTRAINT dispatch_record_packing_fk
    FOREIGN KEY (packing_record_id)
    REFERENCES app.packing_record (packing_record_id),
  CONSTRAINT dispatch_record_hub_fk
    FOREIGN KEY (hub_id) REFERENCES app.hub (hub_id),
  CONSTRAINT dispatch_record_piece_ref_shape
    CHECK (piece_ref ~ '^piece_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$'),
  -- An AWB and a courier travel together or not at all. A dispatch with one
  -- and not the other cannot be reconciled against SVC-11's consignment.
  CONSTRAINT dispatch_record_carrier_pair
    CHECK ((consignment_awb IS NULL) = (courier_code IS NULL)),
  CONSTRAINT dispatch_record_awb_shape
    CHECK (consignment_awb IS NULL OR consignment_awb ~ '^[A-Z0-9-]{6,24}$')
);

-- ===========================================================================
-- T-09.13 · hub_exception — the queue is a first-class screen
-- ===========================================================================
CREATE TABLE app.hub_exception (
  hub_exception_id uuid NOT NULL,
  hub_id          uuid NOT NULL,
  kind            text COLLATE "C" NOT NULL,
  subject_kind    text COLLATE "C" NOT NULL,
  subject_ref     text COLLATE "C" NOT NULL,
  raised_reason   text COLLATE "C" NOT NULL,
  detail          text NOT NULL,
  owner_principal text COLLATE "C" NOT NULL,
  sla_due_at      timestamptz NOT NULL,
  status          text COLLATE "C" NOT NULL DEFAULT 'open',
  resolution_reason text COLLATE "C" NULL,
  resolved_by     text COLLATE "C" NULL,
  resolved_at     timestamptz NULL,
  raised_at       timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT hub_exception_pk PRIMARY KEY (hub_exception_id),
  CONSTRAINT hub_exception_hub_fk FOREIGN KEY (hub_id) REFERENCES app.hub (hub_id),
  CONSTRAINT hub_exception_kind CHECK (kind IN
    ('intake_mismatch','qc_major_failure','stock_shortfall','lot_expiring',
     'clock_skew','damage_on_arrival','unscannable_tag')),
  CONSTRAINT hub_exception_subject_kind
    CHECK (subject_kind IN ('piece','supply_lot','batch','none')),
  CONSTRAINT hub_exception_reason_shape
    CHECK (raised_reason ~ '^HUB\.[A-Z_]+$'),
  CONSTRAINT hub_exception_status
    CHECK (status IN ('open','in_progress','resolved','escalated')),
  CONSTRAINT hub_exception_resolution_shape
    CHECK (resolution_reason IS NULL OR resolution_reason ~ '^HUB\.[A-Z_]+$'),
  -- Two directions rather than one biconditional: a single one passes a row
  -- that is two-thirds resolved (DM-08 §06 found this the hard way).
  CONSTRAINT hub_exception_unresolved_carries_nothing
    CHECK (status IN ('resolved') OR (resolution_reason IS NULL
           AND resolved_by IS NULL AND resolved_at IS NULL)),
  CONSTRAINT hub_exception_resolution_complete
    CHECK (status <> 'resolved' OR (resolution_reason IS NOT NULL
           AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL)),
  CONSTRAINT hub_exception_resolver_differs
    CHECK (resolved_by IS NULL OR resolved_by <> owner_principal)
);

CREATE INDEX hub_exception_queue
  ON app.hub_exception (hub_id, sla_due_at)
  WHERE status IN ('open','in_progress','escalated');

-- ===========================================================================
-- T-09.14 · outbox — DM-00 §15, verbatim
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
  -- Its own two topics, and the audit topic for AuditRecorded alone
  -- (DM-00 2.2 §15): the closed rule refused the one event every service
  -- must write.
  CONSTRAINT outbox_topic
    CHECK (topic IN ('kalakar.supply.hub.v1','kalakar.supply.stock.v1')
      OR (topic = 'kalakar.platform.audit.v1'
          AND event_type = 'AuditRecorded' AND aggregate_type = 'audit_record'
          AND aggregate_id ~ '^audit_[0-7][0-9A-HJKMNP-TV-Z]{25}$')),
  CONSTRAINT outbox_sent_at CHECK ((status = 'sent') = (sent_at IS NOT NULL))
);

CREATE INDEX outbox_sweep ON app.outbox (aggregate_id, outbox_id)
  WHERE status = 'unsent';

-- ===========================================================================
-- T-09.15 · processed_event — DM-00 §15, in its revision 1.6 form
-- ===========================================================================
-- Until v1.1 this table was partitioned by processed_at, a clock_timestamp()
-- default inside the primary key: a redelivery carried a new value, never
-- conflicted, and was applied twice. Partitioned by the event's own UUIDv7
-- time, a redelivery always lands on its first copy.
-- app.uuidv7_floor is defined with the stock ledger (T-09.10).
CREATE TABLE app.processed_event (
  consumer_group text        COLLATE "C" NOT NULL,
  event_id       uuid        NOT NULL,
  topic          text        COLLATE "C" NOT NULL,
  processed_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT processed_event_pk PRIMARY KEY (consumer_group, event_id),
  CONSTRAINT processed_event_uuidv7 CHECK (substr(event_id::text, 15, 1) = '7')
) PARTITION BY RANGE (event_id);

-- One partition per IST month, August 2026 to December 2027, each bounded by
-- the first UUIDv7 of its IST midnight; a scheduled migration adds each month
-- ahead. The partition's key is renamed in the same statement (DM-00 §11).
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
-- Grants. The matrix follows the append-only declarations above.
-- ===========================================================================
GRANT USAGE ON SCHEMA app TO kalakar_hub_app, kalakar_hub_migrator;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  app.bin, app.intake_record, app.supply_item, app.supply_lot,
  app.packing_record, app.dispatch_record, app.hub_exception
  TO kalakar_hub_app;

-- Reference and configuration. The service that obeys a vocabulary must not be
-- able to widen it, and a checklist the application can write is a standard
-- the application can lower.
GRANT SELECT ON app.hub, app.qc_finding_code, app.rule_version
  TO kalakar_hub_app;

-- Append-only. No UPDATE, no DELETE, no TRUNCATE, on parent or partition.
GRANT SELECT, INSERT ON app.qc_attempt, app.qc_finding, app.stock_movement
  TO kalakar_hub_app;
DO $$ DECLARE i integer; BEGIN
  FOR i IN 0..7 LOOP
    EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_hub_app',
                   'qc_attempt_p'||i);
  END LOOP; END $$;
-- Each stock_movement month is granted by app.add_stock_movement_month.

-- The outbox is explicitly exempt from §11's revocation: marking sent and
-- purging at seven days is its entire purpose.
GRANT SELECT, INSERT, UPDATE, DELETE ON app.outbox TO kalakar_hub_app;
GRANT SELECT, INSERT ON app.processed_event TO kalakar_hub_app;
DO $$ DECLARE r text; BEGIN
  FOR r IN SELECT c.relname FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
            WHERE i.inhparent = 'app.processed_event'::regclass LOOP
    EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_hub_app', r);
  END LOOP; END $$;

RESET ROLE;
