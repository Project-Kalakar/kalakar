-- DM-18 Engines & Event Catalogue · DM-18_schema.sql
-- Six databases, six standalone migrations, run in order by a superuser
-- with psql. Each section creates its roles and database, connects, and
-- runs as that database's owner from SET ROLE to RESET ROLE (DM-00 §10).
-- Executed against PostgreSQL 16. Revision 1.1, November 2026. Revision 1.2:
-- ENG-06's kill-switch takes DM-00 2.5 §19's guard; conventions DM-00 2.5.
\set ON_ERROR_STOP on

-- ===========================================================================
-- ENG-01 · kalakar_eng_order · pg-platform
-- Saga state. Highest-write engine store; expected to split first.
-- ===========================================================================
-- 1 · Roles and database (DM-00 §10). Run as a superuser, once.
CREATE ROLE kalakar_eng_order_owner    NOLOGIN NOINHERIT;
CREATE ROLE kalakar_eng_order_migrator LOGIN NOINHERIT
  IN ROLE kalakar_eng_order_owner;
CREATE ROLE kalakar_eng_order_app      LOGIN NOINHERIT;
CREATE DATABASE kalakar_eng_order
  ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0;
\connect kalakar_eng_order
CREATE EXTENSION IF NOT EXISTS btree_gist;   -- rule_version's exclusion (§19)

CREATE SCHEMA app AUTHORIZATION kalakar_eng_order_owner;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO kalakar_eng_order_app, kalakar_eng_order_migrator;
ALTER DEFAULT PRIVILEGES FOR ROLE kalakar_eng_order_owner IN SCHEMA app
  REVOKE ALL ON TABLES FROM PUBLIC;

-- Every migration begins here and ends with RESET ROLE.
SET ROLE kalakar_eng_order_owner;


-- 2 · Shared functions. Each is total: it answers for every input (DM-17 §11).
CREATE FUNCTION app.deny_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'KLK.APPEND_ONLY: % on %', TG_OP, TG_TABLE_NAME;
END $$;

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

-- The display ID's body: Crockford base32 of all 128 bits, two zero bits in
-- front, so the first character is always 0-7 (DM-00 §06).
CREATE FUNCTION app.crockford(u uuid) RETURNS text
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE b bit(130) := B'00' || ('x' || replace(u::text, '-', ''))::bit(128);
        a text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
        r text := '';
BEGIN
  FOR i IN 0..25 LOOP
    r := r || substr(a, substring(b FROM i * 5 + 1 FOR 5)::bit(5)::int + 1, 1);
  END LOOP;
  RETURN r;
END $$;

-- DM-00 §11's naming correction, as a function the factory calls. Only the
-- named parent's own indexes are matched, so a sibling table whose name
-- starts the same way is never renamed by mistake.
CREATE FUNCTION app.name_partition_indexes(parent text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE p record;
BEGIN
  FOR p IN
    SELECT ci.relname AS child_index, cp.relname AS parent_index,
           ct.relname AS child_table
      FROM pg_inherits ix
      JOIN pg_class ci ON ci.oid = ix.inhrelid
      JOIN pg_class cp ON cp.oid = ix.inhparent
      JOIN pg_index i  ON i.indexrelid = ci.oid
      JOIN pg_class ct ON ct.oid = i.indrelid
     WHERE cp.oid IN (SELECT indexrelid FROM pg_index
                       WHERE indrelid = ('app.' || parent)::regclass)
       AND ci.relname ~ '(_idx|_pkey|_key)$'
  LOOP
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', p.child_index,
      p.child_table || '_'
      || regexp_replace(p.parent_index, '^' || parent || '_', ''));
  END LOOP;
END $$;


-- Every shape function is wrapped in COALESCE(…, false): array_agg over an
-- object with no keys is NULL, not an empty array, so without it a body of
-- {} made the whole conjunction NULL — and a CHECK that is NULL passes.
-- A figure no source gives is null, never zero (DM-17 §14).
CREATE FUNCTION app.positive_or_null(v jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT v IS NULL OR jsonb_typeof(v) = 'null'
      OR (jsonb_typeof(v) = 'number' AND v::numeric > 0
          AND v::numeric = trunc(v::numeric))
$$;

-- Every body names the sources its figures came from.
CREATE FUNCTION app.sources_ok(v jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_typeof(v) = 'array' AND jsonb_array_length(v) >= 1
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v) s
                      WHERE jsonb_typeof(s) <> 'string'
                         OR (s #>> '{}') !~ '^(blueprint|dm-00|d)-[0-9]{2}$')
$$;


-- fulfilment.policy: the ranked resolutions are the blueprint's (§11, F-03,
-- D-30) and are fixed; the four figures §11 names are nullable.
CREATE FUNCTION app.fulfilment_policy_ok(b jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(jsonb_typeof(b) = 'object'
     AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(b) k)
         = ARRAY['apology_credit_minor','confirmation_sla_hours',
                 'escalation_after_hours','late_capture','sources',
                 'substitution_ranking']
     AND b -> 'substitution_ranking' = '["substitute_sibling",
         "resource_with_revised_date","refund_with_apology_credit"]'::jsonb
     AND b -> 'late_capture'
         = '["rebind_if_free","refund_with_apology_credit"]'::jsonb
     AND app.positive_or_null(b -> 'confirmation_sla_hours')
     AND app.positive_or_null(b -> 'apology_credit_minor')
     AND app.positive_or_null(b -> 'escalation_after_hours')
     AND app.sources_ok(b -> 'sources'), false)
$$;


-- 3 · rule_version: DM-00 §19's primitive, verbatim, then this engine's rules.
CREATE TABLE app.rule_version (
  rule_version_id uuid        NOT NULL,
  rule_set        text        NOT NULL,   -- 'fulfilment.policy', this engine's only set
  version_no      integer     NOT NULL,
  effective_from  timestamptz NOT NULL,
  effective_to    timestamptz NULL,       -- null = currently open-ended
  body            jsonb       NOT NULL,   -- the rule content, shape per rule_set
  status          text        NOT NULL DEFAULT 'draft',
  created_by      text        NOT NULL,
  approved_by     text        NULL,       -- required before activation
  created_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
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
  -- Local rules (DM-00 §19: the instantiating service owns one namespace).
  CONSTRAINT rule_version_namespace CHECK (rule_set = 'fulfilment.policy'),
  CONSTRAINT rule_version_no_positive CHECK (version_no >= 1),
  CONSTRAINT rule_version_id_is_v7 CHECK (substr(rule_version_id::text, 15, 1) = '7'),
  -- A version is written by a person, by this engine's drafter, or by the
  -- seed; it is approved by a different person, or, for the seed only, by
  -- the source the figures were taken from (DM-17's audit.retention form).
  CONSTRAINT rule_version_author_format CHECK (created_by ~
    '^(user_[0-7][0-9A-HJKMNP-TV-Z]{25}|seed:DM-18|system:eng_order\.[a-z_]+)$'),
  CONSTRAINT rule_version_approver_format CHECK (approved_by IS NULL
    OR approved_by ~ '^(user_[0-7][0-9A-HJKMNP-TV-Z]{25}|source:[a-z0-9-]+)$'),
  CONSTRAINT rule_version_two_people
    CHECK (approved_by IS NULL OR approved_by <> created_by),
  CONSTRAINT rule_version_source_approves_seed_only CHECK (approved_by IS NULL
    OR approved_by !~ '^source:' OR created_by = 'seed:DM-18'),
  CONSTRAINT rule_version_body_shape CHECK (app.fulfilment_policy_ok(body)),
  -- The target of every pin: a consumer names the version, its set and its
  -- number in one key, so 'fulfilment.policy@3' can never point at version 4.
  CONSTRAINT rule_version_pin_uq UNIQUE (rule_version_id, rule_set, version_no)
);

-- Versions are permanent. A draft may be activated, an active version closed
-- or superseded, and nothing else; figures never change after the insert.
CREATE FUNCTION app.rule_version_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.rule_version_id <> OLD.rule_version_id OR NEW.rule_set <> OLD.rule_set
     OR NEW.version_no <> OLD.version_no OR NEW.body <> OLD.body
     OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'KLK.RULE_VERSION_IMMUTABLE: % v%', OLD.rule_set,
      OLD.version_no;
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'draft'  AND NEW.status = 'active')
    OR (OLD.status = 'active' AND NEW.status = 'superseded')) THEN
    RAISE EXCEPTION 'KLK.RULE_VERSION_TRANSITION: % -> %', OLD.status, NEW.status;
  END IF;
  -- Once in force, a version's start and approver are history; its end may
  -- be set once, when it is superseded or closed.
  IF OLD.status <> 'draft' AND (NEW.effective_from <> OLD.effective_from
     OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
     OR (OLD.effective_to IS NOT NULL
         AND NEW.effective_to IS DISTINCT FROM OLD.effective_to)) THEN
    RAISE EXCEPTION 'KLK.RULE_VERSION_HISTORY: % v%', OLD.rule_set,
      OLD.version_no;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rule_version_guard BEFORE UPDATE ON app.rule_version
  FOR EACH ROW EXECUTE FUNCTION app.rule_version_guard();
CREATE TRIGGER rule_version_ao BEFORE DELETE OR TRUNCATE ON app.rule_version
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.rule_version ENABLE ALWAYS TRIGGER rule_version_guard;
ALTER TABLE app.rule_version ENABLE ALWAYS TRIGGER rule_version_ao;


-- Version 1, seeded from its sources (DM-00 §20): created by the seed and
-- approved by the source, because nobody at Kalakar chose these figures.
INSERT INTO app.rule_version (rule_version_id, rule_set, version_no,
    effective_from, body, status, created_by, approved_by)
VALUES ('019fb970-b840-7000-8000-000000000001', 'fulfilment.policy', 1,
    '2026-08-01 00:00:00+05:30', '{
    "substitution_ranking": ["substitute_sibling", "resource_with_revised_date",
                             "refund_with_apology_credit"],
    "late_capture": ["rebind_if_free", "refund_with_apology_credit"],
    "confirmation_sla_hours": null, "apology_credit_minor": null,
    "escalation_after_hours": null, "sources": ["blueprint-11", "d-30"]}'::jsonb,
    'active', 'seed:DM-18', 'source:blueprint-11')
ON CONFLICT DO NOTHING;


-- 4 · The saga primitive (DM-00 §18), with its reference data.
-- Reference tables the app reads and cannot write: a saga cannot be given an
-- unregistered type, step, compensation or status change at runtime.
CREATE TABLE app.saga_kind (
  saga_type            text COLLATE "C" NOT NULL,
  engine_id            text COLLATE "C" NOT NULL,
  rule_set             text COLLATE "C" NOT NULL,
  business_key_pattern text COLLATE "C" NOT NULL,   -- what its key looks like
  description          text NOT NULL,
  CONSTRAINT saga_kind_pk PRIMARY KEY (saga_type),
  CONSTRAINT saga_kind_pin_uq UNIQUE (saga_type, rule_set, business_key_pattern),
  CONSTRAINT saga_kind_engine CHECK (engine_id = 'ENG-01'),
  CONSTRAINT saga_kind_rule_set CHECK (rule_set = 'fulfilment.policy'),
  CONSTRAINT saga_kind_type_format CHECK (saga_type ~ '^[a-z][a-z_]*$'),
  CONSTRAINT saga_kind_pattern_anchored
    CHECK (business_key_pattern ~ '^\^.*\$$')
);

CREATE TABLE app.saga_step_definition (
  saga_type      text COLLATE "C" NOT NULL,
  step_name      text COLLATE "C" NOT NULL,
  step_kind      text COLLATE "C" NOT NULL,   -- forward · compensation
  called_service text COLLATE "C" NULL,       -- who the step commands, if anyone
  description    text NOT NULL,
  CONSTRAINT saga_step_definition_pk PRIMARY KEY (saga_type, step_name),
  CONSTRAINT saga_step_definition_pin_uq UNIQUE (saga_type, step_name, step_kind),
  CONSTRAINT saga_step_definition_kind_fk FOREIGN KEY (saga_type)
    REFERENCES app.saga_kind (saga_type),
  CONSTRAINT saga_step_definition_step_kind
    CHECK (step_kind IN ('forward', 'compensation')),
  CONSTRAINT saga_step_definition_name_format CHECK (step_name ~ '^[a-z][a-z_]*$'),
  CONSTRAINT saga_step_definition_service_format
    CHECK (called_service IS NULL OR called_service ~ '^(SVC|ENG)-[0-9]{2}$')
);

CREATE TABLE app.compensation_action (
  saga_type   text COLLATE "C" NOT NULL,
  action      text COLLATE "C" NOT NULL,
  description text NOT NULL,
  CONSTRAINT compensation_action_pk PRIMARY KEY (saga_type, action),
  CONSTRAINT compensation_action_kind_fk FOREIGN KEY (saga_type)
    REFERENCES app.saga_kind (saga_type),
  CONSTRAINT compensation_action_format CHECK (action ~ '^[a-z][a-z_]*$')
);

-- The status machine §18 names, as edges. A terminal state is one with no
-- outgoing edge; it is derived, never listed.
CREATE TABLE app.saga_transition (
  from_status text COLLATE "C" NOT NULL,
  to_status   text COLLATE "C" NOT NULL,
  CONSTRAINT saga_transition_pk PRIMARY KEY (from_status, to_status),
  CONSTRAINT saga_transition_vocabulary CHECK (from_status IN
    ('running','awaiting','compensating') AND to_status IN
    ('running','awaiting','compensating','completed','failed','abandoned')),
  CONSTRAINT saga_transition_moves CHECK (from_status <> to_status)
);
INSERT INTO app.saga_transition (from_status, to_status) VALUES
  ('running', 'awaiting'), ('running', 'compensating'), ('running', 'completed'),
  ('running', 'failed'), ('running', 'abandoned'),
  ('awaiting', 'running'), ('awaiting', 'compensating'),
  ('awaiting', 'failed'), ('awaiting', 'abandoned'),
  ('compensating', 'running'), ('compensating', 'failed'),
  ('compensating', 'abandoned');

