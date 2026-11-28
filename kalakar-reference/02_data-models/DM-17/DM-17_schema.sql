-- ============================================================================
-- DM-17 · SVC-18 Audit · kalakar_audit · PostgreSQL 16
-- Run as a superuser, connected to an empty database named kalakar_audit
-- (UTF8, LC_COLLATE C, template0). Everything after the bootstrap runs as the
-- owner role, per DM-00 §10; the one superuser object, the DDL guard's event
-- trigger, is created at the end. Analytics (SVC-16, ClickHouse) is a second
-- script: DM-17_analytics_schema.sql, with DM-17_analytics_users.xml.
-- ============================================================================
\set ON_ERROR_STOP on

-- ---------------------------------------------------------------- bootstrap --
CREATE ROLE kalakar_audit_owner    NOLOGIN NOINHERIT;
CREATE ROLE kalakar_audit_migrator LOGIN NOINHERIT IN ROLE kalakar_audit_owner;
CREATE ROLE kalakar_audit_app      LOGIN NOINHERIT;

CREATE SCHEMA app AUTHORIZATION kalakar_audit_owner;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO kalakar_audit_app, kalakar_audit_migrator;
ALTER DEFAULT PRIVILEGES FOR ROLE kalakar_audit_owner IN SCHEMA app
  REVOKE ALL ON TABLES FROM PUBLIC;
CREATE EXTENSION IF NOT EXISTS btree_gist;

SET ROLE kalakar_audit_owner;

-- ------------------------------------------------------------ shared helpers --
-- DM-00 §11: the guard every append-only relation carries, parent and partition.
CREATE FUNCTION app.deny_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'KLK.APPEND_ONLY_VIOLATION: % on %', TG_OP, TG_TABLE_NAME;
END $$;

-- DM-00 §15, verbatim: the first UUIDv7 of an instant, for partition bounds.
CREATE FUNCTION app.uuidv7_floor(ts timestamptz) RETURNS uuid
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4)
          || '-0000-0000-000000000000')::uuid
    FROM (SELECT lpad(to_hex((extract(epoch FROM ts) * 1000)::bigint), 12, '0')
            AS h) x
$$;

-- The millisecond a UUIDv7 carries in its first 48 bits.
CREATE FUNCTION app.uuidv7_ms(u uuid) RETURNS bigint
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT ('x' || substr(replace(u::text, '-', ''), 1, 12))::bit(48)::bigint
$$;

-- A fresh UUIDv7 for an instant: Audit's own rows (a seal, an anchor, a drop).
CREATE FUNCTION app.new_uuidv7(ts timestamptz) RETURNS uuid
LANGUAGE sql VOLATILE STRICT AS $$
  SELECT (lpad(to_hex(floor(extract(epoch FROM ts) * 1000)::bigint), 12, '0')
          || '7' || substr(md5(random()::text), 1, 3)
          || to_hex(8 + floor(random() * 4)::int)
          || substr(md5(random()::text), 1, 15))::uuid
$$;

-- DM-00 §06 display IDs: Crockford base32 of the 128 bits, two zero bits on
-- top, so twenty-six characters whose first is 0–7.
CREATE FUNCTION app.uuid_to_crockford(u uuid) RETURNS text
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE b bit(130) := B'00' || ('x' || replace(u::text, '-', ''))::bit(128);
        r text := ''; i int;
BEGIN
  FOR i IN 0..25 LOOP
    r := r || substr('0123456789ABCDEFGHJKMNPQRSTVWXYZ',
                     substring(b FROM i * 5 + 1 FOR 5)::int + 1, 1);
  END LOOP;
  RETURN r;
END $$;

CREATE FUNCTION app.crockford_to_uuid(s text) RETURNS uuid
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE b text := ''; h text := ''; i int; v int;
BEGIN
  IF s !~ '^[0-7][0-9A-HJKMNP-TV-Z]{25}$' THEN
    RAISE EXCEPTION 'KLK.DISPLAY_ID_INVALID: %', s;
  END IF;
  FOR i IN 1..26 LOOP
    v := strpos('0123456789ABCDEFGHJKMNPQRSTVWXYZ', substr(s, i, 1)) - 1;
    b := b || v::bit(5)::text;
  END LOOP;
  b := substr(b, 3);
  FOR i IN 0..31 LOOP
    h := h || to_hex(substring(b FROM i * 4 + 1 FOR 4)::bit(4)::int);
  END LOOP;
  RETURN h::uuid;
END $$;

