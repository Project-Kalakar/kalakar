-- =====================================================================
-- KALAKAR · DM-07 Provenance · SVC-04
-- Database: kalakar_provenance
-- Executed against PostgreSQL 16. Run as a superuser connected to the
-- kalakar_provenance database; every object below is created under
-- SET ROLE kalakar_provenance_owner (DM-00 §10).
-- Conventions: DM-00 revision 2.4.
-- Revision 1.1 of this file: §15 processed_event in its 1.6 form, guarded,
-- and held to the eight topics this service consumes; the outbox's audit
-- exception, its two events and their key; partition names Gate 4 can pass;
-- a display ID that decodes to a UUID; MakingRecorded derived from Media's
-- AssetApproved; and withheld_asset, which records Media's AssetWithdrawn and
-- AssetErased so the page can withhold a picture the chain still cites.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 01 · Roles and schema. DM-00 §10, verbatim shape.
-- ---------------------------------------------------------------------
CREATE ROLE kalakar_provenance_owner NOLOGIN NOINHERIT;
CREATE ROLE kalakar_provenance_migrator LOGIN NOINHERIT IN ROLE kalakar_provenance_owner;
CREATE ROLE kalakar_provenance_app LOGIN NOINHERIT;

CREATE SCHEMA app AUTHORIZATION kalakar_provenance_owner;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO kalakar_provenance_app, kalakar_provenance_migrator;
ALTER DEFAULT PRIVILEGES FOR ROLE kalakar_provenance_owner IN SCHEMA app
  REVOKE ALL ON TABLES FROM PUBLIC;

-- The line whose absence silently breaks the whole design (DM-00 §10).
SET ROLE kalakar_provenance_owner;

-- ---------------------------------------------------------------------
-- 02 · The append-only guard. DM-00 §11 layer 2.
-- ERRCODE 0A000 is feature_not_supported, chosen deliberately: D-06 says
-- the operation does not exist. A permission error (42501) would say it
-- exists and was refused, which is a different and weaker claim.
-- ---------------------------------------------------------------------
CREATE FUNCTION app.deny_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'KLK.APPEND_ONLY_VIOLATION: % on app.%', TG_OP, TG_TABLE_NAME
    USING ERRCODE = '0A000';
END $$;

-- ---------------------------------------------------------------------
-- 03 · Crockford base32 and the verification reference checksum.
-- DM-00 §06: 12 characters, Crockford base32, CSPRNG, checksummed.
-- The 32-symbol alphabet excludes I, L, O and U. The check symbol is
-- Crockford's own mod-37 symbol; minting redraws when it falls outside
-- the 32-symbol set, so all twelve characters stay in one alphabet.
-- ---------------------------------------------------------------------
CREATE FUNCTION app.crockford_value(p_symbols text) RETURNS bigint
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE
  alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  v bigint := 0;
  i int;
  pos int;
BEGIN
  FOR i IN 1..char_length(p_symbols) LOOP
    pos := position(substr(p_symbols, i, 1) IN alphabet);
    IF pos = 0 THEN
      RAISE EXCEPTION 'KLK.CROCKFORD_SYMBOL_INVALID: %', substr(p_symbols, i, 1)
        USING ERRCODE = '22023';
    END IF;
    v := v * 32 + (pos - 1);
  END LOOP;
  RETURN v;
END $$;