-- saga_instance: §18's columns first, verbatim; then what pins them.
CREATE TABLE app.saga_instance (
  saga_id              uuid        NOT NULL,
  engine_id            text        COLLATE "C" NOT NULL,   -- ENG-01
  saga_type            text        COLLATE "C" NOT NULL,
  correlation_id       text        COLLATE "C" NOT NULL,   -- req_… (§16)
  business_key         text        COLLATE "C" NOT NULL,   -- a display ID
  current_step         text        COLLATE "C" NOT NULL,
  status               text        COLLATE "C" NOT NULL DEFAULT 'running',
  rule_version_id      uuid        NOT NULL,   -- pinned at start (§19)
  is_synthetic         boolean     NOT NULL DEFAULT false,
  started_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  deadline_at          timestamptz NULL,       -- computed backwards from a date
  saga_ref             text        COLLATE "C" NOT NULL,   -- saga_ display ID
  business_key_pattern text        COLLATE "C" NOT NULL,   -- pinned from the kind
  current_step_kind    text        COLLATE "C" NOT NULL,   -- pinned from the step
  status_reason_code   text        COLLATE "C" NULL,
  rule_set             text        COLLATE "C" NOT NULL,   -- pinned with the version
  rule_version_no      integer     NOT NULL,               -- pinned with the version
  ended_at             timestamptz NULL,
  CONSTRAINT saga_instance_pk PRIMARY KEY (saga_id),
  CONSTRAINT saga_instance_key_uq UNIQUE (engine_id, saga_type, business_key),
  CONSTRAINT saga_instance_status CHECK (status IN
    ('running','awaiting','compensating','completed','failed','abandoned')),
  CONSTRAINT saga_instance_ref_uq UNIQUE (saga_ref),
  CONSTRAINT saga_instance_pin_uq UNIQUE (saga_id, saga_type, saga_ref),
  CONSTRAINT saga_instance_kind_fk
    FOREIGN KEY (saga_type, rule_set, business_key_pattern)
    REFERENCES app.saga_kind (saga_type, rule_set, business_key_pattern),
  CONSTRAINT saga_instance_step_fk
    FOREIGN KEY (saga_type, current_step, current_step_kind)
    REFERENCES app.saga_step_definition (saga_type, step_name, step_kind),
  CONSTRAINT saga_instance_rule_version_fk
    FOREIGN KEY (rule_version_id, rule_set, rule_version_no)
    REFERENCES app.rule_version (rule_version_id, rule_set, version_no),
  CONSTRAINT saga_instance_id_is_v7 CHECK (substr(saga_id::text, 15, 1) = '7'),
  CONSTRAINT saga_instance_ref_encodes_id
    CHECK (saga_ref = 'saga_' || app.crockford(saga_id)),
  CONSTRAINT saga_instance_engine CHECK (engine_id = 'ENG-01'),
  CONSTRAINT saga_instance_business_key_form
    CHECK (business_key ~ business_key_pattern),
  CONSTRAINT saga_instance_correlation_format
    CHECK (correlation_id ~ '^req_[0-9A-HJKMNP-TV-Z]+$'),
  -- A saga that is compensating, failed or abandoned says why, in this
  -- engine's namespace; one that is running, waiting or done says nothing.
  CONSTRAINT saga_instance_reason_format CHECK (status_reason_code IS NULL
    OR status_reason_code ~ '^FULFIL\.[A-Z_]+$'),
  CONSTRAINT saga_instance_reason_required CHECK (status NOT IN
    ('compensating','failed','abandoned') OR status_reason_code IS NOT NULL),
  CONSTRAINT saga_instance_reason_only_when_explained CHECK (status IN
    ('compensating','failed','abandoned') OR status_reason_code IS NULL),
  -- Two one-directional rules, never one biconditional (DM-08's lesson).
  CONSTRAINT saga_instance_terminal_has_end CHECK (status NOT IN
    ('completed','failed','abandoned') OR ended_at IS NOT NULL),
  CONSTRAINT saga_instance_open_has_no_end CHECK (status IN
    ('completed','failed','abandoned') OR ended_at IS NULL),
  CONSTRAINT saga_instance_compensating_at_compensation
    CHECK (status <> 'compensating' OR current_step_kind = 'compensation'),
  CONSTRAINT saga_instance_forward_at_forward CHECK (status NOT IN
    ('running','awaiting') OR current_step_kind = 'forward'),
  CONSTRAINT saga_instance_deadline_after_start
    CHECK (deadline_at IS NULL OR deadline_at > started_at),
  CONSTRAINT saga_instance_end_after_start
    CHECK (ended_at IS NULL OR ended_at >= started_at)
);

-- The dashboard query: a stuck order is an ageing bar, not a support ticket.
CREATE INDEX saga_instance_stuck
  ON app.saga_instance (engine_id, current_step, updated_at)
  WHERE status IN ('running','awaiting','compensating');

-- Born running, under a version in force at its start; pinned thereafter;
-- moved only along an edge; never moved again once terminal.
CREATE FUNCTION app.saga_instance_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v app.rule_version;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'running' THEN
      RAISE EXCEPTION 'KLK.SAGA_BIRTH: % born %', NEW.business_key, NEW.status;
    END IF;
    SELECT * INTO v FROM app.rule_version
     WHERE rule_version_id = NEW.rule_version_id;
    IF FOUND AND (v.status = 'draft' OR v.effective_from > NEW.started_at
        OR (v.effective_to IS NOT NULL AND v.effective_to <= NEW.started_at)) THEN
      RAISE EXCEPTION 'KLK.SAGA_RULE_NOT_IN_FORCE: %@% at %', v.rule_set,
        v.version_no, NEW.started_at;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status IN ('completed','failed','abandoned') THEN
    RAISE EXCEPTION 'KLK.SAGA_TERMINAL: % is %', OLD.saga_ref, OLD.status;
  END IF;
  IF (NEW.saga_id, NEW.saga_ref, NEW.engine_id, NEW.saga_type, NEW.business_key,
      NEW.business_key_pattern, NEW.correlation_id, NEW.rule_version_id,
      NEW.rule_set, NEW.rule_version_no, NEW.is_synthetic, NEW.started_at)
     IS DISTINCT FROM
     (OLD.saga_id, OLD.saga_ref, OLD.engine_id, OLD.saga_type, OLD.business_key,
      OLD.business_key_pattern, OLD.correlation_id, OLD.rule_version_id,
      OLD.rule_set, OLD.rule_version_no, OLD.is_synthetic, OLD.started_at) THEN
    RAISE EXCEPTION 'KLK.SAGA_PINNED: %', OLD.saga_ref;
  END IF;
  IF NEW.status <> OLD.status AND NOT EXISTS (SELECT 1 FROM app.saga_transition
       WHERE from_status = OLD.status AND to_status = NEW.status) THEN
    RAISE EXCEPTION 'KLK.SAGA_TRANSITION: % -> % for %', OLD.status, NEW.status,
      OLD.saga_ref;
  END IF;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER saga_instance_guard BEFORE INSERT OR UPDATE ON app.saga_instance
  FOR EACH ROW EXECUTE FUNCTION app.saga_instance_guard();
CREATE TRIGGER saga_instance_ao BEFORE DELETE OR TRUNCATE ON app.saga_instance
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.saga_instance ENABLE ALWAYS TRIGGER saga_instance_guard;
ALTER TABLE app.saga_instance ENABLE ALWAYS TRIGGER saga_instance_ao;

-- saga_step: §18's columns first, verbatim; then the pins and the derivation.
CREATE TABLE app.saga_step (
  saga_id         uuid        NOT NULL,
  step_seq        integer     NOT NULL,
  step_name       text        COLLATE "C" NOT NULL,
  outcome         text        COLLATE "C" NOT NULL,
  reason_code     text        COLLATE "C" NULL,  -- NAMESPACE.CODE unless success
  idempotency_key text        COLLATE "C" NOT NULL,  -- sent to the called service
  request         jsonb       NULL,
  response        jsonb       NULL,
  started_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  ended_at        timestamptz NULL,
  saga_type       text        COLLATE "C" NOT NULL,  -- pinned from the saga
  saga_ref        text        COLLATE "C" NOT NULL,  -- pinned; the key's root
  step_attempt    integer     NOT NULL DEFAULT 1,    -- nth run of this step
  CONSTRAINT saga_step_pk PRIMARY KEY (saga_id, step_seq),
  -- §18's foreign key, widened to carry the type and reference it pins.
  CONSTRAINT saga_step_saga_fk FOREIGN KEY (saga_id, saga_type, saga_ref)
    REFERENCES app.saga_instance (saga_id, saga_type, saga_ref),
  CONSTRAINT saga_step_idem_uq UNIQUE (idempotency_key),
  CONSTRAINT saga_step_outcome CHECK (outcome IN
    ('pending','succeeded','failed','skipped','compensated')),
  CONSTRAINT saga_step_pin_uq UNIQUE (saga_id, step_seq, saga_type),
  CONSTRAINT saga_step_definition_fk FOREIGN KEY (saga_type, step_name)
    REFERENCES app.saga_step_definition (saga_type, step_name),
  -- Derived, never random (DM-00 §21): a crash between minting the key and
  -- sending it regenerates the same key. The attempt is in it, so a step
  -- retried after a definite failure is a new request, not a replay.
  CONSTRAINT saga_step_key_is_derived CHECK (idempotency_key
    = saga_ref || ':' || step_name || ':' || step_attempt),
  CONSTRAINT saga_step_seq_positive CHECK (step_seq >= 1),
  CONSTRAINT saga_step_attempt_positive CHECK (step_attempt >= 1),
  CONSTRAINT saga_step_decided_has_end
    CHECK (outcome = 'pending' OR ended_at IS NOT NULL),
  CONSTRAINT saga_step_pending_has_no_end
    CHECK (outcome <> 'pending' OR ended_at IS NULL),
  CONSTRAINT saga_step_unsuccessful_explained
    CHECK (outcome IN ('pending','succeeded') OR reason_code IS NOT NULL),
  CONSTRAINT saga_step_success_unexplained
    CHECK (outcome NOT IN ('pending','succeeded') OR reason_code IS NULL),
  CONSTRAINT saga_step_reason_format
    CHECK (reason_code IS NULL OR reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  CONSTRAINT saga_step_end_after_start
    CHECK (ended_at IS NULL OR ended_at >= started_at)
);

-- Written pending, updated once (§18). Steps are numbered without gaps; a
-- step's nth run waits for its (n-1)th to be decided, so a crash-resume
-- reuses the pending row and its key, and two live runs of one step cannot
-- exist; nothing is added to a finished saga.
CREATE FUNCTION app.saga_step_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE st text; prev text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.outcome <> 'pending' THEN
      RAISE EXCEPTION 'KLK.SAGA_STEP_BIRTH: % born %', NEW.step_name,
        NEW.outcome;
    END IF;
    SELECT status INTO st FROM app.saga_instance WHERE saga_id = NEW.saga_id;
    IF st IN ('completed','failed','abandoned') THEN
      RAISE EXCEPTION 'KLK.SAGA_TERMINAL: % is %', NEW.saga_ref, st;
    END IF;
    IF NEW.step_seq <> (SELECT COALESCE(max(step_seq), 0) + 1
                          FROM app.saga_step WHERE saga_id = NEW.saga_id) THEN
      RAISE EXCEPTION 'KLK.SAGA_STEP_SEQ: % step %', NEW.saga_ref, NEW.step_seq;
    END IF;
    IF NEW.step_attempt > 1 THEN
      SELECT outcome INTO prev FROM app.saga_step
       WHERE saga_id = NEW.saga_id AND step_name = NEW.step_name
         AND step_attempt = NEW.step_attempt - 1;
      IF prev IS NULL OR prev = 'pending' THEN
        RAISE EXCEPTION 'KLK.SAGA_STEP_ATTEMPT_UNEARNED: % % attempt %',
          NEW.saga_ref, NEW.step_name, NEW.step_attempt;
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.outcome <> 'pending' THEN
    RAISE EXCEPTION 'KLK.SAGA_STEP_DECIDED: % step % is %', OLD.saga_ref,
      OLD.step_seq, OLD.outcome;
  END IF;
  IF (NEW.saga_id, NEW.step_seq, NEW.step_name, NEW.idempotency_key,
      NEW.request, NEW.started_at, NEW.saga_type, NEW.saga_ref,
      NEW.step_attempt) IS DISTINCT FROM
     (OLD.saga_id, OLD.step_seq, OLD.step_name, OLD.idempotency_key,
      OLD.request, OLD.started_at, OLD.saga_type, OLD.saga_ref,
      OLD.step_attempt) THEN
    RAISE EXCEPTION 'KLK.SAGA_STEP_PINNED: % step %', OLD.saga_ref, OLD.step_seq;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER saga_step_guard BEFORE INSERT OR UPDATE ON app.saga_step
  FOR EACH ROW EXECUTE FUNCTION app.saga_step_guard();
CREATE TRIGGER saga_step_ao BEFORE DELETE OR TRUNCATE ON app.saga_step
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.saga_step ENABLE ALWAYS TRIGGER saga_step_guard;
ALTER TABLE app.saga_step ENABLE ALWAYS TRIGGER saga_step_ao;

-- compensation_log: §18's columns first, verbatim. Append-only: a person
-- closing a manual_required row writes a new row that names it.
CREATE TABLE app.compensation_log (
  compensation_id          uuid        NOT NULL,
  saga_id                  uuid        NOT NULL,
  for_step_seq             integer     NOT NULL,
  action                   text        COLLATE "C" NOT NULL,
  reason_code              text        COLLATE "C" NOT NULL,
  outcome                  text        COLLATE "C" NOT NULL,
  actor                    text        COLLATE "C" NOT NULL,
  recorded_at              timestamptz NOT NULL DEFAULT clock_timestamp(),
  saga_type                text        COLLATE "C" NOT NULL,  -- pinned via step
  resolves_compensation_id uuid        NULL,
  resolves_outcome         text        COLLATE "C" GENERATED ALWAYS AS
    (CASE WHEN resolves_compensation_id IS NOT NULL
          THEN 'manual_required' END) STORED,
  CONSTRAINT compensation_log_pk PRIMARY KEY (compensation_id),
  -- §18's foreign key, widened to carry the saga's type.
  CONSTRAINT compensation_log_step_fk
    FOREIGN KEY (saga_id, for_step_seq, saga_type)
    REFERENCES app.saga_step (saga_id, step_seq, saga_type),
  CONSTRAINT compensation_log_outcome CHECK (outcome IN
    ('succeeded','failed','manual_required')),
  CONSTRAINT compensation_log_action_fk FOREIGN KEY (saga_type, action)
    REFERENCES app.compensation_action (saga_type, action),
  CONSTRAINT compensation_log_pin_uq
    UNIQUE (compensation_id, saga_id, for_step_seq, outcome),
  -- A resolution names a manual_required row of the same saga and step;
  -- the generated column makes "it was manual_required" part of the key.
  CONSTRAINT compensation_log_resolution_fk
    FOREIGN KEY (resolves_compensation_id, saga_id, for_step_seq,
                 resolves_outcome)
    REFERENCES app.compensation_log (compensation_id, saga_id, for_step_seq,
                 outcome),
  CONSTRAINT compensation_log_one_resolution_uq UNIQUE (resolves_compensation_id),
  CONSTRAINT compensation_log_id_is_v7
    CHECK (substr(compensation_id::text, 15, 1) = '7'),
  CONSTRAINT compensation_log_reason_format
    CHECK (reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  CONSTRAINT compensation_log_actor_format CHECK (actor ~
    '^(user_[0-7][0-9A-HJKMNP-TV-Z]{25}|system:eng_order\.[a-z_]+)$'),
  CONSTRAINT compensation_log_resolver_is_person
    CHECK (resolves_compensation_id IS NULL OR actor ~ '^user_'),
  CONSTRAINT compensation_log_resolution_decides CHECK
    (resolves_compensation_id IS NULL OR outcome <> 'manual_required')
);

-- The exception queue: manual_required rows nobody has resolved. The unique
-- index on resolves_compensation_id serves the anti-join.
CREATE INDEX compensation_log_exception_queue ON app.compensation_log (recorded_at)
  WHERE outcome = 'manual_required';
CREATE VIEW app.exception_queue AS
  SELECT c.compensation_id, s.saga_ref, s.saga_type, s.business_key,
         c.for_step_seq, c.action, c.reason_code, c.recorded_at
    FROM app.compensation_log c
    JOIN app.saga_instance s ON s.saga_id = c.saga_id
   WHERE c.outcome = 'manual_required'
     AND NOT EXISTS (SELECT 1 FROM app.compensation_log r
                      WHERE r.resolves_compensation_id = c.compensation_id);

CREATE TRIGGER compensation_log_ao
  BEFORE UPDATE OR DELETE OR TRUNCATE ON app.compensation_log
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.compensation_log ENABLE ALWAYS TRIGGER compensation_log_ao;

-- The kinds, steps and compensations this engine registers.
INSERT INTO app.saga_kind (saga_type, engine_id, rule_set,
    business_key_pattern, description) VALUES
  ('consumer_order', 'ENG-01', 'fulfilment.policy',
   '^order_[0-7][0-9A-HJKMNP-TV-Z]{25}$',
   'One consumer order, placement to the close of its return window');

INSERT INTO app.saga_step_definition (saga_type, step_name, step_kind,
    called_service, description) VALUES
  ('consumer_order', 'await_payment', 'forward', NULL,
   'Placed; waits for the capture'),
  ('consumer_order', 'confirm_reservations', 'forward', 'SVC-08',
   'Confirms every allocation (DM-11 §09)'),
  ('consumer_order', 'route_by_hold_status', 'forward', NULL,
   'Splits the order by each piece''s posture'),
  ('consumer_order', 'await_artisan_confirmation', 'forward', NULL,
   'Village-held: the maker reports the piece ready'),
  ('consumer_order', 'await_commission_completion', 'forward', NULL,
   'Made-to-order: ENG-06 reports the commission complete'),
  -- Revision 1.1: DM-06 1.1's documented -> in_fulfilment, by command.
  ('consumer_order', 'start_commission_fulfilment', 'forward', 'SVC-03',
   'Made-to-order: SVC-03 takes the piece from documented to fulfilment'),
  ('consumer_order', 'await_batch_departure', 'forward', NULL,
   'The cluster batch carrying the piece leaves'),
  ('consumer_order', 'await_hub_intake', 'forward', NULL,
   'The hub receives the piece'),
  ('consumer_order', 'await_reconciliation', 'forward', NULL,
   'The batch is reconciled against its manifest'),
  ('consumer_order', 'await_quality_check', 'forward', NULL,
   'QC passes or fails'),
  ('consumer_order', 'await_packing', 'forward', NULL,
   'The piece is packed'),
  ('consumer_order', 'await_dispatch', 'forward', NULL,
   'Handed to the courier'),
  ('consumer_order', 'await_delivery', 'forward', NULL,
   'Delivered (OrderDelivered)'),
  ('consumer_order', 'await_return_window', 'forward', NULL,
   'The return window runs; the payout clock is ENG-05''s'),
  ('consumer_order', 'release_reservations', 'compensation', 'SVC-08',
   'Payment failed or the order was cancelled: release, cart intact'),
  ('consumer_order', 'rebind_late_capture', 'compensation', 'SVC-08',
   'D-30: a capture after the hold expired re-binds if the piece is free'),
  -- Revision 1.1: the coupon is re-bound before SVC-09 records paid.
  ('consumer_order', 'rebind_coupon_redemption', 'compensation', 'SVC-19',
   'A late capture of a coupon order: Campaign re-binds, else refund'),
  ('consumer_order', 'refund_payment', 'compensation', 'SVC-10',
   'Full or proportional refund'),
  ('consumer_order', 'escalate_confirmation', 'compensation', NULL,
   'The maker did not confirm: a person decides'),
  ('consumer_order', 'find_sibling', 'compensation', 'SVC-08',
   'F-03: look for a passing sibling in the set'),
  ('consumer_order', 'offer_customer_choice', 'compensation', NULL,
   'Substitute, wait for a re-source, or refund: the buyer chooses'),
  ('consumer_order', 'substitute_sibling', 'compensation', 'SVC-08',
   'The buyer accepted a named sibling (born confirmed)'),
  ('consumer_order', 'resource_piece', 'compensation', NULL,
   'Re-source with a revised date the buyer accepted'),
  ('consumer_order', 'revise_promise', 'compensation', 'SVC-09',
   'A new promise revision, with its reason'),
  ('consumer_order', 'file_courier_claim', 'compensation', 'SVC-11',
   'The parcel was lost'),
  ('consumer_order', 'pay_artisan_in_full', 'compensation', 'ENG-05',
   'Loss or transit damage: the maker is paid regardless'),
  ('consumer_order', 'process_return', 'compensation', 'SVC-09',
   'A return of transit damage is received and inspected'),
  ('consumer_order', 'relist_piece', 'compensation', 'SVC-03',
   'A returned piece is saleable again');

INSERT INTO app.compensation_action (saga_type, action, description)
VALUES
  ('consumer_order', 'release_reservation', 'Pieces back to listed, cart intact'),
  ('consumer_order', 'refund_payment', 'A full refund through SVC-10'),
  ('consumer_order', 'refund_proportional', 'A partial refund on a multi-piece order'),
  ('consumer_order', 'issue_apology_credit', 'D-30 and F-03''s credit'),
  ('consumer_order', 'notify_customer', 'The buyer is told what happened'),
  ('consumer_order', 'notify_customer_substitution_offered', 'DM-00 §18''s worked example'),
  ('consumer_order', 'substitute_sibling', 'A named sibling replaces the piece'),
  ('consumer_order', 'revise_promise', 'A promise revision with its reason'),
  ('consumer_order', 'file_courier_claim', 'A claim against the courier'),
  ('consumer_order', 'pay_artisan_in_full', 'The maker is paid regardless'),
  ('consumer_order', 'relist_piece', 'A saleable returned piece is listed again'),
  ('consumer_order', 'cancel_order', 'The order is cancelled with a reason'),
  ('consumer_order', 'escalate_to_operations', 'A person takes it from here');


-- 7 · The outbox: DM-00 §15's primitive, verbatim, and its 2.2 topic rule.
CREATE TABLE app.outbox (
  outbox_id      bigint      GENERATED ALWAYS AS IDENTITY,
  event_id       uuid        NOT NULL,   -- the consumer's dedup key (§16)
  aggregate_type text        NOT NULL,
  aggregate_id   text        NOT NULL,   -- display ID = Kafka partition key (§6)
  event_type     text        NOT NULL,
  event_version  integer     NOT NULL DEFAULT 1,
  topic          text        NOT NULL,
  envelope       jsonb       NOT NULL,   -- the complete §16 envelope, ready to publish
  status         text        NOT NULL DEFAULT 'unsent',
  attempt_count  integer     NOT NULL DEFAULT 0,
  last_error     text        NULL,
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at        timestamptz NULL,
  CONSTRAINT outbox_pk PRIMARY KEY (outbox_id),
  CONSTRAINT outbox_event_uq UNIQUE (event_id),
  CONSTRAINT outbox_status CHECK (status IN ('unsent','sent','parked')),
  CONSTRAINT outbox_sent_at CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  -- ENG-01 owns no topic (blueprint §09), so its outbox carries one thing:
  -- the audit record of its mutating actions (DM-00 2.2 §15, DM-17 §03).
  CONSTRAINT outbox_topic CHECK (topic = 'kalakar.platform.audit.v1'
        AND event_type = 'AuditRecorded' AND aggregate_type = 'audit_record'
        AND aggregate_id ~ '^audit_[0-7][0-9A-HJKMNP-TV-Z]{25}$')
);

-- Partial index: the sweep only ever looks at unsent rows, so sent rows do not
-- bloat it. Ordered by aggregate then id, which is the sweep's exact order.
CREATE INDEX outbox_sweep ON app.outbox (aggregate_id, outbox_id) WHERE status = 'unsent';


-- 8 · The consumer-side dedup table: DM-00 §15's 1.6 form, verbatim.
CREATE TABLE app.processed_event (
  consumer_group text        COLLATE "C" NOT NULL,
  event_id       uuid        NOT NULL,
  topic          text        COLLATE "C" NOT NULL,
  processed_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT processed_event_pk PRIMARY KEY (consumer_group, event_id),
  CONSTRAINT processed_event_uuidv7 CHECK (substr(event_id::text, 15, 1) = '7'),
  -- Local: a group is this engine's own (DM-15, DM-16).
  CONSTRAINT processed_event_own_group
    CHECK (consumer_group ~ '^eng_order\.[a-z_]+$')
) PARTITION BY RANGE (event_id);
-- one partition per IST month: FROM uuidv7_floor(first midnight) TO uuidv7_floor(next)


-- 9 · The monthly factory. Every partitioned family gets its month, its
-- grants, its guards set ENABLE ALWAYS and its names repaired in one call.
CREATE FUNCTION app.add_month(m date) RETURNS void LANGUAGE plpgsql AS $$
DECLARE lo uuid := app.uuidv7_floor(m::timestamp AT TIME ZONE 'Asia/Kolkata');
        hi uuid := app.uuidv7_floor((m + interval '1 month')::timestamp
                                    AT TIME ZONE 'Asia/Kolkata');
        s  text := to_char(m, 'YYYY_MM');
        t  text;
BEGIN
  IF m <> date_trunc('month', m)::date THEN
    RAISE EXCEPTION 'KLK.PARTITION_NOT_A_MONTH: %', m;
  END IF;
  EXECUTE format('CREATE TABLE app.%I PARTITION OF app.processed_event '
                 'FOR VALUES FROM (%L) TO (%L)', 'processed_event_' || s, lo, hi);
  EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_eng_order_app',
                 'processed_event_' || s);
  PERFORM app.name_partition_indexes('processed_event');
END $$;
REVOKE EXECUTE ON FUNCTION app.add_month(date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION app.name_partition_indexes(text) FROM PUBLIC;

-- Revision 1.1: seventeen months, to December 2027 (v1.0 stopped at January
-- 2027). Operations is paged when the newest bound is within sixty days.
SELECT app.add_month(m::date) FROM generate_series(date '2026-08-01',
  date '2027-12-01', interval '1 month') m;


-- 10 · Grants. The app reads reference data, writes what it decides,
-- and changes only the columns a decision moves (DM-00 §11).
GRANT SELECT, INSERT ON app.rule_version TO kalakar_eng_order_app;
GRANT UPDATE (status, effective_to, approved_by) ON app.rule_version
  TO kalakar_eng_order_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.outbox TO kalakar_eng_order_app;
GRANT SELECT, INSERT ON app.processed_event TO kalakar_eng_order_app;
GRANT SELECT ON app.saga_kind, app.saga_step_definition,
  app.compensation_action, app.saga_transition TO kalakar_eng_order_app;
GRANT SELECT, INSERT ON app.saga_instance TO kalakar_eng_order_app;
GRANT UPDATE (current_step, current_step_kind, status, status_reason_code,
  deadline_at, ended_at) ON app.saga_instance TO kalakar_eng_order_app;
GRANT SELECT, INSERT ON app.saga_step TO kalakar_eng_order_app;
GRANT UPDATE (outcome, reason_code, response, ended_at) ON app.saga_step
  TO kalakar_eng_order_app;
GRANT SELECT, INSERT ON app.compensation_log TO kalakar_eng_order_app;
GRANT SELECT ON app.exception_queue TO kalakar_eng_order_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.compensation_log
  FROM PUBLIC, kalakar_eng_order_app, kalakar_eng_order_migrator;

RESET ROLE;


-- ===========================================================================
-- ENG-02 · kalakar_eng_corporate · pg-platform
-- Long-running, human-in-the-loop sagas.
-- ===========================================================================
-- 1 · Roles and database (DM-00 §10). Run as a superuser, once.
CREATE ROLE kalakar_eng_corporate_owner    NOLOGIN NOINHERIT;
CREATE ROLE kalakar_eng_corporate_migrator LOGIN NOINHERIT
  IN ROLE kalakar_eng_corporate_owner;
CREATE ROLE kalakar_eng_corporate_app      LOGIN NOINHERIT;
CREATE DATABASE kalakar_eng_corporate
  ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0;
\connect kalakar_eng_corporate
CREATE EXTENSION IF NOT EXISTS btree_gist;   -- rule_version's exclusion (§19)

CREATE SCHEMA app AUTHORIZATION kalakar_eng_corporate_owner;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO kalakar_eng_corporate_app, kalakar_eng_corporate_migrator;
ALTER DEFAULT PRIVILEGES FOR ROLE kalakar_eng_corporate_owner IN SCHEMA app
  REVOKE ALL ON TABLES FROM PUBLIC;

-- Every migration begins here and ends with RESET ROLE.
SET ROLE kalakar_eng_corporate_owner;


-- 2 · Shared functions. Each is total: it answers for every input (DM-17 §11).
CREATE FUNCTION app.deny_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'KLK.APPEND_ONLY: % on %', TG_OP, TG_TABLE_NAME;
END $$;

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

-- The display ID's body: Crockford base32 of all 128 bits, two zero bits in
-- front, so the first character is always 0-7 (DM-00 §06).
CREATE FUNCTION app.crockford(u uuid) RETURNS text
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE b bit(130) := B'00' || ('x' || replace(u::text, '-', ''))::bit(128);
        a text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
        r text := '';
BEGIN
  FOR i IN 0..25 LOOP
    r := r || substr(a, substring(b FROM i * 5 + 1 FOR 5)::bit(5)::int + 1, 1);
  END LOOP;
  RETURN r;
END $$;

-- DM-00 §11's naming correction, as a function the factory calls. Only the
-- named parent's own indexes are matched, so a sibling table whose name
-- starts the same way is never renamed by mistake.
CREATE FUNCTION app.name_partition_indexes(parent text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE p record;
BEGIN
  FOR p IN
    SELECT ci.relname AS child_index, cp.relname AS parent_index,
           ct.relname AS child_table
      FROM pg_inherits ix
      JOIN pg_class ci ON ci.oid = ix.inhrelid
      JOIN pg_class cp ON cp.oid = ix.inhparent
      JOIN pg_index i  ON i.indexrelid = ci.oid
      JOIN pg_class ct ON ct.oid = i.indrelid
     WHERE cp.oid IN (SELECT indexrelid FROM pg_index
                       WHERE indrelid = ('app.' || parent)::regclass)
       AND ci.relname ~ '(_idx|_pkey|_key)$'
  LOOP
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', p.child_index,
      p.child_table || '_'
      || regexp_replace(p.parent_index, '^' || parent || '_', ''));
  END LOOP;
END $$;


-- Every shape function is wrapped in COALESCE(…, false): array_agg over an
-- object with no keys is NULL, not an empty array, so without it a body of
-- {} made the whole conjunction NULL — and a CHECK that is NULL passes.
-- A figure no source gives is null, never zero (DM-17 §14).
CREATE FUNCTION app.positive_or_null(v jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT v IS NULL OR jsonb_typeof(v) = 'null'
      OR (jsonb_typeof(v) = 'number' AND v::numeric > 0
          AND v::numeric = trunc(v::numeric))
$$;

-- Every body names the sources its figures came from.
CREATE FUNCTION app.sources_ok(v jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_typeof(v) = 'array' AND jsonb_array_length(v) >= 1
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v) s
                      WHERE jsonb_typeof(s) <> 'string'
                         OR (s #>> '{}') !~ '^(blueprint|dm-00|d)-[0-9]{2}$')
$$;


-- corporate.workflow: the inputs §11 names for the escalation date and the
-- advance grace; no source gives a figure for any of them.
CREATE FUNCTION app.corporate_workflow_ok(b jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(jsonb_typeof(b) = 'object'
     AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(b) k)
         = ARRAY['advance_grace_days','assembly_days','escalation_margin_days',
                 'sources']
     AND app.positive_or_null(b -> 'assembly_days')
     AND app.positive_or_null(b -> 'advance_grace_days')
     AND app.positive_or_null(b -> 'escalation_margin_days')
     AND app.sources_ok(b -> 'sources'), false)
$$;


-- 3 · rule_version: DM-00 §19's primitive, verbatim, then this engine's rules.
CREATE TABLE app.rule_version (
  rule_version_id uuid        NOT NULL,
  rule_set        text        NOT NULL,   -- 'corporate.workflow', this engine's only set
  version_no      integer     NOT NULL,
  effective_from  timestamptz NOT NULL,
  effective_to    timestamptz NULL,       -- null = currently open-ended
  body            jsonb       NOT NULL,   -- the rule content, shape per rule_set
  status          text        NOT NULL DEFAULT 'draft',
  created_by      text        NOT NULL,
  approved_by     text        NULL,       -- required before activation
  created_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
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
  -- Local rules (DM-00 §19: the instantiating service owns one namespace).
  CONSTRAINT rule_version_namespace CHECK (rule_set = 'corporate.workflow'),
  CONSTRAINT rule_version_no_positive CHECK (version_no >= 1),
  CONSTRAINT rule_version_id_is_v7 CHECK (substr(rule_version_id::text, 15, 1) = '7'),
  -- A version is written by a person, by this engine's drafter, or by the
  -- seed; it is approved by a different person, or, for the seed only, by
  -- the source the figures were taken from (DM-17's audit.retention form).
  CONSTRAINT rule_version_author_format CHECK (created_by ~
    '^(user_[0-7][0-9A-HJKMNP-TV-Z]{25}|seed:DM-18|system:eng_corporate\.[a-z_]+)$'),
  CONSTRAINT rule_version_approver_format CHECK (approved_by IS NULL
    OR approved_by ~ '^(user_[0-7][0-9A-HJKMNP-TV-Z]{25}|source:[a-z0-9-]+)$'),
  CONSTRAINT rule_version_two_people
    CHECK (approved_by IS NULL OR approved_by <> created_by),
  CONSTRAINT rule_version_source_approves_seed_only CHECK (approved_by IS NULL
    OR approved_by !~ '^source:' OR created_by = 'seed:DM-18'),
  CONSTRAINT rule_version_body_shape CHECK (app.corporate_workflow_ok(body)),
  -- The target of every pin: a consumer names the version, its set and its
  -- number in one key, so 'corporate.workflow@3' can never point at version 4.
  CONSTRAINT rule_version_pin_uq UNIQUE (rule_version_id, rule_set, version_no)
);

-- Versions are permanent. A draft may be activated, an active version closed
-- or superseded, and nothing else; figures never change after the insert.
CREATE FUNCTION app.rule_version_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.rule_version_id <> OLD.rule_version_id OR NEW.rule_set <> OLD.rule_set
     OR NEW.version_no <> OLD.version_no OR NEW.body <> OLD.body
     OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'KLK.RULE_VERSION_IMMUTABLE: % v%', OLD.rule_set,
      OLD.version_no;
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'draft'  AND NEW.status = 'active')
    OR (OLD.status = 'active' AND NEW.status = 'superseded')) THEN
    RAISE EXCEPTION 'KLK.RULE_VERSION_TRANSITION: % -> %', OLD.status, NEW.status;
  END IF;
  -- Once in force, a version's start and approver are history; its end may
  -- be set once, when it is superseded or closed.
  IF OLD.status <> 'draft' AND (NEW.effective_from <> OLD.effective_from
     OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
     OR (OLD.effective_to IS NOT NULL
         AND NEW.effective_to IS DISTINCT FROM OLD.effective_to)) THEN
    RAISE EXCEPTION 'KLK.RULE_VERSION_HISTORY: % v%', OLD.rule_set,
      OLD.version_no;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rule_version_guard BEFORE UPDATE ON app.rule_version
  FOR EACH ROW EXECUTE FUNCTION app.rule_version_guard();
CREATE TRIGGER rule_version_ao BEFORE DELETE OR TRUNCATE ON app.rule_version
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.rule_version ENABLE ALWAYS TRIGGER rule_version_guard;
ALTER TABLE app.rule_version ENABLE ALWAYS TRIGGER rule_version_ao;


-- Version 1, seeded from its sources (DM-00 §20): created by the seed and
-- approved by the source, because nobody at Kalakar chose these figures.
INSERT INTO app.rule_version (rule_version_id, rule_set, version_no,
    effective_from, body, status, created_by, approved_by)
VALUES ('019fb970-b840-7000-8000-000000000001', 'corporate.workflow', 1,
    '2026-08-01 00:00:00+05:30', '{
    "assembly_days": null, "advance_grace_days": null,
    "escalation_margin_days": null, "sources": ["blueprint-11"]}'::jsonb,
    'active', 'seed:DM-18', 'source:blueprint-11')
ON CONFLICT DO NOTHING;


-- 4 · The saga primitive (DM-00 §18), with its reference data.
-- Reference tables the app reads and cannot write: a saga cannot be given an
-- unregistered type, step, compensation or status change at runtime.
CREATE TABLE app.saga_kind (
  saga_type            text COLLATE "C" NOT NULL,
  engine_id            text COLLATE "C" NOT NULL,
  rule_set             text COLLATE "C" NOT NULL,
  business_key_pattern text COLLATE "C" NOT NULL,   -- what its key looks like
  description          text NOT NULL,
  CONSTRAINT saga_kind_pk PRIMARY KEY (saga_type),
  CONSTRAINT saga_kind_pin_uq UNIQUE (saga_type, rule_set, business_key_pattern),
  CONSTRAINT saga_kind_engine CHECK (engine_id = 'ENG-02'),
  CONSTRAINT saga_kind_rule_set CHECK (rule_set = 'corporate.workflow'),
  CONSTRAINT saga_kind_type_format CHECK (saga_type ~ '^[a-z][a-z_]*$'),
  CONSTRAINT saga_kind_pattern_anchored
    CHECK (business_key_pattern ~ '^\^.*\$$')
);

CREATE TABLE app.saga_step_definition (
  saga_type      text COLLATE "C" NOT NULL,
  step_name      text COLLATE "C" NOT NULL,
  step_kind      text COLLATE "C" NOT NULL,   -- forward · compensation
  called_service text COLLATE "C" NULL,       -- who the step commands, if anyone
  description    text NOT NULL,
  CONSTRAINT saga_step_definition_pk PRIMARY KEY (saga_type, step_name),
  CONSTRAINT saga_step_definition_pin_uq UNIQUE (saga_type, step_name, step_kind),
  CONSTRAINT saga_step_definition_kind_fk FOREIGN KEY (saga_type)
    REFERENCES app.saga_kind (saga_type),
  CONSTRAINT saga_step_definition_step_kind
    CHECK (step_kind IN ('forward', 'compensation')),
  CONSTRAINT saga_step_definition_name_format CHECK (step_name ~ '^[a-z][a-z_]*$'),
  CONSTRAINT saga_step_definition_service_format
    CHECK (called_service IS NULL OR called_service ~ '^(SVC|ENG)-[0-9]{2}$')
);

CREATE TABLE app.compensation_action (
  saga_type   text COLLATE "C" NOT NULL,
  action      text COLLATE "C" NOT NULL,
  description text NOT NULL,
  CONSTRAINT compensation_action_pk PRIMARY KEY (saga_type, action),
  CONSTRAINT compensation_action_kind_fk FOREIGN KEY (saga_type)
    REFERENCES app.saga_kind (saga_type),
  CONSTRAINT compensation_action_format CHECK (action ~ '^[a-z][a-z_]*$')
);

-- The status machine §18 names, as edges. A terminal state is one with no
-- outgoing edge; it is derived, never listed.
CREATE TABLE app.saga_transition (
  from_status text COLLATE "C" NOT NULL,
  to_status   text COLLATE "C" NOT NULL,
  CONSTRAINT saga_transition_pk PRIMARY KEY (from_status, to_status),
  CONSTRAINT saga_transition_vocabulary CHECK (from_status IN
    ('running','awaiting','compensating') AND to_status IN
    ('running','awaiting','compensating','completed','failed','abandoned')),
  CONSTRAINT saga_transition_moves CHECK (from_status <> to_status)
);
INSERT INTO app.saga_transition (from_status, to_status) VALUES
  ('running', 'awaiting'), ('running', 'compensating'), ('running', 'completed'),
  ('running', 'failed'), ('running', 'abandoned'),
  ('awaiting', 'running'), ('awaiting', 'compensating'),
  ('awaiting', 'failed'), ('awaiting', 'abandoned'),
  ('compensating', 'running'), ('compensating', 'failed'),
  ('compensating', 'abandoned');

-- saga_instance: §18's columns first, verbatim; then what pins them.
CREATE TABLE app.saga_instance (
  saga_id              uuid        NOT NULL,
  engine_id            text        COLLATE "C" NOT NULL,   -- ENG-02
  saga_type            text        COLLATE "C" NOT NULL,
  correlation_id       text        COLLATE "C" NOT NULL,   -- req_… (§16)
  business_key         text        COLLATE "C" NOT NULL,   -- a display ID
  current_step         text        COLLATE "C" NOT NULL,
  status               text        COLLATE "C" NOT NULL DEFAULT 'running',
  rule_version_id      uuid        NOT NULL,   -- pinned at start (§19)
  is_synthetic         boolean     NOT NULL DEFAULT false,
  started_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  deadline_at          timestamptz NULL,       -- computed backwards from a date
  saga_ref             text        COLLATE "C" NOT NULL,   -- saga_ display ID
  business_key_pattern text        COLLATE "C" NOT NULL,   -- pinned from the kind
  current_step_kind    text        COLLATE "C" NOT NULL,   -- pinned from the step
  status_reason_code   text        COLLATE "C" NULL,
  rule_set             text        COLLATE "C" NOT NULL,   -- pinned with the version
  rule_version_no      integer     NOT NULL,               -- pinned with the version
  ended_at             timestamptz NULL,
  CONSTRAINT saga_instance_pk PRIMARY KEY (saga_id),
  CONSTRAINT saga_instance_key_uq UNIQUE (engine_id, saga_type, business_key),
  CONSTRAINT saga_instance_status CHECK (status IN
    ('running','awaiting','compensating','completed','failed','abandoned')),
  CONSTRAINT saga_instance_ref_uq UNIQUE (saga_ref),
  CONSTRAINT saga_instance_pin_uq UNIQUE (saga_id, saga_type, saga_ref),
  CONSTRAINT saga_instance_kind_fk
    FOREIGN KEY (saga_type, rule_set, business_key_pattern)
    REFERENCES app.saga_kind (saga_type, rule_set, business_key_pattern),
  CONSTRAINT saga_instance_step_fk
    FOREIGN KEY (saga_type, current_step, current_step_kind)
    REFERENCES app.saga_step_definition (saga_type, step_name, step_kind),
  CONSTRAINT saga_instance_rule_version_fk
    FOREIGN KEY (rule_version_id, rule_set, rule_version_no)
    REFERENCES app.rule_version (rule_version_id, rule_set, version_no),
  CONSTRAINT saga_instance_id_is_v7 CHECK (substr(saga_id::text, 15, 1) = '7'),
  CONSTRAINT saga_instance_ref_encodes_id
    CHECK (saga_ref = 'saga_' || app.crockford(saga_id)),
  CONSTRAINT saga_instance_engine CHECK (engine_id = 'ENG-02'),
  CONSTRAINT saga_instance_business_key_form
    CHECK (business_key ~ business_key_pattern),
  CONSTRAINT saga_instance_correlation_format
    CHECK (correlation_id ~ '^req_[0-9A-HJKMNP-TV-Z]+$'),
  -- A saga that is compensating, failed or abandoned says why, in this
  -- engine's namespace; one that is running, waiting or done says nothing.
  CONSTRAINT saga_instance_reason_format CHECK (status_reason_code IS NULL
    OR status_reason_code ~ '^CORPFLOW\.[A-Z_]+$'),
  CONSTRAINT saga_instance_reason_required CHECK (status NOT IN
    ('compensating','failed','abandoned') OR status_reason_code IS NOT NULL),
  CONSTRAINT saga_instance_reason_only_when_explained CHECK (status IN
    ('compensating','failed','abandoned') OR status_reason_code IS NULL),
  -- Two one-directional rules, never one biconditional (DM-08's lesson).
  CONSTRAINT saga_instance_terminal_has_end CHECK (status NOT IN
    ('completed','failed','abandoned') OR ended_at IS NOT NULL),
  CONSTRAINT saga_instance_open_has_no_end CHECK (status IN
    ('completed','failed','abandoned') OR ended_at IS NULL),
  CONSTRAINT saga_instance_compensating_at_compensation
    CHECK (status <> 'compensating' OR current_step_kind = 'compensation'),
  CONSTRAINT saga_instance_forward_at_forward CHECK (status NOT IN
    ('running','awaiting') OR current_step_kind = 'forward'),
  CONSTRAINT saga_instance_deadline_after_start
    CHECK (deadline_at IS NULL OR deadline_at > started_at),
  CONSTRAINT saga_instance_end_after_start
    CHECK (ended_at IS NULL OR ended_at >= started_at)
);

-- The dashboard query: a stuck order is an ageing bar, not a support ticket.
CREATE INDEX saga_instance_stuck
  ON app.saga_instance (engine_id, current_step, updated_at)
  WHERE status IN ('running','awaiting','compensating');

-- Born running, under a version in force at its start; pinned thereafter;
-- moved only along an edge; never moved again once terminal.
CREATE FUNCTION app.saga_instance_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v app.rule_version;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'running' THEN
      RAISE EXCEPTION 'KLK.SAGA_BIRTH: % born %', NEW.business_key, NEW.status;
    END IF;
    SELECT * INTO v FROM app.rule_version
     WHERE rule_version_id = NEW.rule_version_id;
    IF FOUND AND (v.status = 'draft' OR v.effective_from > NEW.started_at
        OR (v.effective_to IS NOT NULL AND v.effective_to <= NEW.started_at)) THEN
      RAISE EXCEPTION 'KLK.SAGA_RULE_NOT_IN_FORCE: %@% at %', v.rule_set,
        v.version_no, NEW.started_at;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status IN ('completed','failed','abandoned') THEN
    RAISE EXCEPTION 'KLK.SAGA_TERMINAL: % is %', OLD.saga_ref, OLD.status;
  END IF;
  IF (NEW.saga_id, NEW.saga_ref, NEW.engine_id, NEW.saga_type, NEW.business_key,
      NEW.business_key_pattern, NEW.correlation_id, NEW.rule_version_id,
      NEW.rule_set, NEW.rule_version_no, NEW.is_synthetic, NEW.started_at)
     IS DISTINCT FROM
     (OLD.saga_id, OLD.saga_ref, OLD.engine_id, OLD.saga_type, OLD.business_key,
      OLD.business_key_pattern, OLD.correlation_id, OLD.rule_version_id,
      OLD.rule_set, OLD.rule_version_no, OLD.is_synthetic, OLD.started_at) THEN
    RAISE EXCEPTION 'KLK.SAGA_PINNED: %', OLD.saga_ref;
  END IF;
  IF NEW.status <> OLD.status AND NOT EXISTS (SELECT 1 FROM app.saga_transition
       WHERE from_status = OLD.status AND to_status = NEW.status) THEN
    RAISE EXCEPTION 'KLK.SAGA_TRANSITION: % -> % for %', OLD.status, NEW.status,
      OLD.saga_ref;
  END IF;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER saga_instance_guard BEFORE INSERT OR UPDATE ON app.saga_instance
  FOR EACH ROW EXECUTE FUNCTION app.saga_instance_guard();
CREATE TRIGGER saga_instance_ao BEFORE DELETE OR TRUNCATE ON app.saga_instance
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.saga_instance ENABLE ALWAYS TRIGGER saga_instance_guard;
ALTER TABLE app.saga_instance ENABLE ALWAYS TRIGGER saga_instance_ao;

-- saga_step: §18's columns first, verbatim; then the pins and the derivation.
CREATE TABLE app.saga_step (
  saga_id         uuid        NOT NULL,
  step_seq        integer     NOT NULL,
  step_name       text        COLLATE "C" NOT NULL,
  outcome         text        COLLATE "C" NOT NULL,
  reason_code     text        COLLATE "C" NULL,  -- NAMESPACE.CODE unless success
  idempotency_key text        COLLATE "C" NOT NULL,  -- sent to the called service
  request         jsonb       NULL,
  response        jsonb       NULL,
  started_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  ended_at        timestamptz NULL,
  saga_type       text        COLLATE "C" NOT NULL,  -- pinned from the saga
  saga_ref        text        COLLATE "C" NOT NULL,  -- pinned; the key's root
  step_attempt    integer     NOT NULL DEFAULT 1,    -- nth run of this step
  CONSTRAINT saga_step_pk PRIMARY KEY (saga_id, step_seq),
  -- §18's foreign key, widened to carry the type and reference it pins.
  CONSTRAINT saga_step_saga_fk FOREIGN KEY (saga_id, saga_type, saga_ref)
    REFERENCES app.saga_instance (saga_id, saga_type, saga_ref),
  CONSTRAINT saga_step_idem_uq UNIQUE (idempotency_key),
  CONSTRAINT saga_step_outcome CHECK (outcome IN
    ('pending','succeeded','failed','skipped','compensated')),
  CONSTRAINT saga_step_pin_uq UNIQUE (saga_id, step_seq, saga_type),
  CONSTRAINT saga_step_definition_fk FOREIGN KEY (saga_type, step_name)
    REFERENCES app.saga_step_definition (saga_type, step_name),
  -- Derived, never random (DM-00 §21): a crash between minting the key and
  -- sending it regenerates the same key. The attempt is in it, so a step
  -- retried after a definite failure is a new request, not a replay.
  CONSTRAINT saga_step_key_is_derived CHECK (idempotency_key
    = saga_ref || ':' || step_name || ':' || step_attempt),
  CONSTRAINT saga_step_seq_positive CHECK (step_seq >= 1),
  CONSTRAINT saga_step_attempt_positive CHECK (step_attempt >= 1),
  CONSTRAINT saga_step_decided_has_end
    CHECK (outcome = 'pending' OR ended_at IS NOT NULL),
  CONSTRAINT saga_step_pending_has_no_end
    CHECK (outcome <> 'pending' OR ended_at IS NULL),
  CONSTRAINT saga_step_unsuccessful_explained
    CHECK (outcome IN ('pending','succeeded') OR reason_code IS NOT NULL),
  CONSTRAINT saga_step_success_unexplained
    CHECK (outcome NOT IN ('pending','succeeded') OR reason_code IS NULL),
  CONSTRAINT saga_step_reason_format
    CHECK (reason_code IS NULL OR reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  CONSTRAINT saga_step_end_after_start
    CHECK (ended_at IS NULL OR ended_at >= started_at)
);

-- Written pending, updated once (§18). Steps are numbered without gaps; a
-- step's nth run waits for its (n-1)th to be decided, so a crash-resume
-- reuses the pending row and its key, and two live runs of one step cannot
-- exist; nothing is added to a finished saga.
CREATE FUNCTION app.saga_step_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE st text; prev text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.outcome <> 'pending' THEN
      RAISE EXCEPTION 'KLK.SAGA_STEP_BIRTH: % born %', NEW.step_name,
        NEW.outcome;
    END IF;
    SELECT status INTO st FROM app.saga_instance WHERE saga_id = NEW.saga_id;
    IF st IN ('completed','failed','abandoned') THEN
      RAISE EXCEPTION 'KLK.SAGA_TERMINAL: % is %', NEW.saga_ref, st;
    END IF;
    IF NEW.step_seq <> (SELECT COALESCE(max(step_seq), 0) + 1
                          FROM app.saga_step WHERE saga_id = NEW.saga_id) THEN
      RAISE EXCEPTION 'KLK.SAGA_STEP_SEQ: % step %', NEW.saga_ref, NEW.step_seq;
    END IF;
    IF NEW.step_attempt > 1 THEN
      SELECT outcome INTO prev FROM app.saga_step
       WHERE saga_id = NEW.saga_id AND step_name = NEW.step_name
         AND step_attempt = NEW.step_attempt - 1;
      IF prev IS NULL OR prev = 'pending' THEN
        RAISE EXCEPTION 'KLK.SAGA_STEP_ATTEMPT_UNEARNED: % % attempt %',
          NEW.saga_ref, NEW.step_name, NEW.step_attempt;
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.outcome <> 'pending' THEN
    RAISE EXCEPTION 'KLK.SAGA_STEP_DECIDED: % step % is %', OLD.saga_ref,
      OLD.step_seq, OLD.outcome;
  END IF;
  IF (NEW.saga_id, NEW.step_seq, NEW.step_name, NEW.idempotency_key,
      NEW.request, NEW.started_at, NEW.saga_type, NEW.saga_ref,
      NEW.step_attempt) IS DISTINCT FROM
     (OLD.saga_id, OLD.step_seq, OLD.step_name, OLD.idempotency_key,
      OLD.request, OLD.started_at, OLD.saga_type, OLD.saga_ref,
      OLD.step_attempt) THEN
    RAISE EXCEPTION 'KLK.SAGA_STEP_PINNED: % step %', OLD.saga_ref, OLD.step_seq;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER saga_step_guard BEFORE INSERT OR UPDATE ON app.saga_step
  FOR EACH ROW EXECUTE FUNCTION app.saga_step_guard();
CREATE TRIGGER saga_step_ao BEFORE DELETE OR TRUNCATE ON app.saga_step
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.saga_step ENABLE ALWAYS TRIGGER saga_step_guard;
ALTER TABLE app.saga_step ENABLE ALWAYS TRIGGER saga_step_ao;

-- compensation_log: §18's columns first, verbatim. Append-only: a person
-- closing a manual_required row writes a new row that names it.
CREATE TABLE app.compensation_log (
  compensation_id          uuid        NOT NULL,
  saga_id                  uuid        NOT NULL,
  for_step_seq             integer     NOT NULL,
  action                   text        COLLATE "C" NOT NULL,
  reason_code              text        COLLATE "C" NOT NULL,
  outcome                  text        COLLATE "C" NOT NULL,
  actor                    text        COLLATE "C" NOT NULL,
  recorded_at              timestamptz NOT NULL DEFAULT clock_timestamp(),
  saga_type                text        COLLATE "C" NOT NULL,  -- pinned via step
  resolves_compensation_id uuid        NULL,
  resolves_outcome         text        COLLATE "C" GENERATED ALWAYS AS
    (CASE WHEN resolves_compensation_id IS NOT NULL
          THEN 'manual_required' END) STORED,
  CONSTRAINT compensation_log_pk PRIMARY KEY (compensation_id),
  -- §18's foreign key, widened to carry the saga's type.
  CONSTRAINT compensation_log_step_fk
    FOREIGN KEY (saga_id, for_step_seq, saga_type)
    REFERENCES app.saga_step (saga_id, step_seq, saga_type),
  CONSTRAINT compensation_log_outcome CHECK (outcome IN
    ('succeeded','failed','manual_required')),
  CONSTRAINT compensation_log_action_fk FOREIGN KEY (saga_type, action)
    REFERENCES app.compensation_action (saga_type, action),
  CONSTRAINT compensation_log_pin_uq
    UNIQUE (compensation_id, saga_id, for_step_seq, outcome),
  -- A resolution names a manual_required row of the same saga and step;
  -- the generated column makes "it was manual_required" part of the key.
  CONSTRAINT compensation_log_resolution_fk
    FOREIGN KEY (resolves_compensation_id, saga_id, for_step_seq,
                 resolves_outcome)
    REFERENCES app.compensation_log (compensation_id, saga_id, for_step_seq,
                 outcome),
  CONSTRAINT compensation_log_one_resolution_uq UNIQUE (resolves_compensation_id),
  CONSTRAINT compensation_log_id_is_v7
    CHECK (substr(compensation_id::text, 15, 1) = '7'),
  CONSTRAINT compensation_log_reason_format
    CHECK (reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  CONSTRAINT compensation_log_actor_format CHECK (actor ~
    '^(user_[0-7][0-9A-HJKMNP-TV-Z]{25}|system:eng_corporate\.[a-z_]+)$'),
  CONSTRAINT compensation_log_resolver_is_person
    CHECK (resolves_compensation_id IS NULL OR actor ~ '^user_'),
  CONSTRAINT compensation_log_resolution_decides CHECK
    (resolves_compensation_id IS NULL OR outcome <> 'manual_required')
);

-- The exception queue: manual_required rows nobody has resolved. The unique
-- index on resolves_compensation_id serves the anti-join.
CREATE INDEX compensation_log_exception_queue ON app.compensation_log (recorded_at)
  WHERE outcome = 'manual_required';
CREATE VIEW app.exception_queue AS
  SELECT c.compensation_id, s.saga_ref, s.saga_type, s.business_key,
         c.for_step_seq, c.action, c.reason_code, c.recorded_at
    FROM app.compensation_log c
    JOIN app.saga_instance s ON s.saga_id = c.saga_id
   WHERE c.outcome = 'manual_required'
     AND NOT EXISTS (SELECT 1 FROM app.compensation_log r
                      WHERE r.resolves_compensation_id = c.compensation_id);

CREATE TRIGGER compensation_log_ao
  BEFORE UPDATE OR DELETE OR TRUNCATE ON app.compensation_log
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.compensation_log ENABLE ALWAYS TRIGGER compensation_log_ao;

-- The kinds, steps and compensations this engine registers.
INSERT INTO app.saga_kind (saga_type, engine_id, rule_set,
    business_key_pattern, description) VALUES
  ('corporate_quote', 'ENG-02', 'corporate.workflow',
   '^quote_[0-7][0-9A-HJKMNP-TV-Z]{25}$',
   'One corporate deal, request to acceptance or lapse'),
  ('corporate_order', 'ENG-02', 'corporate.workflow',
   '^corpord_[0-7][0-9A-HJKMNP-TV-Z]{25}$',
   'One corporate order, confirmation to impact report');

INSERT INTO app.saga_step_definition (saga_type, step_name, step_kind,
    called_service, description) VALUES
  ('corporate_quote', 'await_review', 'forward', NULL,
   'Auto-approved under the ceiling (D-24) or reviewed by ops'),
  ('corporate_quote', 'check_feasibility', 'forward', 'SVC-14',
   'BOM to an allocation plan across hub stock, sets, runs and lots'),
  ('corporate_quote', 'issue_quote', 'forward', 'SVC-14',
   'The version goes to the buyer'),
  ('corporate_quote', 'await_buyer_response', 'forward', NULL,
   'Negotiation, acceptance or lapse'),
  ('corporate_quote', 'requote_with_substitution', 'compensation', 'SVC-14',
   'Sourcing shortfall: re-quote before committing'),
  ('corporate_quote', 'split_volume', 'compensation', 'SVC-14',
   'Volume beyond one maker: split or substitute, buyer approves'),
  ('corporate_order', 'await_advance', 'forward', NULL,
   'The advance is captured'),
  ('corporate_order', 'commit_components', 'forward', 'SVC-14',
   'Specific piece IDs and lots, never village-held'),
  ('corporate_order', 'start_production_runs', 'forward', 'ENG-06',
   'One commission per production-run line'),
  ('corporate_order', 'await_production', 'forward', NULL,
   'Every run complete'),
  ('corporate_order', 'await_assembly', 'forward', NULL,
   'Components at the hub, assembled and branded'),
  ('corporate_order', 'await_delivery', 'forward', NULL,
   'Every dispatch delivered (CorporateOrderDelivered)'),
  ('corporate_order', 'await_balance', 'forward', NULL,
   'The balance is captured'),
  ('corporate_order', 'generate_impact_report', 'forward', 'SVC-14',
   'Named makers, villages, crafts, rupees paid at delivery + 7'),
  ('corporate_order', 'hold_production', 'compensation', NULL,
   'Advance missed: hold, escalate, release after grace'),
  ('corporate_order', 'escalate_deadline', 'compensation', NULL,
   'The escalation trigger date arrived before the work did'),
  ('corporate_order', 'release_components', 'compensation', 'SVC-14',
   'Cancelled: components back to catalogue, lots to stock'),
  ('corporate_order', 'apply_cancellation_terms', 'compensation', 'SVC-10',
   'Post-advance cancellation under the contract');

INSERT INTO app.compensation_action (saga_type, action, description)
VALUES
  ('corporate_quote', 'requote_with_substitution', 'A new version with substituted components'),
  ('corporate_quote', 'split_volume', 'Volume split across makers'),
  ('corporate_quote', 'escalate_to_operations', 'A person takes it from here'),
  ('corporate_order', 'hold_production', 'Production held for a missed advance'),
  ('corporate_order', 'escalate_to_operations', 'A person takes it from here'),
  ('corporate_order', 'release_components', 'Components back to the catalogue'),
  ('corporate_order', 'return_lots_to_stock', 'Supply lots returned to stock'),
  ('corporate_order', 'apply_cancellation_terms', 'The contract''s terms applied');


-- 7 · The outbox: DM-00 §15's primitive, verbatim, and its 2.2 topic rule.
CREATE TABLE app.outbox (
  outbox_id      bigint      GENERATED ALWAYS AS IDENTITY,
  event_id       uuid        NOT NULL,   -- the consumer's dedup key (§16)
  aggregate_type text        NOT NULL,
  aggregate_id   text        NOT NULL,   -- display ID = Kafka partition key (§6)
  event_type     text        NOT NULL,
  event_version  integer     NOT NULL DEFAULT 1,
  topic          text        NOT NULL,
  envelope       jsonb       NOT NULL,   -- the complete §16 envelope, ready to publish
  status         text        NOT NULL DEFAULT 'unsent',
  attempt_count  integer     NOT NULL DEFAULT 0,
  last_error     text        NULL,
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at        timestamptz NULL,
  CONSTRAINT outbox_pk PRIMARY KEY (outbox_id),
  CONSTRAINT outbox_event_uq UNIQUE (event_id),
  CONSTRAINT outbox_status CHECK (status IN ('unsent','sent','parked')),
  CONSTRAINT outbox_sent_at CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  -- ENG-02 owns no topic (blueprint §09), so its outbox carries one thing:
  -- the audit record of its mutating actions (DM-00 2.2 §15, DM-17 §03).
  CONSTRAINT outbox_topic CHECK (topic = 'kalakar.platform.audit.v1'
        AND event_type = 'AuditRecorded' AND aggregate_type = 'audit_record'
        AND aggregate_id ~ '^audit_[0-7][0-9A-HJKMNP-TV-Z]{25}$')
);

-- Partial index: the sweep only ever looks at unsent rows, so sent rows do not
-- bloat it. Ordered by aggregate then id, which is the sweep's exact order.
CREATE INDEX outbox_sweep ON app.outbox (aggregate_id, outbox_id) WHERE status = 'unsent';


-- 8 · The consumer-side dedup table: DM-00 §15's 1.6 form, verbatim.
CREATE TABLE app.processed_event (
  consumer_group text        COLLATE "C" NOT NULL,
  event_id       uuid        NOT NULL,
  topic          text        COLLATE "C" NOT NULL,
  processed_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT processed_event_pk PRIMARY KEY (consumer_group, event_id),
  CONSTRAINT processed_event_uuidv7 CHECK (substr(event_id::text, 15, 1) = '7'),
  -- Local: a group is this engine's own (DM-15, DM-16).
  CONSTRAINT processed_event_own_group
    CHECK (consumer_group ~ '^eng_corporate\.[a-z_]+$')
) PARTITION BY RANGE (event_id);
-- one partition per IST month: FROM uuidv7_floor(first midnight) TO uuidv7_floor(next)


-- 9 · The monthly factory. Every partitioned family gets its month, its
-- grants, its guards set ENABLE ALWAYS and its names repaired in one call.
CREATE FUNCTION app.add_month(m date) RETURNS void LANGUAGE plpgsql AS $$
DECLARE lo uuid := app.uuidv7_floor(m::timestamp AT TIME ZONE 'Asia/Kolkata');
        hi uuid := app.uuidv7_floor((m + interval '1 month')::timestamp
                                    AT TIME ZONE 'Asia/Kolkata');
        s  text := to_char(m, 'YYYY_MM');
        t  text;
BEGIN
  IF m <> date_trunc('month', m)::date THEN
    RAISE EXCEPTION 'KLK.PARTITION_NOT_A_MONTH: %', m;
  END IF;
  EXECUTE format('CREATE TABLE app.%I PARTITION OF app.processed_event '
                 'FOR VALUES FROM (%L) TO (%L)', 'processed_event_' || s, lo, hi);
  EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_eng_corporate_app',
                 'processed_event_' || s);
  PERFORM app.name_partition_indexes('processed_event');
END $$;
REVOKE EXECUTE ON FUNCTION app.add_month(date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION app.name_partition_indexes(text) FROM PUBLIC;

-- Revision 1.1: seventeen months, to December 2027 (v1.0 stopped at January
-- 2027). Operations is paged when the newest bound is within sixty days.
SELECT app.add_month(m::date) FROM generate_series(date '2026-08-01',
  date '2027-12-01', interval '1 month') m;


-- 10 · Grants. The app reads reference data, writes what it decides,
-- and changes only the columns a decision moves (DM-00 §11).
GRANT SELECT, INSERT ON app.rule_version TO kalakar_eng_corporate_app;
GRANT UPDATE (status, effective_to, approved_by) ON app.rule_version
  TO kalakar_eng_corporate_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.outbox TO kalakar_eng_corporate_app;
GRANT SELECT, INSERT ON app.processed_event TO kalakar_eng_corporate_app;
GRANT SELECT ON app.saga_kind, app.saga_step_definition,
  app.compensation_action, app.saga_transition TO kalakar_eng_corporate_app;
GRANT SELECT, INSERT ON app.saga_instance TO kalakar_eng_corporate_app;
GRANT UPDATE (current_step, current_step_kind, status, status_reason_code,
  deadline_at, ended_at) ON app.saga_instance TO kalakar_eng_corporate_app;
GRANT SELECT, INSERT ON app.saga_step TO kalakar_eng_corporate_app;
GRANT UPDATE (outcome, reason_code, response, ended_at) ON app.saga_step
  TO kalakar_eng_corporate_app;
GRANT SELECT, INSERT ON app.compensation_log TO kalakar_eng_corporate_app;
GRANT SELECT ON app.exception_queue TO kalakar_eng_corporate_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.compensation_log
  FROM PUBLIC, kalakar_eng_corporate_app, kalakar_eng_corporate_migrator;

RESET ROLE;


-- ===========================================================================
-- ENG-03 · kalakar_eng_pricing · pg-platform
-- Rule configuration only; no saga instances.
-- ===========================================================================
-- 1 · Roles and database (DM-00 §10). Run as a superuser, once.
CREATE ROLE kalakar_eng_pricing_owner    NOLOGIN NOINHERIT;
CREATE ROLE kalakar_eng_pricing_migrator LOGIN NOINHERIT
  IN ROLE kalakar_eng_pricing_owner;
CREATE ROLE kalakar_eng_pricing_app      LOGIN NOINHERIT;
CREATE DATABASE kalakar_eng_pricing
  ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0;
\connect kalakar_eng_pricing
CREATE EXTENSION IF NOT EXISTS btree_gist;   -- rule_version's exclusion (§19)

CREATE SCHEMA app AUTHORIZATION kalakar_eng_pricing_owner;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO kalakar_eng_pricing_app, kalakar_eng_pricing_migrator;
ALTER DEFAULT PRIVILEGES FOR ROLE kalakar_eng_pricing_owner IN SCHEMA app
  REVOKE ALL ON TABLES FROM PUBLIC;

-- Every migration begins here and ends with RESET ROLE.
SET ROLE kalakar_eng_pricing_owner;


-- 2 · Shared functions. Each is total: it answers for every input (DM-17 §11).
CREATE FUNCTION app.deny_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'KLK.APPEND_ONLY: % on %', TG_OP, TG_TABLE_NAME;
END $$;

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

-- The display ID's body: Crockford base32 of all 128 bits, two zero bits in
-- front, so the first character is always 0-7 (DM-00 §06).
CREATE FUNCTION app.crockford(u uuid) RETURNS text
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE b bit(130) := B'00' || ('x' || replace(u::text, '-', ''))::bit(128);
        a text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
        r text := '';
BEGIN
  FOR i IN 0..25 LOOP
    r := r || substr(a, substring(b FROM i * 5 + 1 FOR 5)::bit(5)::int + 1, 1);
  END LOOP;
  RETURN r;
END $$;

-- DM-00 §11's naming correction, as a function the factory calls. Only the
-- named parent's own indexes are matched, so a sibling table whose name
-- starts the same way is never renamed by mistake.
CREATE FUNCTION app.name_partition_indexes(parent text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE p record;
BEGIN
  FOR p IN
    SELECT ci.relname AS child_index, cp.relname AS parent_index,
           ct.relname AS child_table
      FROM pg_inherits ix
      JOIN pg_class ci ON ci.oid = ix.inhrelid
      JOIN pg_class cp ON cp.oid = ix.inhparent
      JOIN pg_index i  ON i.indexrelid = ci.oid
      JOIN pg_class ct ON ct.oid = i.indrelid
     WHERE cp.oid IN (SELECT indexrelid FROM pg_index
                       WHERE indrelid = ('app.' || parent)::regclass)
       AND ci.relname ~ '(_idx|_pkey|_key)$'
  LOOP
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', p.child_index,
      p.child_table || '_'
      || regexp_replace(p.parent_index, '^' || parent || '_', ''));
  END LOOP;
END $$;


-- Every shape function is wrapped in COALESCE(…, false): array_agg over an
-- object with no keys is NULL, not an empty array, so without it a body of
-- {} made the whole conjunction NULL — and a CHECK that is NULL passes.
-- A figure no source gives is null, never zero (DM-17 §14).
CREATE FUNCTION app.positive_or_null(v jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT v IS NULL OR jsonb_typeof(v) = 'null'
      OR (jsonb_typeof(v) = 'number' AND v::numeric > 0
          AND v::numeric = trunc(v::numeric))
$$;

-- Every body names the sources its figures came from.
CREATE FUNCTION app.sources_ok(v jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_typeof(v) = 'array' AND jsonb_array_length(v) >= 1
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v) s
                      WHERE jsonb_typeof(s) <> 'string'
                         OR (s #>> '{}') !~ '^(blueprint|dm-00|d)-[0-9]{2}$')
$$;


-- pricing.bands: blueprint §16's six bands and the floor. A band's multiplier
-- never prices below the figure it multiplies (10,000 bp is 1x).
CREATE FUNCTION app.band_ok(x jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(jsonb_typeof(x) = 'object'
     AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(x) k)
         = ARRAY['basis','class','multiplier_max_bp','multiplier_min_bp']
     AND x ->> 'basis' IN ('artisan_payout','unit_cost','blended_component_cost')
     AND jsonb_typeof(x -> 'class') = 'string'
     AND (x ->> 'class') ~ '^[a-z][a-z_]*$'
     AND jsonb_typeof(x -> 'multiplier_min_bp') = 'number'
     AND jsonb_typeof(x -> 'multiplier_max_bp') = 'number'
     AND (x ->> 'multiplier_min_bp')::numeric >= 10000
     AND (x ->> 'multiplier_min_bp')::numeric
         <= (x ->> 'multiplier_max_bp')::numeric, false)
$$;

CREATE FUNCTION app.pricing_bands_ok(b jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(jsonb_typeof(b) = 'object'
     AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(b) k)
         = ARRAY['bands','channel_adjustments','craft_band','currency_code',
                 'floor_minor','margin_floor_bp','rounding','sources']
     AND jsonb_typeof(b -> 'bands') = 'array'
     AND jsonb_array_length(b -> 'bands') >= 1
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(b -> 'bands') x
                      WHERE NOT app.band_ok(x))
     AND (SELECT count(DISTINCT x ->> 'class')
            FROM jsonb_array_elements(b -> 'bands') x)
         = jsonb_array_length(b -> 'bands')
     AND b ->> 'currency_code' = 'INR'
     AND jsonb_typeof(b -> 'floor_minor') = 'number'
     AND (b ->> 'floor_minor')::numeric > 0
     AND (b ->> 'floor_minor')::numeric % 100 = 0
     -- every craft is assigned to a band that exists
     AND jsonb_typeof(b -> 'craft_band') = 'object'
     AND NOT EXISTS (SELECT 1 FROM jsonb_each(b -> 'craft_band') c
                      WHERE c.key !~ '^craft_[0-7][0-9A-HJKMNP-TV-Z]{25}$'
                         OR NOT EXISTS (SELECT 1
                              FROM jsonb_array_elements(b -> 'bands') x
                             WHERE x -> 'class' = c.value))
     AND (jsonb_typeof(b -> 'rounding') = 'null'
          OR jsonb_typeof(b -> 'rounding') = 'object')
     AND (jsonb_typeof(b -> 'channel_adjustments') = 'null'
          OR jsonb_typeof(b -> 'channel_adjustments') = 'object')
     AND (jsonb_typeof(b -> 'margin_floor_bp') = 'null'
          OR (jsonb_typeof(b -> 'margin_floor_bp') = 'number'
              AND (b ->> 'margin_floor_bp')::numeric BETWEEN 1 AND 9999))
     AND app.sources_ok(b -> 'sources'), false)
$$;


-- 3 · rule_version: DM-00 §19's primitive, verbatim, then this engine's rules.
CREATE TABLE app.rule_version (
  rule_version_id uuid        NOT NULL,
  rule_set        text        NOT NULL,   -- 'pricing.bands', this engine's only set
  version_no      integer     NOT NULL,
  effective_from  timestamptz NOT NULL,
  effective_to    timestamptz NULL,       -- null = currently open-ended
  body            jsonb       NOT NULL,   -- the rule content, shape per rule_set
  status          text        NOT NULL DEFAULT 'draft',
  created_by      text        NOT NULL,
  approved_by     text        NULL,       -- required before activation
  created_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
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
  -- Local rules (DM-00 §19: the instantiating service owns one namespace).
  CONSTRAINT rule_version_namespace CHECK (rule_set = 'pricing.bands'),
  CONSTRAINT rule_version_no_positive CHECK (version_no >= 1),
  CONSTRAINT rule_version_id_is_v7 CHECK (substr(rule_version_id::text, 15, 1) = '7'),
  -- A version is written by a person, by this engine's drafter, or by the
  -- seed; it is approved by a different person, or, for the seed only, by
  -- the source the figures were taken from (DM-17's audit.retention form).
  CONSTRAINT rule_version_author_format CHECK (created_by ~
    '^(user_[0-7][0-9A-HJKMNP-TV-Z]{25}|seed:DM-18|system:eng_pricing\.[a-z_]+)$'),
  CONSTRAINT rule_version_approver_format CHECK (approved_by IS NULL
    OR approved_by ~ '^(user_[0-7][0-9A-HJKMNP-TV-Z]{25}|source:[a-z0-9-]+)$'),
  CONSTRAINT rule_version_two_people
    CHECK (approved_by IS NULL OR approved_by <> created_by),
  CONSTRAINT rule_version_source_approves_seed_only CHECK (approved_by IS NULL
    OR approved_by !~ '^source:' OR created_by = 'seed:DM-18'),
  CONSTRAINT rule_version_body_shape CHECK (app.pricing_bands_ok(body)),
  -- The target of every pin: a consumer names the version, its set and its
  -- number in one key, so 'pricing.bands@3' can never point at version 4.
  CONSTRAINT rule_version_pin_uq UNIQUE (rule_version_id, rule_set, version_no)
);

-- Versions are permanent. A draft may be activated, an active version closed
-- or superseded, and nothing else; figures never change after the insert.
CREATE FUNCTION app.rule_version_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.rule_version_id <> OLD.rule_version_id OR NEW.rule_set <> OLD.rule_set
     OR NEW.version_no <> OLD.version_no OR NEW.body <> OLD.body
     OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'KLK.RULE_VERSION_IMMUTABLE: % v%', OLD.rule_set,
      OLD.version_no;
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'draft'  AND NEW.status = 'active')
    OR (OLD.status = 'active' AND NEW.status = 'superseded')) THEN
    RAISE EXCEPTION 'KLK.RULE_VERSION_TRANSITION: % -> %', OLD.status, NEW.status;
  END IF;
  -- Once in force, a version's start and approver are history; its end may
  -- be set once, when it is superseded or closed.
  IF OLD.status <> 'draft' AND (NEW.effective_from <> OLD.effective_from
     OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
     OR (OLD.effective_to IS NOT NULL
         AND NEW.effective_to IS DISTINCT FROM OLD.effective_to)) THEN
    RAISE EXCEPTION 'KLK.RULE_VERSION_HISTORY: % v%', OLD.rule_set,
      OLD.version_no;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rule_version_guard BEFORE UPDATE ON app.rule_version
  FOR EACH ROW EXECUTE FUNCTION app.rule_version_guard();
CREATE TRIGGER rule_version_ao BEFORE DELETE OR TRUNCATE ON app.rule_version
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.rule_version ENABLE ALWAYS TRIGGER rule_version_guard;
ALTER TABLE app.rule_version ENABLE ALWAYS TRIGGER rule_version_ao;


-- Version 1, seeded from its sources (DM-00 §20): created by the seed and
-- approved by the source, because nobody at Kalakar chose these figures.
INSERT INTO app.rule_version (rule_version_id, rule_set, version_no,
    effective_from, body, status, created_by, approved_by)
VALUES ('019fb970-b840-7000-8000-000000000001', 'pricing.bands', 1,
    '2026-08-01 00:00:00+05:30', '{
    "bands": [
      {"class": "embroidery_painting", "basis": "artisan_payout",
       "multiplier_min_bp": 20000, "multiplier_max_bp": 25000},
      {"class": "jewellery", "basis": "artisan_payout",
       "multiplier_min_bp": 20000, "multiplier_max_bp": 24000},
      {"class": "heritage_textiles", "basis": "artisan_payout",
       "multiplier_min_bp": 17000, "multiplier_max_bp": 20000},
      {"class": "metal_wood_pottery", "basis": "artisan_payout",
       "multiplier_min_bp": 16000, "multiplier_max_bp": 18000},
      {"class": "gourmet", "basis": "unit_cost",
       "multiplier_min_bp": 18000, "multiplier_max_bp": 22000},
      {"class": "gift_hampers", "basis": "blended_component_cost",
       "multiplier_min_bp": 22000, "multiplier_max_bp": 28000}],
    "floor_minor": 80000, "currency_code": "INR", "craft_band": {},
    "rounding": null, "channel_adjustments": null, "margin_floor_bp": null,
    "sources": ["blueprint-16", "dm-00-20"]}'::jsonb,
    'active', 'seed:DM-18', 'source:blueprint-16')
ON CONFLICT DO NOTHING;


-- 7 · The outbox: DM-00 §15's primitive, verbatim, and its 2.2 topic rule.
CREATE TABLE app.outbox (
  outbox_id      bigint      GENERATED ALWAYS AS IDENTITY,
  event_id       uuid        NOT NULL,   -- the consumer's dedup key (§16)
  aggregate_type text        NOT NULL,
  aggregate_id   text        NOT NULL,   -- display ID = Kafka partition key (§6)
  event_type     text        NOT NULL,
  event_version  integer     NOT NULL DEFAULT 1,
  topic          text        NOT NULL,
  envelope       jsonb       NOT NULL,   -- the complete §16 envelope, ready to publish
  status         text        NOT NULL DEFAULT 'unsent',
  attempt_count  integer     NOT NULL DEFAULT 0,
  last_error     text        NULL,
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at        timestamptz NULL,
  CONSTRAINT outbox_pk PRIMARY KEY (outbox_id),
  CONSTRAINT outbox_event_uq UNIQUE (event_id),
  CONSTRAINT outbox_status CHECK (status IN ('unsent','sent','parked')),
  CONSTRAINT outbox_sent_at CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  -- ENG-03 owns no topic (blueprint §09), so its outbox carries one thing:
  -- the audit record of its mutating actions (DM-00 2.2 §15, DM-17 §03).
  CONSTRAINT outbox_topic CHECK (topic = 'kalakar.platform.audit.v1'
        AND event_type = 'AuditRecorded' AND aggregate_type = 'audit_record'
        AND aggregate_id ~ '^audit_[0-7][0-9A-HJKMNP-TV-Z]{25}$')
);

-- Partial index: the sweep only ever looks at unsent rows, so sent rows do not
-- bloat it. Ordered by aggregate then id, which is the sweep's exact order.
CREATE INDEX outbox_sweep ON app.outbox (aggregate_id, outbox_id) WHERE status = 'unsent';


-- 8 · The consumer-side dedup table: DM-00 §15's 1.6 form, verbatim.
CREATE TABLE app.processed_event (
  consumer_group text        COLLATE "C" NOT NULL,
  event_id       uuid        NOT NULL,
  topic          text        COLLATE "C" NOT NULL,
  processed_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT processed_event_pk PRIMARY KEY (consumer_group, event_id),
  CONSTRAINT processed_event_uuidv7 CHECK (substr(event_id::text, 15, 1) = '7'),
  -- Local: a group is this engine's own (DM-15, DM-16).
  CONSTRAINT processed_event_own_group
    CHECK (consumer_group ~ '^eng_pricing\.[a-z_]+$')
) PARTITION BY RANGE (event_id);
-- one partition per IST month: FROM uuidv7_floor(first midnight) TO uuidv7_floor(next)


-- 9 · The monthly factory. Every partitioned family gets its month, its
-- grants, its guards set ENABLE ALWAYS and its names repaired in one call.
CREATE FUNCTION app.add_month(m date) RETURNS void LANGUAGE plpgsql AS $$
DECLARE lo uuid := app.uuidv7_floor(m::timestamp AT TIME ZONE 'Asia/Kolkata');
        hi uuid := app.uuidv7_floor((m + interval '1 month')::timestamp
                                    AT TIME ZONE 'Asia/Kolkata');
        s  text := to_char(m, 'YYYY_MM');
        t  text;
BEGIN
  IF m <> date_trunc('month', m)::date THEN
    RAISE EXCEPTION 'KLK.PARTITION_NOT_A_MONTH: %', m;
  END IF;
  EXECUTE format('CREATE TABLE app.%I PARTITION OF app.processed_event '
                 'FOR VALUES FROM (%L) TO (%L)', 'processed_event_' || s, lo, hi);
  EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_eng_pricing_app',
                 'processed_event_' || s);
  PERFORM app.name_partition_indexes('processed_event');
END $$;
REVOKE EXECUTE ON FUNCTION app.add_month(date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION app.name_partition_indexes(text) FROM PUBLIC;

-- Revision 1.1: seventeen months, to December 2027 (v1.0 stopped at January
-- 2027). Operations is paged when the newest bound is within sixty days.
SELECT app.add_month(m::date) FROM generate_series(date '2026-08-01',
  date '2027-12-01', interval '1 month') m;


-- 10 · Grants. The app reads reference data, writes what it decides,
-- and changes only the columns a decision moves (DM-00 §11).
GRANT SELECT, INSERT ON app.rule_version TO kalakar_eng_pricing_app;
GRANT UPDATE (status, effective_to, approved_by) ON app.rule_version
  TO kalakar_eng_pricing_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.outbox TO kalakar_eng_pricing_app;
GRANT SELECT, INSERT ON app.processed_event TO kalakar_eng_pricing_app;

RESET ROLE;


-- ===========================================================================
-- ENG-04 · kalakar_eng_promise · pg-platform
-- Rule configuration and computed-promise audit.
-- ===========================================================================
-- 1 · Roles and database (DM-00 §10). Run as a superuser, once.
CREATE ROLE kalakar_eng_promise_owner    NOLOGIN NOINHERIT;
CREATE ROLE kalakar_eng_promise_migrator LOGIN NOINHERIT
  IN ROLE kalakar_eng_promise_owner;
CREATE ROLE kalakar_eng_promise_app      LOGIN NOINHERIT;
CREATE DATABASE kalakar_eng_promise
  ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0;
\connect kalakar_eng_promise
CREATE EXTENSION IF NOT EXISTS btree_gist;   -- rule_version's exclusion (§19)

CREATE SCHEMA app AUTHORIZATION kalakar_eng_promise_owner;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO kalakar_eng_promise_app, kalakar_eng_promise_migrator;
ALTER DEFAULT PRIVILEGES FOR ROLE kalakar_eng_promise_owner IN SCHEMA app
  REVOKE ALL ON TABLES FROM PUBLIC;

-- Every migration begins here and ends with RESET ROLE.
SET ROLE kalakar_eng_promise_owner;


-- 2 · Shared functions. Each is total: it answers for every input (DM-17 §11).
CREATE FUNCTION app.deny_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'KLK.APPEND_ONLY: % on %', TG_OP, TG_TABLE_NAME;
END $$;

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

-- The display ID's body: Crockford base32 of all 128 bits, two zero bits in
-- front, so the first character is always 0-7 (DM-00 §06).
CREATE FUNCTION app.crockford(u uuid) RETURNS text
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE b bit(130) := B'00' || ('x' || replace(u::text, '-', ''))::bit(128);
        a text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
        r text := '';
BEGIN
  FOR i IN 0..25 LOOP
    r := r || substr(a, substring(b FROM i * 5 + 1 FOR 5)::bit(5)::int + 1, 1);
  END LOOP;
  RETURN r;
END $$;

-- DM-00 §11's naming correction, as a function the factory calls. Only the
-- named parent's own indexes are matched, so a sibling table whose name
-- starts the same way is never renamed by mistake.
CREATE FUNCTION app.name_partition_indexes(parent text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE p record;
BEGIN
  FOR p IN
    SELECT ci.relname AS child_index, cp.relname AS parent_index,
           ct.relname AS child_table
      FROM pg_inherits ix
      JOIN pg_class ci ON ci.oid = ix.inhrelid
      JOIN pg_class cp ON cp.oid = ix.inhparent
      JOIN pg_index i  ON i.indexrelid = ci.oid
      JOIN pg_class ct ON ct.oid = i.indrelid
     WHERE cp.oid IN (SELECT indexrelid FROM pg_index
                       WHERE indrelid = ('app.' || parent)::regclass)
       AND ci.relname ~ '(_idx|_pkey|_key)$'
  LOOP
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', p.child_index,
      p.child_table || '_'
      || regexp_replace(p.parent_index, '^' || parent || '_', ''));
  END LOOP;
END $$;


-- Every shape function is wrapped in COALESCE(…, false): array_agg over an
-- object with no keys is NULL, not an empty array, so without it a body of
-- {} made the whole conjunction NULL — and a CHECK that is NULL passes.
-- A figure no source gives is null, never zero (DM-17 §14).
CREATE FUNCTION app.positive_or_null(v jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT v IS NULL OR jsonb_typeof(v) = 'null'
      OR (jsonb_typeof(v) = 'number' AND v::numeric > 0
          AND v::numeric = trunc(v::numeric))
$$;

-- Every body names the sources its figures came from.
CREATE FUNCTION app.sources_ok(v jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_typeof(v) = 'array' AND jsonb_array_length(v) >= 1
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v) s
                      WHERE jsonb_typeof(s) <> 'string'
                         OR (s #>> '{}') !~ '^(blueprint|dm-00|d)-[0-9]{2}$')
$$;


-- promise.policy: D-26's three paths in hours, and the thresholds §11 names.
CREATE FUNCTION app.path_ok(x jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(jsonb_typeof(x) = 'array' AND jsonb_array_length(x) = 2
     AND jsonb_typeof(x -> 0) = 'number' AND jsonb_typeof(x -> 1) = 'number'
     AND (x ->> 0)::numeric > 0
     AND (x ->> 0)::numeric <= (x ->> 1)::numeric, false)
$$;

CREATE FUNCTION app.promise_policy_ok(b jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(jsonb_typeof(b) = 'object'
     AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(b) k)
         = ARRAY['confidence_weights','confirmation_sla_days',
                 'hub_queue_threshold','low_confidence_bp','path_hours',
                 'sources']
     AND jsonb_typeof(b -> 'path_hours') = 'object'
     AND (SELECT array_agg(k ORDER BY k)
            FROM jsonb_object_keys(b -> 'path_hours') k)
         = ARRAY['hub_held','made_to_order','village_held']
     AND app.path_ok(b #> '{path_hours,hub_held}')
     AND app.path_ok(b #> '{path_hours,village_held}')
     AND app.path_ok(b #> '{path_hours,made_to_order}')
     AND app.positive_or_null(b -> 'hub_queue_threshold')
     AND app.positive_or_null(b -> 'confirmation_sla_days')
     AND (jsonb_typeof(b -> 'low_confidence_bp') = 'null'
          OR (jsonb_typeof(b -> 'low_confidence_bp') = 'number'
              AND (b ->> 'low_confidence_bp')::numeric BETWEEN 0 AND 10000))
     AND jsonb_typeof(b -> 'confidence_weights') IN ('null', 'object')
     AND app.sources_ok(b -> 'sources'), false)
$$;


-- 3 · rule_version: DM-00 §19's primitive, verbatim, then this engine's rules.
CREATE TABLE app.rule_version (
  rule_version_id uuid        NOT NULL,
  rule_set        text        NOT NULL,   -- 'promise.policy', this engine's only set
  version_no      integer     NOT NULL,
  effective_from  timestamptz NOT NULL,
  effective_to    timestamptz NULL,       -- null = currently open-ended
  body            jsonb       NOT NULL,   -- the rule content, shape per rule_set
  status          text        NOT NULL DEFAULT 'draft',
  created_by      text        NOT NULL,
  approved_by     text        NULL,       -- required before activation
  created_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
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
  -- Local rules (DM-00 §19: the instantiating service owns one namespace).
  CONSTRAINT rule_version_namespace CHECK (rule_set = 'promise.policy'),
  CONSTRAINT rule_version_no_positive CHECK (version_no >= 1),
  CONSTRAINT rule_version_id_is_v7 CHECK (substr(rule_version_id::text, 15, 1) = '7'),
  -- A version is written by a person, by this engine's drafter, or by the
  -- seed; it is approved by a different person, or, for the seed only, by
  -- the source the figures were taken from (DM-17's audit.retention form).
  CONSTRAINT rule_version_author_format CHECK (created_by ~
    '^(user_[0-7][0-9A-HJKMNP-TV-Z]{25}|seed:DM-18|system:eng_promise\.[a-z_]+)$'),
  CONSTRAINT rule_version_approver_format CHECK (approved_by IS NULL
    OR approved_by ~ '^(user_[0-7][0-9A-HJKMNP-TV-Z]{25}|source:[a-z0-9-]+)$'),
  CONSTRAINT rule_version_two_people
    CHECK (approved_by IS NULL OR approved_by <> created_by),
  CONSTRAINT rule_version_source_approves_seed_only CHECK (approved_by IS NULL
    OR approved_by !~ '^source:' OR created_by = 'seed:DM-18'),
  CONSTRAINT rule_version_body_shape CHECK (app.promise_policy_ok(body)),
  -- The target of every pin: a consumer names the version, its set and its
  -- number in one key, so 'promise.policy@3' can never point at version 4.
  CONSTRAINT rule_version_pin_uq UNIQUE (rule_version_id, rule_set, version_no)
);

-- Versions are permanent. A draft may be activated, an active version closed
-- or superseded, and nothing else; figures never change after the insert.
CREATE FUNCTION app.rule_version_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.rule_version_id <> OLD.rule_version_id OR NEW.rule_set <> OLD.rule_set
     OR NEW.version_no <> OLD.version_no OR NEW.body <> OLD.body
     OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'KLK.RULE_VERSION_IMMUTABLE: % v%', OLD.rule_set,
      OLD.version_no;
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'draft'  AND NEW.status = 'active')
    OR (OLD.status = 'active' AND NEW.status = 'superseded')) THEN
    RAISE EXCEPTION 'KLK.RULE_VERSION_TRANSITION: % -> %', OLD.status, NEW.status;
  END IF;
  -- Once in force, a version's start and approver are history; its end may
  -- be set once, when it is superseded or closed.
  IF OLD.status <> 'draft' AND (NEW.effective_from <> OLD.effective_from
     OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
     OR (OLD.effective_to IS NOT NULL
         AND NEW.effective_to IS DISTINCT FROM OLD.effective_to)) THEN
    RAISE EXCEPTION 'KLK.RULE_VERSION_HISTORY: % v%', OLD.rule_set,
      OLD.version_no;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rule_version_guard BEFORE UPDATE ON app.rule_version
  FOR EACH ROW EXECUTE FUNCTION app.rule_version_guard();
CREATE TRIGGER rule_version_ao BEFORE DELETE OR TRUNCATE ON app.rule_version
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.rule_version ENABLE ALWAYS TRIGGER rule_version_guard;
ALTER TABLE app.rule_version ENABLE ALWAYS TRIGGER rule_version_ao;


-- Version 1, seeded from its sources (DM-00 §20): created by the seed and
-- approved by the source, because nobody at Kalakar chose these figures.
INSERT INTO app.rule_version (rule_version_id, rule_set, version_no,
    effective_from, body, status, created_by, approved_by)
VALUES ('019fb970-b840-7000-8000-000000000001', 'promise.policy', 1,
    '2026-08-01 00:00:00+05:30', '{
    "path_hours": {"hub_held": [24, 48], "village_held": [168, 168],
                   "made_to_order": [240, 504]},
    "hub_queue_threshold": null, "confirmation_sla_days": null,
    "low_confidence_bp": null, "confidence_weights": null,
    "sources": ["d-26", "d-27"]}'::jsonb,
    'active', 'seed:DM-18', 'source:d-26')
ON CONFLICT DO NOTHING;


-- 5 · ENG-04: the computed-promise audit. Append-only facts, partitioned by
-- the ID the engine mints at the computation (DM-17 §04's pattern).
CREATE TABLE app.promise_computation (
  promise_computation_id uuid        NOT NULL,   -- minted at the computation
  computed_at            timestamptz NOT NULL,   -- the ID's own millisecond
  recorded_at            timestamptz NOT NULL DEFAULT clock_timestamp(),
  request_context        text        COLLATE "C" NOT NULL,   -- checkout · revision
  order_ref              text        COLLATE "C" NULL,       -- a revision's order
  destination_pincode    text        COLLATE "C" NOT NULL,   -- not personal (§05)
  serviceability_sync_id uuid        NOT NULL,   -- cross-service → SVC-11, no FK
  outcome                text        COLLATE "C" NOT NULL,   -- or unserviceable
  dispatch_by_date       date        NULL,       -- IST calendar days
  delivery_earliest_date date        NULL,
  delivery_latest_date   date        NULL,
  slowest_piece_id       uuid        NULL,       -- cross-service → SVC-03, no FK
  promise_confidence_bp  integer     NULL,       -- DM-00 §05; null = not assessed
  rule_version_id        uuid        NOT NULL,
  rule_set               text        COLLATE "C" NOT NULL DEFAULT 'promise.policy',
  rule_version_no        integer     NOT NULL,
  engine_rule_ref        text        COLLATE "C" NOT NULL  -- what DM-12 stores
    GENERATED ALWAYS AS (rule_set || '@' || rule_version_no) STORED,
  correlation_id         text        COLLATE "C" NOT NULL,
  is_synthetic           boolean     NOT NULL DEFAULT false,
  CONSTRAINT promise_computation_pk PRIMARY KEY (promise_computation_id),
  CONSTRAINT promise_computation_rule_version_fk
    FOREIGN KEY (rule_version_id, rule_set, rule_version_no)
    REFERENCES app.rule_version (rule_version_id, rule_set, version_no),
  CONSTRAINT promise_computation_id_is_v7
    CHECK (substr(promise_computation_id::text, 15, 1) = '7'),
  CONSTRAINT promise_computation_id_is_instant
    CHECK (app.uuidv7_ms(promise_computation_id)
           = floor(extract(epoch FROM computed_at) * 1000)::bigint),
  CONSTRAINT promise_computation_context
    CHECK (request_context IN ('checkout', 'revision')),
  CONSTRAINT promise_computation_revision_names_order
    CHECK (request_context <> 'revision' OR order_ref IS NOT NULL),
  CONSTRAINT promise_computation_checkout_has_no_order
    CHECK (request_context <> 'checkout' OR order_ref IS NULL),
  CONSTRAINT promise_computation_order_ref_format
    CHECK (order_ref IS NULL OR order_ref ~ '^order_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  CONSTRAINT promise_computation_pincode_format
    CHECK (destination_pincode ~ '^[1-9][0-9]{5}$'),
  CONSTRAINT promise_computation_outcome
    CHECK (outcome IN ('promised', 'unserviceable')),
  -- A promise has every part; a refusal has none (two one-way rules).
  CONSTRAINT promise_computation_promised_complete CHECK (outcome <> 'promised'
    OR (dispatch_by_date IS NOT NULL AND delivery_earliest_date IS NOT NULL
        AND delivery_latest_date IS NOT NULL AND slowest_piece_id IS NOT NULL)),
  CONSTRAINT promise_computation_unserviceable_promises_nothing
    CHECK (outcome <> 'unserviceable'
    OR (dispatch_by_date IS NULL AND delivery_earliest_date IS NULL
        AND delivery_latest_date IS NULL AND slowest_piece_id IS NULL
        AND promise_confidence_bp IS NULL)),
  CONSTRAINT promise_computation_dates_ordered
    CHECK (dispatch_by_date <= delivery_earliest_date
    AND delivery_earliest_date <= delivery_latest_date),
  CONSTRAINT promise_computation_not_in_past CHECK (dispatch_by_date
    >= (computed_at AT TIME ZONE 'Asia/Kolkata')::date),
  CONSTRAINT promise_computation_confidence_range CHECK
    (promise_confidence_bp IS NULL OR promise_confidence_bp BETWEEN 0 AND 10000),
  CONSTRAINT promise_computation_correlation_format
    CHECK (correlation_id ~ '^req_[0-9A-HJKMNP-TV-Z]+$')
) PARTITION BY RANGE (promise_computation_id);

-- One row per allocated piece: what the engine read about it.
CREATE TABLE app.promise_computation_piece (
  promise_computation_id uuid NOT NULL,
  piece_id               uuid NOT NULL,          -- cross-service → SVC-03, no FK
  stock_posture          text COLLATE "C" NOT NULL,   -- D-26's three paths
  departure_slot_id      uuid NULL,              -- cross-service → SVC-11, no FK
  piece_dispatch_by_date date NOT NULL,
  CONSTRAINT promise_computation_piece_pk
    PRIMARY KEY (promise_computation_id, piece_id),
  CONSTRAINT promise_computation_piece_computation_fk
    FOREIGN KEY (promise_computation_id)
    REFERENCES app.promise_computation (promise_computation_id),
  CONSTRAINT promise_computation_piece_posture CHECK (stock_posture IN
    ('hub_held', 'village_held', 'made_to_order')),
  -- A village-held piece waits for a named departure (D-27); a hub-held one
  -- waits for none; a made-to-order one joins a batch when it is ready, so
  -- no departure can be named yet (DM-08 §15).
  CONSTRAINT promise_computation_piece_village_names_departure
    CHECK (stock_posture <> 'village_held' OR departure_slot_id IS NOT NULL),
  CONSTRAINT promise_computation_piece_others_name_none
    CHECK (stock_posture = 'village_held' OR departure_slot_id IS NULL)
) PARTITION BY RANGE (promise_computation_id);

-- D-26: multi-piece allocations quote the slowest constituent. Checked at
-- commit, when both halves exist: the promise names a piece of its own, that
-- piece's date is the promise's, and no piece is later.
CREATE FUNCTION app.assert_promise_quotes_slowest() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE c app.promise_computation; d date; worst date;
BEGIN
  SELECT * INTO c FROM app.promise_computation
   WHERE promise_computation_id = NEW.promise_computation_id;
  IF NOT FOUND THEN
    RETURN NULL;          -- no computation: the foreign key's question
  END IF;
  IF c.outcome <> 'promised' THEN
    IF EXISTS (SELECT 1 FROM app.promise_computation_piece
                WHERE promise_computation_id = c.promise_computation_id) THEN
      RAISE EXCEPTION 'KLK.PROMISE_REFUSAL_HAS_PIECES: %',
        c.promise_computation_id;
    END IF;
    RETURN NULL;
  END IF;
  SELECT piece_dispatch_by_date INTO d FROM app.promise_computation_piece
   WHERE promise_computation_id = c.promise_computation_id
     AND piece_id = c.slowest_piece_id;
  SELECT max(piece_dispatch_by_date) INTO worst
    FROM app.promise_computation_piece
   WHERE promise_computation_id = c.promise_computation_id;
  IF d IS NULL OR d <> c.dispatch_by_date OR worst > d THEN
    RAISE EXCEPTION 'KLK.PROMISE_NOT_SLOWEST: % quotes %, slowest is %',
      c.promise_computation_id, c.dispatch_by_date, worst;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER promise_computation_quotes_slowest
  AFTER INSERT ON app.promise_computation
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION app.assert_promise_quotes_slowest();
CREATE CONSTRAINT TRIGGER promise_computation_piece_quotes_slowest
  AFTER INSERT ON app.promise_computation_piece
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION app.assert_promise_quotes_slowest();

ALTER TABLE app.promise_computation
  ENABLE ALWAYS TRIGGER promise_computation_quotes_slowest;
ALTER TABLE app.promise_computation_piece
  ENABLE ALWAYS TRIGGER promise_computation_piece_quotes_slowest;

CREATE INDEX promise_computation_by_order
  ON app.promise_computation (order_ref, computed_at) WHERE order_ref IS NOT NULL;

CREATE TRIGGER promise_computation_ao
  BEFORE UPDATE OR DELETE OR TRUNCATE ON app.promise_computation
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
CREATE TRIGGER promise_computation_piece_ao
  BEFORE UPDATE OR DELETE OR TRUNCATE ON app.promise_computation_piece
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.promise_computation ENABLE ALWAYS TRIGGER promise_computation_ao;
ALTER TABLE app.promise_computation_piece
  ENABLE ALWAYS TRIGGER promise_computation_piece_ao;


-- DM-00 §11's third case: a foreign key referencing a partitioned table
-- produces one generated constraint per referenced partition, on the
-- referencing table and on each of its partitions. Every one is renamed.
CREATE FUNCTION app.name_partition_fks(child text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT t.relname AS tbl, con.conname, r.relname AS target
      FROM pg_constraint con
      JOIN pg_class t ON t.oid = con.conrelid
      JOIN pg_class r ON r.oid = con.confrelid
     WHERE con.contype = 'f'
       AND con.conname !~ '_fk(_p[0-9_]+)?$'
       AND (t.oid = ('app.' || child)::regclass
            OR t.oid IN (SELECT inhrelid FROM pg_inherits
                          WHERE inhparent = ('app.' || child)::regclass))
  LOOP
    EXECUTE format('ALTER TABLE app.%I RENAME CONSTRAINT %I TO %I', c.tbl,
      c.conname, c.tbl || '_fk_p' || substring(c.target FROM '[0-9]{4}_[0-9]{2}$'));
  END LOOP;
END $$;
REVOKE EXECUTE ON FUNCTION app.name_partition_fks(text) FROM PUBLIC;


-- 7 · The outbox: DM-00 §15's primitive, verbatim, and its 2.2 topic rule.
CREATE TABLE app.outbox (
  outbox_id      bigint      GENERATED ALWAYS AS IDENTITY,
  event_id       uuid        NOT NULL,   -- the consumer's dedup key (§16)
  aggregate_type text        NOT NULL,
  aggregate_id   text        NOT NULL,   -- display ID = Kafka partition key (§6)
  event_type     text        NOT NULL,
  event_version  integer     NOT NULL DEFAULT 1,
  topic          text        NOT NULL,
  envelope       jsonb       NOT NULL,   -- the complete §16 envelope, ready to publish
  status         text        NOT NULL DEFAULT 'unsent',
  attempt_count  integer     NOT NULL DEFAULT 0,
  last_error     text        NULL,
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at        timestamptz NULL,
  CONSTRAINT outbox_pk PRIMARY KEY (outbox_id),
  CONSTRAINT outbox_event_uq UNIQUE (event_id),
  CONSTRAINT outbox_status CHECK (status IN ('unsent','sent','parked')),
  CONSTRAINT outbox_sent_at CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  -- ENG-04 owns no topic (blueprint §09), so its outbox carries one thing:
  -- the audit record of its mutating actions (DM-00 2.2 §15, DM-17 §03).
  CONSTRAINT outbox_topic CHECK (topic = 'kalakar.platform.audit.v1'
        AND event_type = 'AuditRecorded' AND aggregate_type = 'audit_record'
        AND aggregate_id ~ '^audit_[0-7][0-9A-HJKMNP-TV-Z]{25}$')
);

-- Partial index: the sweep only ever looks at unsent rows, so sent rows do not
-- bloat it. Ordered by aggregate then id, which is the sweep's exact order.
CREATE INDEX outbox_sweep ON app.outbox (aggregate_id, outbox_id) WHERE status = 'unsent';


-- 9 · The monthly factory. Every partitioned family gets its month, its
-- grants, its guards set ENABLE ALWAYS and its names repaired in one call.
CREATE FUNCTION app.add_month(m date) RETURNS void LANGUAGE plpgsql AS $$
DECLARE lo uuid := app.uuidv7_floor(m::timestamp AT TIME ZONE 'Asia/Kolkata');
        hi uuid := app.uuidv7_floor((m + interval '1 month')::timestamp
                                    AT TIME ZONE 'Asia/Kolkata');
        s  text := to_char(m, 'YYYY_MM');
        t  text;
BEGIN
  IF m <> date_trunc('month', m)::date THEN
    RAISE EXCEPTION 'KLK.PARTITION_NOT_A_MONTH: %', m;
  END IF;
  FOREACH t IN ARRAY ARRAY['promise_computation', 'promise_computation_piece']
  LOOP
    EXECUTE format('CREATE TABLE app.%I PARTITION OF app.%I '
                   'FOR VALUES FROM (%L) TO (%L)', t || '_' || s, t, lo, hi);
    EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_eng_promise_app',
                   t || '_' || s);
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON app.%I FROM PUBLIC, '
                   'kalakar_eng_promise_app, kalakar_eng_promise_migrator',
                   t || '_' || s);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE OR TRUNCATE '
                   'ON app.%I FOR EACH STATEMENT '
                   'EXECUTE FUNCTION app.deny_mutation()',
                   t || '_' || s || '_ao', t || '_' || s);
    -- The partition's own guard, and its clone of the parent's commit check:
    -- both fire under session_replication_role = replica (gate 3).
    EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I',
                   t || '_' || s, t || '_' || s || '_ao');
    EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I',
                   t || '_' || s, t || '_quotes_slowest');
    PERFORM app.name_partition_indexes(t);
  END LOOP;
  PERFORM app.name_partition_fks('promise_computation_piece');
END $$;
REVOKE EXECUTE ON FUNCTION app.add_month(date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION app.name_partition_indexes(text) FROM PUBLIC;

-- Revision 1.1: seventeen months, to December 2027 (v1.0 stopped at January
-- 2027). Operations is paged when the newest bound is within sixty days.
SELECT app.add_month(m::date) FROM generate_series(date '2026-08-01',
  date '2027-12-01', interval '1 month') m;


-- 10 · Grants. The app reads reference data, writes what it decides,
-- and changes only the columns a decision moves (DM-00 §11).
GRANT SELECT, INSERT ON app.rule_version TO kalakar_eng_promise_app;
GRANT UPDATE (status, effective_to, approved_by) ON app.rule_version
  TO kalakar_eng_promise_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.outbox TO kalakar_eng_promise_app;
GRANT SELECT, INSERT ON app.promise_computation,
  app.promise_computation_piece TO kalakar_eng_promise_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.promise_computation,
  app.promise_computation_piece FROM PUBLIC, kalakar_eng_promise_app, kalakar_eng_promise_migrator;

RESET ROLE;


-- ===========================================================================
-- ENG-05 · kalakar_eng_payout · pg-money
-- On the money instance because it orchestrates money.
-- ===========================================================================
-- 1 · Roles and database (DM-00 §10). Run as a superuser, once.
CREATE ROLE kalakar_eng_payout_owner    NOLOGIN NOINHERIT;
CREATE ROLE kalakar_eng_payout_migrator LOGIN NOINHERIT
  IN ROLE kalakar_eng_payout_owner;
CREATE ROLE kalakar_eng_payout_app      LOGIN NOINHERIT;
CREATE DATABASE kalakar_eng_payout
  ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0;
\connect kalakar_eng_payout
CREATE EXTENSION IF NOT EXISTS btree_gist;   -- rule_version's exclusion (§19)

CREATE SCHEMA app AUTHORIZATION kalakar_eng_payout_owner;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO kalakar_eng_payout_app, kalakar_eng_payout_migrator;
ALTER DEFAULT PRIVILEGES FOR ROLE kalakar_eng_payout_owner IN SCHEMA app
  REVOKE ALL ON TABLES FROM PUBLIC;

-- Every migration begins here and ends with RESET ROLE.
SET ROLE kalakar_eng_payout_owner;


-- 2 · Shared functions. Each is total: it answers for every input (DM-17 §11).
CREATE FUNCTION app.deny_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'KLK.APPEND_ONLY: % on %', TG_OP, TG_TABLE_NAME;
END $$;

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

-- The display ID's body: Crockford base32 of all 128 bits, two zero bits in
-- front, so the first character is always 0-7 (DM-00 §06).
CREATE FUNCTION app.crockford(u uuid) RETURNS text
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE b bit(130) := B'00' || ('x' || replace(u::text, '-', ''))::bit(128);
        a text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
        r text := '';
BEGIN
  FOR i IN 0..25 LOOP
    r := r || substr(a, substring(b FROM i * 5 + 1 FOR 5)::bit(5)::int + 1, 1);
  END LOOP;
  RETURN r;
END $$;

-- DM-00 §11's naming correction, as a function the factory calls. Only the
-- named parent's own indexes are matched, so a sibling table whose name
-- starts the same way is never renamed by mistake.
CREATE FUNCTION app.name_partition_indexes(parent text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE p record;
BEGIN
  FOR p IN
    SELECT ci.relname AS child_index, cp.relname AS parent_index,
           ct.relname AS child_table
      FROM pg_inherits ix
      JOIN pg_class ci ON ci.oid = ix.inhrelid
      JOIN pg_class cp ON cp.oid = ix.inhparent
      JOIN pg_index i  ON i.indexrelid = ci.oid
      JOIN pg_class ct ON ct.oid = i.indrelid
     WHERE cp.oid IN (SELECT indexrelid FROM pg_index
                       WHERE indrelid = ('app.' || parent)::regclass)
       AND ci.relname ~ '(_idx|_pkey|_key)$'
  LOOP
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', p.child_index,
      p.child_table || '_'
      || regexp_replace(p.parent_index, '^' || parent || '_', ''));
  END LOOP;
END $$;


-- Every shape function is wrapped in COALESCE(…, false): array_agg over an
-- object with no keys is NULL, not an empty array, so without it a body of
-- {} made the whole conjunction NULL — and a CHECK that is NULL passes.
-- A figure no source gives is null, never zero (DM-17 §14).
CREATE FUNCTION app.positive_or_null(v jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT v IS NULL OR jsonb_typeof(v) = 'null'
      OR (jsonb_typeof(v) = 'number' AND v::numeric > 0
          AND v::numeric = trunc(v::numeric))
$$;

-- Every body names the sources its figures came from.
CREATE FUNCTION app.sources_ok(v jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_typeof(v) = 'array' AND jsonb_array_length(v) >= 1
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v) s
                      WHERE jsonb_typeof(s) <> 'string'
                         OR (s #>> '{}') !~ '^(blueprint|dm-00|d)-[0-9]{2}$')
$$;


-- payout.timing: the seven days are a ceiling, never exceeded by a version
-- ("the answer to a short reserve is never a delayed payout", §11).
CREATE FUNCTION app.payout_timing_ok(b jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(jsonb_typeof(b) = 'object'
     AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(b) k)
         = ARRAY['coverage_alert_bp','coverage_window_days','days_after_delivery',
                 'release_time_ist','sources','transfer_retry_limit']
     AND jsonb_typeof(b -> 'days_after_delivery') = 'number'
     AND (b ->> 'days_after_delivery')::numeric BETWEEN 1 AND 7
     AND jsonb_typeof(b -> 'release_time_ist') = 'string'
     AND (b ->> 'release_time_ist') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
     AND jsonb_typeof(b -> 'coverage_window_days') = 'number'
     AND (b ->> 'coverage_window_days')::numeric >= 1
     AND (jsonb_typeof(b -> 'coverage_alert_bp') = 'null'
          OR (jsonb_typeof(b -> 'coverage_alert_bp') = 'number'
              AND (b ->> 'coverage_alert_bp')::numeric >= 10000))
     AND app.positive_or_null(b -> 'transfer_retry_limit')
     AND app.sources_ok(b -> 'sources'), false)
$$;


-- 3 · rule_version: DM-00 §19's primitive, verbatim, then this engine's rules.
CREATE TABLE app.rule_version (
  rule_version_id uuid        NOT NULL,
  rule_set        text        NOT NULL,   -- 'payout.timing', this engine's only set
  version_no      integer     NOT NULL,
  effective_from  timestamptz NOT NULL,
  effective_to    timestamptz NULL,       -- null = currently open-ended
  body            jsonb       NOT NULL,   -- the rule content, shape per rule_set
  status          text        NOT NULL DEFAULT 'draft',
  created_by      text        NOT NULL,
  approved_by     text        NULL,       -- required before activation
  created_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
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
  -- Local rules (DM-00 §19: the instantiating service owns one namespace).
  CONSTRAINT rule_version_namespace CHECK (rule_set = 'payout.timing'),
  CONSTRAINT rule_version_no_positive CHECK (version_no >= 1),
  CONSTRAINT rule_version_id_is_v7 CHECK (substr(rule_version_id::text, 15, 1) = '7'),
  -- A version is written by a person, by this engine's drafter, or by the
  -- seed; it is approved by a different person, or, for the seed only, by
  -- the source the figures were taken from (DM-17's audit.retention form).
  CONSTRAINT rule_version_author_format CHECK (created_by ~
    '^(user_[0-7][0-9A-HJKMNP-TV-Z]{25}|seed:DM-18|system:eng_payout\.[a-z_]+)$'),
  CONSTRAINT rule_version_approver_format CHECK (approved_by IS NULL
    OR approved_by ~ '^(user_[0-7][0-9A-HJKMNP-TV-Z]{25}|source:[a-z0-9-]+)$'),
  CONSTRAINT rule_version_two_people
    CHECK (approved_by IS NULL OR approved_by <> created_by),
  CONSTRAINT rule_version_source_approves_seed_only CHECK (approved_by IS NULL
    OR approved_by !~ '^source:' OR created_by = 'seed:DM-18'),
  CONSTRAINT rule_version_body_shape CHECK (app.payout_timing_ok(body)),
  -- The target of every pin: a consumer names the version, its set and its
  -- number in one key, so 'payout.timing@3' can never point at version 4.
  CONSTRAINT rule_version_pin_uq UNIQUE (rule_version_id, rule_set, version_no)
);

-- Versions are permanent. A draft may be activated, an active version closed
-- or superseded, and nothing else; figures never change after the insert.
CREATE FUNCTION app.rule_version_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.rule_version_id <> OLD.rule_version_id OR NEW.rule_set <> OLD.rule_set
     OR NEW.version_no <> OLD.version_no OR NEW.body <> OLD.body
     OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'KLK.RULE_VERSION_IMMUTABLE: % v%', OLD.rule_set,
      OLD.version_no;
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'draft'  AND NEW.status = 'active')
    OR (OLD.status = 'active' AND NEW.status = 'superseded')) THEN
    RAISE EXCEPTION 'KLK.RULE_VERSION_TRANSITION: % -> %', OLD.status, NEW.status;
  END IF;
  -- Once in force, a version's start and approver are history; its end may
  -- be set once, when it is superseded or closed.
  IF OLD.status <> 'draft' AND (NEW.effective_from <> OLD.effective_from
     OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
     OR (OLD.effective_to IS NOT NULL
         AND NEW.effective_to IS DISTINCT FROM OLD.effective_to)) THEN
    RAISE EXCEPTION 'KLK.RULE_VERSION_HISTORY: % v%', OLD.rule_set,
      OLD.version_no;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rule_version_guard BEFORE UPDATE ON app.rule_version
  FOR EACH ROW EXECUTE FUNCTION app.rule_version_guard();
CREATE TRIGGER rule_version_ao BEFORE DELETE OR TRUNCATE ON app.rule_version
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.rule_version ENABLE ALWAYS TRIGGER rule_version_guard;
ALTER TABLE app.rule_version ENABLE ALWAYS TRIGGER rule_version_ao;


-- Version 1, seeded from its sources (DM-00 §20): created by the seed and
-- approved by the source, because nobody at Kalakar chose these figures.
INSERT INTO app.rule_version (rule_version_id, rule_set, version_no,
    effective_from, body, status, created_by, approved_by)
VALUES ('019fb970-b840-7000-8000-000000000001', 'payout.timing', 1,
    '2026-08-01 00:00:00+05:30', '{
    "days_after_delivery": 7, "release_time_ist": "11:00",
    "coverage_window_days": 14, "coverage_alert_bp": null,
    "transfer_retry_limit": null,
    "sources": ["blueprint-11", "blueprint-15", "dm-00-20"]}'::jsonb,
    'active', 'seed:DM-18', 'source:blueprint-11')
ON CONFLICT DO NOTHING;


-- 4 · The saga primitive (DM-00 §18), with its reference data.
-- Reference tables the app reads and cannot write: a saga cannot be given an
-- unregistered type, step, compensation or status change at runtime.
CREATE TABLE app.saga_kind (
  saga_type            text COLLATE "C" NOT NULL,
  engine_id            text COLLATE "C" NOT NULL,
  rule_set             text COLLATE "C" NOT NULL,
  business_key_pattern text COLLATE "C" NOT NULL,   -- what its key looks like
  description          text NOT NULL,
  CONSTRAINT saga_kind_pk PRIMARY KEY (saga_type),
  CONSTRAINT saga_kind_pin_uq UNIQUE (saga_type, rule_set, business_key_pattern),
  CONSTRAINT saga_kind_engine CHECK (engine_id = 'ENG-05'),
  CONSTRAINT saga_kind_rule_set CHECK (rule_set = 'payout.timing'),
  CONSTRAINT saga_kind_type_format CHECK (saga_type ~ '^[a-z][a-z_]*$'),
  CONSTRAINT saga_kind_pattern_anchored
    CHECK (business_key_pattern ~ '^\^.*\$$')
);

CREATE TABLE app.saga_step_definition (
  saga_type      text COLLATE "C" NOT NULL,
  step_name      text COLLATE "C" NOT NULL,
  step_kind      text COLLATE "C" NOT NULL,   -- forward · compensation
  called_service text COLLATE "C" NULL,       -- who the step commands, if anyone
  description    text NOT NULL,
  CONSTRAINT saga_step_definition_pk PRIMARY KEY (saga_type, step_name),
  CONSTRAINT saga_step_definition_pin_uq UNIQUE (saga_type, step_name, step_kind),
  CONSTRAINT saga_step_definition_kind_fk FOREIGN KEY (saga_type)
    REFERENCES app.saga_kind (saga_type),
  CONSTRAINT saga_step_definition_step_kind
    CHECK (step_kind IN ('forward', 'compensation')),
  CONSTRAINT saga_step_definition_name_format CHECK (step_name ~ '^[a-z][a-z_]*$'),
  CONSTRAINT saga_step_definition_service_format
    CHECK (called_service IS NULL OR called_service ~ '^(SVC|ENG)-[0-9]{2}$')
);

CREATE TABLE app.compensation_action (
  saga_type   text COLLATE "C" NOT NULL,
  action      text COLLATE "C" NOT NULL,
  description text NOT NULL,
  CONSTRAINT compensation_action_pk PRIMARY KEY (saga_type, action),
  CONSTRAINT compensation_action_kind_fk FOREIGN KEY (saga_type)
    REFERENCES app.saga_kind (saga_type),
  CONSTRAINT compensation_action_format CHECK (action ~ '^[a-z][a-z_]*$')
);

-- The status machine §18 names, as edges. A terminal state is one with no
-- outgoing edge; it is derived, never listed.
CREATE TABLE app.saga_transition (
  from_status text COLLATE "C" NOT NULL,
  to_status   text COLLATE "C" NOT NULL,
  CONSTRAINT saga_transition_pk PRIMARY KEY (from_status, to_status),
  CONSTRAINT saga_transition_vocabulary CHECK (from_status IN
    ('running','awaiting','compensating') AND to_status IN
    ('running','awaiting','compensating','completed','failed','abandoned')),
  CONSTRAINT saga_transition_moves CHECK (from_status <> to_status)
);
INSERT INTO app.saga_transition (from_status, to_status) VALUES
  ('running', 'awaiting'), ('running', 'compensating'), ('running', 'completed'),
  ('running', 'failed'), ('running', 'abandoned'),
  ('awaiting', 'running'), ('awaiting', 'compensating'),
  ('awaiting', 'failed'), ('awaiting', 'abandoned'),
  ('compensating', 'running'), ('compensating', 'failed'),
  ('compensating', 'abandoned');

-- saga_instance: §18's columns first, verbatim; then what pins them.
CREATE TABLE app.saga_instance (
  saga_id              uuid        NOT NULL,
  engine_id            text        COLLATE "C" NOT NULL,   -- ENG-05
  saga_type            text        COLLATE "C" NOT NULL,
  correlation_id       text        COLLATE "C" NOT NULL,   -- req_… (§16)
  business_key         text        COLLATE "C" NOT NULL,   -- a display ID
  current_step         text        COLLATE "C" NOT NULL,
  status               text        COLLATE "C" NOT NULL DEFAULT 'running',
  rule_version_id      uuid        NOT NULL,   -- pinned at start (§19)
  is_synthetic         boolean     NOT NULL DEFAULT false,
  started_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  deadline_at          timestamptz NULL,       -- computed backwards from a date
  saga_ref             text        COLLATE "C" NOT NULL,   -- saga_ display ID
  business_key_pattern text        COLLATE "C" NOT NULL,   -- pinned from the kind
  current_step_kind    text        COLLATE "C" NOT NULL,   -- pinned from the step
  status_reason_code   text        COLLATE "C" NULL,
  rule_set             text        COLLATE "C" NOT NULL,   -- pinned with the version
  rule_version_no      integer     NOT NULL,               -- pinned with the version
  ended_at             timestamptz NULL,
  CONSTRAINT saga_instance_pk PRIMARY KEY (saga_id),
  CONSTRAINT saga_instance_key_uq UNIQUE (engine_id, saga_type, business_key),
  CONSTRAINT saga_instance_status CHECK (status IN
    ('running','awaiting','compensating','completed','failed','abandoned')),
  CONSTRAINT saga_instance_ref_uq UNIQUE (saga_ref),
  CONSTRAINT saga_instance_pin_uq UNIQUE (saga_id, saga_type, saga_ref),
  CONSTRAINT saga_instance_kind_fk
    FOREIGN KEY (saga_type, rule_set, business_key_pattern)
    REFERENCES app.saga_kind (saga_type, rule_set, business_key_pattern),
  CONSTRAINT saga_instance_step_fk
    FOREIGN KEY (saga_type, current_step, current_step_kind)
    REFERENCES app.saga_step_definition (saga_type, step_name, step_kind),
  CONSTRAINT saga_instance_rule_version_fk
    FOREIGN KEY (rule_version_id, rule_set, rule_version_no)
    REFERENCES app.rule_version (rule_version_id, rule_set, version_no),
  CONSTRAINT saga_instance_id_is_v7 CHECK (substr(saga_id::text, 15, 1) = '7'),
  CONSTRAINT saga_instance_ref_encodes_id
    CHECK (saga_ref = 'saga_' || app.crockford(saga_id)),
  CONSTRAINT saga_instance_engine CHECK (engine_id = 'ENG-05'),
  CONSTRAINT saga_instance_business_key_form
    CHECK (business_key ~ business_key_pattern),
  CONSTRAINT saga_instance_correlation_format
    CHECK (correlation_id ~ '^req_[0-9A-HJKMNP-TV-Z]+$'),
  -- A saga that is compensating, failed or abandoned says why, in this
  -- engine's namespace; one that is running, waiting or done says nothing.
  CONSTRAINT saga_instance_reason_format CHECK (status_reason_code IS NULL
    OR status_reason_code ~ '^PAYOUT\.[A-Z_]+$'),
  CONSTRAINT saga_instance_reason_required CHECK (status NOT IN
    ('compensating','failed','abandoned') OR status_reason_code IS NOT NULL),
  CONSTRAINT saga_instance_reason_only_when_explained CHECK (status IN
    ('compensating','failed','abandoned') OR status_reason_code IS NULL),
  -- Two one-directional rules, never one biconditional (DM-08's lesson).
  CONSTRAINT saga_instance_terminal_has_end CHECK (status NOT IN
    ('completed','failed','abandoned') OR ended_at IS NOT NULL),
  CONSTRAINT saga_instance_open_has_no_end CHECK (status IN
    ('completed','failed','abandoned') OR ended_at IS NULL),
  CONSTRAINT saga_instance_compensating_at_compensation
    CHECK (status <> 'compensating' OR current_step_kind = 'compensation'),
  CONSTRAINT saga_instance_forward_at_forward CHECK (status NOT IN
    ('running','awaiting') OR current_step_kind = 'forward'),
  CONSTRAINT saga_instance_deadline_after_start
    CHECK (deadline_at IS NULL OR deadline_at > started_at),
  CONSTRAINT saga_instance_end_after_start
    CHECK (ended_at IS NULL OR ended_at >= started_at)
);

-- The dashboard query: a stuck order is an ageing bar, not a support ticket.
CREATE INDEX saga_instance_stuck
  ON app.saga_instance (engine_id, current_step, updated_at)
  WHERE status IN ('running','awaiting','compensating');

-- Born running, under a version in force at its start; pinned thereafter;
-- moved only along an edge; never moved again once terminal.
CREATE FUNCTION app.saga_instance_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v app.rule_version;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'running' THEN
      RAISE EXCEPTION 'KLK.SAGA_BIRTH: % born %', NEW.business_key, NEW.status;
    END IF;
    SELECT * INTO v FROM app.rule_version
     WHERE rule_version_id = NEW.rule_version_id;
    IF FOUND AND (v.status = 'draft' OR v.effective_from > NEW.started_at
        OR (v.effective_to IS NOT NULL AND v.effective_to <= NEW.started_at)) THEN
      RAISE EXCEPTION 'KLK.SAGA_RULE_NOT_IN_FORCE: %@% at %', v.rule_set,
        v.version_no, NEW.started_at;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status IN ('completed','failed','abandoned') THEN
    RAISE EXCEPTION 'KLK.SAGA_TERMINAL: % is %', OLD.saga_ref, OLD.status;
  END IF;
  IF (NEW.saga_id, NEW.saga_ref, NEW.engine_id, NEW.saga_type, NEW.business_key,
      NEW.business_key_pattern, NEW.correlation_id, NEW.rule_version_id,
      NEW.rule_set, NEW.rule_version_no, NEW.is_synthetic, NEW.started_at)
     IS DISTINCT FROM
     (OLD.saga_id, OLD.saga_ref, OLD.engine_id, OLD.saga_type, OLD.business_key,
      OLD.business_key_pattern, OLD.correlation_id, OLD.rule_version_id,
      OLD.rule_set, OLD.rule_version_no, OLD.is_synthetic, OLD.started_at) THEN
    RAISE EXCEPTION 'KLK.SAGA_PINNED: %', OLD.saga_ref;
  END IF;
  IF NEW.status <> OLD.status AND NOT EXISTS (SELECT 1 FROM app.saga_transition
       WHERE from_status = OLD.status AND to_status = NEW.status) THEN
    RAISE EXCEPTION 'KLK.SAGA_TRANSITION: % -> % for %', OLD.status, NEW.status,
      OLD.saga_ref;
  END IF;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER saga_instance_guard BEFORE INSERT OR UPDATE ON app.saga_instance
  FOR EACH ROW EXECUTE FUNCTION app.saga_instance_guard();
CREATE TRIGGER saga_instance_ao BEFORE DELETE OR TRUNCATE ON app.saga_instance
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.saga_instance ENABLE ALWAYS TRIGGER saga_instance_guard;
ALTER TABLE app.saga_instance ENABLE ALWAYS TRIGGER saga_instance_ao;

-- saga_step: §18's columns first, verbatim; then the pins and the derivation.
CREATE TABLE app.saga_step (
  saga_id         uuid        NOT NULL,
  step_seq        integer     NOT NULL,
  step_name       text        COLLATE "C" NOT NULL,
  outcome         text        COLLATE "C" NOT NULL,
  reason_code     text        COLLATE "C" NULL,  -- NAMESPACE.CODE unless success
  idempotency_key text        COLLATE "C" NOT NULL,  -- sent to the called service
  request         jsonb       NULL,
  response        jsonb       NULL,
  started_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  ended_at        timestamptz NULL,
  saga_type       text        COLLATE "C" NOT NULL,  -- pinned from the saga
  saga_ref        text        COLLATE "C" NOT NULL,  -- pinned; the key's root
  step_attempt    integer     NOT NULL DEFAULT 1,    -- nth run of this step
  CONSTRAINT saga_step_pk PRIMARY KEY (saga_id, step_seq),
  -- §18's foreign key, widened to carry the type and reference it pins.
  CONSTRAINT saga_step_saga_fk FOREIGN KEY (saga_id, saga_type, saga_ref)
    REFERENCES app.saga_instance (saga_id, saga_type, saga_ref),
  CONSTRAINT saga_step_idem_uq UNIQUE (idempotency_key),
  CONSTRAINT saga_step_outcome CHECK (outcome IN
    ('pending','succeeded','failed','skipped','compensated')),
  CONSTRAINT saga_step_pin_uq UNIQUE (saga_id, step_seq, saga_type),
  CONSTRAINT saga_step_definition_fk FOREIGN KEY (saga_type, step_name)
    REFERENCES app.saga_step_definition (saga_type, step_name),
  -- Derived, never random (DM-00 §21): a crash between minting the key and
  -- sending it regenerates the same key. The attempt is in it, so a step
  -- retried after a definite failure is a new request, not a replay.
  CONSTRAINT saga_step_key_is_derived CHECK (idempotency_key
    = saga_ref || ':' || step_name || ':' || step_attempt),
  CONSTRAINT saga_step_seq_positive CHECK (step_seq >= 1),
  CONSTRAINT saga_step_attempt_positive CHECK (step_attempt >= 1),
  CONSTRAINT saga_step_decided_has_end
    CHECK (outcome = 'pending' OR ended_at IS NOT NULL),
  CONSTRAINT saga_step_pending_has_no_end
    CHECK (outcome <> 'pending' OR ended_at IS NULL),
  CONSTRAINT saga_step_unsuccessful_explained
    CHECK (outcome IN ('pending','succeeded') OR reason_code IS NOT NULL),
  CONSTRAINT saga_step_success_unexplained
    CHECK (outcome NOT IN ('pending','succeeded') OR reason_code IS NULL),
  CONSTRAINT saga_step_reason_format
    CHECK (reason_code IS NULL OR reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  CONSTRAINT saga_step_end_after_start
    CHECK (ended_at IS NULL OR ended_at >= started_at)
);

-- Written pending, updated once (§18). Steps are numbered without gaps; a
-- step's nth run waits for its (n-1)th to be decided, so a crash-resume
-- reuses the pending row and its key, and two live runs of one step cannot
-- exist; nothing is added to a finished saga.
CREATE FUNCTION app.saga_step_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE st text; prev text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.outcome <> 'pending' THEN
      RAISE EXCEPTION 'KLK.SAGA_STEP_BIRTH: % born %', NEW.step_name,
        NEW.outcome;
    END IF;
    SELECT status INTO st FROM app.saga_instance WHERE saga_id = NEW.saga_id;
    IF st IN ('completed','failed','abandoned') THEN
      RAISE EXCEPTION 'KLK.SAGA_TERMINAL: % is %', NEW.saga_ref, st;
    END IF;
    IF NEW.step_seq <> (SELECT COALESCE(max(step_seq), 0) + 1
                          FROM app.saga_step WHERE saga_id = NEW.saga_id) THEN
      RAISE EXCEPTION 'KLK.SAGA_STEP_SEQ: % step %', NEW.saga_ref, NEW.step_seq;
    END IF;
    IF NEW.step_attempt > 1 THEN
      SELECT outcome INTO prev FROM app.saga_step
       WHERE saga_id = NEW.saga_id AND step_name = NEW.step_name
         AND step_attempt = NEW.step_attempt - 1;
      IF prev IS NULL OR prev = 'pending' THEN
        RAISE EXCEPTION 'KLK.SAGA_STEP_ATTEMPT_UNEARNED: % % attempt %',
          NEW.saga_ref, NEW.step_name, NEW.step_attempt;
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.outcome <> 'pending' THEN
    RAISE EXCEPTION 'KLK.SAGA_STEP_DECIDED: % step % is %', OLD.saga_ref,
      OLD.step_seq, OLD.outcome;
  END IF;
  IF (NEW.saga_id, NEW.step_seq, NEW.step_name, NEW.idempotency_key,
      NEW.request, NEW.started_at, NEW.saga_type, NEW.saga_ref,
      NEW.step_attempt) IS DISTINCT FROM
     (OLD.saga_id, OLD.step_seq, OLD.step_name, OLD.idempotency_key,
      OLD.request, OLD.started_at, OLD.saga_type, OLD.saga_ref,
      OLD.step_attempt) THEN
    RAISE EXCEPTION 'KLK.SAGA_STEP_PINNED: % step %', OLD.saga_ref, OLD.step_seq;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER saga_step_guard BEFORE INSERT OR UPDATE ON app.saga_step
  FOR EACH ROW EXECUTE FUNCTION app.saga_step_guard();
CREATE TRIGGER saga_step_ao BEFORE DELETE OR TRUNCATE ON app.saga_step
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.saga_step ENABLE ALWAYS TRIGGER saga_step_guard;
ALTER TABLE app.saga_step ENABLE ALWAYS TRIGGER saga_step_ao;

-- compensation_log: §18's columns first, verbatim. Append-only: a person
-- closing a manual_required row writes a new row that names it.
CREATE TABLE app.compensation_log (
  compensation_id          uuid        NOT NULL,
  saga_id                  uuid        NOT NULL,
  for_step_seq             integer     NOT NULL,
  action                   text        COLLATE "C" NOT NULL,
  reason_code              text        COLLATE "C" NOT NULL,
  outcome                  text        COLLATE "C" NOT NULL,
  actor                    text        COLLATE "C" NOT NULL,
  recorded_at              timestamptz NOT NULL DEFAULT clock_timestamp(),
  saga_type                text        COLLATE "C" NOT NULL,  -- pinned via step
  resolves_compensation_id uuid        NULL,
  resolves_outcome         text        COLLATE "C" GENERATED ALWAYS AS
    (CASE WHEN resolves_compensation_id IS NOT NULL
          THEN 'manual_required' END) STORED,
  CONSTRAINT compensation_log_pk PRIMARY KEY (compensation_id),
  -- §18's foreign key, widened to carry the saga's type.
  CONSTRAINT compensation_log_step_fk
    FOREIGN KEY (saga_id, for_step_seq, saga_type)
    REFERENCES app.saga_step (saga_id, step_seq, saga_type),
  CONSTRAINT compensation_log_outcome CHECK (outcome IN
    ('succeeded','failed','manual_required')),
  CONSTRAINT compensation_log_action_fk FOREIGN KEY (saga_type, action)
    REFERENCES app.compensation_action (saga_type, action),
  CONSTRAINT compensation_log_pin_uq
    UNIQUE (compensation_id, saga_id, for_step_seq, outcome),
  -- A resolution names a manual_required row of the same saga and step;
  -- the generated column makes "it was manual_required" part of the key.
  CONSTRAINT compensation_log_resolution_fk
    FOREIGN KEY (resolves_compensation_id, saga_id, for_step_seq,
                 resolves_outcome)
    REFERENCES app.compensation_log (compensation_id, saga_id, for_step_seq,
                 outcome),
  CONSTRAINT compensation_log_one_resolution_uq UNIQUE (resolves_compensation_id),
  CONSTRAINT compensation_log_id_is_v7
    CHECK (substr(compensation_id::text, 15, 1) = '7'),
  CONSTRAINT compensation_log_reason_format
    CHECK (reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  CONSTRAINT compensation_log_actor_format CHECK (actor ~
    '^(user_[0-7][0-9A-HJKMNP-TV-Z]{25}|system:eng_payout\.[a-z_]+)$'),
  CONSTRAINT compensation_log_resolver_is_person
    CHECK (resolves_compensation_id IS NULL OR actor ~ '^user_'),
  CONSTRAINT compensation_log_resolution_decides CHECK
    (resolves_compensation_id IS NULL OR outcome <> 'manual_required')
);

-- The exception queue: manual_required rows nobody has resolved. The unique
-- index on resolves_compensation_id serves the anti-join.
CREATE INDEX compensation_log_exception_queue ON app.compensation_log (recorded_at)
  WHERE outcome = 'manual_required';
CREATE VIEW app.exception_queue AS
  SELECT c.compensation_id, s.saga_ref, s.saga_type, s.business_key,
         c.for_step_seq, c.action, c.reason_code, c.recorded_at
    FROM app.compensation_log c
    JOIN app.saga_instance s ON s.saga_id = c.saga_id
   WHERE c.outcome = 'manual_required'
     AND NOT EXISTS (SELECT 1 FROM app.compensation_log r
                      WHERE r.resolves_compensation_id = c.compensation_id);

CREATE TRIGGER compensation_log_ao
  BEFORE UPDATE OR DELETE OR TRUNCATE ON app.compensation_log
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.compensation_log ENABLE ALWAYS TRIGGER compensation_log_ao;

-- The kinds, steps and compensations this engine registers.
INSERT INTO app.saga_kind (saga_type, engine_id, rule_set,
    business_key_pattern, description) VALUES
  ('artisan_payout', 'ENG-05', 'payout.timing',
   '^(order|corpord)_[0-7][0-9A-HJKMNP-TV-Z]{25}:piece_[0-7][0-9A-HJKMNP-TV-Z]{25}$',
   'One piece''s payout to its maker, clock to confirmation');

INSERT INTO app.saga_step_definition (saga_type, step_name, step_kind,
    called_service, description) VALUES
  ('artisan_payout', 'record_delivery_clock', 'forward', NULL,
   'Delivered: the clock starts at the delivered instant'),
  ('artisan_payout', 'record_loss_clock', 'forward', NULL,
   'Lost or damaged in transit: ENG-01 asks for payment in full'),
  ('artisan_payout', 'verify_obligation', 'forward', 'SVC-13',
   'The obligation recorded at capture exists (D-32)'),
  ('artisan_payout', 'schedule_payout', 'forward', 'SVC-13',
   'Scheduled for the clock''s IST date + 7'),
  ('artisan_payout', 'check_return_window', 'forward', NULL,
   'No return open for this piece'),
  ('artisan_payout', 'check_reserve', 'forward', 'SVC-13',
   'The reserve covers the release'),
  ('artisan_payout', 'execute_transfer', 'forward', 'SVC-13',
   'Through the rail adapter, key derived from the payout (D-45)'),
  ('artisan_payout', 'await_transfer_outcome', 'forward', NULL,
   'PayoutReleased or PayoutFailed'),
  ('artisan_payout', 'hold_for_return', 'compensation', NULL,
   'A return opened inside the window'),
  ('artisan_payout', 'cancel_for_return', 'compensation', 'SVC-13',
   'The return was accepted and the maker is not owed'),
  ('artisan_payout', 'retry_transfer', 'compensation', 'SVC-13',
   'Retry with backoff'),
  ('artisan_payout', 'raise_exception', 'compensation', NULL,
   'Human exception queue, with SLA'),
  ('artisan_payout', 'alert_reserve_short', 'compensation', NULL,
   'Days before the date, never on it');

INSERT INTO app.compensation_action (saga_type, action, description)
VALUES
  ('artisan_payout', 'hold_payout', 'Held while a return is open'),
  ('artisan_payout', 'release_after_return', 'The return closed in the maker''s favour'),
  ('artisan_payout', 'cancel_payout_by_return', 'The return was accepted'),
  ('artisan_payout', 'retry_transfer', 'A new attempt with a new key'),
  ('artisan_payout', 'raise_exception', 'To the human exception queue'),
  ('artisan_payout', 'alert_reserve_short', 'Treasury told before the date');


-- 7 · The outbox: DM-00 §15's primitive, verbatim, and its 2.2 topic rule.
CREATE TABLE app.outbox (
  outbox_id      bigint      GENERATED ALWAYS AS IDENTITY,
  event_id       uuid        NOT NULL,   -- the consumer's dedup key (§16)
  aggregate_type text        NOT NULL,
  aggregate_id   text        NOT NULL,   -- display ID = Kafka partition key (§6)
  event_type     text        NOT NULL,
  event_version  integer     NOT NULL DEFAULT 1,
  topic          text        NOT NULL,
  envelope       jsonb       NOT NULL,   -- the complete §16 envelope, ready to publish
  status         text        NOT NULL DEFAULT 'unsent',
  attempt_count  integer     NOT NULL DEFAULT 0,
  last_error     text        NULL,
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at        timestamptz NULL,
  CONSTRAINT outbox_pk PRIMARY KEY (outbox_id),
  CONSTRAINT outbox_event_uq UNIQUE (event_id),
  CONSTRAINT outbox_status CHECK (status IN ('unsent','sent','parked')),
  CONSTRAINT outbox_sent_at CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  -- ENG-05 owns no topic (blueprint §09), so its outbox carries one thing:
  -- the audit record of its mutating actions (DM-00 2.2 §15, DM-17 §03).
  CONSTRAINT outbox_topic CHECK (topic = 'kalakar.platform.audit.v1'
        AND event_type = 'AuditRecorded' AND aggregate_type = 'audit_record'
        AND aggregate_id ~ '^audit_[0-7][0-9A-HJKMNP-TV-Z]{25}$')
);

-- Partial index: the sweep only ever looks at unsent rows, so sent rows do not
-- bloat it. Ordered by aggregate then id, which is the sweep's exact order.
CREATE INDEX outbox_sweep ON app.outbox (aggregate_id, outbox_id) WHERE status = 'unsent';


-- 8 · The consumer-side dedup table: DM-00 §15's 1.6 form, verbatim.
CREATE TABLE app.processed_event (
  consumer_group text        COLLATE "C" NOT NULL,
  event_id       uuid        NOT NULL,
  topic          text        COLLATE "C" NOT NULL,
  processed_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT processed_event_pk PRIMARY KEY (consumer_group, event_id),
  CONSTRAINT processed_event_uuidv7 CHECK (substr(event_id::text, 15, 1) = '7'),
  -- Local: a group is this engine's own (DM-15, DM-16).
  CONSTRAINT processed_event_own_group
    CHECK (consumer_group ~ '^eng_payout\.[a-z_]+$')
) PARTITION BY RANGE (event_id);
-- one partition per IST month: FROM uuidv7_floor(first midnight) TO uuidv7_floor(next)


-- 9 · The monthly factory. Every partitioned family gets its month, its
-- grants, its guards set ENABLE ALWAYS and its names repaired in one call.
CREATE FUNCTION app.add_month(m date) RETURNS void LANGUAGE plpgsql AS $$
DECLARE lo uuid := app.uuidv7_floor(m::timestamp AT TIME ZONE 'Asia/Kolkata');
        hi uuid := app.uuidv7_floor((m + interval '1 month')::timestamp
                                    AT TIME ZONE 'Asia/Kolkata');
        s  text := to_char(m, 'YYYY_MM');
        t  text;
BEGIN
  IF m <> date_trunc('month', m)::date THEN
    RAISE EXCEPTION 'KLK.PARTITION_NOT_A_MONTH: %', m;
  END IF;
  EXECUTE format('CREATE TABLE app.%I PARTITION OF app.processed_event '
                 'FOR VALUES FROM (%L) TO (%L)', 'processed_event_' || s, lo, hi);
  EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_eng_payout_app',
                 'processed_event_' || s);
  PERFORM app.name_partition_indexes('processed_event');
END $$;
REVOKE EXECUTE ON FUNCTION app.add_month(date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION app.name_partition_indexes(text) FROM PUBLIC;

-- Revision 1.1: seventeen months, to December 2027 (v1.0 stopped at January
-- 2027). Operations is paged when the newest bound is within sixty days.
SELECT app.add_month(m::date) FROM generate_series(date '2026-08-01',
  date '2027-12-01', interval '1 month') m;


-- 10 · Grants. The app reads reference data, writes what it decides,
-- and changes only the columns a decision moves (DM-00 §11).
GRANT SELECT, INSERT ON app.rule_version TO kalakar_eng_payout_app;
GRANT UPDATE (status, effective_to, approved_by) ON app.rule_version
  TO kalakar_eng_payout_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.outbox TO kalakar_eng_payout_app;
GRANT SELECT, INSERT ON app.processed_event TO kalakar_eng_payout_app;
GRANT SELECT ON app.saga_kind, app.saga_step_definition,
  app.compensation_action, app.saga_transition TO kalakar_eng_payout_app;
GRANT SELECT, INSERT ON app.saga_instance TO kalakar_eng_payout_app;
GRANT UPDATE (current_step, current_step_kind, status, status_reason_code,
  deadline_at, ended_at) ON app.saga_instance TO kalakar_eng_payout_app;
GRANT SELECT, INSERT ON app.saga_step TO kalakar_eng_payout_app;
GRANT UPDATE (outcome, reason_code, response, ended_at) ON app.saga_step
  TO kalakar_eng_payout_app;
GRANT SELECT, INSERT ON app.compensation_log TO kalakar_eng_payout_app;
GRANT SELECT ON app.exception_queue TO kalakar_eng_payout_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.compensation_log
  FROM PUBLIC, kalakar_eng_payout_app, kalakar_eng_payout_migrator;

RESET ROLE;


-- ===========================================================================
-- ENG-06 · kalakar_eng_commission · pg-platform
-- Custom builds and made-to-order.
-- ===========================================================================
-- 1 · Roles and database (DM-00 §10). Run as a superuser, once.
CREATE ROLE kalakar_eng_commission_owner    NOLOGIN NOINHERIT;
CREATE ROLE kalakar_eng_commission_migrator LOGIN NOINHERIT
  IN ROLE kalakar_eng_commission_owner;
CREATE ROLE kalakar_eng_commission_app      LOGIN NOINHERIT;
CREATE DATABASE kalakar_eng_commission
  ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0;
\connect kalakar_eng_commission
CREATE EXTENSION IF NOT EXISTS btree_gist;   -- rule_version's exclusion (§19)

CREATE SCHEMA app AUTHORIZATION kalakar_eng_commission_owner;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO kalakar_eng_commission_app, kalakar_eng_commission_migrator;
ALTER DEFAULT PRIVILEGES FOR ROLE kalakar_eng_commission_owner IN SCHEMA app
  REVOKE ALL ON TABLES FROM PUBLIC;

-- Every migration begins here and ends with RESET ROLE.
SET ROLE kalakar_eng_commission_owner;


-- 2 · Shared functions. Each is total: it answers for every input (DM-17 §11).
CREATE FUNCTION app.deny_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'KLK.APPEND_ONLY: % on %', TG_OP, TG_TABLE_NAME;
END $$;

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

-- The display ID's body: Crockford base32 of all 128 bits, two zero bits in
-- front, so the first character is always 0-7 (DM-00 §06).
CREATE FUNCTION app.crockford(u uuid) RETURNS text
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE b bit(130) := B'00' || ('x' || replace(u::text, '-', ''))::bit(128);
        a text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
        r text := '';
BEGIN
  FOR i IN 0..25 LOOP
    r := r || substr(a, substring(b FROM i * 5 + 1 FOR 5)::bit(5)::int + 1, 1);
  END LOOP;
  RETURN r;
END $$;

-- DM-00 §11's naming correction, as a function the factory calls. Only the
-- named parent's own indexes are matched, so a sibling table whose name
-- starts the same way is never renamed by mistake.
CREATE FUNCTION app.name_partition_indexes(parent text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE p record;
BEGIN
  FOR p IN
    SELECT ci.relname AS child_index, cp.relname AS parent_index,
           ct.relname AS child_table
      FROM pg_inherits ix
      JOIN pg_class ci ON ci.oid = ix.inhrelid
      JOIN pg_class cp ON cp.oid = ix.inhparent
      JOIN pg_index i  ON i.indexrelid = ci.oid
      JOIN pg_class ct ON ct.oid = i.indrelid
     WHERE cp.oid IN (SELECT indexrelid FROM pg_index
                       WHERE indrelid = ('app.' || parent)::regclass)
       AND ci.relname ~ '(_idx|_pkey|_key)$'
  LOOP
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', p.child_index,
      p.child_table || '_'
      || regexp_replace(p.parent_index, '^' || parent || '_', ''));
  END LOOP;
END $$;


-- Every shape function is wrapped in COALESCE(…, false): array_agg over an
-- object with no keys is NULL, not an empty array, so without it a body of
-- {} made the whole conjunction NULL — and a CHECK that is NULL passes.
-- A figure no source gives is null, never zero (DM-17 §14).
CREATE FUNCTION app.positive_or_null(v jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT v IS NULL OR jsonb_typeof(v) = 'null'
      OR (jsonb_typeof(v) = 'number' AND v::numeric > 0
          AND v::numeric = trunc(v::numeric))
$$;

-- Every body names the sources its figures came from.
CREATE FUNCTION app.sources_ok(v jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_typeof(v) = 'array' AND jsonb_array_length(v) >= 1
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v) s
                      WHERE jsonb_typeof(s) <> 'string'
                         OR (s #>> '{}') !~ '^(blueprint|dm-00|d)-[0-9]{2}$')
$$;


-- commission.policy: the response SLA, the quote's life and the buyer's time
-- to answer a revised date (§11). No source gives a figure for any of them.
CREATE FUNCTION app.commission_policy_ok(b jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(jsonb_typeof(b) = 'object'
     AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(b) k)
         = ARRAY['artisan_response_hours','overrun_response_days',
                 'quote_validity_days','sources']
     AND app.positive_or_null(b -> 'artisan_response_hours')
     AND app.positive_or_null(b -> 'quote_validity_days')
     AND app.positive_or_null(b -> 'overrun_response_days')
     AND app.sources_ok(b -> 'sources'), false)
$$;


-- 3 · rule_version: DM-00 §19's primitive, verbatim, then this engine's rules.
CREATE TABLE app.rule_version (
  rule_version_id uuid        NOT NULL,
  rule_set        text        NOT NULL,   -- 'commission.policy', this engine's only set
  version_no      integer     NOT NULL,
  effective_from  timestamptz NOT NULL,
  effective_to    timestamptz NULL,       -- null = currently open-ended
  body            jsonb       NOT NULL,   -- the rule content, shape per rule_set
  status          text        NOT NULL DEFAULT 'draft',
  created_by      text        NOT NULL,
  approved_by     text        NULL,       -- required before activation
  created_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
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
  -- Local rules (DM-00 §19: the instantiating service owns one namespace).
  CONSTRAINT rule_version_namespace CHECK (rule_set = 'commission.policy'),
  CONSTRAINT rule_version_no_positive CHECK (version_no >= 1),
  CONSTRAINT rule_version_id_is_v7 CHECK (substr(rule_version_id::text, 15, 1) = '7'),
  -- A version is written by a person, by this engine's drafter, or by the
  -- seed; it is approved by a different person, or, for the seed only, by
  -- the source the figures were taken from (DM-17's audit.retention form).
  CONSTRAINT rule_version_author_format CHECK (created_by ~
    '^(user_[0-7][0-9A-HJKMNP-TV-Z]{25}|seed:DM-18|system:eng_commission\.[a-z_]+)$'),
  CONSTRAINT rule_version_approver_format CHECK (approved_by IS NULL
    OR approved_by ~ '^(user_[0-7][0-9A-HJKMNP-TV-Z]{25}|source:[a-z0-9-]+)$'),
  CONSTRAINT rule_version_two_people
    CHECK (approved_by IS NULL OR approved_by <> created_by),
  CONSTRAINT rule_version_source_approves_seed_only CHECK (approved_by IS NULL
    OR approved_by !~ '^source:' OR created_by = 'seed:DM-18'),
  CONSTRAINT rule_version_body_shape CHECK (app.commission_policy_ok(body)),
  -- The target of every pin: a consumer names the version, its set and its
  -- number in one key, so 'commission.policy@3' can never point at version 4.
  CONSTRAINT rule_version_pin_uq UNIQUE (rule_version_id, rule_set, version_no)
);

-- Versions are permanent. A draft may be activated, an active version closed
-- or superseded, and nothing else; figures never change after the insert.
CREATE FUNCTION app.rule_version_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.rule_version_id <> OLD.rule_version_id OR NEW.rule_set <> OLD.rule_set
     OR NEW.version_no <> OLD.version_no OR NEW.body <> OLD.body
     OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'KLK.RULE_VERSION_IMMUTABLE: % v%', OLD.rule_set,
      OLD.version_no;
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'draft'  AND NEW.status = 'active')
    OR (OLD.status = 'active' AND NEW.status = 'superseded')) THEN
    RAISE EXCEPTION 'KLK.RULE_VERSION_TRANSITION: % -> %', OLD.status, NEW.status;
  END IF;
  -- Once in force, a version's start and approver are history; its end may
  -- be set once, when it is superseded or closed.
  IF OLD.status <> 'draft' AND (NEW.effective_from <> OLD.effective_from
     OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
     OR (OLD.effective_to IS NOT NULL
         AND NEW.effective_to IS DISTINCT FROM OLD.effective_to)) THEN
    RAISE EXCEPTION 'KLK.RULE_VERSION_HISTORY: % v%', OLD.rule_set,
      OLD.version_no;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rule_version_guard BEFORE UPDATE ON app.rule_version
  FOR EACH ROW EXECUTE FUNCTION app.rule_version_guard();
CREATE TRIGGER rule_version_ao BEFORE DELETE OR TRUNCATE ON app.rule_version
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.rule_version ENABLE ALWAYS TRIGGER rule_version_guard;
ALTER TABLE app.rule_version ENABLE ALWAYS TRIGGER rule_version_ao;


-- Version 1, seeded from its sources (DM-00 §20): created by the seed and
-- approved by the source, because nobody at Kalakar chose these figures.
INSERT INTO app.rule_version (rule_version_id, rule_set, version_no,
    effective_from, body, status, created_by, approved_by)
VALUES ('019fb970-b840-7000-8000-000000000001', 'commission.policy', 1,
    '2026-08-01 00:00:00+05:30', '{
    "artisan_response_hours": null, "quote_validity_days": null,
    "overrun_response_days": null, "sources": ["blueprint-11", "d-23"]}'::jsonb,
    'active', 'seed:DM-18', 'source:blueprint-11')
ON CONFLICT DO NOTHING;


-- 4 · The saga primitive (DM-00 §18), with its reference data.
-- Reference tables the app reads and cannot write: a saga cannot be given an
-- unregistered type, step, compensation or status change at runtime.
CREATE TABLE app.saga_kind (
  saga_type            text COLLATE "C" NOT NULL,
  engine_id            text COLLATE "C" NOT NULL,
  rule_set             text COLLATE "C" NOT NULL,
  business_key_pattern text COLLATE "C" NOT NULL,   -- what its key looks like
  description          text NOT NULL,
  CONSTRAINT saga_kind_pk PRIMARY KEY (saga_type),
  CONSTRAINT saga_kind_pin_uq UNIQUE (saga_type, rule_set, business_key_pattern),
  CONSTRAINT saga_kind_engine CHECK (engine_id = 'ENG-06'),
  CONSTRAINT saga_kind_rule_set CHECK (rule_set = 'commission.policy'),
  CONSTRAINT saga_kind_type_format CHECK (saga_type ~ '^[a-z][a-z_]*$'),
  CONSTRAINT saga_kind_pattern_anchored
    CHECK (business_key_pattern ~ '^\^.*\$$')
);

CREATE TABLE app.saga_step_definition (
  saga_type      text COLLATE "C" NOT NULL,
  step_name      text COLLATE "C" NOT NULL,
  step_kind      text COLLATE "C" NOT NULL,   -- forward · compensation
  called_service text COLLATE "C" NULL,       -- who the step commands, if anyone
  description    text NOT NULL,
  CONSTRAINT saga_step_definition_pk PRIMARY KEY (saga_type, step_name),
  CONSTRAINT saga_step_definition_pin_uq UNIQUE (saga_type, step_name, step_kind),
  CONSTRAINT saga_step_definition_kind_fk FOREIGN KEY (saga_type)
    REFERENCES app.saga_kind (saga_type),
  CONSTRAINT saga_step_definition_step_kind
    CHECK (step_kind IN ('forward', 'compensation')),
  CONSTRAINT saga_step_definition_name_format CHECK (step_name ~ '^[a-z][a-z_]*$'),
  CONSTRAINT saga_step_definition_service_format
    CHECK (called_service IS NULL OR called_service ~ '^(SVC|ENG)-[0-9]{2}$')
);

CREATE TABLE app.compensation_action (
  saga_type   text COLLATE "C" NOT NULL,
  action      text COLLATE "C" NOT NULL,
  description text NOT NULL,
  CONSTRAINT compensation_action_pk PRIMARY KEY (saga_type, action),
  CONSTRAINT compensation_action_kind_fk FOREIGN KEY (saga_type)
    REFERENCES app.saga_kind (saga_type),
  CONSTRAINT compensation_action_format CHECK (action ~ '^[a-z][a-z_]*$')
);

-- The status machine §18 names, as edges. A terminal state is one with no
-- outgoing edge; it is derived, never listed.
CREATE TABLE app.saga_transition (
  from_status text COLLATE "C" NOT NULL,
  to_status   text COLLATE "C" NOT NULL,
  CONSTRAINT saga_transition_pk PRIMARY KEY (from_status, to_status),
  CONSTRAINT saga_transition_vocabulary CHECK (from_status IN
    ('running','awaiting','compensating') AND to_status IN
    ('running','awaiting','compensating','completed','failed','abandoned')),
  CONSTRAINT saga_transition_moves CHECK (from_status <> to_status)
);
INSERT INTO app.saga_transition (from_status, to_status) VALUES
  ('running', 'awaiting'), ('running', 'compensating'), ('running', 'completed'),
  ('running', 'failed'), ('running', 'abandoned'),
  ('awaiting', 'running'), ('awaiting', 'compensating'),
  ('awaiting', 'failed'), ('awaiting', 'abandoned'),
  ('compensating', 'running'), ('compensating', 'failed'),
  ('compensating', 'abandoned');

-- saga_instance: §18's columns first, verbatim; then what pins them.
CREATE TABLE app.saga_instance (
  saga_id              uuid        NOT NULL,
  engine_id            text        COLLATE "C" NOT NULL,   -- ENG-06
  saga_type            text        COLLATE "C" NOT NULL,
  correlation_id       text        COLLATE "C" NOT NULL,   -- req_… (§16)
  business_key         text        COLLATE "C" NOT NULL,   -- a display ID
  current_step         text        COLLATE "C" NOT NULL,
  status               text        COLLATE "C" NOT NULL DEFAULT 'running',
  rule_version_id      uuid        NOT NULL,   -- pinned at start (§19)
  is_synthetic         boolean     NOT NULL DEFAULT false,
  started_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  deadline_at          timestamptz NULL,       -- computed backwards from a date
  saga_ref             text        COLLATE "C" NOT NULL,   -- saga_ display ID
  business_key_pattern text        COLLATE "C" NOT NULL,   -- pinned from the kind
  current_step_kind    text        COLLATE "C" NOT NULL,   -- pinned from the step
  status_reason_code   text        COLLATE "C" NULL,
  rule_set             text        COLLATE "C" NOT NULL,   -- pinned with the version
  rule_version_no      integer     NOT NULL,               -- pinned with the version
  ended_at             timestamptz NULL,
  CONSTRAINT saga_instance_pk PRIMARY KEY (saga_id),
  CONSTRAINT saga_instance_key_uq UNIQUE (engine_id, saga_type, business_key),
  CONSTRAINT saga_instance_status CHECK (status IN
    ('running','awaiting','compensating','completed','failed','abandoned')),
  CONSTRAINT saga_instance_ref_uq UNIQUE (saga_ref),
  CONSTRAINT saga_instance_pin_uq UNIQUE (saga_id, saga_type, saga_ref),
  CONSTRAINT saga_instance_kind_fk
    FOREIGN KEY (saga_type, rule_set, business_key_pattern)
    REFERENCES app.saga_kind (saga_type, rule_set, business_key_pattern),
  CONSTRAINT saga_instance_step_fk
    FOREIGN KEY (saga_type, current_step, current_step_kind)
    REFERENCES app.saga_step_definition (saga_type, step_name, step_kind),
  CONSTRAINT saga_instance_rule_version_fk
    FOREIGN KEY (rule_version_id, rule_set, rule_version_no)
    REFERENCES app.rule_version (rule_version_id, rule_set, version_no),
  CONSTRAINT saga_instance_id_is_v7 CHECK (substr(saga_id::text, 15, 1) = '7'),
  CONSTRAINT saga_instance_ref_encodes_id
    CHECK (saga_ref = 'saga_' || app.crockford(saga_id)),
  CONSTRAINT saga_instance_engine CHECK (engine_id = 'ENG-06'),
  CONSTRAINT saga_instance_business_key_form
    CHECK (business_key ~ business_key_pattern),
  CONSTRAINT saga_instance_correlation_format
    CHECK (correlation_id ~ '^req_[0-9A-HJKMNP-TV-Z]+$'),
  -- A saga that is compensating, failed or abandoned says why, in this
  -- engine's namespace; one that is running, waiting or done says nothing.
  CONSTRAINT saga_instance_reason_format CHECK (status_reason_code IS NULL
    OR status_reason_code ~ '^COMM\.[A-Z_]+$'),
  CONSTRAINT saga_instance_reason_required CHECK (status NOT IN
    ('compensating','failed','abandoned') OR status_reason_code IS NOT NULL),
  CONSTRAINT saga_instance_reason_only_when_explained CHECK (status IN
    ('compensating','failed','abandoned') OR status_reason_code IS NULL),
  -- Two one-directional rules, never one biconditional (DM-08's lesson).
  CONSTRAINT saga_instance_terminal_has_end CHECK (status NOT IN
    ('completed','failed','abandoned') OR ended_at IS NOT NULL),
  CONSTRAINT saga_instance_open_has_no_end CHECK (status IN
    ('completed','failed','abandoned') OR ended_at IS NULL),
  CONSTRAINT saga_instance_compensating_at_compensation
    CHECK (status <> 'compensating' OR current_step_kind = 'compensation'),
  CONSTRAINT saga_instance_forward_at_forward CHECK (status NOT IN
    ('running','awaiting') OR current_step_kind = 'forward'),
  CONSTRAINT saga_instance_deadline_after_start
    CHECK (deadline_at IS NULL OR deadline_at > started_at),
  CONSTRAINT saga_instance_end_after_start
    CHECK (ended_at IS NULL OR ended_at >= started_at)
);

-- The dashboard query: a stuck order is an ageing bar, not a support ticket.
CREATE INDEX saga_instance_stuck
  ON app.saga_instance (engine_id, current_step, updated_at)
  WHERE status IN ('running','awaiting','compensating');

-- Born running, under a version in force at its start; pinned thereafter;
-- moved only along an edge; never moved again once terminal.
CREATE FUNCTION app.saga_instance_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v app.rule_version;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'running' THEN
      RAISE EXCEPTION 'KLK.SAGA_BIRTH: % born %', NEW.business_key, NEW.status;
    END IF;
    SELECT * INTO v FROM app.rule_version
     WHERE rule_version_id = NEW.rule_version_id;
    IF FOUND AND (v.status = 'draft' OR v.effective_from > NEW.started_at
        OR (v.effective_to IS NOT NULL AND v.effective_to <= NEW.started_at)) THEN
      RAISE EXCEPTION 'KLK.SAGA_RULE_NOT_IN_FORCE: %@% at %', v.rule_set,
        v.version_no, NEW.started_at;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status IN ('completed','failed','abandoned') THEN
    RAISE EXCEPTION 'KLK.SAGA_TERMINAL: % is %', OLD.saga_ref, OLD.status;
  END IF;
  IF (NEW.saga_id, NEW.saga_ref, NEW.engine_id, NEW.saga_type, NEW.business_key,
      NEW.business_key_pattern, NEW.correlation_id, NEW.rule_version_id,
      NEW.rule_set, NEW.rule_version_no, NEW.is_synthetic, NEW.started_at)
     IS DISTINCT FROM
     (OLD.saga_id, OLD.saga_ref, OLD.engine_id, OLD.saga_type, OLD.business_key,
      OLD.business_key_pattern, OLD.correlation_id, OLD.rule_version_id,
      OLD.rule_set, OLD.rule_version_no, OLD.is_synthetic, OLD.started_at) THEN
    RAISE EXCEPTION 'KLK.SAGA_PINNED: %', OLD.saga_ref;
  END IF;
  IF NEW.status <> OLD.status AND NOT EXISTS (SELECT 1 FROM app.saga_transition
       WHERE from_status = OLD.status AND to_status = NEW.status) THEN
    RAISE EXCEPTION 'KLK.SAGA_TRANSITION: % -> % for %', OLD.status, NEW.status,
      OLD.saga_ref;
  END IF;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER saga_instance_guard BEFORE INSERT OR UPDATE ON app.saga_instance
  FOR EACH ROW EXECUTE FUNCTION app.saga_instance_guard();
CREATE TRIGGER saga_instance_ao BEFORE DELETE OR TRUNCATE ON app.saga_instance
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.saga_instance ENABLE ALWAYS TRIGGER saga_instance_guard;
ALTER TABLE app.saga_instance ENABLE ALWAYS TRIGGER saga_instance_ao;

-- saga_step: §18's columns first, verbatim; then the pins and the derivation.
CREATE TABLE app.saga_step (
  saga_id         uuid        NOT NULL,
  step_seq        integer     NOT NULL,
  step_name       text        COLLATE "C" NOT NULL,
  outcome         text        COLLATE "C" NOT NULL,
  reason_code     text        COLLATE "C" NULL,  -- NAMESPACE.CODE unless success
  idempotency_key text        COLLATE "C" NOT NULL,  -- sent to the called service
  request         jsonb       NULL,
  response        jsonb       NULL,
  started_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  ended_at        timestamptz NULL,
  saga_type       text        COLLATE "C" NOT NULL,  -- pinned from the saga
  saga_ref        text        COLLATE "C" NOT NULL,  -- pinned; the key's root
  step_attempt    integer     NOT NULL DEFAULT 1,    -- nth run of this step
  CONSTRAINT saga_step_pk PRIMARY KEY (saga_id, step_seq),
  -- §18's foreign key, widened to carry the type and reference it pins.
  CONSTRAINT saga_step_saga_fk FOREIGN KEY (saga_id, saga_type, saga_ref)
    REFERENCES app.saga_instance (saga_id, saga_type, saga_ref),
  CONSTRAINT saga_step_idem_uq UNIQUE (idempotency_key),
  CONSTRAINT saga_step_outcome CHECK (outcome IN
    ('pending','succeeded','failed','skipped','compensated')),
  CONSTRAINT saga_step_pin_uq UNIQUE (saga_id, step_seq, saga_type),
  CONSTRAINT saga_step_definition_fk FOREIGN KEY (saga_type, step_name)
    REFERENCES app.saga_step_definition (saga_type, step_name),
  -- Derived, never random (DM-00 §21): a crash between minting the key and
  -- sending it regenerates the same key. The attempt is in it, so a step
  -- retried after a definite failure is a new request, not a replay.
  CONSTRAINT saga_step_key_is_derived CHECK (idempotency_key
    = saga_ref || ':' || step_name || ':' || step_attempt),
  CONSTRAINT saga_step_seq_positive CHECK (step_seq >= 1),
  CONSTRAINT saga_step_attempt_positive CHECK (step_attempt >= 1),
  CONSTRAINT saga_step_decided_has_end
    CHECK (outcome = 'pending' OR ended_at IS NOT NULL),
  CONSTRAINT saga_step_pending_has_no_end
    CHECK (outcome <> 'pending' OR ended_at IS NULL),
  CONSTRAINT saga_step_unsuccessful_explained
    CHECK (outcome IN ('pending','succeeded') OR reason_code IS NOT NULL),
  CONSTRAINT saga_step_success_unexplained
    CHECK (outcome NOT IN ('pending','succeeded') OR reason_code IS NULL),
  CONSTRAINT saga_step_reason_format
    CHECK (reason_code IS NULL OR reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  CONSTRAINT saga_step_end_after_start
    CHECK (ended_at IS NULL OR ended_at >= started_at)
);

-- Written pending, updated once (§18). Steps are numbered without gaps; a
-- step's nth run waits for its (n-1)th to be decided, so a crash-resume
-- reuses the pending row and its key, and two live runs of one step cannot
-- exist; nothing is added to a finished saga.
CREATE FUNCTION app.saga_step_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE st text; prev text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.outcome <> 'pending' THEN
      RAISE EXCEPTION 'KLK.SAGA_STEP_BIRTH: % born %', NEW.step_name,
        NEW.outcome;
    END IF;
    SELECT status INTO st FROM app.saga_instance WHERE saga_id = NEW.saga_id;
    IF st IN ('completed','failed','abandoned') THEN
      RAISE EXCEPTION 'KLK.SAGA_TERMINAL: % is %', NEW.saga_ref, st;
    END IF;
    IF NEW.step_seq <> (SELECT COALESCE(max(step_seq), 0) + 1
                          FROM app.saga_step WHERE saga_id = NEW.saga_id) THEN
      RAISE EXCEPTION 'KLK.SAGA_STEP_SEQ: % step %', NEW.saga_ref, NEW.step_seq;
    END IF;
    IF NEW.step_attempt > 1 THEN
      SELECT outcome INTO prev FROM app.saga_step
       WHERE saga_id = NEW.saga_id AND step_name = NEW.step_name
         AND step_attempt = NEW.step_attempt - 1;
      IF prev IS NULL OR prev = 'pending' THEN
        RAISE EXCEPTION 'KLK.SAGA_STEP_ATTEMPT_UNEARNED: % % attempt %',
          NEW.saga_ref, NEW.step_name, NEW.step_attempt;
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.outcome <> 'pending' THEN
    RAISE EXCEPTION 'KLK.SAGA_STEP_DECIDED: % step % is %', OLD.saga_ref,
      OLD.step_seq, OLD.outcome;
  END IF;
  IF (NEW.saga_id, NEW.step_seq, NEW.step_name, NEW.idempotency_key,
      NEW.request, NEW.started_at, NEW.saga_type, NEW.saga_ref,
      NEW.step_attempt) IS DISTINCT FROM
     (OLD.saga_id, OLD.step_seq, OLD.step_name, OLD.idempotency_key,
      OLD.request, OLD.started_at, OLD.saga_type, OLD.saga_ref,
      OLD.step_attempt) THEN
    RAISE EXCEPTION 'KLK.SAGA_STEP_PINNED: % step %', OLD.saga_ref, OLD.step_seq;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER saga_step_guard BEFORE INSERT OR UPDATE ON app.saga_step
  FOR EACH ROW EXECUTE FUNCTION app.saga_step_guard();
CREATE TRIGGER saga_step_ao BEFORE DELETE OR TRUNCATE ON app.saga_step
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.saga_step ENABLE ALWAYS TRIGGER saga_step_guard;
ALTER TABLE app.saga_step ENABLE ALWAYS TRIGGER saga_step_ao;

-- compensation_log: §18's columns first, verbatim. Append-only: a person
-- closing a manual_required row writes a new row that names it.
CREATE TABLE app.compensation_log (
  compensation_id          uuid        NOT NULL,
  saga_id                  uuid        NOT NULL,
  for_step_seq             integer     NOT NULL,
  action                   text        COLLATE "C" NOT NULL,
  reason_code              text        COLLATE "C" NOT NULL,
  outcome                  text        COLLATE "C" NOT NULL,
  actor                    text        COLLATE "C" NOT NULL,
  recorded_at              timestamptz NOT NULL DEFAULT clock_timestamp(),
  saga_type                text        COLLATE "C" NOT NULL,  -- pinned via step
  resolves_compensation_id uuid        NULL,
  resolves_outcome         text        COLLATE "C" GENERATED ALWAYS AS
    (CASE WHEN resolves_compensation_id IS NOT NULL
          THEN 'manual_required' END) STORED,
  CONSTRAINT compensation_log_pk PRIMARY KEY (compensation_id),
  -- §18's foreign key, widened to carry the saga's type.
  CONSTRAINT compensation_log_step_fk
    FOREIGN KEY (saga_id, for_step_seq, saga_type)
    REFERENCES app.saga_step (saga_id, step_seq, saga_type),
  CONSTRAINT compensation_log_outcome CHECK (outcome IN
    ('succeeded','failed','manual_required')),
  CONSTRAINT compensation_log_action_fk FOREIGN KEY (saga_type, action)
    REFERENCES app.compensation_action (saga_type, action),
  CONSTRAINT compensation_log_pin_uq
    UNIQUE (compensation_id, saga_id, for_step_seq, outcome),
  -- A resolution names a manual_required row of the same saga and step;
  -- the generated column makes "it was manual_required" part of the key.
  CONSTRAINT compensation_log_resolution_fk
    FOREIGN KEY (resolves_compensation_id, saga_id, for_step_seq,
                 resolves_outcome)
    REFERENCES app.compensation_log (compensation_id, saga_id, for_step_seq,
                 outcome),
  CONSTRAINT compensation_log_one_resolution_uq UNIQUE (resolves_compensation_id),
  CONSTRAINT compensation_log_id_is_v7
    CHECK (substr(compensation_id::text, 15, 1) = '7'),
  CONSTRAINT compensation_log_reason_format
    CHECK (reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  CONSTRAINT compensation_log_actor_format CHECK (actor ~
    '^(user_[0-7][0-9A-HJKMNP-TV-Z]{25}|system:eng_commission\.[a-z_]+)$'),
  CONSTRAINT compensation_log_resolver_is_person
    CHECK (resolves_compensation_id IS NULL OR actor ~ '^user_'),
  CONSTRAINT compensation_log_resolution_decides CHECK
    (resolves_compensation_id IS NULL OR outcome <> 'manual_required')
);

-- The exception queue: manual_required rows nobody has resolved. The unique
-- index on resolves_compensation_id serves the anti-join.
CREATE INDEX compensation_log_exception_queue ON app.compensation_log (recorded_at)
  WHERE outcome = 'manual_required';
CREATE VIEW app.exception_queue AS
  SELECT c.compensation_id, s.saga_ref, s.saga_type, s.business_key,
         c.for_step_seq, c.action, c.reason_code, c.recorded_at
    FROM app.compensation_log c
    JOIN app.saga_instance s ON s.saga_id = c.saga_id
   WHERE c.outcome = 'manual_required'
     AND NOT EXISTS (SELECT 1 FROM app.compensation_log r
                      WHERE r.resolves_compensation_id = c.compensation_id);

CREATE TRIGGER compensation_log_ao
  BEFORE UPDATE OR DELETE OR TRUNCATE ON app.compensation_log
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.compensation_log ENABLE ALWAYS TRIGGER compensation_log_ao;

-- The kinds, steps and compensations this engine registers.
INSERT INTO app.saga_kind (saga_type, engine_id, rule_set,
    business_key_pattern, description) VALUES
  ('full_commission', 'ENG-06', 'commission.policy',
   '^comm_[0-7][0-9A-HJKMNP-TV-Z]{25}$',
   'A buyer brief or production run, routing to completion'),
  ('personalisation', 'ENG-06', 'commission.policy',
   '^comm_[0-7][0-9A-HJKMNP-TV-Z]{25}$',
   'Fixed options on an existing design, paid to completion');

INSERT INTO app.saga_step_definition (saga_type, step_name, step_kind,
    called_service, description) VALUES
  ('full_commission', 'route_to_artisan', 'forward', 'SVC-02',
   'A capable maker who opted in, for this craft'),
  ('full_commission', 'await_quote', 'forward', NULL,
   'Price and completion date, or a decline'),
  ('full_commission', 'await_acceptance', 'forward', NULL,
   'The buyer (or, for a run, ops) accepts the quote'),
  ('full_commission', 'await_payment', 'forward', NULL,
   'The commission order is paid'),
  ('full_commission', 'create_pieces', 'forward', 'SVC-03',
   'Draft pieces, with_artisan, one per unit'),
  ('full_commission', 'issue_materials_advance', 'forward', 'SVC-13',
   'Netted at delivery (DM-03 §08)'),
  ('full_commission', 'await_completion', 'forward', NULL,
   'Every piece reported ready'),
  ('full_commission', 'reroute_to_artisan', 'compensation', 'SVC-02',
   'Declined or no response: another capable maker'),
  ('full_commission', 'propose_revised_date', 'compensation', NULL,
   'Production overrun: a later date the buyer must accept'),
  ('full_commission', 'close_without_charge', 'compensation', NULL,
   'The buyer rejected the quote'),
  ('full_commission', 'refund_with_advance_recovery', 'compensation', 'SVC-10',
   'Overrun refused: refund, and recover the advance per the agreement'),
  ('personalisation', 'notify_artisan', 'forward', 'SVC-15',
   'The maker learns the options chosen'),
  ('personalisation', 'await_completion', 'forward', NULL,
   'The piece reported ready'),
  ('personalisation', 'propose_revised_date', 'compensation', NULL,
   'A later date the buyer must accept'),
  ('personalisation', 'refund_buyer', 'compensation', 'SVC-10',
   'The revised date was refused');

INSERT INTO app.compensation_action (saga_type, action, description)
VALUES
  ('full_commission', 'reroute_to_artisan', 'The brief goes to another maker'),
  ('full_commission', 'close_without_charge', 'Closed; nothing was taken'),
  ('full_commission', 'refund_buyer', 'A refund through SVC-10'),
  ('full_commission', 'recover_advance', 'The advance recovered per the agreement'),
  ('full_commission', 'retire_draft_piece', 'A piece never made is retired'),
  ('full_commission', 'notify_buyer', 'The buyer is told'),
  ('personalisation', 'refund_buyer', 'A refund through SVC-10'),
  ('personalisation', 'notify_buyer', 'The buyer is told');

-- A commission's saga is of its kind and keyed by it.
ALTER TABLE app.saga_instance ADD CONSTRAINT saga_instance_commission_pin_uq
  UNIQUE (saga_id, saga_type, business_key);


-- 6 · ENG-06: the commission, its quotes, revisions and pieces.
-- D-43's standing kill-switch for custom builds, and D-23's phasing as a
-- second switch. A missing row reads as engaged (DM-14 §03).
CREATE TABLE app.kill_switch (
  switch_key     text        COLLATE "C" NOT NULL,
  is_engaged     boolean     NOT NULL,
  engaged_reason text        NULL,
  changed_by     text        COLLATE "C" NOT NULL,
  changed_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kill_switch_pk PRIMARY KEY (switch_key),
  CONSTRAINT kill_switch_known
    CHECK (switch_key IN ('custom_builds', 'full_commission')),
  CONSTRAINT kill_switch_engaged_says_why
    CHECK (NOT is_engaged OR length(btrim(engaged_reason)) > 0),
  CONSTRAINT kill_switch_engaged_reason_present
    CHECK (NOT is_engaged OR engaged_reason IS NOT NULL),
  CONSTRAINT kill_switch_disengaged_is_silent
    CHECK (is_engaged OR engaged_reason IS NULL),
  CONSTRAINT kill_switch_changer_format
    CHECK (changed_by ~ '^(user_[0-7][0-9A-HJKMNP-TV-Z]{25}|seed:DM-18)$')
);

-- A change is a person's, and moves the clock; a seed never re-runs over one.
CREATE FUNCTION app.kill_switch_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.switch_key IS DISTINCT FROM OLD.switch_key THEN
    RAISE EXCEPTION 'KLK.SWITCH_RENAMED: %', OLD.switch_key;
  END IF;
  IF NEW.changed_by !~ '^user_' OR NEW.changed_at <= OLD.changed_at THEN
    RAISE EXCEPTION 'KLK.SWITCH_CHANGE_UNATTRIBUTED: %', OLD.switch_key;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kill_switch_guard BEFORE UPDATE ON app.kill_switch
  FOR EACH ROW EXECUTE FUNCTION app.kill_switch_guard();
ALTER TABLE app.kill_switch ENABLE ALWAYS TRIGGER kill_switch_guard;

INSERT INTO app.kill_switch (switch_key, is_engaged, engaged_reason, changed_by)
VALUES ('custom_builds', false, NULL, 'seed:DM-18'),
       ('full_commission', true,
        'D-23: full commissioning with quotes ships in Phase 2', 'seed:DM-18')
ON CONFLICT (switch_key) DO NOTHING;

CREATE FUNCTION app.switch_engaged(k text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT is_engaged FROM app.kill_switch
                    WHERE switch_key = k), true)
$$;

CREATE TABLE app.commission_transition (
  kind       text COLLATE "C" NOT NULL,
  from_state text COLLATE "C" NOT NULL,
  to_state   text COLLATE "C" NOT NULL,
  emits      text COLLATE "C" NULL,
  CONSTRAINT commission_transition_pk PRIMARY KEY (kind, from_state, to_state),
  CONSTRAINT commission_transition_kind
    CHECK (kind IN ('personalisation', 'full_commission')),
  CONSTRAINT commission_transition_moves CHECK (from_state <> to_state)
);
INSERT INTO app.commission_transition (kind, from_state, to_state, emits) VALUES
  ('full_commission', 'requested', 'quoted', 'CommissionQuoted'),
  ('full_commission', 'requested', 'closed', 'CommissionClosed'),
  ('full_commission', 'quoted', 'accepted', 'CommissionAccepted'),
  ('full_commission', 'quoted', 'closed', 'CommissionClosed'),
  ('full_commission', 'accepted', 'in_production', NULL),
  ('full_commission', 'accepted', 'closed', 'CommissionClosed'),
  ('full_commission', 'in_production', 'completed', 'CommissionCompleted'),
  ('full_commission', 'in_production', 'closed', 'CommissionClosed'),
  ('personalisation', 'accepted', 'in_production', NULL),
  ('personalisation', 'accepted', 'closed', 'CommissionClosed'),
  ('personalisation', 'in_production', 'completed', 'CommissionCompleted'),
  ('personalisation', 'in_production', 'closed', 'CommissionClosed');

CREATE TABLE app.commission (
  commission_id          uuid        NOT NULL,
  commission_ref         text        COLLATE "C" NOT NULL,   -- comm_ (§06, 2.3)
  saga_id                uuid        NOT NULL,   -- its process, one each
  saga_type              text        COLLATE "C" NOT NULL,   -- = kind
  kind                   text        COLLATE "C" NOT NULL,
  origin                 text        COLLATE "C" NOT NULL,   -- buyer · corporate
  state                  text        COLLATE "C" NOT NULL,
  state_reason_code      text        COLLATE "C" NULL,
  craft_id               uuid        NOT NULL,   -- cross-service → SVC-05, no FK
  buyer_user_id          uuid        NULL,       -- cross-service → SVC-01, no FK
  corporate_order_ref    text        COLLATE "C" NULL,       -- a run's corpord_
  order_ref              text        COLLATE "C" NULL,       -- the order that pays
  brief_token            text        COLLATE "C" NULL,       -- vault token (§14)
  unit_count             integer     NOT NULL DEFAULT 1,
  accepted_attempt_no    integer     NULL,
  accepted_outcome       text        COLLATE "C" GENERATED ALWAYS AS
    (CASE WHEN accepted_attempt_no IS NOT NULL THEN 'quoted' END) STORED,
  agreed_completion_date date        NULL,
  requested_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  accepted_at            timestamptz NULL,
  completed_at           timestamptz NULL,
  closed_at              timestamptz NULL,
  is_synthetic           boolean     NOT NULL DEFAULT false,
  CONSTRAINT commission_pk PRIMARY KEY (commission_id),
  CONSTRAINT commission_ref_uq UNIQUE (commission_ref),
  CONSTRAINT commission_units_uq UNIQUE (commission_id, unit_count),
  -- Its saga is of its kind and keyed by its own display ID.
  CONSTRAINT commission_saga_fk FOREIGN KEY (saga_id, saga_type, commission_ref)
    REFERENCES app.saga_instance (saga_id, saga_type, business_key),
  CONSTRAINT commission_id_is_v7 CHECK (substr(commission_id::text, 15, 1) = '7'),
  CONSTRAINT commission_ref_encodes_id
    CHECK (commission_ref = 'comm_' || app.crockford(commission_id)),
  CONSTRAINT commission_kind CHECK (kind IN ('personalisation', 'full_commission')),
  CONSTRAINT commission_saga_is_kind CHECK (saga_type = kind),
  CONSTRAINT commission_origin CHECK (origin IN ('buyer', 'corporate')),
  CONSTRAINT commission_state CHECK (state IN ('requested', 'quoted', 'accepted',
    'in_production', 'completed', 'closed')),
  CONSTRAINT commission_personalisation_is_buyers
    CHECK (kind <> 'personalisation' OR origin = 'buyer'),
  CONSTRAINT commission_buyer_named
    CHECK (origin <> 'buyer' OR buyer_user_id IS NOT NULL),
  CONSTRAINT commission_buyer_only_for_buyer
    CHECK (origin = 'buyer' OR buyer_user_id IS NULL),
  CONSTRAINT commission_run_names_order
    CHECK (origin <> 'corporate' OR corporate_order_ref IS NOT NULL),
  CONSTRAINT commission_run_only_for_corporate
    CHECK (origin = 'corporate' OR corporate_order_ref IS NULL),
  CONSTRAINT commission_corporate_ref_format CHECK (corporate_order_ref IS NULL
    OR corporate_order_ref ~ '^corpord_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  CONSTRAINT commission_order_ref_format
    CHECK (order_ref IS NULL OR order_ref ~ '^order_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  -- A run is paid by its corporate order, never by an order of its own.
  CONSTRAINT commission_run_has_no_order
    CHECK (origin <> 'corporate' OR order_ref IS NULL),
  CONSTRAINT commission_buyer_paid_from_acceptance CHECK (origin <> 'buyer'
    OR state NOT IN ('accepted', 'in_production', 'completed')
    OR order_ref IS NOT NULL),
  CONSTRAINT commission_brief_token_format
    CHECK (brief_token IS NULL OR brief_token ~ '^tok_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  CONSTRAINT commission_buyer_brief_present CHECK (kind <> 'full_commission'
    OR origin <> 'buyer' OR brief_token IS NOT NULL),
  CONSTRAINT commission_personalisation_has_no_brief
    CHECK (kind <> 'personalisation' OR brief_token IS NULL),
  CONSTRAINT commission_units_positive CHECK (unit_count >= 1),
  CONSTRAINT commission_buyer_single_unit CHECK (origin <> 'buyer' OR unit_count = 1),
  CONSTRAINT commission_unaccepted_is_bare CHECK
    (state NOT IN ('requested', 'quoted') OR (accepted_at IS NULL
     AND agreed_completion_date IS NULL AND accepted_attempt_no IS NULL)),
  CONSTRAINT commission_accepted_is_dated CHECK
    (state NOT IN ('accepted', 'in_production', 'completed')
     OR (accepted_at IS NOT NULL AND agreed_completion_date IS NOT NULL)),
  CONSTRAINT commission_full_names_its_quote CHECK (kind <> 'full_commission'
    OR state NOT IN ('accepted', 'in_production', 'completed')
    OR accepted_attempt_no IS NOT NULL),
  CONSTRAINT commission_personalisation_unquoted
    CHECK (kind <> 'personalisation' OR accepted_attempt_no IS NULL),
  CONSTRAINT commission_completed_has_time
    CHECK (state <> 'completed' OR completed_at IS NOT NULL),
  CONSTRAINT commission_completion_only_when_completed
    CHECK (state = 'completed' OR completed_at IS NULL),
  CONSTRAINT commission_closed_has_time
    CHECK (state <> 'closed' OR closed_at IS NOT NULL),
  CONSTRAINT commission_close_only_when_closed
    CHECK (state = 'closed' OR closed_at IS NULL),
  CONSTRAINT commission_closed_says_why
    CHECK (state <> 'closed' OR state_reason_code IS NOT NULL),
  CONSTRAINT commission_reason_only_when_closed
    CHECK (state = 'closed' OR state_reason_code IS NULL),
  CONSTRAINT commission_reason_format
    CHECK (state_reason_code IS NULL OR state_reason_code ~ '^COMM\.[A-Z_]+$')
);

-- One row per maker asked, in order. A quote is answered once.
CREATE TABLE app.commission_quote (
  commission_id             uuid        NOT NULL,
  attempt_no                integer     NOT NULL,
  unit_count                integer     NOT NULL,   -- pinned from the commission
  artisan_id                uuid        NOT NULL,   -- cross-service → SVC-02, no FK
  requested_at              timestamptz NOT NULL DEFAULT clock_timestamp(),
  respond_by                timestamptz NULL,       -- null: commission.policy has none
  outcome                   text        COLLATE "C" NOT NULL DEFAULT 'pending',
  outcome_reason_code       text        COLLATE "C" NULL,
  responded_at              timestamptz NULL,
  payout_per_unit_minor     bigint      NULL,       -- the maker's figure, rupees
  shop_price_per_unit_minor bigint      NULL,       -- ENG-03's, at the quote
  pricing_rule_ref          text        COLLATE "C" NULL,   -- pricing.bands@n
  completion_date           date        NULL,       -- IST
  materials_advance_minor   bigint      NULL,       -- for the whole commission
  currency_code             text        COLLATE "C" NOT NULL DEFAULT 'INR',
  CONSTRAINT commission_quote_pk PRIMARY KEY (commission_id, attempt_no),
  CONSTRAINT commission_quote_pin_uq UNIQUE (commission_id, attempt_no, outcome),
  CONSTRAINT commission_quote_commission_fk FOREIGN KEY (commission_id, unit_count)
    REFERENCES app.commission (commission_id, unit_count),
  CONSTRAINT commission_quote_attempt_positive CHECK (attempt_no >= 1),
  CONSTRAINT commission_quote_outcome CHECK (outcome IN
    ('pending', 'quoted', 'declined', 'lapsed', 'withdrawn')),
  CONSTRAINT commission_quote_quoted_complete CHECK (outcome <> 'quoted'
    OR (payout_per_unit_minor IS NOT NULL AND shop_price_per_unit_minor IS NOT NULL
        AND pricing_rule_ref IS NOT NULL AND completion_date IS NOT NULL
        AND materials_advance_minor IS NOT NULL)),
  CONSTRAINT commission_quote_unquoted_bare CHECK (outcome = 'quoted'
    OR (payout_per_unit_minor IS NULL AND shop_price_per_unit_minor IS NULL
        AND pricing_rule_ref IS NULL AND completion_date IS NULL
        AND materials_advance_minor IS NULL)),
  CONSTRAINT commission_quote_answered_has_time
    CHECK (outcome = 'pending' OR responded_at IS NOT NULL),
  CONSTRAINT commission_quote_pending_has_no_time
    CHECK (outcome <> 'pending' OR responded_at IS NULL),
  CONSTRAINT commission_quote_refusal_says_why CHECK
    (outcome IN ('pending', 'quoted') OR outcome_reason_code IS NOT NULL),
  CONSTRAINT commission_quote_reason_only_on_refusal CHECK
    (outcome NOT IN ('pending', 'quoted') OR outcome_reason_code IS NULL),
  CONSTRAINT commission_quote_reason_format CHECK
    (outcome_reason_code IS NULL OR outcome_reason_code ~ '^COMM\.[A-Z_]+$'),
  -- Blueprint §15: agreed in whole rupees per piece. A price never sits
  -- under the payout it is built on (DM-06's piece_price_covers_payout).
  CONSTRAINT commission_quote_payout_whole_rupees
    CHECK (payout_per_unit_minor > 0 AND payout_per_unit_minor % 100 = 0),
  CONSTRAINT commission_quote_price_whole_rupees CHECK
    (shop_price_per_unit_minor > 0 AND shop_price_per_unit_minor % 100 = 0),
  CONSTRAINT commission_quote_price_covers_payout
    CHECK (shop_price_per_unit_minor >= payout_per_unit_minor),
  -- An advance is netted from the payout at delivery (DM-03 §08), so it can
  -- never exceed what the maker will be owed.
  CONSTRAINT commission_quote_advance_bounded CHECK (materials_advance_minor >= 0
    AND materials_advance_minor <= payout_per_unit_minor * unit_count),
  CONSTRAINT commission_quote_pricing_ref_format
    CHECK (pricing_rule_ref ~ '^pricing\.bands@[1-9][0-9]*$'),
  CONSTRAINT commission_quote_completes_later CHECK
    (completion_date > (requested_at AT TIME ZONE 'Asia/Kolkata')::date),
  CONSTRAINT commission_quote_respond_after_request
    CHECK (respond_by IS NULL OR respond_by > requested_at),
  CONSTRAINT commission_quote_currency CHECK (char_length(currency_code) = 3)
);
-- The accepted quote is a quoted attempt of this commission: the generated
-- column makes "it was quoted" part of the key.
ALTER TABLE app.commission ADD CONSTRAINT commission_accepted_quote_fk
  FOREIGN KEY (commission_id, accepted_attempt_no, accepted_outcome)
  REFERENCES app.commission_quote (commission_id, attempt_no, outcome);

-- One maker at a time: routing is sequential, and an outstanding or accepted
-- quote is the live one.
CREATE UNIQUE INDEX commission_quote_one_live ON app.commission_quote (commission_id)
  WHERE outcome IN ('pending', 'quoted');

-- A later date the buyer must accept, or refuse for a refund (§11).
CREATE TABLE app.commission_revision (
  commission_id            uuid        NOT NULL,
  revision_no              integer     NOT NULL,
  previous_completion_date date        NOT NULL,
  proposed_completion_date date        NOT NULL,
  reason_code              text        COLLATE "C" NOT NULL,
  proposed_at              timestamptz NOT NULL DEFAULT clock_timestamp(),
  outcome                  text        COLLATE "C" NOT NULL DEFAULT 'pending',
  decided_at               timestamptz NULL,
  decided_by               text        COLLATE "C" NULL,
  CONSTRAINT commission_revision_pk PRIMARY KEY (commission_id, revision_no),
  CONSTRAINT commission_revision_commission_fk FOREIGN KEY (commission_id)
    REFERENCES app.commission (commission_id),
  CONSTRAINT commission_revision_no_positive CHECK (revision_no >= 1),
  CONSTRAINT commission_revision_later
    CHECK (proposed_completion_date > previous_completion_date),
  CONSTRAINT commission_revision_reason_format
    CHECK (reason_code ~ '^COMM\.[A-Z_]+$'),
  CONSTRAINT commission_revision_outcome
    CHECK (outcome IN ('pending', 'accepted', 'rejected')),
  CONSTRAINT commission_revision_decided_has_time
    CHECK (outcome = 'pending' OR (decided_at IS NOT NULL AND decided_by IS NOT NULL)),
  CONSTRAINT commission_revision_pending_undecided
    CHECK (outcome <> 'pending' OR (decided_at IS NULL AND decided_by IS NULL)),
  CONSTRAINT commission_revision_decider_is_person
    CHECK (decided_by IS NULL OR decided_by ~ '^user_[0-7][0-9A-HJKMNP-TV-Z]{25}$')
);
CREATE UNIQUE INDEX commission_revision_one_pending
  ON app.commission_revision (commission_id) WHERE outcome = 'pending';

-- The pieces a commission makes: created in draft, with_artisan, at
-- acceptance (DM-06 §15's assumption, confirmed); a personalisation binds the
-- listed piece the buyer paid for.
CREATE TABLE app.commission_piece (
  commission_id uuid        NOT NULL,
  unit_no       integer     NOT NULL,
  unit_count    integer     NOT NULL,   -- pinned from the commission
  piece_id      uuid        NOT NULL,   -- cross-service → SVC-03, no FK
  piece_ref     text        COLLATE "C" NOT NULL,
  bound_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT commission_piece_pk PRIMARY KEY (commission_id, unit_no),
  CONSTRAINT commission_piece_once_uq UNIQUE (piece_id),
  CONSTRAINT commission_piece_commission_fk FOREIGN KEY (commission_id, unit_count)
    REFERENCES app.commission (commission_id, unit_count),
  CONSTRAINT commission_piece_unit_in_range
    CHECK (unit_no BETWEEN 1 AND unit_count),
  CONSTRAINT commission_piece_ref_encodes_id
    CHECK (piece_ref = 'piece_' || app.crockford(piece_id))
);

CREATE FUNCTION app.commission_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE n int; born text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF app.switch_engaged('custom_builds') THEN
      RAISE EXCEPTION 'KLK.CUSTOM_BUILDS_SUSPENDED: %', NEW.commission_ref;
    END IF;
    IF NEW.kind = 'full_commission' AND app.switch_engaged('full_commission') THEN
      RAISE EXCEPTION 'KLK.FULL_COMMISSION_SUSPENDED: %', NEW.commission_ref;
    END IF;
    born := CASE NEW.kind WHEN 'personalisation' THEN 'accepted'
                          ELSE 'requested' END;
    IF NEW.state <> born THEN
      RAISE EXCEPTION 'KLK.COMMISSION_BIRTH: % born %', NEW.kind, NEW.state;
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.commission_id, NEW.commission_ref, NEW.saga_id, NEW.saga_type,
      NEW.kind, NEW.origin, NEW.craft_id, NEW.buyer_user_id,
      NEW.corporate_order_ref, NEW.brief_token, NEW.unit_count,
      NEW.requested_at, NEW.is_synthetic) IS DISTINCT FROM
     (OLD.commission_id, OLD.commission_ref, OLD.saga_id, OLD.saga_type,
      OLD.kind, OLD.origin, OLD.craft_id, OLD.buyer_user_id,
      OLD.corporate_order_ref, OLD.brief_token, OLD.unit_count,
      OLD.requested_at, OLD.is_synthetic)
     OR (OLD.order_ref IS NOT NULL AND NEW.order_ref IS DISTINCT FROM OLD.order_ref)
     OR (OLD.accepted_at IS NOT NULL
         AND (NEW.accepted_at, NEW.accepted_attempt_no) IS DISTINCT FROM
             (OLD.accepted_at, OLD.accepted_attempt_no)) THEN
    RAISE EXCEPTION 'KLK.COMMISSION_PINNED: %', OLD.commission_ref;
  END IF;
  IF NEW.state <> OLD.state THEN
    IF NOT EXISTS (SELECT 1 FROM app.commission_transition
                    WHERE kind = OLD.kind AND from_state = OLD.state) THEN
      RAISE EXCEPTION 'KLK.COMMISSION_TERMINAL: % is %', OLD.commission_ref,
        OLD.state;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM app.commission_transition
                    WHERE kind = OLD.kind AND from_state = OLD.state
                      AND to_state = NEW.state) THEN
      RAISE EXCEPTION 'KLK.COMMISSION_TRANSITION: % -> % for %', OLD.state,
        NEW.state, OLD.commission_ref;
    END IF;
    -- Production starts only with every unit's piece bound.
    IF NEW.state = 'in_production' THEN
      SELECT count(*) INTO n FROM app.commission_piece
       WHERE commission_id = OLD.commission_id;
      IF n <> OLD.unit_count THEN
        RAISE EXCEPTION 'KLK.COMMISSION_PIECES_INCOMPLETE: % has % of %',
          OLD.commission_ref, n, OLD.unit_count;
      END IF;
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM app.commission_transition
                     WHERE kind = OLD.kind AND from_state = OLD.state) THEN
    RAISE EXCEPTION 'KLK.COMMISSION_TERMINAL: % is %', OLD.commission_ref,
      OLD.state;
  END IF;
  -- A completion date agreed at acceptance moves only by a revision the
  -- buyer accepted, from exactly the date it replaces.
  IF OLD.agreed_completion_date IS NOT NULL
     AND NEW.agreed_completion_date IS DISTINCT FROM OLD.agreed_completion_date
     AND NOT EXISTS (SELECT 1 FROM app.commission_revision r
          WHERE r.commission_id = OLD.commission_id AND r.outcome = 'accepted'
            AND r.previous_completion_date = OLD.agreed_completion_date
            AND r.proposed_completion_date = NEW.agreed_completion_date) THEN
    RAISE EXCEPTION 'KLK.COMMISSION_DATE_UNAGREED: % % -> %', OLD.commission_ref,
      OLD.agreed_completion_date, NEW.agreed_completion_date;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER commission_guard BEFORE INSERT OR UPDATE ON app.commission
  FOR EACH ROW EXECUTE FUNCTION app.commission_guard();
CREATE TRIGGER commission_ao BEFORE DELETE OR TRUNCATE ON app.commission
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();

-- A quote is asked of one maker while the commission is still looking, in
-- order, and answered once.
CREATE FUNCTION app.commission_quote_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE st text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.outcome <> 'pending' THEN
      RAISE EXCEPTION 'KLK.COMMISSION_QUOTE_BIRTH: attempt % born %',
        NEW.attempt_no, NEW.outcome;
    END IF;
    SELECT state INTO st FROM app.commission
     WHERE commission_id = NEW.commission_id;
    IF st IS DISTINCT FROM 'requested' AND st IS NOT NULL THEN
      RAISE EXCEPTION 'KLK.COMMISSION_NOT_REQUESTING: % is %',
        NEW.commission_id, st;
    END IF;
    IF NEW.attempt_no <> (SELECT COALESCE(max(attempt_no), 0) + 1
          FROM app.commission_quote WHERE commission_id = NEW.commission_id) THEN
      RAISE EXCEPTION 'KLK.COMMISSION_QUOTE_SEQ: attempt %', NEW.attempt_no;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.outcome <> 'pending' THEN
    RAISE EXCEPTION 'KLK.COMMISSION_QUOTE_ANSWERED: attempt % is %',
      OLD.attempt_no, OLD.outcome;
  END IF;
  IF (NEW.commission_id, NEW.attempt_no, NEW.unit_count, NEW.artisan_id,
      NEW.requested_at, NEW.respond_by, NEW.currency_code) IS DISTINCT FROM
     (OLD.commission_id, OLD.attempt_no, OLD.unit_count, OLD.artisan_id,
      OLD.requested_at, OLD.respond_by, OLD.currency_code) THEN
    RAISE EXCEPTION 'KLK.COMMISSION_QUOTE_PINNED: attempt %', OLD.attempt_no;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER commission_quote_guard BEFORE INSERT OR UPDATE
  ON app.commission_quote FOR EACH ROW EXECUTE FUNCTION app.commission_quote_guard();
CREATE TRIGGER commission_quote_ao BEFORE DELETE OR TRUNCATE ON app.commission_quote
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();

CREATE FUNCTION app.commission_revision_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE c app.commission;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.outcome <> 'pending' THEN
      RAISE EXCEPTION 'KLK.COMMISSION_REVISION_BIRTH: revision % born %',
        NEW.revision_no, NEW.outcome;
    END IF;
    SELECT * INTO c FROM app.commission WHERE commission_id = NEW.commission_id;
    IF FOUND AND (c.state <> 'in_production'
        OR NEW.previous_completion_date <> c.agreed_completion_date) THEN
      RAISE EXCEPTION 'KLK.COMMISSION_REVISION_STALE: % is % on %',
        c.commission_ref, c.state, c.agreed_completion_date;
    END IF;
    IF NEW.revision_no <> (SELECT COALESCE(max(revision_no), 0) + 1
          FROM app.commission_revision WHERE commission_id = NEW.commission_id) THEN
      RAISE EXCEPTION 'KLK.COMMISSION_REVISION_SEQ: revision %', NEW.revision_no;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.outcome <> 'pending' THEN
    RAISE EXCEPTION 'KLK.COMMISSION_REVISION_DECIDED: revision % is %',
      OLD.revision_no, OLD.outcome;
  END IF;
  IF (NEW.commission_id, NEW.revision_no, NEW.previous_completion_date,
      NEW.proposed_completion_date, NEW.reason_code, NEW.proposed_at)
     IS DISTINCT FROM
     (OLD.commission_id, OLD.revision_no, OLD.previous_completion_date,
      OLD.proposed_completion_date, OLD.reason_code, OLD.proposed_at) THEN
    RAISE EXCEPTION 'KLK.COMMISSION_REVISION_PINNED: revision %', OLD.revision_no;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER commission_revision_guard BEFORE INSERT OR UPDATE
  ON app.commission_revision
  FOR EACH ROW EXECUTE FUNCTION app.commission_revision_guard();
CREATE TRIGGER commission_revision_ao BEFORE DELETE OR TRUNCATE
  ON app.commission_revision
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();

-- Pieces are bound while the commission is accepted, never later.
CREATE FUNCTION app.commission_piece_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE st text;
BEGIN
  SELECT state INTO st FROM app.commission WHERE commission_id = NEW.commission_id;
  IF st IS DISTINCT FROM 'accepted' AND st IS NOT NULL THEN
    RAISE EXCEPTION 'KLK.COMMISSION_PIECE_UNEARNED: % is %', NEW.commission_id, st;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER commission_piece_guard BEFORE INSERT ON app.commission_piece
  FOR EACH ROW EXECUTE FUNCTION app.commission_piece_guard();
CREATE TRIGGER commission_piece_ao BEFORE UPDATE OR DELETE OR TRUNCATE
  ON app.commission_piece FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['commission_guard', 'commission_ao'] LOOP
    EXECUTE format('ALTER TABLE app.commission ENABLE ALWAYS TRIGGER %I', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['commission_quote_guard', 'commission_quote_ao'] LOOP
    EXECUTE format('ALTER TABLE app.commission_quote ENABLE ALWAYS TRIGGER %I', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['commission_revision_guard', 'commission_revision_ao']
  LOOP
    EXECUTE format('ALTER TABLE app.commission_revision ENABLE ALWAYS TRIGGER %I',
                   t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['commission_piece_guard', 'commission_piece_ao'] LOOP
    EXECUTE format('ALTER TABLE app.commission_piece ENABLE ALWAYS TRIGGER %I', t);
  END LOOP;
END $$;

CREATE INDEX commission_by_state ON app.commission (state, requested_at)
  WHERE state IN ('requested', 'quoted', 'accepted', 'in_production');


-- 7 · The outbox: DM-00 §15's primitive, verbatim, and its 2.2 topic rule.
CREATE TABLE app.outbox (
  outbox_id      bigint      GENERATED ALWAYS AS IDENTITY,
  event_id       uuid        NOT NULL,   -- the consumer's dedup key (§16)
  aggregate_type text        NOT NULL,
  aggregate_id   text        NOT NULL,   -- display ID = Kafka partition key (§6)
  event_type     text        NOT NULL,
  event_version  integer     NOT NULL DEFAULT 1,
  topic          text        NOT NULL,
  envelope       jsonb       NOT NULL,   -- the complete §16 envelope, ready to publish
  status         text        NOT NULL DEFAULT 'unsent',
  attempt_count  integer     NOT NULL DEFAULT 0,
  last_error     text        NULL,
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at        timestamptz NULL,
  CONSTRAINT outbox_pk PRIMARY KEY (outbox_id),
  CONSTRAINT outbox_event_uq UNIQUE (event_id),
  CONSTRAINT outbox_status CHECK (status IN ('unsent','sent','parked')),
  CONSTRAINT outbox_sent_at CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  CONSTRAINT outbox_topic CHECK (topic = 'kalakar.demand.commission.v1'
    OR (topic = 'kalakar.platform.audit.v1'
        AND event_type = 'AuditRecorded' AND aggregate_type = 'audit_record'
        AND aggregate_id ~ '^audit_[0-7][0-9A-HJKMNP-TV-Z]{25}$')),
  -- On its own topic: six events, each keyed by the commission (§11).
  CONSTRAINT outbox_commission_vocabulary
    CHECK (topic <> 'kalakar.demand.commission.v1' OR event_type IN
    ('CommissionRequested', 'CommissionQuoted', 'CommissionAccepted',
     'CommissionDateRevised', 'CommissionCompleted', 'CommissionClosed')),
  CONSTRAINT outbox_commission_keyed
    CHECK (topic <> 'kalakar.demand.commission.v1'
    OR (aggregate_type = 'commission'
        AND aggregate_id ~ '^comm_[0-7][0-9A-HJKMNP-TV-Z]{25}$'))
);

-- Partial index: the sweep only ever looks at unsent rows, so sent rows do not
-- bloat it. Ordered by aggregate then id, which is the sweep's exact order.
CREATE INDEX outbox_sweep ON app.outbox (aggregate_id, outbox_id) WHERE status = 'unsent';


-- 8 · The consumer-side dedup table: DM-00 §15's 1.6 form, verbatim.
CREATE TABLE app.processed_event (
  consumer_group text        COLLATE "C" NOT NULL,
  event_id       uuid        NOT NULL,
  topic          text        COLLATE "C" NOT NULL,
  processed_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT processed_event_pk PRIMARY KEY (consumer_group, event_id),
  CONSTRAINT processed_event_uuidv7 CHECK (substr(event_id::text, 15, 1) = '7'),
  -- Local: a group is this engine's own (DM-15, DM-16).
  CONSTRAINT processed_event_own_group
    CHECK (consumer_group ~ '^eng_commission\.[a-z_]+$')
) PARTITION BY RANGE (event_id);
-- one partition per IST month: FROM uuidv7_floor(first midnight) TO uuidv7_floor(next)


-- 9 · The monthly factory. Every partitioned family gets its month, its
-- grants, its guards set ENABLE ALWAYS and its names repaired in one call.
CREATE FUNCTION app.add_month(m date) RETURNS void LANGUAGE plpgsql AS $$
DECLARE lo uuid := app.uuidv7_floor(m::timestamp AT TIME ZONE 'Asia/Kolkata');
        hi uuid := app.uuidv7_floor((m + interval '1 month')::timestamp
                                    AT TIME ZONE 'Asia/Kolkata');
        s  text := to_char(m, 'YYYY_MM');
        t  text;
BEGIN
  IF m <> date_trunc('month', m)::date THEN
    RAISE EXCEPTION 'KLK.PARTITION_NOT_A_MONTH: %', m;
  END IF;
  EXECUTE format('CREATE TABLE app.%I PARTITION OF app.processed_event '
                 'FOR VALUES FROM (%L) TO (%L)', 'processed_event_' || s, lo, hi);
  EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_eng_commission_app',
                 'processed_event_' || s);
  PERFORM app.name_partition_indexes('processed_event');
END $$;
REVOKE EXECUTE ON FUNCTION app.add_month(date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION app.name_partition_indexes(text) FROM PUBLIC;

-- Revision 1.1: seventeen months, to December 2027 (v1.0 stopped at January
-- 2027). Operations is paged when the newest bound is within sixty days.
SELECT app.add_month(m::date) FROM generate_series(date '2026-08-01',
  date '2027-12-01', interval '1 month') m;


-- 10 · Grants. The app reads reference data, writes what it decides,
-- and changes only the columns a decision moves (DM-00 §11).
GRANT SELECT, INSERT ON app.rule_version TO kalakar_eng_commission_app;
GRANT UPDATE (status, effective_to, approved_by) ON app.rule_version
  TO kalakar_eng_commission_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.outbox TO kalakar_eng_commission_app;
GRANT SELECT, INSERT ON app.processed_event TO kalakar_eng_commission_app;
GRANT SELECT ON app.saga_kind, app.saga_step_definition,
  app.compensation_action, app.saga_transition TO kalakar_eng_commission_app;
GRANT SELECT, INSERT ON app.saga_instance TO kalakar_eng_commission_app;
GRANT UPDATE (current_step, current_step_kind, status, status_reason_code,
  deadline_at, ended_at) ON app.saga_instance TO kalakar_eng_commission_app;
GRANT SELECT, INSERT ON app.saga_step TO kalakar_eng_commission_app;
GRANT UPDATE (outcome, reason_code, response, ended_at) ON app.saga_step
  TO kalakar_eng_commission_app;
GRANT SELECT, INSERT ON app.compensation_log TO kalakar_eng_commission_app;
GRANT SELECT ON app.exception_queue TO kalakar_eng_commission_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.compensation_log
  FROM PUBLIC, kalakar_eng_commission_app, kalakar_eng_commission_migrator;
GRANT SELECT ON app.commission_transition TO kalakar_eng_commission_app;
GRANT SELECT ON app.kill_switch TO kalakar_eng_commission_app;
GRANT UPDATE (is_engaged, engaged_reason, changed_by, changed_at)
  ON app.kill_switch TO kalakar_eng_commission_app;
GRANT SELECT, INSERT ON app.commission TO kalakar_eng_commission_app;
GRANT UPDATE (state, state_reason_code, order_ref, accepted_attempt_no,
  agreed_completion_date, accepted_at, completed_at, closed_at)
  ON app.commission TO kalakar_eng_commission_app;
GRANT SELECT, INSERT ON app.commission_quote TO kalakar_eng_commission_app;
GRANT UPDATE (outcome, outcome_reason_code, responded_at,
  payout_per_unit_minor, shop_price_per_unit_minor, pricing_rule_ref,
  completion_date, materials_advance_minor)
  ON app.commission_quote TO kalakar_eng_commission_app;
GRANT SELECT, INSERT ON app.commission_revision TO kalakar_eng_commission_app;
GRANT UPDATE (outcome, decided_at, decided_by)
  ON app.commission_revision TO kalakar_eng_commission_app;
GRANT SELECT, INSERT ON app.commission_piece TO kalakar_eng_commission_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.commission_piece
  FROM PUBLIC, kalakar_eng_commission_app, kalakar_eng_commission_migrator;

RESET ROLE;