-- DM-00 §11's naming correction, as a function the monthly factory calls:
-- every index a partition inherited is renamed after the parent's.
CREATE FUNCTION app.name_partition_indexes(parent text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE p record; nm text;
BEGIN
  FOR p IN
    SELECT ci.relname AS child_index, cp.relname AS parent_index,
           ct.relname AS child_table
      FROM pg_inherits ix
      JOIN pg_class ci ON ci.oid = ix.inhrelid
      JOIN pg_class cp ON cp.oid = ix.inhparent
      JOIN pg_index i  ON i.indexrelid = ci.oid
      JOIN pg_class ct ON ct.oid = i.indrelid
     WHERE cp.relnamespace = 'app'::regnamespace
       AND cp.relname LIKE parent || '%'
       AND ci.relname ~ '(_idx|_pkey|_key)$'
  LOOP
    nm := p.child_table || '_'
          || regexp_replace(p.parent_index, '^' || parent || '_', '');
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', p.child_index, nm);
  END LOOP;
END $$;

-- -------------------------------------------------- the canonical form (§05) --
-- DM-00 §13's rules, instantiated: UTF-8 NFC, a one-byte presence flag, 0x1F
-- between fields, 0x1E at the end. A map is its entries in byte order of key,
-- key 0x1D value, entries joined by 0x1C. Declared IMMUTABLE: the database
-- encoding is fixed at UTF8 and the formats below never consult the locale.
CREATE FUNCTION app.canon_text(t text) RETURNS bytea
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN t IS NULL THEN '\x00'::bytea
              ELSE '\x01'::bytea || convert_to(normalize(t, NFC), 'UTF8') END
$$;

CREATE FUNCTION app.canon_ts(ts timestamptz) RETURNS bytea
LANGUAGE sql IMMUTABLE AS $$
  SELECT app.canon_text(to_char(ts AT TIME ZONE 'UTC',
                                'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
$$;

CREATE FUNCTION app.canon_map(m jsonb) RETURNS bytea
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN m IS NULL THEN '\x00'::bytea
    -- Total, so that a value of the wrong shape is refused by the shape rule
    -- (audit_record_before_is_flat), never by an encoder error. Such a value
    -- is never stored, so this branch is never anchored.
    WHEN jsonb_typeof(m) <> 'object' THEN '\x01'::bytea || convert_to(m::text, 'UTF8')
    ELSE '\x01'::bytea || coalesce((
      SELECT string_agg(convert_to(normalize(e.key, NFC), 'UTF8') || '\x1d'::bytea
                        || app.canon_text(e.value), '\x1c'::bytea
                        ORDER BY convert_to(normalize(e.key, NFC), 'UTF8'))
        FROM jsonb_each_text(m) e), ''::bytea) END
$$;

-- Fields joined by 0x1F, the record terminated by 0x1E (DM-00 §13).
CREATE FUNCTION app.canon_join(parts bytea[]) RETURNS bytea
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT string_agg(p, '\x1f'::bytea ORDER BY i) || '\x1e'::bytea
    FROM unnest(parts) WITH ORDINALITY AS u(p, i)
$$;

-- The leaf: SHA-256 over 0x00 and the record (RFC 6962's leaf prefix). Every
-- column of audit_record except the leaf itself, in this order, and no other.
CREATE FUNCTION app.audit_leaf(
  p_audit_id uuid, p_event_id uuid, p_occurred_at timestamptz,
  p_recorded_at timestamptz, p_anchor_date date, p_service_id text,
  p_entity_type text, p_entity_id text, p_entity_id_pattern text, p_action text,
  p_change_kind text, p_retention_class text, p_actor text, p_on_behalf_of text,
  p_permission_used text, p_granted_via text, p_role_id uuid, p_session_id uuid,
  p_elevation text, p_elevation_id uuid, p_approved_by text, p_ip_token text,
  p_user_agent_token text, p_before_state jsonb, p_after_state jsonb,
  p_correlation_id text, p_causation_id text, p_is_synthetic boolean)
RETURNS bytea LANGUAGE sql IMMUTABLE AS $$
  SELECT sha256('\x00'::bytea || app.canon_join(ARRAY[
    app.canon_text(p_audit_id::text), app.canon_text(p_event_id::text),
    app.canon_ts(p_occurred_at), app.canon_ts(p_recorded_at),
    app.canon_text(to_char(p_anchor_date, 'YYYY-MM-DD')),
    app.canon_text(p_service_id), app.canon_text(p_entity_type),
    app.canon_text(p_entity_id), app.canon_text(p_entity_id_pattern),
    app.canon_text(p_action), app.canon_text(p_change_kind),
    app.canon_text(p_retention_class), app.canon_text(p_actor),
    app.canon_text(p_on_behalf_of), app.canon_text(p_permission_used),
    app.canon_text(p_granted_via), app.canon_text(p_role_id::text),
    app.canon_text(p_session_id::text), app.canon_text(p_elevation),
    app.canon_text(p_elevation_id::text), app.canon_text(p_approved_by),
    app.canon_text(p_ip_token), app.canon_text(p_user_agent_token),
    app.canon_map(p_before_state), app.canon_map(p_after_state),
    app.canon_text(p_correlation_id), app.canon_text(p_causation_id),
    app.canon_text(CASE WHEN p_is_synthetic THEN 'true' ELSE 'false' END)]))
$$;

-- RFC 6962 §2.1, bottom-up: pair left to right, carry an odd last node up
-- unchanged. That yields the split definition's root; the Python verifier
-- computes the split definition, so the two must agree (§05).
CREATE FUNCTION app.merkle_root(leaves bytea[]) RETURNS bytea
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE lvl bytea[] := coalesce(leaves, '{}'); nxt bytea[]; i int; n int;
BEGIN
  n := coalesce(array_length(lvl, 1), 0);
  IF n = 0 THEN RETURN sha256(''::bytea); END IF;
  WHILE n > 1 LOOP
    nxt := '{}'; i := 1;
    WHILE i <= n LOOP
      IF i = n THEN nxt := nxt || lvl[i];
      ELSE nxt := nxt || sha256('\x01'::bytea || lvl[i] || lvl[i + 1]); END IF;
      i := i + 2;
    END LOOP;
    lvl := nxt; n := array_length(lvl, 1);
  END LOOP;
  RETURN lvl[1];
END $$;

-- ---------------------------------------------------------- the diff (§06) --
-- Two flat maps of strings. Each rule below answers one question and passes
-- any input that is another rule's question, so a refusal has one cause.
CREATE FUNCTION app.diff_is_flat(m jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT m IS NULL OR (jsonb_typeof(m) = 'object' AND m <> '{}'::jsonb
    AND NOT EXISTS (SELECT 1 FROM jsonb_each(m) e
      WHERE e.key !~ '^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$'
         OR jsonb_typeof(e.value) NOT IN ('string', 'null')))
$$;

-- The string-valued entries of both sides; anything else is diff_is_flat's.
CREATE FUNCTION app.diff_entries(b jsonb, a jsonb)
RETURNS TABLE (k text, v text) LANGUAGE sql IMMUTABLE AS $$
  SELECT e.key, e.value #>> '{}'
    FROM (SELECT b AS m UNION ALL SELECT a) s, jsonb_each(s.m) e
   WHERE jsonb_typeof(s.m) = 'object'
     AND jsonb_typeof(e.value) IN ('string', 'null')
$$;

CREATE FUNCTION app.diff_same_fields(b jsonb, a jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT b IS NULL OR a IS NULL OR jsonb_typeof(b) <> 'object'
      OR jsonb_typeof(a) <> 'object'
      OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(b) k)
         IS NOT DISTINCT FROM
         (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(a) k)
$$;

CREATE FUNCTION app.diff_changes(b jsonb, a jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT NOT app.diff_same_fields(b, a) OR b IS NULL OR a IS NULL
      OR jsonb_typeof(b) <> 'object' OR jsonb_typeof(a) <> 'object'
      OR b = '{}'::jsonb OR b IS DISTINCT FROM a
$$;

CREATE FUNCTION app.diff_has_blind_index(b jsonb, a jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT EXISTS (SELECT 1 FROM app.diff_entries(b, a) WHERE k ~ 'bidx')
$$;

CREATE FUNCTION app.diff_has_contact_field(b jsonb, a jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT EXISTS (SELECT 1 FROM app.diff_entries(b, a)
    WHERE k !~ 'bidx'
      AND k ~ ('(^|\.)(phone|mobile|email|address|postal_address|ip'
               || '|ip_address|user_agent|upi_vpa|bank_account'
               || '|account_number|ifsc|full_name|password|otp)$'))
$$;

CREATE FUNCTION app.diff_tokens_ok(b jsonb, a jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT NOT EXISTS (SELECT 1 FROM app.diff_entries(b, a)
    WHERE k ~ '_token$' AND k !~ 'bidx' AND v IS NOT NULL
      AND v !~ '^tok_[0-9A-HJKMNP-TV-Z]{26}$')
$$;

CREATE FUNCTION app.diff_minor_ok(b jsonb, a jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT NOT EXISTS (SELECT 1 FROM app.diff_entries(b, a)
    WHERE k ~ '_minor$' AND k !~ 'bidx' AND v IS NOT NULL
      AND v !~ '^-?[0-9]+$')
$$;

CREATE FUNCTION app.diff_has_contact_value(b jsonb, a jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT EXISTS (SELECT 1 FROM app.diff_entries(b, a)
    WHERE v IS NOT NULL
      AND k !~ '(_token|_minor|_id|_at|_date|_bp|_seq|_version)$'
      AND k !~ 'bidx'
      AND NOT k ~ ('(^|\.)(phone|mobile|email|address|postal_address|ip'
                   || '|ip_address|user_agent|upi_vpa|bank_account'
                   || '|account_number|ifsc|full_name|password|otp)$')
      AND (v ~ '[^@[:space:]]+@[^@[:space:]]+\.[A-Za-z]'
           OR v ~ '(\+?[0-9] ?){10,}'))
$$;

-- ------------------------------------------------- T-17.01 · audit_action --
CREATE TABLE app.audit_action (
  entity_type       text COLLATE "C" NOT NULL,
  action            text COLLATE "C" NOT NULL,
  service_id        text COLLATE "C" NOT NULL,
  entity_id_pattern text COLLATE "C" NOT NULL,  -- what this type's IDs look like
  change_kind       text COLLATE "C" NOT NULL,
  retention_class   text COLLATE "C" NOT NULL,
  description       text NOT NULL,
  CONSTRAINT audit_action_pk PRIMARY KEY (entity_type, action),
  -- The target of audit_record's six-column pin. Every column NOT NULL on both
  -- sides, so MATCH SIMPLE has no null to skip on (DM-00 §11).
  CONSTRAINT audit_action_pin_uq UNIQUE (entity_type, action, service_id,
    entity_id_pattern, change_kind, retention_class),
  CONSTRAINT audit_action_one_owner_ex
    EXCLUDE USING gist (entity_type WITH =, service_id WITH <>),
  CONSTRAINT audit_action_one_id_form_ex
    EXCLUDE USING gist (entity_type WITH =, entity_id_pattern WITH <>),
  -- A service or an engine: every engine audits its people's actions.
  CONSTRAINT audit_action_service_format
    CHECK (service_id ~ '^(SVC|ENG)-[0-9]{2}$'),
  CONSTRAINT audit_action_entity_format CHECK (entity_type ~ '^[a-z][a-z_]*$'),
  CONSTRAINT audit_action_action_format CHECK (action ~ '^[a-z][a-z_]*$'),
  CONSTRAINT audit_action_pattern_anchored
    CHECK (entity_id_pattern ~ '^\^.*\$$'),
  CONSTRAINT audit_action_change_kind
    CHECK (change_kind IN ('create', 'update', 'delete', 'command')),
  CONSTRAINT audit_action_retention_class
    CHECK (retention_class IN ('financial', 'standard'))
);
-- The registry grows and never forgets a verb: a decade of rows cites it.
CREATE TRIGGER audit_action_ao BEFORE UPDATE OR DELETE OR TRUNCATE
  ON app.audit_action FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.audit_action ENABLE ALWAYS TRIGGER audit_action_ao;

-- SVC-18's own actions. Every other row ships with its producer's contract.
INSERT INTO app.audit_action (entity_type, action, service_id, entity_id_pattern,
  change_kind, retention_class, description) VALUES
 ('audit_day', 'sealed', 'SVC-18', '^[0-9]{4}-[0-9]{2}-[0-9]{2}$', 'command',
  'financial', 'An IST day sealed by system:audit.day_sealer (§07)'),
 ('merkle_anchor', 'anchored', 'SVC-18', '^[0-9]{4}-[0-9]{2}-[0-9]{2}$', 'create',
  'financial', 'A sealed day''s root written to Object Lock (§08)'),
 ('audit_partition', 'partition_dropped', 'SVC-18',
  '^audit_record_[0-9]{4}_[0-9]{2}$', 'delete', 'financial',
  'A month of audit records disposed of under dual control (§10)');

-- The six engines' actions (DM-18 §03): an entity type per rule set and per
-- saga kind, so that no two engines share one (audit_action_one_owner_ex).
-- Insert-if-absent (DM-00 §20): each engine's contract shipping the same rows
-- later changes nothing.
INSERT INTO app.audit_action (entity_type, action, service_id, entity_id_pattern,
  change_kind, retention_class, description)
SELECT e.entity_type, a.action, e.service_id,
       coalesce(e.id_form, '^' || a.prefix || '_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
       a.change_kind, e.retention_class, e.entity_type || ': ' || a.what
  FROM (VALUES
    ('fulfilment_policy',  'ENG-01', 'rule',   'standard',  NULL),
    ('order_saga',         'ENG-01', 'saga',   'standard',  NULL),
    ('corporate_workflow', 'ENG-02', 'rule',   'standard',  NULL),
    ('corporate_saga',     'ENG-02', 'saga',   'standard',  NULL),
    ('pricing_bands',      'ENG-03', 'rule',   'standard',  NULL),
    ('promise_policy',     'ENG-04', 'rule',   'standard',  NULL),
    ('payout_timing',      'ENG-05', 'rule',   'financial', NULL),
    ('payout_saga',        'ENG-05', 'saga',   'financial', NULL),
    ('commission_policy',  'ENG-06', 'rule',   'standard',  NULL),
    ('commission_saga',    'ENG-06', 'saga',   'standard',  NULL),
    ('commission',         'ENG-06', 'comm',   'standard',  NULL),
    ('commission_switch',  'ENG-06', 'switch', 'standard',
     '^(custom_builds|full_commission)$')
  ) e (entity_type, service_id, kind, retention_class, id_form)
  JOIN (VALUES
    ('rule',   'rule', 'version_created',    'create',  'a rule version drafted'),
    ('rule',   'rule', 'version_approved',   'update',  'approved by another person'),
    ('rule',   'rule', 'version_superseded', 'update',  'closed by its successor'),
    ('saga',   'saga', 'exception_resolved', 'command', 'an exception resolved'),
    ('saga',   'saga', 'saga_abandoned',     'update',  'abandoned by a person'),
    ('comm',   'comm', 'accepted_on_behalf', 'command', 'a run quote accepted'),
    ('comm',   'comm', 'revision_decided',   'command', 'a date revision decided'),
    ('switch', NULL,   'engaged',            'update',  'engaged, with its reason'),
    ('switch', NULL,   'disengaged',         'update',  'disengaged')
  ) a (kind, prefix, action, change_kind, what) USING (kind)
ON CONFLICT DO NOTHING;

-- ------------------------------------------------- T-17.03 · audit_day --
CREATE TABLE app.audit_day (
  anchor_date date        NOT NULL,           -- the IST day
  opened_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  sealed_at   timestamptz NULL,
  sealed_by   text COLLATE "C" NULL,
  CONSTRAINT audit_day_pk PRIMARY KEY (anchor_date),
  CONSTRAINT audit_day_sealed_after_day_ends CHECK (sealed_at IS NULL
    OR sealed_at >= (anchor_date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'),
  CONSTRAINT audit_day_sealer
    CHECK (sealed_by IS NULL OR sealed_by = 'system:audit.day_sealer'),
  CONSTRAINT audit_day_seal_attributed
    CHECK (sealed_at IS NULL OR sealed_by IS NOT NULL),
  CONSTRAINT audit_day_attribution_sealed
    CHECK (sealed_by IS NULL OR sealed_at IS NOT NULL)
);
CREATE INDEX audit_day_unsealed ON app.audit_day (anchor_date)
  WHERE sealed_at IS NULL;

-- Open to sealed, once; nothing else, ever.
CREATE FUNCTION app.audit_day_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'KLK.AUDIT_DAY_PERMANENT: % on audit_day', TG_OP;
  END IF;
  IF OLD.sealed_at IS NOT NULL THEN
    RAISE EXCEPTION 'KLK.AUDIT_SEAL_FINAL: % was sealed at %',
      OLD.anchor_date, OLD.sealed_at;
  END IF;
  IF NEW.anchor_date <> OLD.anchor_date OR NEW.opened_at <> OLD.opened_at THEN
    RAISE EXCEPTION 'KLK.AUDIT_DAY_PERMANENT: only the seal may be set';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER audit_day_guard BEFORE UPDATE OR DELETE ON app.audit_day
  FOR EACH ROW EXECUTE FUNCTION app.audit_day_guard();
CREATE TRIGGER audit_day_ao BEFORE TRUNCATE ON app.audit_day
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.audit_day ENABLE ALWAYS TRIGGER audit_day_guard;
ALTER TABLE app.audit_day ENABLE ALWAYS TRIGGER audit_day_ao;

-- ------------------------------------------------- T-17.02 · audit_record --
CREATE TABLE app.audit_record (
  audit_id          uuid        NOT NULL,  -- producer-minted UUIDv7
  event_id          uuid        NOT NULL,  -- the AuditRecorded envelope's ID
  occurred_at       timestamptz NOT NULL,  -- the action; = audit_id's millisecond
  recorded_at       timestamptz NOT NULL DEFAULT clock_timestamp(),
  anchor_date       date        NOT NULL   -- the IST day whose root covers it
    GENERATED ALWAYS AS ((recorded_at AT TIME ZONE 'Asia/Kolkata')::date) STORED,
  service_id        text COLLATE "C" NOT NULL,  -- SVC-nn, pinned (T-17.01)
  entity_type       text COLLATE "C" NOT NULL,
  entity_id         text COLLATE "C" NOT NULL,  -- display ID where one exists
  entity_id_pattern text COLLATE "C" NOT NULL,  -- pinned (T-17.01)
  action            text COLLATE "C" NOT NULL,
  change_kind       text COLLATE "C" NOT NULL,  -- pinned (T-17.01)
  retention_class   text COLLATE "C" NOT NULL,  -- pinned (T-17.01)
  actor             text COLLATE "C" NOT NULL,  -- user_… or system:…
  on_behalf_of      text COLLATE "C" NULL,      -- delegation; null unless delegated
  permission_used   text COLLATE "C" NOT NULL,
  granted_via       text COLLATE "C" NOT NULL,  -- role or direct_grant
  role_id           uuid NULL,                  -- cross-service ref → SVC-01, no FK
  session_id        uuid NULL,                  -- cross-service ref → SVC-01, no FK
  elevation         text COLLATE "C" NOT NULL,
  elevation_id      uuid NULL,                  -- cross-service ref → SVC-01, no FK
  approved_by       text COLLATE "C" NULL,      -- the second person, dual control
  ip_token          text COLLATE "C" NULL,      -- vault token (DM-01 ip_address)
  user_agent_token  text COLLATE "C" NULL,      -- vault token (DM-01, erratum)
  before_state      jsonb NULL,                 -- changed fields, before
  after_state       jsonb NULL,                 -- changed fields, after
  correlation_id    text COLLATE "C" NOT NULL,
  causation_id      text COLLATE "C" NULL,
  is_synthetic      boolean NOT NULL DEFAULT false,  -- never excluded (DM-00 §20)
  leaf_hash         bytea NOT NULL,             -- SHA-256(0x00 ‖ canonical row)
  CONSTRAINT audit_record_pk PRIMARY KEY (audit_id),
  CONSTRAINT audit_record_action_fk
    FOREIGN KEY (entity_type, action, service_id, entity_id_pattern, change_kind,
                 retention_class)
    REFERENCES app.audit_action (entity_type, action, service_id,
                 entity_id_pattern, change_kind, retention_class),
  CONSTRAINT audit_record_id_is_v7 CHECK (substr(audit_id::text, 15, 1) = '7'),
  CONSTRAINT audit_record_event_is_v7 CHECK (substr(event_id::text, 15, 1) = '7'),
  -- One instant, not two clocks: the ID's millisecond is the action's.
  CONSTRAINT audit_record_id_is_occurrence CHECK (app.uuidv7_ms(audit_id)
    = floor(extract(epoch FROM occurred_at) * 1000)::bigint),
  CONSTRAINT audit_record_entity_id_form CHECK (entity_id ~ entity_id_pattern),
  CONSTRAINT audit_record_actor_format CHECK (actor ~
    '^(user_[0-9A-HJKMNP-TV-Z]{26}|system:[a-z_]+\.[a-z_]+)$'),
  CONSTRAINT audit_record_on_behalf_format CHECK (on_behalf_of IS NULL
    OR on_behalf_of ~ '^[a-z]+_[0-9A-HJKMNP-TV-Z]{26}$'),
  CONSTRAINT audit_record_on_behalf_not_self
    CHECK (on_behalf_of IS NULL OR on_behalf_of <> actor),
  CONSTRAINT audit_record_permission_format
    CHECK (permission_used ~ '^[a-z_]+(\.[a-z_]+)+$'),
  CONSTRAINT audit_record_granted_via
    CHECK (granted_via IN ('role', 'direct_grant')),
  -- Two one-directional rules, never one biconditional (DM-08's lesson).
  CONSTRAINT audit_record_role_named
    CHECK (granted_via <> 'role' OR role_id IS NOT NULL),
  CONSTRAINT audit_record_direct_has_no_role
    CHECK (granted_via <> 'direct_grant' OR role_id IS NULL),
  CONSTRAINT audit_record_elevation CHECK (elevation IN
    ('none', 'step_up', 'dual_control', 'break_glass')),
  CONSTRAINT audit_record_elevation_cited
    CHECK (elevation = 'none' OR elevation_id IS NOT NULL),
  CONSTRAINT audit_record_unelevated_cites_nothing
    CHECK (elevation <> 'none' OR elevation_id IS NULL),
  CONSTRAINT audit_record_dual_control_approved
    CHECK (elevation <> 'dual_control' OR approved_by IS NOT NULL),
  CONSTRAINT audit_record_approver_only_dual
    CHECK (elevation = 'dual_control' OR approved_by IS NULL),
  CONSTRAINT audit_record_approver_is_person CHECK (approved_by IS NULL
    OR approved_by ~ '^user_[0-9A-HJKMNP-TV-Z]{26}$'),
  CONSTRAINT audit_record_approver_not_actor
    CHECK (approved_by IS NULL OR approved_by <> actor),
  -- DM-00 §20: a system principal never holds a step-up or dual-control
  -- permission, and has no session, no address and no browser.
  CONSTRAINT audit_record_system_unelevated
    CHECK (actor !~ '^system:' OR elevation = 'none'),
  CONSTRAINT audit_record_system_sessionless CHECK (actor !~ '^system:'
    OR (session_id IS NULL AND ip_token IS NULL AND user_agent_token IS NULL)),
  CONSTRAINT audit_record_ip_token_format CHECK (ip_token IS NULL
    OR ip_token ~ '^tok_[0-9A-HJKMNP-TV-Z]{26}$'),
  CONSTRAINT audit_record_user_agent_token_format CHECK (user_agent_token IS NULL
    OR user_agent_token ~ '^tok_[0-9A-HJKMNP-TV-Z]{26}$'),
  CONSTRAINT audit_record_correlation_format
    CHECK (correlation_id ~ '^req_[0-9A-HJKMNP-TV-Z]+$'),
  CONSTRAINT audit_record_causation_format
    CHECK (causation_id IS NULL OR causation_id ~ '^evt_[0-9A-HJKMNP-TV-Z]+$'),
  CONSTRAINT audit_record_create_shape CHECK (change_kind <> 'create'
    OR (before_state IS NULL AND after_state IS NOT NULL)),
  CONSTRAINT audit_record_update_shape CHECK (change_kind <> 'update'
    OR (before_state IS NOT NULL AND after_state IS NOT NULL)),
  CONSTRAINT audit_record_delete_shape CHECK (change_kind <> 'delete'
    OR (before_state IS NOT NULL AND after_state IS NULL)),
  CONSTRAINT audit_record_command_shape CHECK (change_kind <> 'command'
    OR (before_state IS NULL AND after_state IS NULL)),
  CONSTRAINT audit_record_before_is_flat CHECK (app.diff_is_flat(before_state)),
  CONSTRAINT audit_record_after_is_flat CHECK (app.diff_is_flat(after_state)),
  CONSTRAINT audit_record_update_same_fields
    CHECK (app.diff_same_fields(before_state, after_state)),
  CONSTRAINT audit_record_update_changes
    CHECK (app.diff_changes(before_state, after_state)),
  CONSTRAINT audit_record_diff_no_blind_index
    CHECK (NOT app.diff_has_blind_index(before_state, after_state)),
  CONSTRAINT audit_record_diff_no_contact_field
    CHECK (NOT app.diff_has_contact_field(before_state, after_state)),
  CONSTRAINT audit_record_diff_tokens_are_tokens
    CHECK (app.diff_tokens_ok(before_state, after_state)),
  CONSTRAINT audit_record_diff_minor_is_digits
    CHECK (app.diff_minor_ok(before_state, after_state)),
  CONSTRAINT audit_record_diff_no_contact_value
    CHECK (NOT app.diff_has_contact_value(before_state, after_state)),
  -- The leaf can never disagree with the row it is the hash of.
  CONSTRAINT audit_record_leaf_is_honest CHECK (leaf_hash = app.audit_leaf(
    audit_id, event_id, occurred_at, recorded_at, anchor_date, service_id,
    entity_type, entity_id, entity_id_pattern, action, change_kind,
    retention_class, actor, on_behalf_of, permission_used, granted_via, role_id,
    session_id, elevation, elevation_id, approved_by, ip_token, user_agent_token,
    before_state, after_state, correlation_id, causation_id, is_synthetic))
) PARTITION BY RANGE (audit_id);

CREATE INDEX audit_record_by_entity
  ON app.audit_record (entity_type, entity_id, occurred_at DESC);
CREATE INDEX audit_record_by_actor ON app.audit_record (actor, occurred_at DESC);
CREATE INDEX audit_record_by_on_behalf ON app.audit_record (on_behalf_of, occurred_at)
  WHERE on_behalf_of IS NOT NULL;
CREATE INDEX audit_record_by_approver ON app.audit_record (approved_by, occurred_at)
  WHERE approved_by IS NOT NULL;
CREATE INDEX audit_record_by_correlation ON app.audit_record (correlation_id);
CREATE INDEX audit_record_by_anchor_day
  ON app.audit_record (anchor_date, audit_id) INCLUDE (leaf_hash);

-- The guard every insert passes, and the seal it holds (§07).
CREATE FUNCTION app.audit_day_open() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE d date := (NEW.recorded_at AT TIME ZONE 'Asia/Kolkata')::date;
        s timestamptz;
BEGIN
  INSERT INTO app.audit_day (anchor_date) VALUES (d) ON CONFLICT DO NOTHING;
  SELECT sealed_at INTO s FROM app.audit_day WHERE anchor_date = d FOR SHARE;
  IF s IS NOT NULL THEN
    RAISE EXCEPTION 'KLK.AUDIT_DAY_SEALED: % was sealed at %', d, s;
  END IF;
  RETURN NEW;
END $$;

-- recorded_at is Audit's clock: read in this transaction, never supplied.
CREATE FUNCTION app.recorded_at_is_clock() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.recorded_at < transaction_timestamp()
     OR NEW.recorded_at > clock_timestamp() THEN
    RAISE EXCEPTION 'KLK.AUDIT_RECORDED_AT_NOT_CLOCK: %', NEW.recorded_at;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER audit_record_day_open BEFORE INSERT ON app.audit_record
  FOR EACH ROW EXECUTE FUNCTION app.audit_day_open();
CREATE TRIGGER audit_record_recorded_at_is_clock BEFORE INSERT ON app.audit_record
  FOR EACH ROW EXECUTE FUNCTION app.recorded_at_is_clock();
CREATE TRIGGER audit_record_ao BEFORE UPDATE OR DELETE OR TRUNCATE
  ON app.audit_record FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.audit_record ENABLE ALWAYS TRIGGER audit_record_day_open;
ALTER TABLE app.audit_record ENABLE ALWAYS TRIGGER audit_record_recorded_at_is_clock;
ALTER TABLE app.audit_record ENABLE ALWAYS TRIGGER audit_record_ao;

-- ------------------------------------------- T-17.08 · processed_event (§11) --
-- DM-00 §15, revision 1.6's form, verbatim.
CREATE TABLE app.processed_event (
  consumer_group text        COLLATE "C" NOT NULL,
  event_id       uuid        NOT NULL,
  topic          text        COLLATE "C" NOT NULL,
  processed_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT processed_event_pk PRIMARY KEY (consumer_group, event_id),
  CONSTRAINT processed_event_uuidv7 CHECK (substr(event_id::text, 15, 1) = '7')
) PARTITION BY RANGE (event_id);

-- ------------------------------------------- T-17.05 · rule_version (§09) --
-- audit.retention's body: exactly two figures, whole years; the standard
-- class's may be null, which means "not yet given" (§09, §10).
CREATE FUNCTION app.retention_body_ok(b jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_typeof(b) = 'object'
     AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(b) k)
         = ARRAY['financial_years', 'standard_years']
     AND jsonb_typeof(b -> 'financial_years') = 'number'
     AND b ->> 'financial_years' ~ '^[0-9]{1,3}$'
     AND (jsonb_typeof(b -> 'standard_years') = 'null'
          OR (jsonb_typeof(b -> 'standard_years') = 'number'
              AND b ->> 'standard_years' ~ '^[0-9]{1,3}$'))
$$;

-- DM-00 §19's primitive, verbatim, in the audit.retention namespace, with two
-- generated columns that expose the figures and five local rules.
CREATE TABLE app.rule_version (
  rule_version_id uuid        NOT NULL,
  rule_set        text        NOT NULL,
  version_no      integer     NOT NULL,
  effective_from  timestamptz NOT NULL,
  effective_to    timestamptz NULL,
  body            jsonb       NOT NULL,
  status          text        NOT NULL DEFAULT 'draft',
  created_by      text        NOT NULL,
  approved_by     text        NULL,
  created_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  financial_years integer GENERATED ALWAYS AS (CASE
    WHEN jsonb_typeof(body -> 'financial_years') = 'number'
     AND body ->> 'financial_years' ~ '^[0-9]{1,3}$'
    THEN (body ->> 'financial_years')::integer END) STORED,
  standard_years  integer GENERATED ALWAYS AS (CASE
    WHEN jsonb_typeof(body -> 'standard_years') = 'number'
     AND body ->> 'standard_years' ~ '^[0-9]{1,3}$'
    THEN (body ->> 'standard_years')::integer END) STORED,
  CONSTRAINT rule_version_pk PRIMARY KEY (rule_version_id),
  CONSTRAINT rule_version_no_uq UNIQUE (rule_set, version_no),
  CONSTRAINT rule_version_status CHECK (status IN ('draft','active','superseded')),
  CONSTRAINT rule_version_window
    CHECK (effective_to IS NULL OR effective_to > effective_from),
  CONSTRAINT rule_version_approval
    CHECK (status <> 'active' OR approved_by IS NOT NULL),
  CONSTRAINT rule_version_no_overlap_ex EXCLUDE USING gist (
    rule_set WITH =,
    tstzrange(effective_from, effective_to) WITH &&
  ) WHERE (status <> 'draft'),
  CONSTRAINT rule_version_audit_namespace CHECK (rule_set = 'audit.retention'),
  CONSTRAINT rule_version_two_people
    CHECK (approved_by IS NULL OR approved_by <> created_by),
  CONSTRAINT rule_version_retention_shape CHECK (app.retention_body_ok(body)),
  CONSTRAINT rule_version_financial_floor CHECK (financial_years >= 7),
  CONSTRAINT rule_version_standard_positive
    CHECK (standard_years IS NULL OR standard_years >= 1),
  CONSTRAINT rule_version_pin_uq
    UNIQUE (rule_version_id, financial_years, standard_years)
);

-- Version 1: blueprint §17's one figure. Seven years for financial actions;
-- nothing for the rest, because no source gives a figure (§09).
INSERT INTO app.rule_version (rule_version_id, rule_set, version_no, effective_from,
  body, status, created_by, approved_by) VALUES
 (overlay(app.uuidv7_floor('2026-08-01 00:00 Asia/Kolkata')::text
          PLACING '7000-8000-000000000001' FROM 15)::uuid,
  'audit.retention', 1, '2026-08-01 00:00 Asia/Kolkata',
  '{"financial_years": 7, "standard_years": null}', 'active',
  'seed:DM-17', 'source:blueprint-17');

-- ------------------------------------------- T-17.04 · merkle_anchor (§08) --
CREATE TABLE app.merkle_anchor (
  anchor_date   date        NOT NULL,   -- IST calendar day (DM-00 §07)
  table_name    text COLLATE "C" NOT NULL,
  leaf_count    bigint      NOT NULL,   -- rows covered; a gap is itself evidence
  merkle_root   bytea       NOT NULL,
  hash_algo     text COLLATE "C" NOT NULL,
  s3_object_key text COLLATE "C" NOT NULL,   -- where the anchor is written
  s3_version_id text COLLATE "C" NOT NULL,   -- the immutable version, Object Lock
  computed_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT merkle_anchor_pk PRIMARY KEY (anchor_date, table_name),
  CONSTRAINT merkle_anchor_root_len CHECK (octet_length(merkle_root) = 32),
  CONSTRAINT merkle_anchor_table CHECK (table_name = 'audit_record'),
  CONSTRAINT merkle_anchor_algo CHECK (hash_algo = 'sha256-rfc6962'),
  CONSTRAINT merkle_anchor_count_non_negative CHECK (leaf_count >= 0),
  CONSTRAINT merkle_anchor_key_names_day CHECK (s3_object_key
    = 'audit_record/' || to_char(anchor_date, 'YYYY-MM-DD') || '.json'),
  CONSTRAINT merkle_anchor_version_present CHECK (s3_version_id ~ '\S')
);

-- ---------------------------------------- T-17.06 · audit_disposal (§10) --
CREATE TABLE app.audit_disposal (
  disposal_id     uuid        NOT NULL,
  partition_month date        NOT NULL,   -- first IST day of the month dropped
  partition_name  text COLLATE "C" NOT NULL,
  requested_by    text COLLATE "C" NOT NULL,
  approved_by     text COLLATE "C" NOT NULL,
  requested_at    timestamptz NOT NULL,
  approved_at     timestamptz NOT NULL,
  retention_rule_version_id uuid NOT NULL,
  financial_years integer     NOT NULL,   -- pinned from the version in force
  standard_years  integer     NULL,       -- pinned; null refused (no clock yet)
  earliest_disposal_at timestamptz NOT NULL,
  recorded_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT audit_disposal_pk PRIMARY KEY (disposal_id),
  CONSTRAINT audit_disposal_month_uq UNIQUE (partition_month),
  CONSTRAINT audit_disposal_rule_fk
    FOREIGN KEY (retention_rule_version_id, financial_years, standard_years)
    REFERENCES app.rule_version (rule_version_id, financial_years, standard_years),
  CONSTRAINT audit_disposal_id_is_v7
    CHECK (substr(disposal_id::text, 15, 1) = '7'),
  CONSTRAINT audit_disposal_is_month
    CHECK (partition_month = date_trunc('month', partition_month)::date),
  CONSTRAINT audit_disposal_names_partition CHECK (partition_name
    = 'audit_record_' || to_char(partition_month, 'YYYY_MM')),
  -- MATCH SIMPLE skips the pin when standard_years is null; this closes it,
  -- and is the rule: nothing is dropped until every class has a clock.
  CONSTRAINT audit_disposal_every_class_has_retention
    CHECK (standard_years IS NOT NULL),
  CONSTRAINT audit_disposal_earliest_is_computed CHECK (earliest_disposal_at
    = ((partition_month + make_interval(months => 1,
         years => greatest(financial_years, standard_years)))::timestamp
       AT TIME ZONE 'Asia/Kolkata')),
  CONSTRAINT audit_disposal_retention_elapsed
    CHECK (approved_at >= earliest_disposal_at),
  CONSTRAINT audit_disposal_requester_is_person
    CHECK (requested_by ~ '^user_[0-9A-HJKMNP-TV-Z]{26}$'),
  CONSTRAINT audit_disposal_approver_is_person
    CHECK (approved_by ~ '^user_[0-9A-HJKMNP-TV-Z]{26}$'),
  CONSTRAINT audit_disposal_two_people CHECK (approved_by <> requested_by),
  CONSTRAINT audit_disposal_approved_after_request
    CHECK (approved_at >= requested_at),
  CONSTRAINT audit_disposal_approved_before_recorded
    CHECK (approved_at <= recorded_at)
);

-- The version cited is the one in force at the instant of approval.
CREATE FUNCTION app.audit_disposal_cites_version_in_force() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  SELECT rule_version_id INTO v FROM app.rule_version
   WHERE rule_set = 'audit.retention' AND status <> 'draft'
     AND tstzrange(effective_from, effective_to) @> NEW.approved_at;
  IF v IS DISTINCT FROM NEW.retention_rule_version_id THEN
    RAISE EXCEPTION 'KLK.AUDIT_RETENTION_NOT_IN_FORCE: % cites %, in force %',
      NEW.approved_at, NEW.retention_rule_version_id, v;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER audit_disposal_cites_version_in_force BEFORE INSERT
  ON app.audit_disposal FOR EACH ROW
  EXECUTE FUNCTION app.audit_disposal_cites_version_in_force();
-- Recorded no earlier than given: recorded_at is the database's clock (X13).
CREATE TRIGGER audit_disposal_recorded_at_is_clock BEFORE INSERT
  ON app.audit_disposal FOR EACH ROW
  EXECUTE FUNCTION app.recorded_at_is_clock();
CREATE TRIGGER audit_disposal_ao BEFORE UPDATE OR DELETE OR TRUNCATE
  ON app.audit_disposal FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.audit_disposal ENABLE ALWAYS TRIGGER
  audit_disposal_cites_version_in_force;
ALTER TABLE app.audit_disposal ENABLE ALWAYS TRIGGER
  audit_disposal_recorded_at_is_clock;
ALTER TABLE app.audit_disposal ENABLE ALWAYS TRIGGER audit_disposal_ao;

-- ----------------------------------- T-17.07 · audit_disposal_leaf (§10) --
CREATE TABLE app.audit_disposal_leaf (
  audit_id    uuid        NOT NULL,   -- the dropped row's key, for leaf order
  anchor_date date        NOT NULL,   -- the day whose root still needs it
  leaf_hash   bytea       NOT NULL,
  disposal_id uuid        NOT NULL,
  kept_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT audit_disposal_leaf_pk PRIMARY KEY (audit_id),
  CONSTRAINT audit_disposal_leaf_disposal_fk FOREIGN KEY (disposal_id)
    REFERENCES app.audit_disposal (disposal_id),
  CONSTRAINT audit_disposal_leaf_id_is_v7
    CHECK (substr(audit_id::text, 15, 1) = '7'),
  CONSTRAINT audit_disposal_leaf_hash_len CHECK (octet_length(leaf_hash) = 32)
);
CREATE INDEX audit_disposal_leaf_by_anchor_day
  ON app.audit_disposal_leaf (anchor_date, audit_id) INCLUDE (leaf_hash);
CREATE TRIGGER audit_disposal_leaf_ao BEFORE UPDATE OR DELETE OR TRUNCATE
  ON app.audit_disposal_leaf FOR EACH STATEMENT
  EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.audit_disposal_leaf ENABLE ALWAYS TRIGGER audit_disposal_leaf_ao;

-- ------------------------------------------------------ a day's leaves (§05) --
-- Every row with that anchor_date and every leaf a disposal kept for it, in
-- ascending audit_id. PL/pgSQL so the body is not resolved at creation.
CREATE FUNCTION app.audit_day_leaves(d date) RETURNS bytea[]
LANGUAGE plpgsql STABLE AS $$
BEGIN
  RETURN ARRAY(SELECT x.leaf_hash FROM (
      SELECT audit_id, leaf_hash FROM app.audit_record WHERE anchor_date = d
      UNION ALL
      SELECT audit_id, leaf_hash FROM app.audit_disposal_leaf
       WHERE anchor_date = d) x
    ORDER BY x.audit_id);
END $$;

CREATE FUNCTION app.audit_day_root(d date) RETURNS bytea
LANGUAGE sql STABLE AS $$ SELECT app.merkle_root(app.audit_day_leaves(d)) $$;

-- The guard that recomputes the root (§08).
CREATE FUNCTION app.merkle_anchor_agrees() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s timestamptz; leaves bytea[];
BEGIN
  SELECT sealed_at INTO s FROM app.audit_day WHERE anchor_date = NEW.anchor_date;
  IF s IS NULL THEN
    RAISE EXCEPTION 'KLK.AUDIT_DAY_NOT_SEALED: % is still open', NEW.anchor_date;
  END IF;
  leaves := app.audit_day_leaves(NEW.anchor_date);
  IF NEW.leaf_count <> coalesce(array_length(leaves, 1), 0)
     OR NEW.merkle_root <> app.merkle_root(leaves) THEN
    RAISE EXCEPTION 'KLK.AUDIT_ROOT_MISMATCH: % does not match its rows',
      NEW.anchor_date;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER merkle_anchor_agrees BEFORE INSERT ON app.merkle_anchor
  FOR EACH ROW EXECUTE FUNCTION app.merkle_anchor_agrees();
CREATE TRIGGER merkle_anchor_ao BEFORE UPDATE OR DELETE OR TRUNCATE
  ON app.merkle_anchor FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.merkle_anchor ENABLE ALWAYS TRIGGER merkle_anchor_agrees;
ALTER TABLE app.merkle_anchor ENABLE ALWAYS TRIGGER merkle_anchor_ao;

-- ----------------------------------------------------- the write path (§03) --
CREATE FUNCTION app.ingest_audit(e jsonb) RETURNS boolean
LANGUAGE plpgsql AS $$
DECLARE p jsonb := e -> 'payload'; a app.audit_action;
        aid uuid; rec timestamptz := clock_timestamp(); n int;
BEGIN
  IF e ->> 'event_type' IS DISTINCT FROM 'AuditRecorded'
     OR e ->> 'aggregate_type' IS DISTINCT FROM 'audit_record'
     OR e ->> 'aggregate_id' !~ '^audit_[0-7][0-9A-HJKMNP-TV-Z]{25}$' THEN
    RAISE EXCEPTION 'KLK.AUDIT_NOT_AN_AUDIT_EVENT: % %',
      e ->> 'event_type', e ->> 'aggregate_id';
  END IF;
  SELECT * INTO a FROM app.audit_action
   WHERE entity_type = p ->> 'entity_type' AND action = p ->> 'action';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'KLK.AUDIT_ACTION_UNREGISTERED: %.%',
      p ->> 'entity_type', p ->> 'action';
  END IF;
  aid := app.crockford_to_uuid(substr(e ->> 'aggregate_id', 7));
  -- The producer's claims (service, kind) travel as given and meet the pin;
  -- the ID form and the retention class are the registry's, never claimed.
  INSERT INTO app.audit_record (audit_id, event_id, occurred_at, recorded_at,
    service_id, entity_type, entity_id, entity_id_pattern, action, change_kind,
    retention_class, actor, on_behalf_of, permission_used, granted_via, role_id,
    session_id, elevation, elevation_id, approved_by, ip_token, user_agent_token,
    before_state, after_state, correlation_id, causation_id, is_synthetic,
    leaf_hash)
  SELECT v.*, app.audit_leaf(v.audit_id, v.event_id, v.occurred_at,
      v.recorded_at, (v.recorded_at AT TIME ZONE 'Asia/Kolkata')::date,
      v.service_id, v.entity_type, v.entity_id, v.entity_id_pattern, v.action,
      v.change_kind, v.retention_class, v.actor, v.on_behalf_of,
      v.permission_used, v.granted_via, v.role_id, v.session_id, v.elevation,
      v.elevation_id, v.approved_by, v.ip_token, v.user_agent_token,
      v.before_state, v.after_state, v.correlation_id, v.causation_id,
      v.is_synthetic)
    FROM (SELECT aid AS audit_id, (e ->> 'event_id')::uuid AS event_id,
            (e ->> 'occurred_at')::timestamptz AS occurred_at,
            rec AS recorded_at, p ->> 'service_id' AS service_id,
            a.entity_type, p ->> 'entity_id' AS entity_id,
            a.entity_id_pattern, a.action, p ->> 'change_kind' AS change_kind,
            a.retention_class, e ->> 'actor' AS actor,
            e ->> 'on_behalf_of' AS on_behalf_of,
            p ->> 'permission_used' AS permission_used,
            p ->> 'granted_via' AS granted_via,
            (p ->> 'role_id')::uuid AS role_id,
            (p ->> 'session_id')::uuid AS session_id,
            p ->> 'elevation' AS elevation,
            (p ->> 'elevation_id')::uuid AS elevation_id,
            p ->> 'approved_by' AS approved_by, p ->> 'ip_token' AS ip_token,
            p ->> 'user_agent_token' AS user_agent_token,
            nullif(p -> 'before', 'null'::jsonb) AS before_state,
            nullif(p -> 'after', 'null'::jsonb) AS after_state,
            e ->> 'correlation_id' AS correlation_id,
            e ->> 'causation_id' AS causation_id,
            (e ->> 'is_synthetic')::boolean AS is_synthetic) v
  ON CONFLICT (audit_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;

-- Audit's own acts are written as audit rows, in the act's transaction (§11).
CREATE FUNCTION app.own_envelope(entity_type text, action text, entity_id text,
  actor text, permission text, b jsonb, a jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE AS $$
DECLARE ts timestamptz := date_trunc('milliseconds', clock_timestamp());
BEGIN
  RETURN jsonb_build_object(
    'event_id', app.new_uuidv7(ts)::text, 'event_type', 'AuditRecorded',
    'aggregate_type', 'audit_record',
    'aggregate_id', 'audit_' || app.uuid_to_crockford(app.new_uuidv7(ts)),
    'occurred_at', to_char(ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'actor', actor, 'on_behalf_of', NULL,
    'correlation_id', 'req_' || app.uuid_to_crockford(app.new_uuidv7(ts)),
    'causation_id', NULL, 'is_synthetic', false,
    'payload', jsonb_build_object('service_id', 'SVC-18',
      'entity_type', entity_type, 'entity_id', entity_id, 'action', action,
      'change_kind', CASE WHEN b IS NULL AND a IS NULL THEN 'command'
                          WHEN b IS NULL THEN 'create'
                          WHEN a IS NULL THEN 'delete' ELSE 'update' END,
      'permission_used', permission, 'granted_via', 'direct_grant',
      'role_id', NULL, 'session_id', NULL, 'elevation', 'none',
      'elevation_id', NULL, 'approved_by', NULL, 'ip_token', NULL,
      'user_agent_token', NULL, 'before', b, 'after', a));
END $$;

-- The seal (§07): waits for every writer holding the day, then records itself.
CREATE FUNCTION app.seal_day(d date) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  LOOP
    UPDATE app.audit_day
       SET sealed_at = clock_timestamp(), sealed_by = 'system:audit.day_sealer'
     WHERE anchor_date = d AND sealed_at IS NULL;
    GET DIAGNOSTICS n = ROW_COUNT;
    EXIT WHEN n = 1;
    IF EXISTS (SELECT 1 FROM app.audit_day WHERE anchor_date = d) THEN
      RETURN false;                          -- already sealed: nothing to do
    END IF;
    -- A day nobody wrote into is born sealed (M11).
    INSERT INTO app.audit_day (anchor_date, sealed_at, sealed_by)
    VALUES (d, clock_timestamp(), 'system:audit.day_sealer')
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    EXIT WHEN n = 1;
  END LOOP;
  PERFORM app.ingest_audit(app.own_envelope('audit_day', 'sealed',
    to_char(d, 'YYYY-MM-DD'), 'system:audit.day_sealer', 'audit.day.seal',
    NULL, NULL));
  RETURN true;
END $$;

-- The anchor (§08): the root of a sealed day, after Object Lock has taken it.
CREATE FUNCTION app.record_anchor(d date, version_id text) RETURNS bytea
LANGUAGE plpgsql AS $$
DECLARE leaves bytea[] := app.audit_day_leaves(d); r bytea;
        k text := 'audit_record/' || to_char(d, 'YYYY-MM-DD') || '.json';
BEGIN
  r := app.merkle_root(leaves);
  INSERT INTO app.merkle_anchor (anchor_date, table_name, leaf_count, merkle_root,
    hash_algo, s3_object_key, s3_version_id)
  VALUES (d, 'audit_record', coalesce(array_length(leaves, 1), 0), r,
          'sha256-rfc6962', k, version_id);
  PERFORM app.ingest_audit(app.own_envelope('merkle_anchor', 'anchored',
    to_char(d, 'YYYY-MM-DD'), 'system:audit.merkle_anchor', 'audit.anchor.write',
    NULL, jsonb_build_object('leaf_count',
      coalesce(array_length(leaves, 1), 0)::text, 's3_object_key', k,
      's3_version_id', version_id)));
  RETURN r;
END $$;

-- The drop (§10). Run by the migrator, as the owner, in one transaction.
CREATE FUNCTION app.dispose_partition(m date) RETURNS void LANGUAGE plpgsql AS $$
DECLARE a text := 'audit_record_' || to_char(m, 'YYYY_MM');
        dsp app.audit_disposal; n bigint; kept bigint;
BEGIN
  SELECT * INTO dsp FROM app.audit_disposal WHERE partition_month = m;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'KLK.AUDIT_DROP_UNAPPROVED: %', a;
  END IF;
  EXECUTE format('SELECT count(*) FROM app.%I', a) INTO n;
  -- Keep every leaf a day outside the month still needs (§10, Figure 05.1).
  EXECUTE format('INSERT INTO app.audit_disposal_leaf (audit_id, anchor_date, '
                 'leaf_hash, disposal_id) SELECT audit_id, anchor_date, '
                 'leaf_hash, $1 FROM app.%I WHERE anchor_date < $2 '
                 'OR anchor_date >= $3', a)
    USING dsp.disposal_id, m, (m + interval '1 month')::date;
  GET DIAGNOSTICS kept = ROW_COUNT;
  PERFORM app.ingest_audit(app.own_envelope('audit_partition',
    'partition_dropped', a, 'system:audit.disposal_executor',
    'audit.disposal.execute',
    jsonb_build_object('disposal_id', dsp.disposal_id::text,
      'requester_id', dsp.requested_by, 'approver_id', dsp.approved_by,
      'rows_dropped', n::text, 'leaves_kept', kept::text), NULL));
  EXECUTE format('ALTER TABLE app.audit_record DETACH PARTITION app.%I', a);
  EXECUTE format('DROP TABLE app.%I', a);
END $$;

-- ------------------------------------------------- the monthly factory (§11) --
CREATE FUNCTION app.add_audit_month(m date) RETURNS void LANGUAGE plpgsql AS $$
DECLARE lo uuid := app.uuidv7_floor(m::timestamp AT TIME ZONE 'Asia/Kolkata');
        hi uuid := app.uuidv7_floor((m + interval '1 month')::timestamp
                                    AT TIME ZONE 'Asia/Kolkata');
        a  text := 'audit_record_' || to_char(m, 'YYYY_MM');
        p  text := 'processed_event_' || to_char(m, 'YYYY_MM');
        t  text;
BEGIN
  IF m <> date_trunc('month', m)::date THEN
    RAISE EXCEPTION 'KLK.PARTITION_NOT_A_MONTH: %', m;
  END IF;
  EXECUTE format('CREATE TABLE app.%I PARTITION OF app.audit_record '
                 'FOR VALUES FROM (%L) TO (%L)', a, lo, hi);
  EXECUTE format('CREATE TABLE app.%I PARTITION OF app.processed_event '
                 'FOR VALUES FROM (%L) TO (%L)', p, lo, hi);
  EXECUTE format('GRANT SELECT, INSERT ON app.%I, app.%I TO kalakar_audit_app', a, p);
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON app.%I FROM PUBLIC, '
                 'kalakar_audit_app, kalakar_audit_migrator', a);
  EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE OR TRUNCATE ON app.%I '
                 'FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()',
                 a || '_ao', a);
  -- Every trigger on the partition, the clones of the parent's included,
  -- fires under session_replication_role = replica (DM-00 §11, gate 3).
  FOREACH t IN ARRAY ARRAY[a || '_ao', 'audit_record_day_open',
                           'audit_record_recorded_at_is_clock'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', a, t);
  END LOOP;
  PERFORM app.name_partition_indexes('audit_record');
  PERFORM app.name_partition_indexes('processed_event');
END $$;

-- August 2026 to December 2027 at build; a scheduled migration adds each
-- month ahead.
DO $$ DECLARE m date; BEGIN
  FOR m IN SELECT generate_series('2026-08-01'::date, '2027-12-01', '1 month')::date
  LOOP PERFORM app.add_audit_month(m); END LOOP;
END $$;

-- -------------------------------------------------------------- grants (§11) --
GRANT SELECT, INSERT ON app.audit_record, app.merkle_anchor, app.audit_disposal,
  app.processed_event TO kalakar_audit_app;
GRANT SELECT, INSERT ON app.audit_day TO kalakar_audit_app;
GRANT UPDATE (sealed_at, sealed_by) ON app.audit_day TO kalakar_audit_app;
GRANT SELECT ON app.audit_disposal_leaf, app.audit_action TO kalakar_audit_app;
GRANT SELECT, INSERT ON app.rule_version TO kalakar_audit_app;
GRANT UPDATE (status, effective_to, approved_by) ON app.rule_version
  TO kalakar_audit_app;
-- Functions keep PostgreSQL's default EXECUTE for PUBLIC: the CHECKs and the
-- generated columns call them as the inserting role, and only the app and the
-- migrator can reach the schema. The DDL-bearing ones are the owner's alone.
REVOKE EXECUTE ON FUNCTION app.dispose_partition(date), app.add_audit_month(date),
  app.name_partition_indexes(text) FROM PUBLIC;

RESET ROLE;
-- The one superuser object: the DDL guard (§10). Layer 2 in DM-00 §11's sense.
CREATE FUNCTION app.audit_drop_guard() RETURNS event_trigger
LANGUAGE plpgsql AS $$
DECLARE o record;
BEGIN
  FOR o IN SELECT * FROM pg_event_trigger_dropped_objects()
            WHERE schema_name = 'app' AND object_type = 'table' LOOP
    IF o.object_name ~ '^audit_record_[0-9]{4}_[0-9]{2}$' THEN
      IF NOT EXISTS (SELECT 1 FROM app.audit_disposal
                      WHERE partition_name = o.object_name) THEN
        RAISE EXCEPTION 'KLK.AUDIT_DROP_UNAPPROVED: %', o.object_name;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM app.audit_record
                      WHERE entity_type = 'audit_partition'
                        AND action = 'partition_dropped'
                        AND entity_id = o.object_name) THEN
        RAISE EXCEPTION 'KLK.AUDIT_DROP_UNRECORDED: %', o.object_name;
      END IF;
    ELSIF o.object_name IN ('audit_record', 'audit_action', 'audit_day',
        'merkle_anchor', 'rule_version', 'audit_disposal',
        'audit_disposal_leaf') THEN
      RAISE EXCEPTION 'KLK.AUDIT_DROP_FORBIDDEN: %', o.object_name;
    END IF;
  END LOOP;
END $$;
ALTER FUNCTION app.audit_drop_guard() OWNER TO kalakar_audit_owner;
CREATE EVENT TRIGGER audit_drop_guard ON sql_drop
  EXECUTE FUNCTION app.audit_drop_guard();