-- Deliberately returns true for anything whose shape it does not
-- recognise, deferring to the format CHECK beside it. Two constraints
-- that both refuse the same input leave one of them permanently
-- untestable and its error message permanently unreachable, which was
-- found by auditing what actually fired rather than by reading either.
CREATE FUNCTION app.crockford_checksum_holds(p_reference text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE
  check_alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ*~$=U';
  body text;
  supplied text;
  expected text;
BEGIN
  IF p_reference !~ '^[0-9A-HJKMNP-TV-Z]{12}$' THEN
    RETURN true;   -- not this constraint's question
  END IF;
  body     := substr(p_reference, 1, 11);
  supplied := substr(p_reference, 12, 1);
  expected := substr(check_alphabet, (app.crockford_value(body) % 37)::int + 1, 1);
  RETURN supplied = expected;
END $$;

-- ---------------------------------------------------------------------
-- 04 · Canonical form and the chain step. DM-00 §13, instantiated.
-- Field values are joined with 0x1F and the record terminated with 0x1E.
-- Every field carries a one-byte presence flag first, so a null and an
-- empty string cannot hash identically. Timestamps are RFC 3339 in UTC
-- with exactly six fractional digits. Text is UTF-8, Unicode NFC.
-- The hashed field set is v1, listed in §06 of the document, in this
-- exact order. payload is deliberately absent (§06).
-- ---------------------------------------------------------------------
CREATE FUNCTION app.canonical_field(p_value text) RETURNS bytea
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
           WHEN p_value IS NULL THEN '\x00'::bytea
           ELSE '\x01'::bytea || convert_to(normalize(p_value, NFC), 'UTF8')
         END;
$$;

CREATE FUNCTION app.canonical_instant(p_value timestamptz) RETURNS bytea
LANGUAGE sql IMMUTABLE AS $$
  SELECT app.canonical_field(
    to_char(p_value AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
$$;

CREATE FUNCTION app.provenance_canonical(
  p_piece_id               uuid,
  p_chain_seq              integer,
  p_event_type             text,
  p_reason_code            text,
  p_actor                  text,
  p_on_behalf_of           text,
  p_artisan_id             uuid,
  p_craft_id               uuid,
  p_artisan_name_token     text,
  p_asset_ref              uuid,
  p_observation_confidence text,
  p_occurred_at            timestamptz
) RETURNS bytea
LANGUAGE sql IMMUTABLE AS $$
  SELECT app.canonical_field(p_piece_id::text)          || '\x1f'::bytea
      || app.canonical_field(p_chain_seq::text)         || '\x1f'::bytea
      || app.canonical_field(p_event_type)              || '\x1f'::bytea
      || app.canonical_field(p_reason_code)             || '\x1f'::bytea
      || app.canonical_field(p_actor)                   || '\x1f'::bytea
      || app.canonical_field(p_on_behalf_of)            || '\x1f'::bytea
      || app.canonical_field(p_artisan_id::text)        || '\x1f'::bytea
      || app.canonical_field(p_craft_id::text)          || '\x1f'::bytea
      || app.canonical_field(p_artisan_name_token)      || '\x1f'::bytea
      || app.canonical_field(p_asset_ref::text)         || '\x1f'::bytea
      || app.canonical_field(p_observation_confidence)  || '\x1f'::bytea
      || app.canonical_instant(p_occurred_at)           || '\x1e'::bytea;
$$;

-- row_hash = SHA-256( prev_row_hash || canonical(fields) ). The predecessor
-- is inside the hash, which is what makes the chain a chain.
CREATE FUNCTION app.provenance_row_hash(p_prev bytea, p_canonical bytea)
RETURNS bytea LANGUAGE sql IMMUTABLE AS $$
  SELECT sha256(COALESCE(p_prev, ''::bytea) || p_canonical);
$$;

-- ---------------------------------------------------------------------
-- T-07.01 · provenance_event_type
-- Reference · seeded. The application reads it and cannot write it, so
-- the vocabulary cannot be widened at runtime by the service that must
-- obey it. The five-column unique constraint is what lets an event row
-- pin the three rules by composite foreign key (DM-02 §07's pattern).
-- ---------------------------------------------------------------------
CREATE TABLE app.provenance_event_type (
  event_type             text COLLATE "C" NOT NULL,
  source_service         text COLLATE "C" NOT NULL,
  source_event_type      text COLLATE "C" NULL,
  is_genesis             boolean NOT NULL,
  is_field_observed      boolean NOT NULL,
  requires_reason        boolean NOT NULL,
  requires_asset         boolean NOT NULL,
  renders_on_public_page boolean NOT NULL,
  canonical_field_set    integer NOT NULL,
  description            text NOT NULL,
  CONSTRAINT provenance_event_type_pk PRIMARY KEY (event_type),
  -- The pinning target. Every column here is NOT NULL on both sides, so
  -- MATCH SIMPLE has no null to skip on (DM-00 §11).
  CONSTRAINT provenance_event_type_pinning
    UNIQUE (event_type, is_genesis, is_field_observed, requires_reason, requires_asset),
  CONSTRAINT provenance_event_type_name
    CHECK (event_type ~ '^[A-Z][A-Za-z]+$'),
  CONSTRAINT provenance_event_type_service
    CHECK (source_service ~ '^SVC-[0-9]{2}$'),
  CONSTRAINT provenance_event_type_field_set
    CHECK (canonical_field_set >= 1),
  -- A field-observed type is one whose fact is witnessed on a device in a
  -- village or at a loading bay. It must name the upstream event it is
  -- derived from; a type this service raises itself cannot be one.
  CONSTRAINT provenance_event_type_field_observed_has_source
    CHECK (NOT is_field_observed OR source_event_type IS NOT NULL)
);

-- ---------------------------------------------------------------------
-- T-07.02 · provenance_chain
-- Append-only · unpartitioned. One row per piece, written once, in the
-- same transaction as the genesis event. It carries the two identifiers
-- this service mints: the prov_ display ID that is the topic's aggregate
-- key, and the twelve-character public verification reference.
--
-- It is unpartitioned because verification_ref must be unique across the
-- whole platform, and a unique constraint on a hash-partitioned table
-- must contain the partition key (DM-00 §11). Adding piece_id to satisfy
-- PostgreSQL would let two pieces carry one reference, which is exactly
-- the thing the reference exists to make impossible.
-- ---------------------------------------------------------------------
CREATE TABLE app.provenance_chain (
  chain_id         uuid NOT NULL,
  display_id       text COLLATE "C" NOT NULL,
  piece_id         uuid NOT NULL,
  verification_ref text COLLATE "C" NOT NULL,
  artisan_id       uuid NOT NULL,
  craft_id         uuid NOT NULL,
  cluster_id       uuid NOT NULL,
  is_synthetic     boolean NOT NULL DEFAULT false,
  minted_at        timestamptz NOT NULL,
  recorded_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT provenance_chain_pk PRIMARY KEY (piece_id),
  CONSTRAINT provenance_chain_id_uq UNIQUE (chain_id),
  CONSTRAINT provenance_chain_display_uq UNIQUE (display_id),
  CONSTRAINT provenance_chain_verification_uq UNIQUE (verification_ref),
  -- Twenty-six symbols carry 130 bits and a UUID has 128, so the first
  -- symbol is 0-7 (DM-00 2.2 §06). Revision 1.0's {26} admitted keys that
  -- decode to nothing.
  CONSTRAINT provenance_chain_display_format
    CHECK (display_id ~ '^prov_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  -- Twelve characters, Crockford base32, no I, L, O or U.
  CONSTRAINT provenance_chain_verification_format
    CHECK (verification_ref ~ '^[0-9A-HJKMNP-TV-Z]{12}$'),
  -- A mistyped character must fail cleanly rather than resolve to somebody
  -- else's object (blueprint §09).
  CONSTRAINT provenance_chain_verification_checksum
    CHECK (app.crockford_checksum_holds(verification_ref))
);

-- ---------------------------------------------------------------------
-- T-07.03 · provenance_event
-- DM-00 §11 Shape A, in its canonical form. Every column, type, default
-- and constraint DM-00 states is reproduced here unchanged; the columns
-- below the marker are this document's additions, which DM-00 §13
-- explicitly contemplates ("adding a column to the table does not change
-- the hash input unless the document says so").
-- ---------------------------------------------------------------------
CREATE TABLE app.provenance_event (
  provenance_event_id     uuid NOT NULL,           -- UUIDv7, application-generated (DM-00 §06)
  piece_id                uuid NOT NULL,           -- cross-service ref → SVC-03, no FK (DM-00 §09)
  chain_seq               integer NOT NULL,        -- position in this piece's hash chain
  event_type              text NOT NULL,
  reason_code             text NULL,               -- NAMESPACE.CODE, registered (DM-00 §04)
  actor                   text NOT NULL,           -- user_… or system:… (DM-00 §20)
  on_behalf_of            text NULL,               -- delegation; null unless delegated
  artisan_name_token      text NULL,               -- vault token, never a raw name (DM-00 §14)
  payload                 jsonb NOT NULL DEFAULT '{}'::jsonb,
  prev_row_hash           bytea NULL,              -- null only at chain_seq = 1
  row_hash                bytea NOT NULL,          -- SHA-256 over the canonical form (DM-00 §13)
  observation_confidence  text NOT NULL DEFAULT 'confirmed',
  occurred_at             timestamptz NOT NULL,    -- field-observed, ±72h window (DM-00 §07)
  client_occurred_at      timestamptz NULL,
  clock_offset_ms         bigint NULL,
  recorded_at             timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- ---- DM-07's additions -------------------------------------------
  artisan_id              uuid NOT NULL,           -- cross-service ref → SVC-02, no FK
  craft_id                uuid NOT NULL,           -- cross-service ref → SVC-05, no FK (D-35)
  asset_ref               uuid NULL,               -- cross-service ref → SVC-07, no FK
  source_event_id         uuid NULL,               -- the upstream event that caused this append
  supersedes_event_id     uuid NULL,               -- the correction chain (DM-00 §11)
  type_is_genesis         boolean NOT NULL,        -- pinned from the catalogue
  type_is_field_observed  boolean NOT NULL,        -- pinned from the catalogue
  type_requires_reason    boolean NOT NULL,        -- pinned from the catalogue
  type_requires_asset     boolean NOT NULL,        -- pinned from the catalogue

  CONSTRAINT provenance_event_pk PRIMARY KEY (piece_id, provenance_event_id),
  CONSTRAINT provenance_event_chain UNIQUE (piece_id, chain_seq),
  CONSTRAINT provenance_event_genesis
    CHECK ((chain_seq = 1) = (prev_row_hash IS NULL)),
  CONSTRAINT provenance_event_hash_len CHECK (octet_length(row_hash) = 32),
  CONSTRAINT provenance_event_confidence
    CHECK (observation_confidence IN ('reported', 'confirmed')),
  -- ---- DM-07's additions -------------------------------------------
  CONSTRAINT provenance_event_seq_positive CHECK (chain_seq >= 1),
  CONSTRAINT provenance_event_prev_hash_len
    CHECK (prev_row_hash IS NULL OR octet_length(prev_row_hash) = 32),
  -- Only the genesis type may occupy chain_seq 1, and it may occupy
  -- nothing else. Pinned, so this is a CHECK rather than a convention.
  CONSTRAINT provenance_event_genesis_type
    CHECK (type_is_genesis = (chain_seq = 1)),
  -- DM-00 §07: the field-observed allowlist is closed, and those rows and
  -- only those rows carry 'reported'.
  CONSTRAINT provenance_event_confidence_type
    CHECK ((observation_confidence = 'reported') = type_is_field_observed),
  -- A device time is what makes a report 'reported' rather than 'confirmed'.
  CONSTRAINT provenance_event_confidence_pairing
    CHECK ((observation_confidence = 'reported') = (client_occurred_at IS NOT NULL)),
  CONSTRAINT provenance_event_clock_offset_pairing
    CHECK ((client_occurred_at IS NOT NULL) = (clock_offset_ms IS NOT NULL)),
  -- ±72 hours around recorded_at, and only where a device supplied the time.
  -- Outside it the row goes to the ops exception queue with
  -- TIME.SKEW_EXCEEDED, never clamped (DM-00 §07).
  CONSTRAINT provenance_event_skew_window CHECK (
    NOT type_is_field_observed
    OR (occurred_at >= recorded_at - interval '72 hours'
        AND occurred_at <= recorded_at + interval '72 hours')),
  CONSTRAINT provenance_event_reason_required
    CHECK (type_requires_reason = (reason_code IS NOT NULL)),
  CONSTRAINT provenance_event_reason_format
    CHECK (reason_code IS NULL OR reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  CONSTRAINT provenance_event_asset_required
    CHECK (NOT type_requires_asset OR asset_ref IS NOT NULL),
  CONSTRAINT provenance_event_actor
    CHECK (actor LIKE 'user\_%' OR actor LIKE 'system:%'),
  CONSTRAINT provenance_event_delegation
    CHECK (on_behalf_of IS NULL OR on_behalf_of LIKE 'artisan\_%'),
  -- A correction is a new row citing the old one, and nothing else is.
  CONSTRAINT provenance_event_correction_pairing
    CHECK ((event_type = 'RecordCorrected') = (supersedes_event_id IS NOT NULL)),
  -- The composite FK below is MATCH SIMPLE and has a nullable column, so
  -- it is skipped entirely when supersedes_event_id is null. That is the
  -- intended behaviour and the hole is closed by the pairing CHECK above
  -- (DM-00 §11). piece_id is inside it, so a correction cannot cite an
  -- event recorded against a different object.
  CONSTRAINT provenance_event_supersedes_fk
    FOREIGN KEY (piece_id, supersedes_event_id)
    REFERENCES app.provenance_event (piece_id, provenance_event_id),
  CONSTRAINT provenance_event_chain_fk
    FOREIGN KEY (piece_id) REFERENCES app.provenance_chain (piece_id),
  CONSTRAINT provenance_event_type_fk
    FOREIGN KEY (event_type, type_is_genesis, type_is_field_observed,
                 type_requires_reason, type_requires_asset)
    REFERENCES app.provenance_event_type
      (event_type, is_genesis, is_field_observed, requires_reason, requires_asset)
    ON UPDATE CASCADE
) PARTITION BY HASH (piece_id);

-- ---------------------------------------------------------------------
-- Shape A · the partition factory. All sixteen exist from the first
-- migration; with hash partitioning a missing remainder means inserts
-- fail unpredictably depending on which rows happen to hash there.
-- ---------------------------------------------------------------------
DO $$ DECLARE i int; n text; BEGIN
  FOR i IN 0..15 LOOP
    n := format('provenance_event_p%s', lpad(i::text, 2, '0'));
    EXECUTE format('CREATE TABLE app.%I PARTITION OF app.provenance_event
                    FOR VALUES WITH (MODULUS 16, REMAINDER %s)', n, i);
    EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_provenance_app', n);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I
                    FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()',
                   n||'_ao', n);
    EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', n, n||'_ao');
  END LOOP; END $$;

-- The parent needs its own guard. A statement trigger on a partition does
-- NOT fire for DML naming the parent, exactly as a parent trigger does not
-- fire for DML naming a partition. Seventeen spellings of one mistake.
CREATE TRIGGER provenance_event_ao BEFORE UPDATE OR DELETE ON app.provenance_event
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.provenance_event ENABLE ALWAYS TRIGGER provenance_event_ao;

-- ---------------------------------------------------------------------
-- Indexes on provenance_event. One row each, named for the question.
-- ---------------------------------------------------------------------
-- The append is idempotent on the upstream event that caused it. This is
-- the second line of defence behind processed_event: a duplicate delivery
-- that somehow reaches the insert produces a unique violation rather than
-- a spurious link that verifies perfectly and is a lie. The partition key
-- is inside it, so it is enforced globally and means what it says.
-- Declared ON ONLY and attached per partition, so every index in the
-- family carries a name that says what it protects. A plain
-- CREATE UNIQUE INDEX on the parent generates a name per partition, and
-- it is the generated name — not the parent's — that appears in the
-- error a developer reads at three in the morning (DM-00 §04).
CREATE UNIQUE INDEX provenance_event_no_double_append
  ON ONLY app.provenance_event (piece_id, source_event_id)
  WHERE source_event_id IS NOT NULL;

DO $$ DECLARE i int; n text; ix text; BEGIN
  FOR i IN 0..15 LOOP
    n  := format('provenance_event_p%s', lpad(i::text, 2, '0'));
    ix := n || '_no_double_append';
    EXECUTE format('CREATE UNIQUE INDEX %I ON app.%I (piece_id, source_event_id)
                    WHERE source_event_id IS NOT NULL', ix, n);
    EXECUTE format('ALTER INDEX app.provenance_event_no_double_append
                    ATTACH PARTITION app.%I', ix);
  END LOOP; END $$;

-- "What happened across the platform in this period, by kind" — the
-- corporate impact report and the analytics export.
CREATE INDEX provenance_event_impact_by_kind_and_day
  ON app.provenance_event (event_type, occurred_at);

-- "Everything this maker's work has been through" — the artisan-scoped
-- half of the same report.
CREATE INDEX provenance_event_impact_by_maker
  ON app.provenance_event (artisan_id, occurred_at);

-- ---------------------------------------------------------------------
-- The append guard. Chain linkage and content hash, checked at insert.
-- Layer 2 in DM-00 §11's stack stops a mistaken paste; this stops a
-- correct-looking append built on a stale predecessor, which is the
-- failure the recompute retry exists to avoid (DM-00 §22).
-- ---------------------------------------------------------------------
CREATE FUNCTION app.enforce_chain_append() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  tip_seq  integer;
  tip_hash bytea;
  expected bytea;
BEGIN
  SELECT chain_seq, row_hash INTO tip_seq, tip_hash
    FROM app.provenance_event
   WHERE piece_id = NEW.piece_id
   ORDER BY chain_seq DESC LIMIT 1;

  IF tip_seq IS NULL THEN
    IF NEW.chain_seq <> 1 THEN
      RAISE EXCEPTION 'KLK.CHAIN_GENESIS_REQUIRED: first event is chain_seq %, not 1',
        NEW.chain_seq USING ERRCODE = '23514';
    END IF;
  ELSE
    IF NEW.chain_seq <> tip_seq + 1 THEN
      RAISE EXCEPTION 'KLK.CHAIN_SEQ_NOT_CONTIGUOUS: tip is %, offered %',
        tip_seq, NEW.chain_seq USING ERRCODE = '23514';
    END IF;
    IF NEW.prev_row_hash IS DISTINCT FROM tip_hash THEN
      RAISE EXCEPTION 'KLK.CHAIN_PREDECESSOR_STALE: prev_row_hash does not match the tip'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  expected := app.provenance_row_hash(
    NEW.prev_row_hash,
    app.provenance_canonical(
      NEW.piece_id, NEW.chain_seq, NEW.event_type, NEW.reason_code,
      NEW.actor, NEW.on_behalf_of, NEW.artisan_id, NEW.craft_id,
      NEW.artisan_name_token, NEW.asset_ref,
      NEW.observation_confidence, NEW.occurred_at));

  IF NEW.row_hash <> expected THEN
    RAISE EXCEPTION 'KLK.CHAIN_HASH_MISMATCH: row_hash is not the canonical hash of this row'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER provenance_event_append_guard
  BEFORE INSERT ON app.provenance_event
  FOR EACH ROW EXECUTE FUNCTION app.enforce_chain_append();
ALTER TABLE app.provenance_event ENABLE ALWAYS TRIGGER provenance_event_append_guard;

-- ---------------------------------------------------------------------
-- ---------------------------------------------------------------------
-- Naming the indexes PostgreSQL named for us.
-- DM-00 §04 requires explicit constraint names and gives
-- provenance_event_p14_piece_id_chain_seq_key as the example of what a
-- developer must never meet at three in the morning. Declaring
-- provenance_event_chain on the parent does not prevent it: PostgreSQL
-- creates the partition-level index itself, with a generated name, and
-- that is the name in the error. Renaming the index renames the
-- constraint with it, so the fix is four lines and it belongs in the
-- same migration as the factory.
-- ---------------------------------------------------------------------
DO $$ DECLARE i int; n text; BEGIN
  FOR i IN 0..15 LOOP
    n := format('provenance_event_p%s', lpad(i::text, 2, '0'));
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', n||'_pkey',                    n||'_pk');
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', n||'_piece_id_chain_seq_key',  n||'_chain');
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', n||'_event_type_occurred_at_idx',
                   n||'_impact_by_kind_and_day');
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', n||'_artisan_id_occurred_at_idx',
                   n||'_impact_by_maker');
  END LOOP; END $$;

-- Revision 1.1. The supersession key references provenance_event itself, a
-- partitioned table, so PostgreSQL clones it once per referenced partition
-- and numbers the clones: ..._supersedes_event_id_fkey, _fkey1 ... _fkey15
-- (DM-00 2.3 §11). The loop above never saw them, and v1.0's own gate looked
-- only at indexes. Each clone is named for the partition it references, so
-- the error says which one fired.
DO $fk$ DECLARE c record; BEGIN
  FOR c IN
    SELECT con.conname, r.relname AS target
      FROM pg_constraint con JOIN pg_class r ON r.oid = con.confrelid
     WHERE con.conrelid = 'app.provenance_event'::regclass
       AND con.contype = 'f' AND con.conname ~ '_fkey[0-9]*$'
  LOOP
    EXECUTE format('ALTER TABLE app.provenance_event RENAME CONSTRAINT %I TO %I',
      c.conname, 'provenance_event_supersedes_fk_'
        || regexp_replace(c.target, '^provenance_event_', ''));
  END LOOP;
END $fk$;

-- The chain walk, in the database. DM-00 §13 requires that two
-- implementations produce the same bytes; this is the second one, and CI
-- runs both over the same fixtures. Returns the first chain_seq at which
-- the recomputed hash diverges, or NULL where the chain verifies.
-- ---------------------------------------------------------------------
CREATE FUNCTION app.verify_chain(p_piece_id uuid) RETURNS integer
LANGUAGE plpgsql STABLE AS $$
DECLARE
  r        record;
  prev     bytea := NULL;
  expected bytea;
BEGIN
  FOR r IN
    SELECT * FROM app.provenance_event
     WHERE piece_id = p_piece_id ORDER BY chain_seq
  LOOP
    IF r.prev_row_hash IS DISTINCT FROM prev THEN
      RETURN r.chain_seq;
    END IF;
    expected := app.provenance_row_hash(
      prev,
      app.provenance_canonical(
        r.piece_id, r.chain_seq, r.event_type, r.reason_code,
        r.actor, r.on_behalf_of, r.artisan_id, r.craft_id,
        r.artisan_name_token, r.asset_ref,
        r.observation_confidence, r.occurred_at));
    IF r.row_hash <> expected THEN
      RETURN r.chain_seq;
    END IF;
    prev := r.row_hash;
  END LOOP;
  RETURN NULL;
END $$;

-- ---------------------------------------------------------------------
-- T-07.04 · gi_registration
-- Mutable, and mostly not. The Registry's own facts — the number, the
-- name, what the registration legally protects, the date it was granted
-- — are not the platform's to edit once recorded. Status, validity and
-- journal number move, because a registration lapses or is renewed.
-- ---------------------------------------------------------------------
CREATE TABLE app.gi_registration (
  gi_registration_id    uuid NOT NULL,
  registration_number   text COLLATE "C" NOT NULL,
  application_number    text COLLATE "C" NOT NULL,
  gi_name               text NOT NULL,
  gi_class              integer NOT NULL,
  goods_description     text NOT NULL,
  protected_scope       text NOT NULL,
  registered_proprietor text NOT NULL,
  territory             text NOT NULL,
  journal_number        text COLLATE "C" NOT NULL,
  craft_id              uuid NOT NULL,          -- cross-service ref → SVC-05, no FK (D-35)
  status                text COLLATE "C" NOT NULL,
  registered_on         date NOT NULL,
  valid_until           date NOT NULL,
  recorded_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at            timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT gi_registration_pk PRIMARY KEY (gi_registration_id),
  CONSTRAINT gi_registration_number_uq UNIQUE (registration_number),
  CONSTRAINT gi_registration_status
    CHECK (status IN ('registered', 'lapsed', 'removed')),
  -- The Nice Classification has forty-five classes.
  CONSTRAINT gi_registration_class CHECK (gi_class BETWEEN 1 AND 45),
  CONSTRAINT gi_registration_validity CHECK (valid_until > registered_on),
  -- The column the public page turns on. An empty scope would render as a
  -- claim with nothing behind it.
  CONSTRAINT gi_registration_scope_present
    CHECK (char_length(btrim(protected_scope)) > 0)
);

CREATE FUNCTION app.freeze_gi_registry_facts() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.registration_number IS DISTINCT FROM OLD.registration_number
     OR NEW.application_number IS DISTINCT FROM OLD.application_number
     OR NEW.gi_name             IS DISTINCT FROM OLD.gi_name
     OR NEW.gi_class            IS DISTINCT FROM OLD.gi_class
     OR NEW.goods_description   IS DISTINCT FROM OLD.goods_description
     OR NEW.protected_scope     IS DISTINCT FROM OLD.protected_scope
     OR NEW.registered_proprietor IS DISTINCT FROM OLD.registered_proprietor
     OR NEW.territory           IS DISTINCT FROM OLD.territory
     OR NEW.registered_on       IS DISTINCT FROM OLD.registered_on THEN
    RAISE EXCEPTION
      'KLK.GI_REGISTRY_FACT_IMMUTABLE: % is the Registry''s, not ours',
      NEW.registration_number USING ERRCODE = '0A000';
  END IF;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END $$;

CREATE TRIGGER gi_registration_freeze BEFORE UPDATE ON app.gi_registration
  FOR EACH ROW EXECUTE FUNCTION app.freeze_gi_registry_facts();
ALTER TABLE app.gi_registration ENABLE ALWAYS TRIGGER gi_registration_freeze;

CREATE INDEX gi_registration_by_craft ON app.gi_registration (craft_id)
  WHERE status = 'registered';

-- ---------------------------------------------------------------------
-- T-07.05 · piece_gi_claim
-- Append-only · unpartitioned. A Geographical Indication claim is a legal
-- assertion about a physical object, printed on a card that goes into
-- somebody's home. Blueprint §27: claimed only where the artisan is
-- genuinely entitled, and misuse carries legal consequences. So the
-- claim and its verification are one row, requester is never approver on
-- it, and a withdrawal is a new row citing the old rather than an edit.
-- ---------------------------------------------------------------------
CREATE TABLE app.piece_gi_claim (
  gi_claim_id         uuid NOT NULL,
  piece_id            uuid NOT NULL,
  claim_seq           integer NOT NULL,
  gi_registration_id  uuid NOT NULL,
  decision            text COLLATE "C" NOT NULL,
  basis               text COLLATE "C" NOT NULL,
  claimed_by          text COLLATE "C" NOT NULL,
  verified_by         text COLLATE "C" NULL,
  reason_code         text COLLATE "C" NULL,
  supersedes_claim_id uuid NULL,
  decided_at          timestamptz NULL,
  occurred_at         timestamptz NOT NULL,
  recorded_at         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT piece_gi_claim_pk PRIMARY KEY (gi_claim_id),
  CONSTRAINT piece_gi_claim_seq_uq UNIQUE (piece_id, claim_seq),
  CONSTRAINT piece_gi_claim_seq_positive CHECK (claim_seq >= 1),
  CONSTRAINT piece_gi_claim_chain_fk
    FOREIGN KEY (piece_id) REFERENCES app.provenance_chain (piece_id),
  CONSTRAINT piece_gi_claim_registration_fk
    FOREIGN KEY (gi_registration_id) REFERENCES app.gi_registration (gi_registration_id),
  CONSTRAINT piece_gi_claim_supersedes_fk
    FOREIGN KEY (supersedes_claim_id) REFERENCES app.piece_gi_claim (gi_claim_id),
  CONSTRAINT piece_gi_claim_decision
    CHECK (decision IN ('claimed', 'verified', 'refused', 'withdrawn')),
  -- The basis is a structured code, never free text: after two years the
  -- distribution of bases is the answer to "how do we know these claims
  -- are real", and free text cannot be counted.
  CONSTRAINT piece_gi_claim_basis_format
    CHECK (basis ~ '^[A-Z]+\.[A-Z_]+$'),
  CONSTRAINT piece_gi_claim_reason_format
    CHECK (reason_code IS NULL OR reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  -- Requester ≠ approver, on the row, so the rule survives a bulk import
  -- and an admin screen identically.
  CONSTRAINT piece_gi_claim_verifier_differs
    CHECK (verified_by IS NULL OR verified_by <> claimed_by),
  CONSTRAINT piece_gi_claim_decided_pairing
    CHECK ((decision IN ('verified', 'refused')) = (verified_by IS NOT NULL)),
  CONSTRAINT piece_gi_claim_decided_at_pairing
    CHECK ((verified_by IS NOT NULL) = (decided_at IS NOT NULL)),
  -- Reason codes mandatory on every terminal state (DM-00 §04).
  CONSTRAINT piece_gi_claim_terminal_reason
    CHECK ((decision IN ('refused', 'withdrawn')) = (reason_code IS NOT NULL)),
  CONSTRAINT piece_gi_claim_withdrawal_cites
    CHECK ((decision = 'withdrawn') = (supersedes_claim_id IS NOT NULL)),
  CONSTRAINT piece_gi_claim_actors
    CHECK (claimed_by LIKE 'user\_%' OR claimed_by LIKE 'system:%')
);

-- One verified claim per piece per registration. A withdrawal is a
-- separate row, so the live answer resolves the supersession chain.
CREATE UNIQUE INDEX piece_gi_claim_one_verification
  ON app.piece_gi_claim (piece_id, gi_registration_id)
  WHERE decision = 'verified';

-- "Which claims are waiting for a second pair of eyes" — the ops queue.
CREATE INDEX piece_gi_claim_awaiting_verification
  ON app.piece_gi_claim (occurred_at)
  WHERE decision = 'claimed';

CREATE TRIGGER piece_gi_claim_ao BEFORE UPDATE OR DELETE ON app.piece_gi_claim
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.piece_gi_claim ENABLE ALWAYS TRIGGER piece_gi_claim_ao;

CREATE TRIGGER provenance_chain_ao BEFORE UPDATE OR DELETE ON app.provenance_chain
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.provenance_chain ENABLE ALWAYS TRIGGER provenance_chain_ao;

-- ---------------------------------------------------------------------
-- T-07.06 · maker_public_projection
-- Projection · mutable. DM-00 §12: a fact computed by another service and
-- displayed by this one is a projection with one named source. SVC-02 is
-- the sole writer of the consented public fields; this service consumes
-- PublicProfileChanged and ErasureCompleted and holds nothing else about
-- a person. Keyed on artisan, not piece, because one maker's withdrawal
-- must reach every page at once.
-- ---------------------------------------------------------------------
CREATE TABLE app.maker_public_projection (
  artisan_id          uuid NOT NULL,          -- cross-service ref → SVC-02, no FK
  public_display_name text COLLATE "C" NULL,  -- consented projection (DM-00 §14)
  public_village      text COLLATE "C" NULL,  -- consented projection
  public_story        text NULL,              -- consented projection
  is_withheld         boolean NOT NULL DEFAULT false,
  withheld_reason     text COLLATE "C" NULL,
  vault_consent_seq   bigint NOT NULL DEFAULT 0,
  updated_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT maker_public_projection_pk PRIMARY KEY (artisan_id),
  -- The withheld state and the absence of a name are one fact. A row that
  -- claims to be withheld while still holding a name would render a name.
  CONSTRAINT maker_public_projection_withheld_pairing
    CHECK (is_withheld = (public_display_name IS NULL)),
  CONSTRAINT maker_public_projection_withheld_reason
    CHECK (is_withheld = (withheld_reason IS NOT NULL)),
  CONSTRAINT maker_public_projection_reason_format
    CHECK (withheld_reason IS NULL OR withheld_reason ~ '^[A-Z]+\.[A-Z_]+$'),
  -- Withdrawal clears all three consented columns, not just the name.
  CONSTRAINT maker_public_projection_withheld_clears_all
    CHECK (NOT is_withheld OR (public_village IS NULL AND public_story IS NULL)),
  CONSTRAINT maker_public_projection_seq_nonneg
    CHECK (vault_consent_seq >= 0)
);

-- The mirror sequence may only advance, so a replayed withdrawal cannot
-- undo a later re-consent and a stale projection is detectable rather
-- than invisible (DM-00 §12; DM-05 §10's pattern).
CREATE FUNCTION app.enforce_projection_monotonic() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.vault_consent_seq < OLD.vault_consent_seq THEN
    RAISE EXCEPTION 'KLK.PROJECTION_SEQ_REGRESSED: held %, offered %',
      OLD.vault_consent_seq, NEW.vault_consent_seq USING ERRCODE = '23514';
  END IF;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END $$;

CREATE TRIGGER maker_public_projection_monotonic
  BEFORE UPDATE ON app.maker_public_projection
  FOR EACH ROW EXECUTE FUNCTION app.enforce_projection_monotonic();
ALTER TABLE app.maker_public_projection
  ENABLE ALWAYS TRIGGER maker_public_projection_monotonic;

-- ---------------------------------------------------------------------
-- T-07.07 · chain_verification_run
-- Append-only · unpartitioned. The evidence that the control ran. DM-00
-- §13 requires a sampled daily walk and a full quarterly walk against a
-- restored snapshot; a run record that could be edited would let "we
-- checked and found nothing" be written after the fact.
-- ---------------------------------------------------------------------
CREATE TABLE app.chain_verification_run (
  verification_run_id   uuid NOT NULL,
  run_kind              text COLLATE "C" NOT NULL,
  scope_description     text NOT NULL,
  chains_walked         bigint NOT NULL,
  events_walked         bigint NOT NULL,
  breaks_found          integer NOT NULL,
  first_break_piece_id  uuid NULL,
  first_break_chain_seq integer NULL,
  hash_algo             text COLLATE "C" NOT NULL DEFAULT 'sha256',
  snapshot_label        text COLLATE "C" NULL,
  started_at            timestamptz NOT NULL,
  completed_at          timestamptz NOT NULL,
  recorded_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT chain_verification_run_pk PRIMARY KEY (verification_run_id),
  CONSTRAINT chain_verification_run_kind
    CHECK (run_kind IN ('sampled_daily', 'full_quarterly')),
  -- A break count without a named break is a report nobody can act on.
  CONSTRAINT chain_verification_run_break_pairing
    CHECK ((breaks_found > 0) = (first_break_piece_id IS NOT NULL)),
  CONSTRAINT chain_verification_run_break_seq_pairing
    CHECK ((first_break_piece_id IS NOT NULL) = (first_break_chain_seq IS NOT NULL)),
  CONSTRAINT chain_verification_run_counts
    CHECK (chains_walked >= 0 AND breaks_found >= 0
           AND events_walked >= chains_walked),
  CONSTRAINT chain_verification_run_window
    CHECK (completed_at >= started_at),
  -- DM-00 §13: the quarterly run is against a restored snapshot, so it
  -- costs nothing operationally and simultaneously proves the restore.
  -- A backup that has never been restored is a rumour.
  CONSTRAINT chain_verification_run_snapshot
    CHECK ((run_kind = 'full_quarterly') = (snapshot_label IS NOT NULL)),
  CONSTRAINT chain_verification_run_algo
    CHECK (hash_algo = 'sha256')
);

CREATE INDEX chain_verification_run_latest_by_kind
  ON app.chain_verification_run (run_kind, completed_at DESC);

CREATE TRIGGER chain_verification_run_ao
  BEFORE UPDATE OR DELETE ON app.chain_verification_run
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.chain_verification_run
  ENABLE ALWAYS TRIGGER chain_verification_run_ao;

-- ---------------------------------------------------------------------
-- T-07.08 · outbox  ·  DM-00 §15, instantiated verbatim.
-- ---------------------------------------------------------------------
CREATE TABLE app.outbox (
  outbox_id      bigint GENERATED ALWAYS AS IDENTITY,
  event_id       uuid NOT NULL,
  aggregate_type text NOT NULL,
  aggregate_id   text NOT NULL,
  event_type     text NOT NULL,
  event_version  integer NOT NULL DEFAULT 1,
  topic          text NOT NULL,
  envelope       jsonb NOT NULL,
  status         text NOT NULL DEFAULT 'unsent',
  attempt_count  integer NOT NULL DEFAULT 0,
  last_error     text NULL,
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at        timestamptz NULL,
  CONSTRAINT outbox_pk PRIMARY KEY (outbox_id),
  CONSTRAINT outbox_event_uq UNIQUE (event_id),
  CONSTRAINT outbox_status CHECK (status IN ('unsent','sent','parked')),
  CONSTRAINT outbox_sent_at CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  -- Its own topic, and the audit topic for AuditRecorded alone (DM-00 2.2
  -- §15): revision 1.0's closed rule refused the one event every service
  -- must write. A row addressed anywhere else is a bug when it is written.
  CONSTRAINT outbox_topic CHECK (
    topic = 'kalakar.supply.provenance.v1'
    OR (topic = 'kalakar.platform.audit.v1'
        AND event_type = 'AuditRecorded' AND aggregate_type = 'audit_record'
        AND aggregate_id ~ '^audit_[0-7][0-9A-HJKMNP-TV-Z]{25}$')),
  -- Revision 1.1: the two events DM-18 §13 lists for this topic.
  CONSTRAINT outbox_event_type CHECK (
    topic <> 'kalakar.supply.provenance.v1' OR event_type IN
      ('VerificationReferenceMinted', 'ProvenanceRecorded')),
  -- The aggregate is the chain, not the piece (§04), keyed by a display ID
  -- that decodes to one (revision 1.0 checked only the prefix). An audit
  -- record is outbox_topic's question, so this declines it.
  CONSTRAINT outbox_aggregate CHECK (event_type = 'AuditRecorded'
    OR (aggregate_type = 'provenance_chain'
        AND aggregate_id ~ '^prov_[0-7][0-9A-HJKMNP-TV-Z]{25}$'))
);

CREATE INDEX outbox_sweep ON app.outbox (aggregate_id, outbox_id) WHERE status = 'unsent';

-- ---------------------------------------------------------------------
-- T-07.09 · processed_event  ·  DM-00 §15, in its revision 1.6 form.
-- Until v1.1 this table was partitioned by processed_at, a clock_timestamp()
-- default inside the primary key: a redelivered event carried a new value,
-- never conflicted, and was appended twice. It also had partitions for
-- three months only, so from 1 November 2026 every consumer insert failed
-- with "no partition found". Partitioned by the event's own UUIDv7 time, a
-- redelivery always lands on its first copy.
-- ---------------------------------------------------------------------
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
  CONSTRAINT processed_event_uuidv7 CHECK (substr(event_id::text, 15, 1) = '7'),
  -- Revision 1.1: the eight topics §10 consumes, so a handler subscribed to
  -- a topic that does not exist fails at its first insert. Revision 1.0
  -- named two: kalakar.commerce.order.v1 and kalakar.identity.artisan.v1.
  CONSTRAINT processed_event_topic_consumed CHECK (topic IN (
    'kalakar.supply.piece.v1', 'kalakar.supply.batch.v1',
    'kalakar.supply.hub.v1', 'kalakar.demand.order.v1',
    'kalakar.demand.corporate.v1', 'kalakar.supply.artisan.v1',
    'kalakar.platform.privacy.v1', 'kalakar.platform.media.v1'))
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
    EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_provenance_app', p);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I '
      'FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()', p || '_ao', p);
    EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', p, p || '_ao');
    m := m + interval '1 month';
  END LOOP;
END $pe$;

-- ---------------------------------------------------------------------
-- T-07.10 · withheld_asset  ·  projection · mutable  ·  §08
-- Revision 1.1. A MakingRecorded link cites a work-in-progress photograph
-- by asset_ref, inside the hash, so the link can never change. When Media
-- withdraws or erases that photograph (DM-15 §11), the page must stop
-- showing it and say so. This table is Media's decision, mirrored: one row
-- per withheld asset, and the page renders "image withheld" wherever the
-- chain cites one. The chain itself is untouched and still verifies.
-- ---------------------------------------------------------------------
CREATE TABLE app.withheld_asset (
  asset_id        uuid        NOT NULL,   -- cross-service ref -> SVC-07, no FK
  withheld_state  text        COLLATE "C" NOT NULL,
  reason_code     text        COLLATE "C" NOT NULL,
  source_event_id uuid        NOT NULL,   -- the AssetWithdrawn or AssetErased
  recorded_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT withheld_asset_pk PRIMARY KEY (asset_id),
  CONSTRAINT withheld_asset_state
    CHECK (withheld_state IN ('withdrawn', 'erased')),
  -- DM-15 §06's codes, one rule per state, never a biconditional (DM-08).
  CONSTRAINT withheld_asset_withdrawal_reason CHECK (withheld_state <> 'withdrawn'
    OR reason_code IN ('MEDIA.REPLACED', 'MEDIA.TAKEDOWN',
                       'MEDIA.CONSENT_WITHDRAWN')),
  CONSTRAINT withheld_asset_erasure_reason CHECK (withheld_state <> 'erased'
    OR reason_code = 'MEDIA.PRINCIPAL_ERASED'),
  CONSTRAINT withheld_asset_uuidv7
    CHECK (substr(source_event_id::text, 15, 1) = '7')
);

-- A withheld picture never comes back: Media's machine has no edge out of
-- withdrawn except to erased, and none out of erased. So the one edit is
-- withdrawn -> erased, and the row is never deleted (no grant).
CREATE FUNCTION app.withhold_only_forward() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.asset_id <> OLD.asset_id
     OR NOT (OLD.withheld_state = 'withdrawn' AND NEW.withheld_state = 'erased') THEN
    RAISE EXCEPTION 'KLK.ASSET_WITHHOLD_FINAL: % -> %',
      OLD.withheld_state, NEW.withheld_state USING ERRCODE = '23514';
  END IF;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER withheld_asset_forward BEFORE UPDATE ON app.withheld_asset
  FOR EACH ROW EXECUTE FUNCTION app.withhold_only_forward();
ALTER TABLE app.withheld_asset ENABLE ALWAYS TRIGGER withheld_asset_forward;

-- ---------------------------------------------------------------------
-- Grants. DM-00 §11's matrix, narrowed where this service can be
-- narrower than the class allows.
-- ---------------------------------------------------------------------
-- append_only: SELECT, INSERT and nothing else, on the parent and on
-- every partition.
GRANT SELECT, INSERT ON app.provenance_event      TO kalakar_provenance_app;
GRANT SELECT, INSERT ON app.provenance_chain      TO kalakar_provenance_app;
GRANT SELECT, INSERT ON app.piece_gi_claim        TO kalakar_provenance_app;
GRANT SELECT, INSERT ON app.chain_verification_run TO kalakar_provenance_app;
GRANT SELECT, INSERT ON app.processed_event       TO kalakar_provenance_app;

REVOKE UPDATE, DELETE, TRUNCATE ON app.provenance_event
  FROM PUBLIC, kalakar_provenance_app, kalakar_provenance_migrator;
REVOKE UPDATE, DELETE, TRUNCATE ON app.provenance_chain
  FROM PUBLIC, kalakar_provenance_app, kalakar_provenance_migrator;
REVOKE UPDATE, DELETE, TRUNCATE ON app.piece_gi_claim
  FROM PUBLIC, kalakar_provenance_app, kalakar_provenance_migrator;
REVOKE UPDATE, DELETE, TRUNCATE ON app.chain_verification_run
  FROM PUBLIC, kalakar_provenance_app, kalakar_provenance_migrator;
REVOKE UPDATE, DELETE, TRUNCATE ON app.processed_event
  FROM PUBLIC, kalakar_provenance_app, kalakar_provenance_migrator;

-- Reference table: read, never written by the application. A state
-- vocabulary the service must obey cannot be widened by that service.
GRANT SELECT ON app.provenance_event_type TO kalakar_provenance_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON app.provenance_event_type
  FROM PUBLIC, kalakar_provenance_app;

-- The GI registry is operationally maintained, so the application writes
-- it — but the Registry's own facts are frozen by trigger, not by grant,
-- because a lapse is an ops action and a renumbering is not.
GRANT SELECT, INSERT, UPDATE ON app.gi_registration TO kalakar_provenance_app;
REVOKE DELETE, TRUNCATE ON app.gi_registration FROM PUBLIC, kalakar_provenance_app;

-- The projection is rebuilt from events, never deleted from: an erased
-- maker's row must survive to answer "withheld" rather than "unknown".
GRANT SELECT, INSERT, UPDATE ON app.maker_public_projection TO kalakar_provenance_app;
REVOKE DELETE, TRUNCATE ON app.maker_public_projection
  FROM PUBLIC, kalakar_provenance_app;

-- Outbox: explicitly exempt from §11's revocation. Marking rows sent and
-- purging them is its entire purpose.
GRANT SELECT, INSERT, UPDATE, DELETE ON app.outbox TO kalakar_provenance_app;

-- Dedup partitions are granted where the factory creates each month.

-- Withheld assets: written by the media consumer, moved forward once, never
-- deleted — the row is what makes the page say "withheld" rather than show.
GRANT SELECT, INSERT, UPDATE ON app.withheld_asset TO kalakar_provenance_app;
REVOKE DELETE, TRUNCATE ON app.withheld_asset FROM PUBLIC, kalakar_provenance_app;

GRANT EXECUTE ON FUNCTION app.crockford_value(text)        TO kalakar_provenance_app;
GRANT EXECUTE ON FUNCTION app.crockford_checksum_holds(text) TO kalakar_provenance_app;
GRANT EXECUTE ON FUNCTION app.verify_chain(uuid)           TO kalakar_provenance_app;

-- ---------------------------------------------------------------------
-- Seed · the provenance event vocabulary. Repository-seeded,
-- insert-if-absent, never DO UPDATE (DM-00 §20).
-- Twelve types. The seven on the happy path, three that are exceptions,
-- and two this service raises itself.
-- ---------------------------------------------------------------------
INSERT INTO app.provenance_event_type
  (event_type, source_service, source_event_type, is_genesis, is_field_observed,
   requires_reason, requires_asset, renders_on_public_page, canonical_field_set, description)
VALUES
  ('PieceRegistered',      'SVC-03', 'PieceCreated',    true,  false, false, false, false, 1,
   'Genesis. The object entered the platform''s record and the verification reference was minted.'),
  ('MakingRecorded',       'SVC-07', 'AssetApproved',   false, false, false, true,  true,  1,
   'Work-in-progress evidence during production or a commission. Carries the media reference.'),
  ('ReadinessReported',    'SVC-03', 'PieceReadyReported', false, true, false, false, false, 1,
   'The maker, or a coordinator on their behalf, reported the object finished in the village.'),
  ('BatchDeparted',        'SVC-11', 'BatchDispatched', false, true,  false, false, false, 1,
   'The object left the cluster on a batch. Custody passed from the maker to the platform.'),
  ('IntakeCaptured',       'SVC-12', 'ItemReceived',    false, true,  false, false, true,  1,
   'Arrival and scan at the hub. The intake date the public page renders.'),
  ('QualityCheckRecorded', 'SVC-12', 'QCPassed',        false, false, true,  false, true,  1,
   'One inspection attempt and its outcome, against a versioned per-craft checklist.'),
  ('DispatchedToBuyer',    'SVC-12', 'ItemDispatched',  false, false, false, false, true,  1,
   'The object left the hub for a buyer. The dispatch date the public page renders.'),
  ('DeliveryConfirmed',    'SVC-09', 'OrderDelivered',  false, false, false, false, false, 1,
   'The object reached the buyer. Starts the return window and the payout clock.'),
  ('ReturnInspected',      'SVC-09', 'ReturnReceived',  false, false, true,  false, false, 1,
   'The object came back and was inspected. Relisting is a further event on this same chain.'),
  ('GiClaimRecorded',      'SVC-04', NULL,              false, false, false, false, true,  1,
   'A Geographical Indication claim was verified for this object by a second pair of eyes.'),
  ('MakerIdentityWithheld','SVC-20', 'ConsentWithdrawn', false, false, true, false,  true,  1,
   'The maker withdrew consent or was erased. The record survives; the person does not.'),
  ('RecordCorrected',      'SVC-04', NULL,              false, false, true,  false, false, 1,
   'A correcting record superseding an earlier event on this chain. Nothing is ever edited.')
ON CONFLICT DO NOTHING;

RESET ROLE;
