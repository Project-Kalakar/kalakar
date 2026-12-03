-- DM-18 Engines & Event Catalogue · DM-18_behavioural_tests.sql
-- Run as a superuser with psql after DM-18_schema.sql, against the six
-- databases it builds. Each section installs the harness in its database,
-- runs its assertions and prints a RESULT line. The suite is not
-- idempotent: rebuild before every run (DM-08's lesson).
\pset tuples_only on
\pset format unaligned

-- ===========================================================================
-- Harness · kalakar_eng_order (ENG-01). Owned by the superuser running the
-- suite; nothing here is granted to the application role.
-- ===========================================================================
\connect kalakar_eng_order
SET client_min_messages = warning;
CREATE EXTENSION IF NOT EXISTS dblink;
CREATE SCHEMA t;
CREATE TABLE t.result (n serial, id text NOT NULL, ok boolean NOT NULL,
                       detail text);
-- A refusal whose rerun (constraint dropped) is refused by something else is
-- a failure unless its second line of defence is documented here.
CREATE TABLE t.second_cause (id text PRIMARY KEY, cause text NOT NULL);

CREATE FUNCTION t.role(r text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN r IN ('app', 'owner', 'migrator')
              THEN 'kalakar_eng_order_' || r ELSE r END
$$;

-- Fixture IDs: deterministic UUIDv7s pinned to this month's first IST
-- midnight, n milliseconds after it. Never the clock (DM-14's lesson).
CREATE FUNCTION t.base_ms() RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT (extract(epoch FROM date_trunc('month',
            clock_timestamp() AT TIME ZONE 'Asia/Kolkata')
            AT TIME ZONE 'Asia/Kolkata') * 1000)::bigint
$$;
CREATE FUNCTION t.u(n bigint) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-7000-8'
          || substr(r, 1, 3) || '-' || substr(r, 4, 12))::uuid
    FROM (SELECT lpad(to_hex(t.base_ms() + n), 12, '0') AS h,
                 lpad(to_hex(n), 15, '0') AS r) x
$$;
CREATE FUNCTION t.ev(n bigint) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-7000-9'
          || substr(r, 1, 3) || '-' || substr(r, 4, 12))::uuid
    FROM (SELECT lpad(to_hex(t.base_ms() + n), 12, '0') AS h,
                 lpad(to_hex(n), 15, '0') AS r) x
$$;
CREATE FUNCTION t.ts(n bigint) RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT 'epoch'::timestamptz + (t.base_ms() + n) * interval '1 millisecond'
$$;
CREATE FUNCTION t.ref(p text, n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT p || '_' || app.crockford(t.u(n))
$$;
CREATE FUNCTION t.req(n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT 'req_' || app.crockford(t.u(n))
$$;
CREATE FUNCTION t.usr(n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT 'user_' || app.crockford(t.u(900000 + n))
$$;
CREATE FUNCTION t.tok(n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT 'tok_' || app.crockford(t.u(800000 + n))
$$;
CREATE FUNCTION t.today() RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date
$$;

-- An INSERT with an explicit column list built from the JSON's keys, so a
-- fixture never relies on column order (DM-05's lesson).
CREATE FUNCTION t.ins(tbl text, r jsonb) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT format('INSERT INTO app.%I (%s) SELECT %s FROM '
                'jsonb_populate_record(NULL::app.%I, %L::jsonb)',
                tbl, c, c, tbl, r)
    FROM (SELECT string_agg(quote_ident(k), ', ' ORDER BY k) AS c
            FROM jsonb_object_keys(r) k) x
$$;

-- Run sql as a role, fire deferred checks, always roll back.
CREATE FUNCTION t.attempt(sql text, role text,
                          OUT st text, OUT con text, OUT msg text)
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    IF role <> 'postgres' THEN
      EXECUTE format('SET LOCAL ROLE %I', t.role(role));
    END IF;
    EXECUTE sql;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION USING ERRCODE = 'T0000', MESSAGE = 'T.ROLLBACK';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, con = CONSTRAINT_NAME,
                            msg = MESSAGE_TEXT;
  END;
  IF st = 'T0000' THEN st := NULL; con := NULL; msg := NULL; END IF;
END $$;

CREATE FUNCTION t.is_constraint(expect text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT expect !~ '^KLK\.' AND expect !~ '^[0-9A-Z]{5}$'
$$;

-- What answered: a constraint name, a KLK code, or a SQLSTATE.
CREATE FUNCTION t.answer(st text, con text, msg text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN COALESCE(con, '') <> '' THEN con
              WHEN msg ~ '^KLK\.' THEN split_part(msg, ':', 1)
              ELSE st END
$$;

CREATE FUNCTION t.matches(expect text, st text, con text, msg text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN expect ~ '^KLK\.' THEN split_part(msg, ':', 1) = expect
              WHEN expect ~ '^[0-9A-Z]{5}$' THEN st = expect
              ELSE COALESCE(con, '') = expect END
$$;

-- The refusal audit, built in: drop the named constraint (its root, if it
-- is a partition's clone) and rerun. Acceptance means the constraint was the
-- sole cause; anything else is a second cause, and named.
CREATE FUNCTION t.rerun_without(expect text, sql text, role text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE c oid; rel regclass; nm text; ix oid; st text; cn text; m text;
        err text;
BEGIN
  BEGIN
    -- The root: an inherited CHECK has coninhcount > 0, a cloned key or
    -- foreign key a conparentid. Start from the least-inherited copy.
    SELECT oid INTO c FROM pg_constraint WHERE conname = expect
     ORDER BY coninhcount, conparentid LIMIT 1;
    IF c IS NOT NULL THEN
      WHILE (SELECT conparentid FROM pg_constraint WHERE oid = c) <> 0 LOOP
        c := (SELECT conparentid FROM pg_constraint WHERE oid = c);
      END LOOP;
      SELECT conrelid::regclass, conname INTO rel, nm FROM pg_constraint
       WHERE oid = c;
      EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I CASCADE', rel, nm);
    ELSE
      SELECT oid INTO ix FROM pg_class WHERE relname = expect AND relkind IN
        ('i', 'I');
      IF ix IS NULL THEN
        RAISE EXCEPTION 'T.NO_SUCH_CONSTRAINT %', expect;
      END IF;
      WHILE EXISTS (SELECT 1 FROM pg_inherits WHERE inhrelid = ix) LOOP
        ix := (SELECT inhparent FROM pg_inherits WHERE inhrelid = ix);
      END LOOP;
      EXECUTE format('DROP INDEX %s CASCADE', ix::regclass);
    END IF;
    BEGIN
      IF role <> 'postgres' THEN
        EXECUTE format('SET LOCAL ROLE %I', t.role(role));
      END IF;
      EXECUTE sql;
      SET CONSTRAINTS ALL IMMEDIATE;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, cn = CONSTRAINT_NAME,
                              m = MESSAGE_TEXT;
    END;
    RAISE EXCEPTION USING ERRCODE = 'T0000', MESSAGE = 'T.ROLLBACK';
  EXCEPTION
    WHEN SQLSTATE 'T0000' THEN NULL;
    WHEN OTHERS THEN err := SQLERRM;
  END;
  IF err IS NOT NULL THEN RETURN 'audit error: ' || err; END IF;
  IF st IS NULL THEN RETURN NULL; END IF;
  RETURN t.answer(st, cn, m);
END $$;

CREATE FUNCTION t.verdict_no(id text, expect text, sql text, role text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE a record; second text;
BEGIN
  a := t.attempt(sql, role);
  IF a.st IS NULL THEN RETURN 'accepted'; END IF;
  IF NOT t.matches(expect, a.st, a.con, a.msg) THEN
    RETURN 'refused by ' || t.answer(a.st, a.con, a.msg) || ' — '
           || left(a.msg, 140);
  END IF;
  IF t.is_constraint(expect) THEN
    second := t.rerun_without(expect, sql, role);
    IF second IS NOT NULL AND NOT EXISTS (SELECT 1 FROM t.second_cause s
         WHERE s.id = verdict_no.id AND s.cause = second) THEN
      RETURN 'second cause: ' || second;
    END IF;
  END IF;
  RETURN 'pass';
END $$;

CREATE FUNCTION t.no(id text, expect text, sql text, role text DEFAULT 'app')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v text := t.verdict_no(id, expect, sql, role);
BEGIN
  INSERT INTO t.result (id, ok, detail)
  VALUES (id, v = 'pass', CASE WHEN v = 'pass' THEN expect ELSE v END);
END $$;

CREATE FUNCTION t.verdict_ok(sql text, role text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE a record;
BEGIN
  a := t.attempt(sql, role);
  RETURN CASE WHEN a.st IS NULL THEN 'pass'
              ELSE 'refused by ' || t.answer(a.st, a.con, a.msg) || ' — '
                   || left(a.msg, 140) END;
END $$;

CREATE FUNCTION t.ok(id text, sql text, role text DEFAULT 'app') RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v text := t.verdict_ok(sql, role);
BEGIN
  INSERT INTO t.result (id, ok, detail) VALUES (id, v = 'pass', v);
END $$;

-- A fact about the database, read as the superuser.
CREATE FUNCTION t.check(id text, cond text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE b boolean;
BEGIN
  EXECUTE 'SELECT (' || cond || ')::boolean' INTO b;
  INSERT INTO t.result (id, ok, detail)
  VALUES (id, COALESCE(b, false), CASE WHEN b THEN 'holds' ELSE cond END);
EXCEPTION WHEN OTHERS THEN
  INSERT INTO t.result (id, ok, detail) VALUES (id, false, SQLERRM);
END $$;

-- The harness shown a wrong expectation must report it as a failure.
CREATE FUNCTION t.z(id text, verdict text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO t.result (id, ok, detail)
  VALUES (id, verdict <> 'pass', 'checker said: ' || verdict);
END $$;

-- Persistent setup, as a role. A failure is recorded, never silent.
CREATE FUNCTION t.exec(sql text, role text DEFAULT 'app') RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF role <> 'postgres' THEN
    EXECUTE format('SET LOCAL ROLE %I', t.role(role));
  END IF;
  EXECUTE sql;
  RESET ROLE;
EXCEPTION WHEN OTHERS THEN
  INSERT INTO t.result (id, ok, detail)
  VALUES ('SETUP', false, left(sql, 160) || ' :: ' || SQLERRM);
END $$;

-- DM-00 §11's four gates, run against the built schema.
CREATE FUNCTION t.gate1(tables text[]) RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM information_schema.role_table_grants g
    LEFT JOIN pg_roles r ON r.rolname = g.grantee
   WHERE g.table_schema = 'app'
     AND g.privilege_type IN ('UPDATE', 'DELETE', 'TRUNCATE')
     AND (g.table_name = ANY (tables) OR g.table_name IN (
          SELECT c.relname FROM pg_inherits i
            JOIN pg_class c ON c.oid = i.inhrelid
            JOIN pg_class p ON p.oid = i.inhparent
           WHERE p.relnamespace = 'app'::regnamespace
             AND p.relname = ANY (tables)))
     AND (g.grantee = 'PUBLIC' OR r.rolcanlogin)
$$;
CREATE FUNCTION t.gate2() RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM pg_class c
    JOIN pg_roles r ON r.oid = c.relowner
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'app' AND r.rolcanlogin
$$;
-- Gate 3: every relation listed carries every trigger listed, ENABLE ALWAYS;
-- and no user trigger in the schema is in any other state.
CREATE FUNCTION t.gate3(guards text[]) RETURNS bigint LANGUAGE sql AS $$
  SELECT (SELECT count(*) FROM unnest(guards) g
           WHERE NOT EXISTS (SELECT 1 FROM pg_trigger tr
                   JOIN pg_class c ON c.oid = tr.tgrelid
                  WHERE c.relnamespace = 'app'::regnamespace
                    AND c.relname || '.' || tr.tgname = g
                    AND tr.tgenabled = 'A'))
       + (SELECT count(*) FROM pg_trigger tr JOIN pg_class c ON c.oid = tr.tgrelid
           WHERE c.relnamespace = 'app'::regnamespace AND NOT tr.tgisinternal
             AND tr.tgenabled <> 'A')
$$;
-- Gate 4, widened: PostgreSQL numbers a second generated name (_fkey1).
CREATE FUNCTION t.gate4(pat text DEFAULT '(_check|_key|_pkey|_fkey)[0-9]*$')
RETURNS bigint LANGUAGE sql AS $$
  SELECT (SELECT count(*) FROM pg_constraint c
            JOIN pg_class tb ON tb.oid = c.conrelid
           WHERE tb.relnamespace = 'app'::regnamespace
             AND c.contype IN ('c','u','p','f','x') AND c.conname ~ pat)
       + (SELECT count(*) FROM pg_class i
           WHERE i.relnamespace = 'app'::regnamespace AND i.relkind IN ('i','I')
             AND i.relname ~ replace(pat, '|_fkey', '|_idx'))
$$;

-- Coverage: every constraint and KLK code in the schema should be some
-- assertion's expected answer. Listed after the run, not counted.
CREATE VIEW t.uncovered AS
  SELECT c.conname AS name FROM pg_constraint c
    JOIN pg_class tb ON tb.oid = c.conrelid
   WHERE tb.relnamespace = 'app'::regnamespace AND c.conparentid = 0
     AND c.contype IN ('c', 'u', 'f', 'x', 'p')
     AND NOT EXISTS (SELECT 1 FROM t.result r WHERE r.detail = c.conname)
  UNION
  SELECT DISTINCT k FROM pg_proc p
   CROSS JOIN LATERAL regexp_matches(p.prosrc, '(KLK\.[A-Z_]+)', 'g') m(a)
   CROSS JOIN LATERAL (SELECT m.a[1] AS k) x
   WHERE p.pronamespace = 'app'::regnamespace
     AND NOT EXISTS (SELECT 1 FROM t.result r WHERE r.detail = x.k);


-- Fixture builders. Each returns one valid row as an INSERT; a refusal
-- changes one field of it (DM-13's base-row method).
CREATE FUNCTION t.saga(n bigint, typ text, bkey text, o jsonb DEFAULT '{}')
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT t.ins('saga_instance', jsonb_build_object(
    'saga_id', t.u(n), 'saga_ref', 'saga_' || app.crockford(t.u(n)),
    'engine_id', 'ENG-01', 'saga_type', typ, 'correlation_id', t.req(n),
    'business_key', bkey,
    'business_key_pattern', (SELECT business_key_pattern FROM app.saga_kind k
                              WHERE k.saga_type = typ),
    'current_step', (SELECT step_name FROM app.saga_step_definition d
                      WHERE d.saga_type = typ AND d.step_kind = 'forward'
                      ORDER BY ctid LIMIT 1),
    'current_step_kind', 'forward', 'status', 'running',
    'rule_version_id', '019fb970-b840-7000-8000-000000000001'::uuid, 'rule_set', 'fulfilment.policy', 'rule_version_no', 1) || o)
$$;
CREATE FUNCTION t.step(sn bigint, seq int, name text, att int DEFAULT 1,
                       o jsonb DEFAULT '{}') RETURNS text LANGUAGE sql STABLE AS $$
  SELECT t.ins('saga_step', jsonb_build_object(
    'saga_id', t.u(sn), 'saga_ref', 'saga_' || app.crockford(t.u(sn)),
    'saga_type', (SELECT saga_type FROM app.saga_instance WHERE saga_id = t.u(sn)),
    'step_seq', seq, 'step_name', name, 'step_attempt', att, 'outcome', 'pending',
    'idempotency_key', 'saga_' || app.crockford(t.u(sn)) || ':' || name || ':'
                       || att) || o)
$$;
CREATE FUNCTION t.comp(n bigint, sn bigint, seq int, action text,
                       o jsonb DEFAULT '{}') RETURNS text LANGUAGE sql STABLE AS $$
  SELECT t.ins('compensation_log', jsonb_build_object(
    'compensation_id', t.u(n), 'saga_id', t.u(sn), 'for_step_seq', seq,
    'saga_type', (SELECT saga_type FROM app.saga_instance WHERE saga_id = t.u(sn)),
    'action', action, 'reason_code', 'QC.MATERIAL_MISMATCH',
    'outcome', 'succeeded', 'actor', 'system:eng_order.orchestrator') || o)
$$;
CREATE FUNCTION t.sid(n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT quote_literal(t.u(n))
$$;


CREATE FUNCTION t.v4(n bigint) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT replace(t.u(n)::text, '-7000-', '-4000-')::uuid
$$;
CREATE FUNCTION t.rv(n bigint, o jsonb DEFAULT '{}') RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT t.ins('rule_version', jsonb_build_object(
    'rule_version_id', t.u(n), 'rule_set', 'fulfilment.policy', 'version_no', n,
    'effective_from', '2027-01-01T00:00:00+05:30',
    'body', (SELECT body FROM app.rule_version WHERE version_no = 1),
    'status', 'draft', 'created_by', t.usr(1)) || o)
$$;
-- The seed body with one key replaced.
CREATE FUNCTION t.body(k text, v jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_set(body, ARRAY[k], v) FROM app.rule_version WHERE version_no = 1
$$;


CREATE FUNCTION t.ob(n bigint, o jsonb DEFAULT '{}') RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT t.ins('outbox', jsonb_build_object(
    'event_id', t.ev(n), 'aggregate_type', 'audit_record',
    'aggregate_id', t.ref('audit', 3000 + n), 'event_type', 'AuditRecorded',
    'topic', 'kalakar.platform.audit.v1', 'envelope', '{}'::jsonb) || o)
$$;
CREATE FUNCTION t.pe(n bigint, grp text DEFAULT 'eng_order.test',
                     o jsonb DEFAULT '{}') RETURNS text LANGUAGE sql STABLE AS $$
  SELECT t.ins('processed_event', jsonb_build_object(
    'consumer_group', grp, 'event_id', t.ev(n),
    'topic', 'kalakar.demand.order.v1') || o)
$$;


-- ============================ ENG-01 · Order Fulfilment ======================
-- Z · the checker, shown six wrong expectations, must call each a failure.
SELECT t.exec(t.saga(1, 'consumer_order', t.ref('order', 5001)));
SELECT t.z('Z01', t.verdict_no('Z01', 'saga_instance_engine',
  t.saga(2, 'consumer_order', t.ref('corpord', 5002)), 'app'));
SELECT t.z('Z02', t.verdict_no('Z02', 'saga_instance_key_uq',
  t.saga(3, 'consumer_order', t.ref('order', 5003)), 'app'));
SELECT t.z('Z03', t.verdict_ok(t.saga(4, 'consumer_order', t.ref('order', 5001)),
  'app'));
-- Two causes: a key of the wrong form and a malformed correlation ID. The
-- first fires; the audit drops it and finds the second.
SELECT t.z('Z04', t.verdict_no('Z04', 'saga_instance_business_key_form',
  t.saga(5, 'consumer_order', t.ref('corpord', 5005), '{"correlation_id": "x"}'),
  'app'));
SELECT t.z('Z05', t.verdict_no('Z05', 'KLK.SAGA_TERMINAL',
  t.saga(6, 'consumer_order', t.ref('order', 5006), '{"status": "awaiting"}'),
  'app'));
SELECT t.z('Z06', t.verdict_no('Z06', '23514',
  $q$DELETE FROM app.saga_instance$q$, 'app'));
SELECT t.z('Z07', t.verdict_no('Z07', 'saga_instance_business_key_form',
  $q$UPDATE app.saga_instance SET business_key = 'x'$q$, 'app'));
-- And a sound refusal is a pass, so the self-test is not a checker that
-- fails everything.
SELECT t.check('Z08', $c$t.verdict_no('Z08', 'saga_instance_key_uq',
  t.saga(7, 'consumer_order', t.ref('order', 5001)), 'app') = 'pass'$c$);
-- Two implementations of the display-ID encoder agree (Python: 01H455VB4…).
SELECT t.check('X01', $c$app.crockford('01890a5d-ac96-7ab2-80e2-4536629c90de')
  = '01H455VB4PFAS81RJ56SH9S46Y'$c$);
SELECT t.check('X02', $c$(SELECT bool_and(app.crockford(t.u(n)) ~ '^[0-7]')
  FROM generate_series(1, 500) n)$c$);

-- B · one valid row per table, each accepted as the application role
SELECT t.ok('B01', t.saga(10, 'consumer_order', t.ref('order', 5010)));
SELECT t.exec(t.step(1, 1, 'await_payment'));
SELECT t.ok('B02', t.step(1, 2, 'confirm_reservations'));
SELECT t.ok('B03', t.comp(1001, 1, 1, 'notify_customer'));
SELECT t.check('B04', $c$(SELECT count(*) FROM app.saga_kind) = 1
  AND (SELECT count(*) FROM app.saga_step_definition) = 28
  AND (SELECT count(*) FROM app.compensation_action) = 13
  AND (SELECT count(*) FROM app.saga_transition) = 12$c$);

-- S · saga_instance
SELECT t.no('S01', 'KLK.SAGA_BIRTH', t.saga(11, 'consumer_order',
  t.ref('order', 5011), '{"status": "awaiting"}'));
SELECT t.no('S02', 'KLK.SAGA_RULE_NOT_IN_FORCE', t.saga(12, 'consumer_order',
  t.ref('order', 5012), '{"started_at": "2026-07-01T00:00:00+05:30"}'));
SELECT t.no('S03', 'saga_instance_key_uq',
  t.saga(13, 'consumer_order', t.ref('order', 5001)));
SELECT t.no('S04', 'saga_instance_ref_encodes_id', t.saga(14, 'consumer_order',
  t.ref('order', 5014), jsonb_build_object('saga_ref', t.ref('saga', 99))));
SELECT t.no('S05', 'saga_instance_business_key_form',
  t.saga(15, 'consumer_order', t.ref('corpord', 5015)));
SELECT t.no('S06', 'saga_instance_kind_fk', t.saga(16, 'consumer_order',
  t.ref('order', 5016), '{"business_key_pattern": "^.*$"}'));
SELECT t.no('S07', 'saga_instance_step_fk', t.saga(17, 'consumer_order',
  t.ref('order', 5017), '{"current_step": "teleport"}'));
SELECT t.no('S08', 'saga_instance_rule_version_fk', t.saga(18, 'consumer_order',
  t.ref('order', 5018), '{"rule_version_no": 2}'));
SELECT t.no('S09', 'saga_instance_engine', t.saga(19, 'consumer_order',
  t.ref('order', 5019), '{"engine_id": "ENG-02"}'));
SELECT t.no('S10', 'saga_instance_correlation_format', t.saga(20,
  'consumer_order', t.ref('order', 5020), '{"correlation_id": "abc"}'));
SELECT t.no('S11', 'saga_instance_id_is_v7', t.saga(21, 'consumer_order',
  t.ref('order', 5021), jsonb_build_object('saga_id', t.v4(21),
  'saga_ref', 'saga_' || app.crockford(t.v4(21)))));
SELECT t.no('S12', 'saga_instance_deadline_after_start', t.saga(22,
  'consumer_order', t.ref('order', 5022), '{"deadline_at": "2020-01-01T00:00Z"}'));
-- The status CHECK sits behind the guard, which refuses any birth but
-- running; it is proved with the guard disabled (DM-07's rule).
SELECT t.no('S13', 'saga_instance_status', 'ALTER TABLE app.saga_instance '
  || 'DISABLE TRIGGER saga_instance_guard; ' || t.saga(23, 'consumer_order',
  t.ref('order', 5023), '{"status": "paused"}'), 'postgres');
SELECT t.no('S14', 'saga_instance_terminal_has_end', $q$UPDATE app.saga_instance
  SET status = 'completed' WHERE saga_id = $q$ || t.sid(1));
SELECT t.no('S15', 'saga_instance_reason_required', $q$UPDATE app.saga_instance
  SET status = 'failed', ended_at = clock_timestamp() WHERE saga_id = $q$
  || t.sid(1));
SELECT t.no('S16', 'saga_instance_reason_only_when_explained',
  $q$UPDATE app.saga_instance SET status_reason_code = 'FULFIL.LATE'
  WHERE saga_id = $q$ || t.sid(1));
SELECT t.no('S17', 'saga_instance_reason_format', $q$UPDATE app.saga_instance
  SET status = 'compensating', current_step = 'refund_payment',
      current_step_kind = 'compensation', status_reason_code = 'CORPFLOW.LATE'
  WHERE saga_id = $q$ || t.sid(1));
SELECT t.no('S18', 'saga_instance_compensating_at_compensation',
  $q$UPDATE app.saga_instance SET status = 'compensating',
  status_reason_code = 'FULFIL.QC_FAILED' WHERE saga_id = $q$ || t.sid(1));
SELECT t.no('S19', 'saga_instance_forward_at_forward', $q$UPDATE app.saga_instance
  SET current_step = 'refund_payment', current_step_kind = 'compensation'
  WHERE saga_id = $q$ || t.sid(1));
SELECT t.no('S20', 'saga_instance_open_has_no_end', $q$UPDATE app.saga_instance
  SET ended_at = clock_timestamp() WHERE saga_id = $q$ || t.sid(1));
SELECT t.no('S21', 'saga_instance_end_after_start', $q$UPDATE app.saga_instance
  SET status = 'completed', ended_at = '2020-01-01T00:00Z' WHERE saga_id = $q$
  || t.sid(1));
SELECT t.no('S22', 'saga_instance_step_fk', $q$UPDATE app.saga_instance
  SET current_step = 'refund_payment' WHERE saga_id = $q$ || t.sid(1));
SELECT t.no('S23', '42501', $q$UPDATE app.saga_instance
  SET business_key = 'order_x' WHERE saga_id = $q$ || t.sid(1));
SELECT t.no('S24', 'KLK.SAGA_PINNED', $q$UPDATE app.saga_instance
  SET rule_version_no = 1, started_at = started_at - interval '1 day'
  WHERE saga_id = $q$ || t.sid(1), 'owner');
SELECT t.exec(t.saga(2, 'consumer_order', t.ref('order', 5002)));
SELECT t.exec($q$UPDATE app.saga_instance SET status = 'awaiting'
  WHERE saga_id = $q$ || t.sid(2));
SELECT t.no('S25', 'KLK.SAGA_TRANSITION', $q$UPDATE app.saga_instance
  SET status = 'completed', ended_at = clock_timestamp() WHERE saga_id = $q$
  || t.sid(2));
SELECT t.exec(t.saga(3, 'consumer_order', t.ref('order', 5003)));
SELECT t.exec($q$UPDATE app.saga_instance SET status = 'completed',
  current_step = 'await_return_window', ended_at = clock_timestamp()
  WHERE saga_id = $q$ || t.sid(3));
SELECT t.no('S26', 'KLK.SAGA_TERMINAL', $q$UPDATE app.saga_instance
  SET status = 'failed', status_reason_code = 'FULFIL.LATE' WHERE saga_id = $q$
  || t.sid(3));
SELECT t.no('S27', '42501', $q$DELETE FROM app.saga_instance$q$);
SELECT t.no('S28', 'KLK.APPEND_ONLY', $q$DELETE FROM app.saga_instance$q$, 'owner');
SELECT t.check('S29', $c$(SELECT updated_at > started_at FROM app.saga_instance
  WHERE saga_id = t.u(2))$c$);
-- A compensation that resolves resumes the forward path (§18's edges).
SELECT t.ok('S30', $q$UPDATE app.saga_instance SET status = 'compensating',
  current_step = 'find_sibling', current_step_kind = 'compensation',
  status_reason_code = 'FULFIL.QC_FAILED' WHERE saga_id = $q$ || t.sid(1)
  || $q$; UPDATE app.saga_instance SET status = 'running',
  current_step = 'await_quality_check', current_step_kind = 'forward',
  status_reason_code = NULL WHERE saga_id = $q$ || t.sid(1));

-- T · saga_step: written pending, updated once, keyed by derivation
SELECT t.no('T01', 'KLK.SAGA_STEP_BIRTH', t.step(1, 2, 'confirm_reservations', 1,
  '{"outcome": "succeeded", "ended_at": "2026-12-01T00:00Z"}'));
SELECT t.no('T02', 'saga_step_key_is_derived', t.step(1, 2,
  'confirm_reservations', 1, '{"idempotency_key": "4b1d-random"}'));
SELECT t.no('T03', 'saga_step_idem_uq', t.step(1, 2, 'await_payment'));
SELECT t.no('T04', 'KLK.SAGA_STEP_SEQ', t.step(1, 5, 'confirm_reservations'));
SELECT t.no('T05', 'KLK.SAGA_STEP_ATTEMPT_UNEARNED',
  t.step(1, 2, 'await_payment', 2));
SELECT t.ok('T06', $q$UPDATE app.saga_step SET outcome = 'failed',
  reason_code = 'PAY.DECLINED', ended_at = clock_timestamp()
  WHERE step_seq = 1 AND saga_id = $q$ || t.sid(1) || '; '
  || t.step(1, 2, 'await_payment', 2));
SELECT t.no('T07', 'saga_step_definition_fk', t.step(1, 2, 'teleport'));
SELECT t.no('T08', 'saga_step_saga_fk', t.step(1, 2, 'confirm_reservations', 1,
  jsonb_build_object('saga_ref', t.ref('saga', 77), 'idempotency_key',
  t.ref('saga', 77) || ':confirm_reservations:1')));
SELECT t.no('T09', 'saga_step_decided_has_end', $q$UPDATE app.saga_step
  SET outcome = 'succeeded' WHERE saga_id = $q$ || t.sid(1));
SELECT t.no('T10', 'saga_step_unsuccessful_explained', $q$UPDATE app.saga_step
  SET outcome = 'failed', ended_at = clock_timestamp() WHERE saga_id = $q$
  || t.sid(1));
SELECT t.no('T11', 'saga_step_success_unexplained', $q$UPDATE app.saga_step
  SET outcome = 'succeeded', ended_at = clock_timestamp(), reason_code = 'PAY.OK'
  WHERE saga_id = $q$ || t.sid(1));
SELECT t.no('T12', 'saga_step_reason_format', $q$UPDATE app.saga_step
  SET outcome = 'failed', ended_at = clock_timestamp(), reason_code = 'declined'
  WHERE saga_id = $q$ || t.sid(1));
SELECT t.no('T13', 'saga_step_end_after_start', $q$UPDATE app.saga_step
  SET outcome = 'succeeded', ended_at = '2020-01-01T00:00Z' WHERE saga_id = $q$
  || t.sid(1));
SELECT t.no('T14', 'saga_step_outcome', $q$UPDATE app.saga_step
  SET outcome = 'abandoned', ended_at = clock_timestamp(), reason_code = 'PAY.X'
  WHERE saga_id = $q$ || t.sid(1));
SELECT t.no('T15', 'saga_step_pending_has_no_end', t.step(1, 2,
  'confirm_reservations', 1,
  jsonb_build_object('ended_at', clock_timestamp() + interval '1 day')));
SELECT t.no('T16', 'saga_step_attempt_positive',
  t.step(1, 2, 'confirm_reservations', 0));
SELECT t.no('T17', 'saga_step_seq_positive', 'ALTER TABLE app.saga_step '
  || 'DISABLE TRIGGER saga_step_guard; ' || t.step(1, 0, 'confirm_reservations'),
  'postgres');
SELECT t.exec(t.step(2, 1, 'await_payment'));
SELECT t.exec($q$UPDATE app.saga_step SET outcome = 'succeeded',
  ended_at = clock_timestamp() WHERE saga_id = $q$ || t.sid(2));
SELECT t.no('T18', 'KLK.SAGA_STEP_DECIDED', $q$UPDATE app.saga_step
  SET outcome = 'failed', reason_code = 'PAY.LATE' WHERE saga_id = $q$ || t.sid(2));
SELECT t.no('T19', '42501', $q$UPDATE app.saga_step SET request = '{}'
  WHERE saga_id = $q$ || t.sid(1));
SELECT t.no('T20', 'KLK.SAGA_STEP_PINNED', $q$UPDATE app.saga_step
  SET request = '{"retold": true}' WHERE saga_id = $q$ || t.sid(1), 'owner');
SELECT t.no('T21', 'KLK.SAGA_TERMINAL', t.step(3, 1, 'await_payment'));
SELECT t.no('T22', '42501', $q$DELETE FROM app.saga_step$q$);
SELECT t.no('T23', 'KLK.APPEND_ONLY', $q$DELETE FROM app.saga_step$q$, 'owner');
-- Resume after a crash: the pending row's key is recomputable from the row.
SELECT t.check('T24', $c$(SELECT bool_and(idempotency_key = saga_ref || ':'
  || step_name || ':' || step_attempt) FROM app.saga_step)$c$);

-- C · compensation_log: data, append-only, and a queue people resolve
SELECT t.no('C01', 'compensation_log_action_fk', t.comp(1002, 1, 1, 'teleport'));
SELECT t.no('C02', 'compensation_log_actor_format', t.comp(1003, 1, 1,
  'notify_customer', '{"actor": "system:eng_payout.scheduler"}'));
SELECT t.no('C03', 'compensation_log_reason_format', t.comp(1004, 1, 1,
  'notify_customer', '{"reason_code": "qc failed"}'));
SELECT t.no('C04', 'compensation_log_outcome', t.comp(1005, 1, 1,
  'notify_customer', '{"outcome": "maybe"}'));
SELECT t.no('C05', 'compensation_log_step_fk', t.comp(1006, 1, 9,
  'notify_customer'));
SELECT t.no('C06', 'compensation_log_id_is_v7', t.comp(1007, 1, 1,
  'notify_customer', jsonb_build_object('compensation_id', t.v4(1007))));
SELECT t.exec(t.comp(1010, 1, 1, 'notify_customer'));
SELECT t.no('C07', 'compensation_log_resolution_fk', t.comp(1011, 1, 1,
  'escalate_to_operations', jsonb_build_object('actor', t.usr(5),
  'resolves_compensation_id', t.u(1010))));
SELECT t.exec(t.comp(1012, 1, 1, 'pay_artisan_in_full',
  '{"outcome": "manual_required"}'));
SELECT t.check('C08', $c$(SELECT count(*) FROM app.compensation_log c
  WHERE c.outcome = 'manual_required' AND NOT EXISTS (SELECT 1
    FROM app.compensation_log r WHERE r.resolves_compensation_id
    = c.compensation_id)) = 1$c$);
SELECT t.no('C09', 'compensation_log_resolver_is_person', t.comp(1013, 1, 1,
  'pay_artisan_in_full', jsonb_build_object('resolves_compensation_id',
  t.u(1012))));
SELECT t.no('C10', 'compensation_log_resolution_decides', t.comp(1014, 1, 1,
  'pay_artisan_in_full', jsonb_build_object('actor', t.usr(5),
  'outcome', 'manual_required', 'resolves_compensation_id', t.u(1012))));
SELECT t.exec(t.comp(1015, 1, 1, 'pay_artisan_in_full', jsonb_build_object(
  'actor', t.usr(5), 'resolves_compensation_id', t.u(1012))));
SELECT t.no('C11', 'compensation_log_one_resolution_uq', t.comp(1016, 1, 1,
  'pay_artisan_in_full', jsonb_build_object('actor', t.usr(6),
  'resolves_compensation_id', t.u(1012))));
SELECT t.check('C12', $c$(SELECT count(*) FROM app.compensation_log c
  WHERE c.outcome = 'manual_required' AND NOT EXISTS (SELECT 1
    FROM app.compensation_log r WHERE r.resolves_compensation_id
    = c.compensation_id)) = 0$c$);
SELECT t.ok('C16', $q$SELECT count(*) FROM app.exception_queue$q$);
SELECT t.check('C17', '(SELECT count(*) FROM app.exception_queue) = 0');
-- Another saga's step cannot resolve this one's exception.
SELECT t.exec(t.comp(1018, 1, 1, 'pay_artisan_in_full',
  '{"outcome": "manual_required"}'));
SELECT t.no('C13', 'compensation_log_resolution_fk', t.comp(1017, 2, 1,
  'pay_artisan_in_full', jsonb_build_object('actor', t.usr(5),
  'resolves_compensation_id', t.u(1018))));
SELECT t.no('C14', '42501', $q$UPDATE app.compensation_log SET outcome = 'failed'$q$);
SELECT t.no('C15', 'KLK.APPEND_ONLY',
  $q$UPDATE app.compensation_log SET outcome = 'failed'$q$, 'owner');

-- W · DM-00 §18's worked example, run: QC fails after capture (F-03)
SELECT t.exec(t.saga(30, 'consumer_order', t.ref('order', 5030)));
SELECT t.exec(t.step(30, 1, 'await_quality_check'));
SELECT t.exec($q$UPDATE app.saga_step SET outcome = 'failed',
  reason_code = 'QC.MATERIAL_MISMATCH', ended_at = clock_timestamp()
  WHERE step_seq = 1 AND saga_id = $q$ || t.sid(30));
SELECT t.exec($q$UPDATE app.saga_instance SET status = 'compensating',
  current_step = 'find_sibling', current_step_kind = 'compensation',
  status_reason_code = 'FULFIL.QC_FAILED' WHERE saga_id = $q$ || t.sid(30));
SELECT t.exec(t.step(30, 2, 'find_sibling'));
SELECT t.exec($q$UPDATE app.saga_step SET outcome = 'succeeded',
  ended_at = clock_timestamp(), response = '{"sibling": "piece_01"}'
  WHERE step_seq = 2 AND saga_id = $q$ || t.sid(30));
SELECT t.exec(t.step(30, 3, 'offer_customer_choice'));
SELECT t.exec($q$UPDATE app.saga_instance SET current_step =
  'offer_customer_choice' WHERE saga_id = $q$ || t.sid(30));
SELECT t.exec(t.comp(1030, 30, 2, 'notify_customer_substitution_offered',
  '{"actor": "system:eng_order.qc_resolver"}'));
SELECT t.check('W01', $c$(SELECT status = 'compensating'
  AND current_step = 'offer_customer_choice' FROM app.saga_instance
  WHERE saga_id = t.u(30))$c$);
SELECT t.check('W02', $c$(SELECT count(*) FROM (SELECT action, count(*)
  FROM app.compensation_log WHERE saga_id = t.u(30) GROUP BY action) g) = 1$c$);
-- The buyer accepts the sibling; the piece goes through QC again, which is
-- the step's second run, earned by the first's failure.
SELECT t.ok('W03', $q$UPDATE app.saga_step SET outcome = 'succeeded',
  ended_at = clock_timestamp() WHERE step_seq = 3 AND saga_id = $q$ || t.sid(30)
  || '; ' || t.step(30, 4, 'substitute_sibling') || $q$;
  UPDATE app.saga_step SET outcome = 'succeeded', ended_at = clock_timestamp()
   WHERE step_seq = 4 AND saga_id = $q$ || t.sid(30) || $q$;
  UPDATE app.saga_instance SET status = 'running',
   current_step = 'await_quality_check', current_step_kind = 'forward',
   status_reason_code = NULL WHERE saga_id = $q$ || t.sid(30) || '; '
  || t.step(30, 5, 'await_quality_check', 2));

-- D · two checkouts, one order: two real sessions start the same saga
CREATE FUNCTION t.race() RETURNS text LANGUAGE plpgsql AS $$
DECLARE c text := 'host=/tmp port=5433 dbname=kalakar_eng_order '
                  'user=kalakar_eng_order_app';
        busy int; msg text; r record;
BEGIN
  PERFORM dblink_connect('r1', c);
  PERFORM dblink_connect('r2', c);
  PERFORM dblink_exec('r1', 'BEGIN');
  PERFORM dblink_exec('r1', t.saga(40, 'consumer_order', t.ref('order', 5040)));
  PERFORM dblink_send_query('r2', t.saga(41, 'consumer_order',
                                         t.ref('order', 5040)));
  PERFORM pg_sleep(0.5);
  busy := dblink_is_busy('r2');            -- waiting on r1's unique entry
  PERFORM dblink_exec('r1', 'COMMIT');
  WHILE dblink_is_busy('r2') = 1 LOOP PERFORM pg_sleep(0.05); END LOOP;
  FOR r IN SELECT * FROM dblink_get_result('r2', false) AS x(s text) LOOP
  END LOOP;
  msg := dblink_error_message('r2');
  PERFORM * FROM dblink_get_result('r2', false) AS x(s text);
  PERFORM dblink_disconnect('r1');
  PERFORM dblink_disconnect('r2');
  RETURN busy || '|' || msg;
END $$;
CREATE TABLE t.race_out AS SELECT t.race() AS v;
SELECT t.check('D01', $c$(SELECT split_part(v, '|', 1) = '1' FROM t.race_out)$c$);
SELECT t.check('D02', $c$(SELECT v ~ 'saga_instance_key_uq' FROM t.race_out)$c$);
SELECT t.check('D03', $c$(SELECT count(*) FROM app.saga_instance
  WHERE business_key = t.ref('order', 5040)) = 1$c$);

-- F · reference data: written by the migration, read by the app, and shaped
-- so that a terminal state can never be given an edge out of it.
SELECT t.no('F01', '42501', $q$INSERT INTO app.saga_kind VALUES ('gift_order',
  'ENG-01', 'fulfilment.policy', '^gift_.*$', 'x')$q$);
SELECT t.no('F02', 'saga_kind_engine', $q$INSERT INTO app.saga_kind VALUES
  ('gift_order', 'ENG-02', 'fulfilment.policy', '^gift_.*$', 'x')$q$, 'owner');
SELECT t.no('F03', 'saga_kind_rule_set', $q$INSERT INTO app.saga_kind VALUES
  ('gift_order', 'ENG-01', 'pricing.bands', '^gift_.*$', 'x')$q$, 'owner');
SELECT t.no('F04', 'saga_kind_type_format', $q$INSERT INTO app.saga_kind VALUES
  ('Gift-Order', 'ENG-01', 'fulfilment.policy', '^gift_.*$', 'x')$q$, 'owner');
SELECT t.no('F05', 'saga_kind_pattern_anchored', $q$INSERT INTO app.saga_kind
  VALUES ('gift_order', 'ENG-01', 'fulfilment.policy', 'gift_.*', 'x')$q$, 'owner');
SELECT t.no('F06', 'saga_step_definition_kind_fk', $q$INSERT INTO
  app.saga_step_definition VALUES ('gift_order', 'wrap', 'forward', NULL, 'x')$q$,
  'owner');
SELECT t.no('F07', 'saga_step_definition_step_kind', $q$INSERT INTO
  app.saga_step_definition VALUES ('consumer_order', 'wrap', 'rollback', NULL,
  'x')$q$, 'owner');
SELECT t.no('F08', 'saga_step_definition_name_format', $q$INSERT INTO
  app.saga_step_definition VALUES ('consumer_order', 'Wrap It', 'forward', NULL,
  'x')$q$, 'owner');
SELECT t.no('F09', 'saga_step_definition_service_format', $q$INSERT INTO
  app.saga_step_definition VALUES ('consumer_order', 'wrap', 'forward', 'SVC-9',
  'x')$q$, 'owner');
SELECT t.no('F10', 'compensation_action_kind_fk', $q$INSERT INTO
  app.compensation_action VALUES ('gift_order', 'unwrap', 'x')$q$, 'owner');
SELECT t.no('F11', 'compensation_action_format', $q$INSERT INTO
  app.compensation_action VALUES ('consumer_order', 'Un-wrap', 'x')$q$, 'owner');
SELECT t.no('F12', 'saga_transition_vocabulary', $q$INSERT INTO
  app.saga_transition VALUES ('completed', 'running')$q$, 'owner');
SELECT t.no('F13', 'saga_transition_moves', $q$INSERT INTO app.saga_transition
  VALUES ('running', 'running')$q$, 'owner');
SELECT t.no('F14', 'KLK.PARTITION_NOT_A_MONTH',
  $q$SELECT app.add_month('2027-02-15')$q$, 'owner');
SELECT t.no('F15', '42501', $q$SELECT app.add_month('2027-02-01')$q$);
SELECT t.ok('F16', $q$SELECT app.add_month('2028-01-01')$q$, 'owner');


-- R · rule_version: the seed, the namespace, two people, no overlap, no edits
SELECT t.check('R01', $c$EXISTS (SELECT 1 FROM app.rule_version
  WHERE version_no = 1 AND status = 'active' AND created_by = 'seed:DM-18'
    AND approved_by ~ '^source:' AND effective_to IS NULL)$c$);
SELECT t.no('R02', 'rule_version_namespace',
  t.rv(2, '{"rule_set": "gst.hsn"}'));
SELECT t.no('R03', 'rule_version_body_shape', t.rv(3, '{"body": {}}'));
SELECT t.no('R04', 'rule_version_two_people',
  t.rv(4, jsonb_build_object('approved_by', t.usr(1))));
SELECT t.no('R05', 'rule_version_no_overlap_ex', t.rv(5, jsonb_build_object(
  'status', 'active', 'approved_by', t.usr(2),
  'effective_from', '2026-09-01T00:00:00+05:30')));
SELECT t.no('R06', '42501', $q$UPDATE app.rule_version SET body = '{}'$q$);
SELECT t.ok('R07', t.rv(7));


SELECT t.no('R08', 'rule_version_source_approves_seed_only', t.rv(8,
  '{"approved_by": "source:blueprint-11"}'));
SELECT t.no('R09', 'rule_version_author_format', t.rv(9, '{"created_by": "alice"}'));
SELECT t.no('R10', 'rule_version_approver_format',
  t.rv(10, '{"approved_by": "bob"}'));
SELECT t.no('R11', 'rule_version_approval', t.rv(11, '{"status": "active",
  "effective_from": "2026-07-01T00:00:00+05:30",
  "effective_to": "2026-08-01T00:00:00+05:30"}'));
SELECT t.no('R12', 'rule_version_window', t.rv(12,
  '{"effective_to": "2026-12-01T00:00:00+05:30"}'));
SELECT t.no('R13', 'rule_version_no_positive', t.rv(13, '{"version_no": 0}'));
SELECT t.no('R14', 'rule_version_id_is_v7',
  t.rv(14, jsonb_build_object('rule_version_id', t.v4(14))));
SELECT t.no('R15', 'rule_version_no_uq', t.rv(15, '{"version_no": 1}'));
SELECT t.no('R16', 'rule_version_status', t.rv(16, '{"status": "retired",
  "effective_from": "2026-07-01T00:00:00+05:30",
  "effective_to": "2026-08-01T00:00:00+05:30"}'));
SELECT t.no('R17', 'KLK.RULE_VERSION_IMMUTABLE',
  $q$UPDATE app.rule_version SET body = body || '{}' , created_by = 'seed:DM-18',
     version_no = 9 WHERE version_no = 1$q$, 'owner');
SELECT t.no('R18', 'KLK.RULE_VERSION_TRANSITION', $q$
  UPDATE app.rule_version SET status = 'superseded',
         effective_to = '2026-11-01T00:00:00+05:30' WHERE version_no = 1;
  UPDATE app.rule_version SET status = 'active' WHERE version_no = 1$q$);
SELECT t.no('R19', 'KLK.RULE_VERSION_HISTORY', format(
  'UPDATE app.rule_version SET approved_by = %L WHERE version_no = 1', t.usr(3)));
SELECT t.no('R20', 'KLK.RULE_VERSION_HISTORY', $q$UPDATE app.rule_version
  SET effective_from = '2026-08-02T00:00:00+05:30' WHERE version_no = 1$q$, 'owner');
SELECT t.no('R21', '42501', $q$DELETE FROM app.rule_version$q$);
SELECT t.no('R22', 'KLK.APPEND_ONLY', $q$DELETE FROM app.rule_version$q$, 'owner');
-- The app closes version 1 and opens version 2 at one instant.
SELECT t.ok('R23', t.rv(23, jsonb_build_object('version_no', 2,
    'effective_from', '2026-11-01T00:00:00+05:30')) || format($q$;
  UPDATE app.rule_version SET status = 'superseded',
         effective_to = '2026-11-01T00:00:00+05:30' WHERE version_no = 1;
  UPDATE app.rule_version SET status = 'active', approved_by = %L
   WHERE version_no = 2$q$, t.usr(2)));

-- fulfilment.policy's own shape: the ranking is the blueprint's, and a
-- figure no source gives is null, never zero.
SELECT t.no('R24', 'rule_version_body_shape', t.rv(24, jsonb_build_object('body',
  t.body('substitution_ranking', '["refund_with_apology_credit",
  "substitute_sibling", "resource_with_revised_date"]'))));
SELECT t.no('R25', 'rule_version_body_shape', t.rv(25, jsonb_build_object('body',
  t.body('apology_credit_minor', '0'))));
SELECT t.ok('R26', t.rv(26, jsonb_build_object('body',
  t.body('apology_credit_minor', '50000'))));
SELECT t.check('R27', $c$(SELECT body ->> 'confirmation_sla_hours' IS NULL
  AND body ->> 'apology_credit_minor' IS NULL
  AND body ->> 'escalation_after_hours' IS NULL FROM app.rule_version
  WHERE version_no = 1)$c$);

-- O · the outbox carries AuditRecorded and nothing else of anyone's
SELECT t.ok('O01', t.ob(1));
SELECT t.no('O02', 'outbox_topic', t.ob(2, '{"event_type": "OrderPlaced"}'));
SELECT t.no('O03', 'outbox_topic', t.ob(3, jsonb_build_object(
  'topic', 'kalakar.demand.order.v1', 'event_type', 'OrderPlaced',
  'aggregate_type', 'order', 'aggregate_id', t.ref('order', 3))));


SELECT t.no('O04', 'outbox_topic', t.ob(4, jsonb_build_object('aggregate_id',
  'audit_8' || substr(app.crockford(t.u(3004)), 2))));
SELECT t.no('O05', 'outbox_sent_at', t.ob(5, '{"status": "sent"}'));
SELECT t.no('O06', 'outbox_status', t.ob(6, '{"status": "lost"}'));
SELECT t.exec(t.ob(7));
SELECT t.no('O07', 'outbox_event_uq', t.ob(7, jsonb_build_object(
  'aggregate_id', t.ref('audit', 9007))));
SELECT t.ok('O08', $q$UPDATE app.outbox SET status = 'sent',
  sent_at = clock_timestamp(); DELETE FROM app.outbox WHERE status = 'sent'$q$);


-- P · dedup: DM-00 1.6's form, and the group is this engine's own
SELECT t.exec(t.pe(1));
SELECT t.no('P01', 'processed_event_'
  || to_char(t.ts(1) AT TIME ZONE 'Asia/Kolkata', 'YYYY_MM') || '_pk', t.pe(1));
SELECT t.no('P02', 'processed_event_own_group', t.pe(2, 'eng_other.test'));


SELECT t.exec(t.pe(1) || ' ON CONFLICT DO NOTHING');
SELECT t.check('P03', $c$(SELECT count(*) FROM app.processed_event
  WHERE consumer_group = 'eng_order.test') = 1$c$);
SELECT t.ok('P04', t.pe(1, 'eng_order.second_group'));
SELECT t.no('P05', 'processed_event_uuidv7', t.pe(5, 'eng_order.test',
  jsonb_build_object('event_id', replace(t.ev(5)::text, '-7000-', '-4000-'))));
SELECT t.no('P06', '23514', t.pe(6, 'eng_order.test',
  '{"event_id": "01890a5d-ac96-7ab2-80e2-4536629c90de"}'));
SELECT t.no('P07', '42501', $q$DELETE FROM app.processed_event$q$);


-- G · DM-00 §11's four gates against the built schema
SELECT t.check('G1', $c$t.gate1(ARRAY['compensation_log']::text[]) = 0$c$);
SELECT t.check('G2', 't.gate2() = 0');
SELECT t.check('G3', $c$t.gate3(ARRAY['rule_version.rule_version_guard', 'rule_version.rule_version_ao', 'saga_instance.saga_instance_guard', 'saga_instance.saga_instance_ao', 'saga_step.saga_step_guard', 'saga_step.saga_step_ao', 'compensation_log.compensation_log_ao']::text[]) = 0$c$);
SELECT t.check('G4', 't.gate4() = 0');



-- E · revision 1.1. The factory runs to December 2027 (v1.0: January 2027).
CREATE FUNCTION t.ev_at(d timestamptz, n bigint) RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-7000-8'
          || substr(r, 1, 3) || '-' || substr(r, 4, 12))::uuid
    FROM (SELECT lpad(to_hex((extract(epoch FROM d) * 1000)::bigint + n), 12, '0')
            AS h, lpad(to_hex(n), 15, '0') AS r) x
$$;
SELECT t.check('E01', $c$EXISTS (SELECT 1 FROM pg_class
  WHERE relname = 'processed_event_2027_12' AND relispartition)$c$);
SELECT t.ok('E02', t.pe(9101, 'eng_order.test', jsonb_build_object('event_id',
  t.ev_at('2027-12-15T00:00:00+05:30', 9101))));
SELECT t.ok('E03', t.pe(9102, 'eng_order.test', jsonb_build_object('event_id',
  t.ev_at('2027-02-01T00:00:00+05:30', 9102))));

-- E · ENG-01 commands SVC-03's documented -> in_fulfilment (DM-06 1.1)
SELECT t.check('E04', $c$EXISTS (SELECT 1 FROM app.saga_step_definition
  WHERE saga_type = 'consumer_order' AND step_name = 'start_commission_fulfilment'
    AND step_kind = 'forward' AND called_service = 'SVC-03')$c$);
SELECT t.exec(t.saga(90, 'consumer_order', t.ref('order', 5090)));
SELECT t.ok('E05', t.step(90, 1, 'start_commission_fulfilment'));
SELECT t.ok('E06', $q$UPDATE app.saga_instance
  SET current_step = 'start_commission_fulfilment' WHERE saga_id = $q$ || t.sid(90));
-- E · a late capture of a coupon order asks SVC-19 before paid (DM-12 1.1)
SELECT t.check('E07', $c$EXISTS (SELECT 1 FROM app.saga_step_definition
  WHERE saga_type = 'consumer_order' AND step_name = 'rebind_coupon_redemption'
    AND step_kind = 'compensation' AND called_service = 'SVC-19')$c$);
SELECT t.exec(t.saga(91, 'consumer_order', t.ref('order', 5091)));
SELECT t.ok('E08', t.step(91, 1, 'rebind_coupon_redemption'));
-- Registered by name, not by pattern: a near miss is still refused.
SELECT t.exec(t.saga(92, 'consumer_order', t.ref('order', 5092)));
SELECT t.no('E09', 'saga_step_definition_fk', t.step(92, 1, 'rebind_coupon'));
SELECT t.check('E10', $c$(SELECT count(*) FROM app.saga_step_definition
  WHERE saga_type = 'consumer_order') = 28$c$);

-- Summary
SELECT 'FAIL ' || id || ' · ' || detail FROM t.result WHERE NOT ok ORDER BY n;
SELECT format('RESULT kalakar_eng_order pass=%s fail=%s',
  count(*) FILTER (WHERE ok), count(*) FILTER (WHERE NOT ok)) FROM t.result;
SELECT 'UNCOVERED ' || string_agg(name, ' ' ORDER BY name) FROM t.uncovered;


-- ===========================================================================
-- Harness · kalakar_eng_corporate (ENG-02). Owned by the superuser running the
-- suite; nothing here is granted to the application role.
-- ===========================================================================
\connect kalakar_eng_corporate
SET client_min_messages = warning;
CREATE EXTENSION IF NOT EXISTS dblink;
CREATE SCHEMA t;
CREATE TABLE t.result (n serial, id text NOT NULL, ok boolean NOT NULL,
                       detail text);
-- A refusal whose rerun (constraint dropped) is refused by something else is
-- a failure unless its second line of defence is documented here.
CREATE TABLE t.second_cause (id text PRIMARY KEY, cause text NOT NULL);

CREATE FUNCTION t.role(r text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN r IN ('app', 'owner', 'migrator')
              THEN 'kalakar_eng_corporate_' || r ELSE r END
$$;

-- Fixture IDs: deterministic UUIDv7s pinned to this month's first IST
-- midnight, n milliseconds after it. Never the clock (DM-14's lesson).
CREATE FUNCTION t.base_ms() RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT (extract(epoch FROM date_trunc('month',
            clock_timestamp() AT TIME ZONE 'Asia/Kolkata')
            AT TIME ZONE 'Asia/Kolkata') * 1000)::bigint
$$;
CREATE FUNCTION t.u(n bigint) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-7000-8'
          || substr(r, 1, 3) || '-' || substr(r, 4, 12))::uuid
    FROM (SELECT lpad(to_hex(t.base_ms() + n), 12, '0') AS h,
                 lpad(to_hex(n), 15, '0') AS r) x
$$;
CREATE FUNCTION t.ev(n bigint) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-7000-9'
          || substr(r, 1, 3) || '-' || substr(r, 4, 12))::uuid
    FROM (SELECT lpad(to_hex(t.base_ms() + n), 12, '0') AS h,
                 lpad(to_hex(n), 15, '0') AS r) x
$$;
CREATE FUNCTION t.ts(n bigint) RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT 'epoch'::timestamptz + (t.base_ms() + n) * interval '1 millisecond'
$$;
CREATE FUNCTION t.ref(p text, n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT p || '_' || app.crockford(t.u(n))
$$;
CREATE FUNCTION t.req(n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT 'req_' || app.crockford(t.u(n))
$$;
CREATE FUNCTION t.usr(n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT 'user_' || app.crockford(t.u(900000 + n))
$$;
CREATE FUNCTION t.tok(n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT 'tok_' || app.crockford(t.u(800000 + n))
$$;
CREATE FUNCTION t.today() RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date
$$;

-- An INSERT with an explicit column list built from the JSON's keys, so a
-- fixture never relies on column order (DM-05's lesson).
CREATE FUNCTION t.ins(tbl text, r jsonb) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT format('INSERT INTO app.%I (%s) SELECT %s FROM '
                'jsonb_populate_record(NULL::app.%I, %L::jsonb)',
                tbl, c, c, tbl, r)
    FROM (SELECT string_agg(quote_ident(k), ', ' ORDER BY k) AS c
            FROM jsonb_object_keys(r) k) x
$$;

-- Run sql as a role, fire deferred checks, always roll back.
CREATE FUNCTION t.attempt(sql text, role text,
                          OUT st text, OUT con text, OUT msg text)
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    IF role <> 'postgres' THEN
      EXECUTE format('SET LOCAL ROLE %I', t.role(role));
    END IF;
    EXECUTE sql;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION USING ERRCODE = 'T0000', MESSAGE = 'T.ROLLBACK';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, con = CONSTRAINT_NAME,
                            msg = MESSAGE_TEXT;
  END;
  IF st = 'T0000' THEN st := NULL; con := NULL; msg := NULL; END IF;
END $$;

CREATE FUNCTION t.is_constraint(expect text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT expect !~ '^KLK\.' AND expect !~ '^[0-9A-Z]{5}$'
$$;

-- What answered: a constraint name, a KLK code, or a SQLSTATE.
CREATE FUNCTION t.answer(st text, con text, msg text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN COALESCE(con, '') <> '' THEN con
              WHEN msg ~ '^KLK\.' THEN split_part(msg, ':', 1)
              ELSE st END
$$;

CREATE FUNCTION t.matches(expect text, st text, con text, msg text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN expect ~ '^KLK\.' THEN split_part(msg, ':', 1) = expect
              WHEN expect ~ '^[0-9A-Z]{5}$' THEN st = expect
              ELSE COALESCE(con, '') = expect END
$$;

-- The refusal audit, built in: drop the named constraint (its root, if it
-- is a partition's clone) and rerun. Acceptance means the constraint was the
-- sole cause; anything else is a second cause, and named.
CREATE FUNCTION t.rerun_without(expect text, sql text, role text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE c oid; rel regclass; nm text; ix oid; st text; cn text; m text;
        err text;
BEGIN
  BEGIN
    -- The root: an inherited CHECK has coninhcount > 0, a cloned key or
    -- foreign key a conparentid. Start from the least-inherited copy.
    SELECT oid INTO c FROM pg_constraint WHERE conname = expect
     ORDER BY coninhcount, conparentid LIMIT 1;
    IF c IS NOT NULL THEN
      WHILE (SELECT conparentid FROM pg_constraint WHERE oid = c) <> 0 LOOP
        c := (SELECT conparentid FROM pg_constraint WHERE oid = c);
      END LOOP;
      SELECT conrelid::regclass, conname INTO rel, nm FROM pg_constraint
       WHERE oid = c;
      EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I CASCADE', rel, nm);
    ELSE
      SELECT oid INTO ix FROM pg_class WHERE relname = expect AND relkind IN
        ('i', 'I');
      IF ix IS NULL THEN
        RAISE EXCEPTION 'T.NO_SUCH_CONSTRAINT %', expect;
      END IF;
      WHILE EXISTS (SELECT 1 FROM pg_inherits WHERE inhrelid = ix) LOOP
        ix := (SELECT inhparent FROM pg_inherits WHERE inhrelid = ix);
      END LOOP;
      EXECUTE format('DROP INDEX %s CASCADE', ix::regclass);
    END IF;
    BEGIN
      IF role <> 'postgres' THEN
        EXECUTE format('SET LOCAL ROLE %I', t.role(role));
      END IF;
      EXECUTE sql;
      SET CONSTRAINTS ALL IMMEDIATE;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, cn = CONSTRAINT_NAME,
                              m = MESSAGE_TEXT;
    END;
    RAISE EXCEPTION USING ERRCODE = 'T0000', MESSAGE = 'T.ROLLBACK';
  EXCEPTION
    WHEN SQLSTATE 'T0000' THEN NULL;
    WHEN OTHERS THEN err := SQLERRM;
  END;
  IF err IS NOT NULL THEN RETURN 'audit error: ' || err; END IF;
  IF st IS NULL THEN RETURN NULL; END IF;
  RETURN t.answer(st, cn, m);
END $$;

CREATE FUNCTION t.verdict_no(id text, expect text, sql text, role text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE a record; second text;
BEGIN
  a := t.attempt(sql, role);
  IF a.st IS NULL THEN RETURN 'accepted'; END IF;
  IF NOT t.matches(expect, a.st, a.con, a.msg) THEN
    RETURN 'refused by ' || t.answer(a.st, a.con, a.msg) || ' — '
           || left(a.msg, 140);
  END IF;
  IF t.is_constraint(expect) THEN
    second := t.rerun_without(expect, sql, role);
    IF second IS NOT NULL AND NOT EXISTS (SELECT 1 FROM t.second_cause s
         WHERE s.id = verdict_no.id AND s.cause = second) THEN
      RETURN 'second cause: ' || second;
    END IF;
  END IF;
  RETURN 'pass';
END $$;

CREATE FUNCTION t.no(id text, expect text, sql text, role text DEFAULT 'app')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v text := t.verdict_no(id, expect, sql, role);
BEGIN
  INSERT INTO t.result (id, ok, detail)
  VALUES (id, v = 'pass', CASE WHEN v = 'pass' THEN expect ELSE v END);
END $$;

CREATE FUNCTION t.verdict_ok(sql text, role text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE a record;
BEGIN
  a := t.attempt(sql, role);
  RETURN CASE WHEN a.st IS NULL THEN 'pass'
              ELSE 'refused by ' || t.answer(a.st, a.con, a.msg) || ' — '
                   || left(a.msg, 140) END;
END $$;

CREATE FUNCTION t.ok(id text, sql text, role text DEFAULT 'app') RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v text := t.verdict_ok(sql, role);
BEGIN
  INSERT INTO t.result (id, ok, detail) VALUES (id, v = 'pass', v);
END $$;

-- A fact about the database, read as the superuser.
CREATE FUNCTION t.check(id text, cond text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE b boolean;
BEGIN
  EXECUTE 'SELECT (' || cond || ')::boolean' INTO b;
  INSERT INTO t.result (id, ok, detail)
  VALUES (id, COALESCE(b, false), CASE WHEN b THEN 'holds' ELSE cond END);
EXCEPTION WHEN OTHERS THEN
  INSERT INTO t.result (id, ok, detail) VALUES (id, false, SQLERRM);
END $$;

-- The harness shown a wrong expectation must report it as a failure.
CREATE FUNCTION t.z(id text, verdict text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO t.result (id, ok, detail)
  VALUES (id, verdict <> 'pass', 'checker said: ' || verdict);
END $$;

-- Persistent setup, as a role. A failure is recorded, never silent.
CREATE FUNCTION t.exec(sql text, role text DEFAULT 'app') RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF role <> 'postgres' THEN
    EXECUTE format('SET LOCAL ROLE %I', t.role(role));
  END IF;
  EXECUTE sql;
  RESET ROLE;
EXCEPTION WHEN OTHERS THEN
  INSERT INTO t.result (id, ok, detail)
  VALUES ('SETUP', false, left(sql, 160) || ' :: ' || SQLERRM);
END $$;

-- DM-00 §11's four gates, run against the built schema.
CREATE FUNCTION t.gate1(tables text[]) RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM information_schema.role_table_grants g
    LEFT JOIN pg_roles r ON r.rolname = g.grantee
   WHERE g.table_schema = 'app'
     AND g.privilege_type IN ('UPDATE', 'DELETE', 'TRUNCATE')
     AND (g.table_name = ANY (tables) OR g.table_name IN (
          SELECT c.relname FROM pg_inherits i
            JOIN pg_class c ON c.oid = i.inhrelid
            JOIN pg_class p ON p.oid = i.inhparent
           WHERE p.relnamespace = 'app'::regnamespace
             AND p.relname = ANY (tables)))
     AND (g.grantee = 'PUBLIC' OR r.rolcanlogin)
$$;
CREATE FUNCTION t.gate2() RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM pg_class c
    JOIN pg_roles r ON r.oid = c.relowner
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'app' AND r.rolcanlogin
$$;
-- Gate 3: every relation listed carries every trigger listed, ENABLE ALWAYS;
-- and no user trigger in the schema is in any other state.
CREATE FUNCTION t.gate3(guards text[]) RETURNS bigint LANGUAGE sql AS $$
  SELECT (SELECT count(*) FROM unnest(guards) g
           WHERE NOT EXISTS (SELECT 1 FROM pg_trigger tr
                   JOIN pg_class c ON c.oid = tr.tgrelid
                  WHERE c.relnamespace = 'app'::regnamespace
                    AND c.relname || '.' || tr.tgname = g
                    AND tr.tgenabled = 'A'))
       + (SELECT count(*) FROM pg_trigger tr JOIN pg_class c ON c.oid = tr.tgrelid
           WHERE c.relnamespace = 'app'::regnamespace AND NOT tr.tgisinternal
             AND tr.tgenabled <> 'A')
$$;
-- Gate 4, widened: PostgreSQL numbers a second generated name (_fkey1).
CREATE FUNCTION t.gate4(pat text DEFAULT '(_check|_key|_pkey|_fkey)[0-9]*$')
RETURNS bigint LANGUAGE sql AS $$
  SELECT (SELECT count(*) FROM pg_constraint c
            JOIN pg_class tb ON tb.oid = c.conrelid
           WHERE tb.relnamespace = 'app'::regnamespace
             AND c.contype IN ('c','u','p','f','x') AND c.conname ~ pat)
       + (SELECT count(*) FROM pg_class i
           WHERE i.relnamespace = 'app'::regnamespace AND i.relkind IN ('i','I')
             AND i.relname ~ replace(pat, '|_fkey', '|_idx'))
$$;

-- Coverage: every constraint and KLK code in the schema should be some
-- assertion's expected answer. Listed after the run, not counted.
CREATE VIEW t.uncovered AS
  SELECT c.conname AS name FROM pg_constraint c
    JOIN pg_class tb ON tb.oid = c.conrelid
   WHERE tb.relnamespace = 'app'::regnamespace AND c.conparentid = 0
     AND c.contype IN ('c', 'u', 'f', 'x', 'p')
     AND NOT EXISTS (SELECT 1 FROM t.result r WHERE r.detail = c.conname)
  UNION
  SELECT DISTINCT k FROM pg_proc p
   CROSS JOIN LATERAL regexp_matches(p.prosrc, '(KLK\.[A-Z_]+)', 'g') m(a)
   CROSS JOIN LATERAL (SELECT m.a[1] AS k) x
   WHERE p.pronamespace = 'app'::regnamespace
     AND NOT EXISTS (SELECT 1 FROM t.result r WHERE r.detail = x.k);


-- Fixture builders. Each returns one valid row as an INSERT; a refusal
-- changes one field of it (DM-13's base-row method).
CREATE FUNCTION t.saga(n bigint, typ text, bkey text, o jsonb DEFAULT '{}')
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT t.ins('saga_instance', jsonb_build_object(
    'saga_id', t.u(n), 'saga_ref', 'saga_' || app.crockford(t.u(n)),
    'engine_id', 'ENG-02', 'saga_type', typ, 'correlation_id', t.req(n),
    'business_key', bkey,
    'business_key_pattern', (SELECT business_key_pattern FROM app.saga_kind k
                              WHERE k.saga_type = typ),
    'current_step', (SELECT step_name FROM app.saga_step_definition d
                      WHERE d.saga_type = typ AND d.step_kind = 'forward'
                      ORDER BY ctid LIMIT 1),
    'current_step_kind', 'forward', 'status', 'running',
    'rule_version_id', '019fb970-b840-7000-8000-000000000001'::uuid, 'rule_set', 'corporate.workflow', 'rule_version_no', 1) || o)
$$;
CREATE FUNCTION t.step(sn bigint, seq int, name text, att int DEFAULT 1,
                       o jsonb DEFAULT '{}') RETURNS text LANGUAGE sql STABLE AS $$
  SELECT t.ins('saga_step', jsonb_build_object(
    'saga_id', t.u(sn), 'saga_ref', 'saga_' || app.crockford(t.u(sn)),
    'saga_type', (SELECT saga_type FROM app.saga_instance WHERE saga_id = t.u(sn)),
    'step_seq', seq, 'step_name', name, 'step_attempt', att, 'outcome', 'pending',
    'idempotency_key', 'saga_' || app.crockford(t.u(sn)) || ':' || name || ':'
                       || att) || o)
$$;
CREATE FUNCTION t.comp(n bigint, sn bigint, seq int, action text,
                       o jsonb DEFAULT '{}') RETURNS text LANGUAGE sql STABLE AS $$
  SELECT t.ins('compensation_log', jsonb_build_object(
    'compensation_id', t.u(n), 'saga_id', t.u(sn), 'for_step_seq', seq,
    'saga_type', (SELECT saga_type FROM app.saga_instance WHERE saga_id = t.u(sn)),
    'action', action, 'reason_code', 'QC.MATERIAL_MISMATCH',
    'outcome', 'succeeded', 'actor', 'system:eng_corporate.orchestrator') || o)
$$;
CREATE FUNCTION t.sid(n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT quote_literal(t.u(n))
$$;


CREATE FUNCTION t.v4(n bigint) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT replace(t.u(n)::text, '-7000-', '-4000-')::uuid
$$;
CREATE FUNCTION t.rv(n bigint, o jsonb DEFAULT '{}') RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT t.ins('rule_version', jsonb_build_object(
    'rule_version_id', t.u(n), 'rule_set', 'corporate.workflow', 'version_no', n,
    'effective_from', '2027-01-01T00:00:00+05:30',
    'body', (SELECT body FROM app.rule_version WHERE version_no = 1),
    'status', 'draft', 'created_by', t.usr(1)) || o)
$$;
-- The seed body with one key replaced.
CREATE FUNCTION t.body(k text, v jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_set(body, ARRAY[k], v) FROM app.rule_version WHERE version_no = 1
$$;


CREATE FUNCTION t.ob(n bigint, o jsonb DEFAULT '{}') RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT t.ins('outbox', jsonb_build_object(
    'event_id', t.ev(n), 'aggregate_type', 'audit_record',
    'aggregate_id', t.ref('audit', 3000 + n), 'event_type', 'AuditRecorded',
    'topic', 'kalakar.platform.audit.v1', 'envelope', '{}'::jsonb) || o)
$$;
CREATE FUNCTION t.pe(n bigint, grp text DEFAULT 'eng_corporate.test',
                     o jsonb DEFAULT '{}') RETURNS text LANGUAGE sql STABLE AS $$
  SELECT t.ins('processed_event', jsonb_build_object(
    'consumer_group', grp, 'event_id', t.ev(n),
    'topic', 'kalakar.demand.order.v1') || o)
$$;


-- ============================ ENG-02 · Corporate Workflow =====================
SELECT t.check('B01', $c$(SELECT count(*) FROM app.saga_kind) = 2
  AND (SELECT count(*) FROM app.saga_step_definition) = 18
  AND (SELECT count(*) FROM app.compensation_action) = 8$c$);

-- S · the saga primitive, as this engine instantiates it
SELECT t.ok('S01', t.saga(1, 'corporate_quote', t.ref('quote', 5001)));
SELECT t.exec(t.saga(1, 'corporate_quote', t.ref('quote', 5001)));
SELECT t.no('S02', 'saga_instance_key_uq', t.saga(2, 'corporate_quote', t.ref('quote', 5001)));
SELECT t.no('S03', 'saga_instance_business_key_form', t.saga(3, 'corporate_quote', t.ref('corpord', 5003)));
SELECT t.no('S04', 'saga_instance_engine', t.saga(4, 'corporate_quote', t.ref('quote', 5004),
  '{"engine_id": "ENG-00"}'));
SELECT t.no('S05', 'saga_instance_reason_format', $q$UPDATE app.saga_instance
  SET status = 'failed', ended_at = clock_timestamp(),
      status_reason_code = 'WRONG.NAMESPACE' WHERE saga_id = $q$ || t.sid(1));
SELECT t.no('S06', 'KLK.SAGA_RULE_NOT_IN_FORCE', t.saga(6, 'corporate_quote', t.ref('quote', 5006),
  '{"started_at": "2026-07-01T00:00:00+05:30"}'));
SELECT t.exec(t.step(1, 1, 'await_review'));
SELECT t.no('S07', 'saga_step_key_is_derived',
  t.step(1, 2, 'check_feasibility', 1, '{"idempotency_key": "random"}'));
SELECT t.ok('S08', $q$UPDATE app.saga_step SET outcome = 'failed',
  reason_code = 'RAIL.UNAVAILABLE', ended_at = clock_timestamp()
  WHERE saga_id = $q$ || t.sid(1) || ';' || t.step(1, 2, 'await_review', 2));
SELECT t.no('S09', 'KLK.SAGA_STEP_ATTEMPT_UNEARNED', t.step(1, 2, 'await_review', 2));
SELECT t.ok('S10', t.comp(1001, 1, 1, 'escalate_to_operations'));
SELECT t.no('S11', 'compensation_log_actor_format',
  t.comp(1002, 1, 1, 'escalate_to_operations', '{"actor": "system:eng_other.orchestrator"}'));
SELECT t.no('S12', 'compensation_log_action_fk', t.comp(1003, 1, 1, 'teleport'));

-- The order saga is a second kind on its own key; the quote's key is refused.
SELECT t.ok('S13', t.saga(13, 'corporate_order', t.ref('corpord', 5013)));
SELECT t.no('S14', 'saga_instance_business_key_form',
  t.saga(14, 'corporate_order', t.ref('quote', 5014)));
SELECT t.ok('S15', t.comp(1015, 1, 1, 'escalate_to_operations',
  '{"actor": "system:eng_corporate.escalation_sweeper"}'));

-- R · rule_version: the seed, the namespace, two people, no overlap, no edits
SELECT t.check('R01', $c$EXISTS (SELECT 1 FROM app.rule_version
  WHERE version_no = 1 AND status = 'active' AND created_by = 'seed:DM-18'
    AND approved_by ~ '^source:' AND effective_to IS NULL)$c$);
SELECT t.no('R02', 'rule_version_namespace',
  t.rv(2, '{"rule_set": "gst.hsn"}'));
SELECT t.no('R03', 'rule_version_body_shape', t.rv(3, '{"body": {}}'));
SELECT t.no('R04', 'rule_version_two_people',
  t.rv(4, jsonb_build_object('approved_by', t.usr(1))));
SELECT t.no('R05', 'rule_version_no_overlap_ex', t.rv(5, jsonb_build_object(
  'status', 'active', 'approved_by', t.usr(2),
  'effective_from', '2026-09-01T00:00:00+05:30')));
SELECT t.no('R06', '42501', $q$UPDATE app.rule_version SET body = '{}'$q$);
SELECT t.ok('R07', t.rv(7));

SELECT t.no('R08', 'rule_version_body_shape', t.rv(8, jsonb_build_object('body',
  t.body('assembly_days', '0'))));
SELECT t.check('R09', $c$(SELECT body ->> 'assembly_days' IS NULL
  AND body ->> 'advance_grace_days' IS NULL FROM app.rule_version
  WHERE version_no = 1)$c$);

-- O · the outbox carries AuditRecorded and nothing else of anyone's
SELECT t.ok('O01', t.ob(1));
SELECT t.no('O02', 'outbox_topic', t.ob(2, '{"event_type": "OrderPlaced"}'));
SELECT t.no('O03', 'outbox_topic', t.ob(3, jsonb_build_object(
  'topic', 'kalakar.demand.order.v1', 'event_type', 'OrderPlaced',
  'aggregate_type', 'order', 'aggregate_id', t.ref('order', 3))));


-- P · dedup: DM-00 1.6's form, and the group is this engine's own
SELECT t.exec(t.pe(1));
SELECT t.no('P01', 'processed_event_'
  || to_char(t.ts(1) AT TIME ZONE 'Asia/Kolkata', 'YYYY_MM') || '_pk', t.pe(1));
SELECT t.no('P02', 'processed_event_own_group', t.pe(2, 'eng_other.test'));


-- G · DM-00 §11's four gates against the built schema
SELECT t.check('G1', $c$t.gate1(ARRAY['compensation_log']::text[]) = 0$c$);
SELECT t.check('G2', 't.gate2() = 0');
SELECT t.check('G3', $c$t.gate3(ARRAY['rule_version.rule_version_guard', 'rule_version.rule_version_ao', 'saga_instance.saga_instance_guard', 'saga_instance.saga_instance_ao', 'saga_step.saga_step_guard', 'saga_step.saga_step_ao', 'compensation_log.compensation_log_ao']::text[]) = 0$c$);
SELECT t.check('G4', 't.gate4() = 0');



-- E · revision 1.1. The factory runs to December 2027 (v1.0: January 2027).
CREATE FUNCTION t.ev_at(d timestamptz, n bigint) RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-7000-8'
          || substr(r, 1, 3) || '-' || substr(r, 4, 12))::uuid
    FROM (SELECT lpad(to_hex((extract(epoch FROM d) * 1000)::bigint + n), 12, '0')
            AS h, lpad(to_hex(n), 15, '0') AS r) x
$$;
SELECT t.check('E01', $c$EXISTS (SELECT 1 FROM pg_class
  WHERE relname = 'processed_event_2027_12' AND relispartition)$c$);
SELECT t.ok('E02', t.pe(9101, 'eng_corporate.test', jsonb_build_object('event_id',
  t.ev_at('2027-12-15T00:00:00+05:30', 9101))));
SELECT t.ok('E03', t.pe(9102, 'eng_corporate.test', jsonb_build_object('event_id',
  t.ev_at('2027-02-01T00:00:00+05:30', 9102))));

-- Summary
SELECT 'FAIL ' || id || ' · ' || detail FROM t.result WHERE NOT ok ORDER BY n;
SELECT format('RESULT kalakar_eng_corporate pass=%s fail=%s',
  count(*) FILTER (WHERE ok), count(*) FILTER (WHERE NOT ok)) FROM t.result;
SELECT 'UNCOVERED ' || string_agg(name, ' ' ORDER BY name) FROM t.uncovered;


-- ===========================================================================
-- Harness · kalakar_eng_pricing (ENG-03). Owned by the superuser running the
-- suite; nothing here is granted to the application role.
-- ===========================================================================
\connect kalakar_eng_pricing
SET client_min_messages = warning;
CREATE EXTENSION IF NOT EXISTS dblink;
CREATE SCHEMA t;
CREATE TABLE t.result (n serial, id text NOT NULL, ok boolean NOT NULL,
                       detail text);
-- A refusal whose rerun (constraint dropped) is refused by something else is
-- a failure unless its second line of defence is documented here.
CREATE TABLE t.second_cause (id text PRIMARY KEY, cause text NOT NULL);

CREATE FUNCTION t.role(r text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN r IN ('app', 'owner', 'migrator')
              THEN 'kalakar_eng_pricing_' || r ELSE r END
$$;

-- Fixture IDs: deterministic UUIDv7s pinned to this month's first IST
-- midnight, n milliseconds after it. Never the clock (DM-14's lesson).
CREATE FUNCTION t.base_ms() RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT (extract(epoch FROM date_trunc('month',
            clock_timestamp() AT TIME ZONE 'Asia/Kolkata')
            AT TIME ZONE 'Asia/Kolkata') * 1000)::bigint
$$;
CREATE FUNCTION t.u(n bigint) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-7000-8'
          || substr(r, 1, 3) || '-' || substr(r, 4, 12))::uuid
    FROM (SELECT lpad(to_hex(t.base_ms() + n), 12, '0') AS h,
                 lpad(to_hex(n), 15, '0') AS r) x
$$;
CREATE FUNCTION t.ev(n bigint) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-7000-9'
          || substr(r, 1, 3) || '-' || substr(r, 4, 12))::uuid
    FROM (SELECT lpad(to_hex(t.base_ms() + n), 12, '0') AS h,
                 lpad(to_hex(n), 15, '0') AS r) x
$$;
CREATE FUNCTION t.ts(n bigint) RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT 'epoch'::timestamptz + (t.base_ms() + n) * interval '1 millisecond'
$$;
CREATE FUNCTION t.ref(p text, n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT p || '_' || app.crockford(t.u(n))
$$;
CREATE FUNCTION t.req(n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT 'req_' || app.crockford(t.u(n))
$$;
CREATE FUNCTION t.usr(n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT 'user_' || app.crockford(t.u(900000 + n))
$$;
CREATE FUNCTION t.tok(n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT 'tok_' || app.crockford(t.u(800000 + n))
$$;
CREATE FUNCTION t.today() RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date
$$;

-- An INSERT with an explicit column list built from the JSON's keys, so a
-- fixture never relies on column order (DM-05's lesson).
CREATE FUNCTION t.ins(tbl text, r jsonb) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT format('INSERT INTO app.%I (%s) SELECT %s FROM '
                'jsonb_populate_record(NULL::app.%I, %L::jsonb)',
                tbl, c, c, tbl, r)
    FROM (SELECT string_agg(quote_ident(k), ', ' ORDER BY k) AS c
            FROM jsonb_object_keys(r) k) x
$$;

-- Run sql as a role, fire deferred checks, always roll back.
CREATE FUNCTION t.attempt(sql text, role text,
                          OUT st text, OUT con text, OUT msg text)
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    IF role <> 'postgres' THEN
      EXECUTE format('SET LOCAL ROLE %I', t.role(role));
    END IF;
    EXECUTE sql;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION USING ERRCODE = 'T0000', MESSAGE = 'T.ROLLBACK';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, con = CONSTRAINT_NAME,
                            msg = MESSAGE_TEXT;
  END;
  IF st = 'T0000' THEN st := NULL; con := NULL; msg := NULL; END IF;
END $$;

CREATE FUNCTION t.is_constraint(expect text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT expect !~ '^KLK\.' AND expect !~ '^[0-9A-Z]{5}$'
$$;

-- What answered: a constraint name, a KLK code, or a SQLSTATE.
CREATE FUNCTION t.answer(st text, con text, msg text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN COALESCE(con, '') <> '' THEN con
              WHEN msg ~ '^KLK\.' THEN split_part(msg, ':', 1)
              ELSE st END
$$;

CREATE FUNCTION t.matches(expect text, st text, con text, msg text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN expect ~ '^KLK\.' THEN split_part(msg, ':', 1) = expect
              WHEN expect ~ '^[0-9A-Z]{5}$' THEN st = expect
              ELSE COALESCE(con, '') = expect END
$$;

-- The refusal audit, built in: drop the named constraint (its root, if it
-- is a partition's clone) and rerun. Acceptance means the constraint was the
-- sole cause; anything else is a second cause, and named.
CREATE FUNCTION t.rerun_without(expect text, sql text, role text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE c oid; rel regclass; nm text; ix oid; st text; cn text; m text;
        err text;
BEGIN
  BEGIN
    -- The root: an inherited CHECK has coninhcount > 0, a cloned key or
    -- foreign key a conparentid. Start from the least-inherited copy.
    SELECT oid INTO c FROM pg_constraint WHERE conname = expect
     ORDER BY coninhcount, conparentid LIMIT 1;
    IF c IS NOT NULL THEN
      WHILE (SELECT conparentid FROM pg_constraint WHERE oid = c) <> 0 LOOP
        c := (SELECT conparentid FROM pg_constraint WHERE oid = c);
      END LOOP;
      SELECT conrelid::regclass, conname INTO rel, nm FROM pg_constraint
       WHERE oid = c;
      EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I CASCADE', rel, nm);
    ELSE
      SELECT oid INTO ix FROM pg_class WHERE relname = expect AND relkind IN
        ('i', 'I');
      IF ix IS NULL THEN
        RAISE EXCEPTION 'T.NO_SUCH_CONSTRAINT %', expect;
      END IF;
      WHILE EXISTS (SELECT 1 FROM pg_inherits WHERE inhrelid = ix) LOOP
        ix := (SELECT inhparent FROM pg_inherits WHERE inhrelid = ix);
      END LOOP;
      EXECUTE format('DROP INDEX %s CASCADE', ix::regclass);
    END IF;
    BEGIN
      IF role <> 'postgres' THEN
        EXECUTE format('SET LOCAL ROLE %I', t.role(role));
      END IF;
      EXECUTE sql;
      SET CONSTRAINTS ALL IMMEDIATE;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, cn = CONSTRAINT_NAME,
                              m = MESSAGE_TEXT;
    END;
    RAISE EXCEPTION USING ERRCODE = 'T0000', MESSAGE = 'T.ROLLBACK';
  EXCEPTION
    WHEN SQLSTATE 'T0000' THEN NULL;
    WHEN OTHERS THEN err := SQLERRM;
  END;
  IF err IS NOT NULL THEN RETURN 'audit error: ' || err; END IF;
  IF st IS NULL THEN RETURN NULL; END IF;
  RETURN t.answer(st, cn, m);
END $$;

CREATE FUNCTION t.verdict_no(id text, expect text, sql text, role text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE a record; second text;
BEGIN
  a := t.attempt(sql, role);
  IF a.st IS NULL THEN RETURN 'accepted'; END IF;
  IF NOT t.matches(expect, a.st, a.con, a.msg) THEN
    RETURN 'refused by ' || t.answer(a.st, a.con, a.msg) || ' — '
           || left(a.msg, 140);
  END IF;
  IF t.is_constraint(expect) THEN
    second := t.rerun_without(expect, sql, role);
    IF second IS NOT NULL AND NOT EXISTS (SELECT 1 FROM t.second_cause s
         WHERE s.id = verdict_no.id AND s.cause = second) THEN
      RETURN 'second cause: ' || second;
    END IF;
  END IF;
  RETURN 'pass';
END $$;

CREATE FUNCTION t.no(id text, expect text, sql text, role text DEFAULT 'app')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v text := t.verdict_no(id, expect, sql, role);
BEGIN
  INSERT INTO t.result (id, ok, detail)
  VALUES (id, v = 'pass', CASE WHEN v = 'pass' THEN expect ELSE v END);
END $$;

CREATE FUNCTION t.verdict_ok(sql text, role text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE a record;
BEGIN
  a := t.attempt(sql, role);
  RETURN CASE WHEN a.st IS NULL THEN 'pass'
              ELSE 'refused by ' || t.answer(a.st, a.con, a.msg) || ' — '
                   || left(a.msg, 140) END;
END $$;

CREATE FUNCTION t.ok(id text, sql text, role text DEFAULT 'app') RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v text := t.verdict_ok(sql, role);
BEGIN
  INSERT INTO t.result (id, ok, detail) VALUES (id, v = 'pass', v);
END $$;

-- A fact about the database, read as the superuser.
CREATE FUNCTION t.check(id text, cond text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE b boolean;
BEGIN
  EXECUTE 'SELECT (' || cond || ')::boolean' INTO b;
  INSERT INTO t.result (id, ok, detail)
  VALUES (id, COALESCE(b, false), CASE WHEN b THEN 'holds' ELSE cond END);
EXCEPTION WHEN OTHERS THEN
  INSERT INTO t.result (id, ok, detail) VALUES (id, false, SQLERRM);
END $$;

-- The harness shown a wrong expectation must report it as a failure.
CREATE FUNCTION t.z(id text, verdict text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO t.result (id, ok, detail)
  VALUES (id, verdict <> 'pass', 'checker said: ' || verdict);
END $$;

-- Persistent setup, as a role. A failure is recorded, never silent.
CREATE FUNCTION t.exec(sql text, role text DEFAULT 'app') RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF role <> 'postgres' THEN
    EXECUTE format('SET LOCAL ROLE %I', t.role(role));
  END IF;
  EXECUTE sql;
  RESET ROLE;
EXCEPTION WHEN OTHERS THEN
  INSERT INTO t.result (id, ok, detail)
  VALUES ('SETUP', false, left(sql, 160) || ' :: ' || SQLERRM);
END $$;

-- DM-00 §11's four gates, run against the built schema.
CREATE FUNCTION t.gate1(tables text[]) RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM information_schema.role_table_grants g
    LEFT JOIN pg_roles r ON r.rolname = g.grantee
   WHERE g.table_schema = 'app'
     AND g.privilege_type IN ('UPDATE', 'DELETE', 'TRUNCATE')
     AND (g.table_name = ANY (tables) OR g.table_name IN (
          SELECT c.relname FROM pg_inherits i
            JOIN pg_class c ON c.oid = i.inhrelid
            JOIN pg_class p ON p.oid = i.inhparent
           WHERE p.relnamespace = 'app'::regnamespace
             AND p.relname = ANY (tables)))
     AND (g.grantee = 'PUBLIC' OR r.rolcanlogin)
$$;
CREATE FUNCTION t.gate2() RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM pg_class c
    JOIN pg_roles r ON r.oid = c.relowner
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'app' AND r.rolcanlogin
$$;
-- Gate 3: every relation listed carries every trigger listed, ENABLE ALWAYS;
-- and no user trigger in the schema is in any other state.
CREATE FUNCTION t.gate3(guards text[]) RETURNS bigint LANGUAGE sql AS $$
  SELECT (SELECT count(*) FROM unnest(guards) g
           WHERE NOT EXISTS (SELECT 1 FROM pg_trigger tr
                   JOIN pg_class c ON c.oid = tr.tgrelid
                  WHERE c.relnamespace = 'app'::regnamespace
                    AND c.relname || '.' || tr.tgname = g
                    AND tr.tgenabled = 'A'))
       + (SELECT count(*) FROM pg_trigger tr JOIN pg_class c ON c.oid = tr.tgrelid
           WHERE c.relnamespace = 'app'::regnamespace AND NOT tr.tgisinternal
             AND tr.tgenabled <> 'A')
$$;
-- Gate 4, widened: PostgreSQL numbers a second generated name (_fkey1).
CREATE FUNCTION t.gate4(pat text DEFAULT '(_check|_key|_pkey|_fkey)[0-9]*$')
RETURNS bigint LANGUAGE sql AS $$
  SELECT (SELECT count(*) FROM pg_constraint c
            JOIN pg_class tb ON tb.oid = c.conrelid
           WHERE tb.relnamespace = 'app'::regnamespace
             AND c.contype IN ('c','u','p','f','x') AND c.conname ~ pat)
       + (SELECT count(*) FROM pg_class i
           WHERE i.relnamespace = 'app'::regnamespace AND i.relkind IN ('i','I')
             AND i.relname ~ replace(pat, '|_fkey', '|_idx'))
$$;

-- Coverage: every constraint and KLK code in the schema should be some
-- assertion's expected answer. Listed after the run, not counted.
CREATE VIEW t.uncovered AS
  SELECT c.conname AS name FROM pg_constraint c
    JOIN pg_class tb ON tb.oid = c.conrelid
   WHERE tb.relnamespace = 'app'::regnamespace AND c.conparentid = 0
     AND c.contype IN ('c', 'u', 'f', 'x', 'p')
     AND NOT EXISTS (SELECT 1 FROM t.result r WHERE r.detail = c.conname)
  UNION
  SELECT DISTINCT k FROM pg_proc p
   CROSS JOIN LATERAL regexp_matches(p.prosrc, '(KLK\.[A-Z_]+)', 'g') m(a)
   CROSS JOIN LATERAL (SELECT m.a[1] AS k) x
   WHERE p.pronamespace = 'app'::regnamespace
     AND NOT EXISTS (SELECT 1 FROM t.result r WHERE r.detail = x.k);


CREATE FUNCTION t.v4(n bigint) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT replace(t.u(n)::text, '-7000-', '-4000-')::uuid
$$;
CREATE FUNCTION t.rv(n bigint, o jsonb DEFAULT '{}') RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT t.ins('rule_version', jsonb_build_object(
    'rule_version_id', t.u(n), 'rule_set', 'pricing.bands', 'version_no', n,
    'effective_from', '2027-01-01T00:00:00+05:30',
    'body', (SELECT body FROM app.rule_version WHERE version_no = 1),
    'status', 'draft', 'created_by', t.usr(1)) || o)
$$;
-- The seed body with one key replaced.
CREATE FUNCTION t.body(k text, v jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_set(body, ARRAY[k], v) FROM app.rule_version WHERE version_no = 1
$$;


CREATE FUNCTION t.ob(n bigint, o jsonb DEFAULT '{}') RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT t.ins('outbox', jsonb_build_object(
    'event_id', t.ev(n), 'aggregate_type', 'audit_record',
    'aggregate_id', t.ref('audit', 3000 + n), 'event_type', 'AuditRecorded',
    'topic', 'kalakar.platform.audit.v1', 'envelope', '{}'::jsonb) || o)
$$;
CREATE FUNCTION t.pe(n bigint, grp text DEFAULT 'eng_pricing.test',
                     o jsonb DEFAULT '{}') RETURNS text LANGUAGE sql STABLE AS $$
  SELECT t.ins('processed_event', jsonb_build_object(
    'consumer_group', grp, 'event_id', t.ev(n),
    'topic', 'kalakar.demand.order.v1') || o)
$$;


-- ============================ ENG-03 · Pricing ================================

-- R · rule_version: the seed, the namespace, two people, no overlap, no edits
SELECT t.check('R01', $c$EXISTS (SELECT 1 FROM app.rule_version
  WHERE version_no = 1 AND status = 'active' AND created_by = 'seed:DM-18'
    AND approved_by ~ '^source:' AND effective_to IS NULL)$c$);
SELECT t.no('R02', 'rule_version_namespace',
  t.rv(2, '{"rule_set": "gst.hsn"}'));
SELECT t.no('R03', 'rule_version_body_shape', t.rv(3, '{"body": {}}'));
SELECT t.no('R04', 'rule_version_two_people',
  t.rv(4, jsonb_build_object('approved_by', t.usr(1))));
SELECT t.no('R05', 'rule_version_no_overlap_ex', t.rv(5, jsonb_build_object(
  'status', 'active', 'approved_by', t.usr(2),
  'effective_from', '2026-09-01T00:00:00+05:30')));
SELECT t.no('R06', '42501', $q$UPDATE app.rule_version SET body = '{}'$q$);
SELECT t.ok('R07', t.rv(7));

-- Blueprint §16, as seeded: six bands, the ₹800 floor, no craft assigned,
-- and no figure the blueprint does not give.
SELECT t.check('R08', $c$(SELECT jsonb_array_length(body -> 'bands') = 6
  AND (body ->> 'floor_minor')::int = 80000 AND body -> 'craft_band' = '{}'
  AND body ->> 'margin_floor_bp' IS NULL AND body ->> 'rounding' IS NULL
  AND body ->> 'channel_adjustments' IS NULL FROM app.rule_version
  WHERE version_no = 1)$c$);
SELECT t.check('R09', $c$(SELECT x ->> 'multiplier_min_bp' = '16000'
  AND x ->> 'multiplier_max_bp' = '18000' FROM app.rule_version,
  jsonb_array_elements(body -> 'bands') x WHERE version_no = 1
  AND x ->> 'class' = 'metal_wood_pottery')$c$);
SELECT t.no('R10', 'rule_version_body_shape', t.rv(10, jsonb_build_object('body',
  t.body('bands', '[{"class": "jewellery", "basis": "artisan_payout",
  "multiplier_min_bp": 9000, "multiplier_max_bp": 24000}]'))));
SELECT t.no('R11', 'rule_version_body_shape', t.rv(11, jsonb_build_object('body',
  t.body('floor_minor', '80050'))));
SELECT t.no('R12', 'rule_version_body_shape', t.rv(12, jsonb_build_object('body',
  t.body('craft_band', jsonb_build_object(t.ref('craft', 1), 'tapestry')))));
SELECT t.no('R13', 'rule_version_body_shape', t.rv(13, jsonb_build_object('body',
  t.body('margin_floor_bp', '0'))));
SELECT t.no('R14', 'rule_version_body_shape', t.rv(14, jsonb_build_object('body',
  t.body('bands', '[{"class": "jewellery", "basis": "artisan_payout",
  "multiplier_min_bp": 20000, "multiplier_max_bp": 24000}, {"class": "jewellery",
  "basis": "artisan_payout", "multiplier_min_bp": 20000,
  "multiplier_max_bp": 24000}]'))));
-- A craft merge arrives: the drafter writes a successor; only a person
-- may approve it, and never the drafter.
SELECT t.ok('R15', t.rv(15, jsonb_build_object('created_by',
  'system:eng_pricing.taxonomy_drafter', 'body', t.body('craft_band',
  jsonb_build_object(t.ref('craft', 1), 'jewellery')))));
SELECT t.no('R16', 'rule_version_approver_format', t.rv(16, jsonb_build_object(
  'created_by', t.usr(1), 'approved_by', 'system:eng_pricing.taxonomy_drafter')));
SELECT t.no('R17', 'rule_version_author_format', t.rv(17,
  '{"created_by": "system:eng_order.orchestrator"}'));

-- O · the outbox carries AuditRecorded and nothing else of anyone's
SELECT t.ok('O01', t.ob(1));
SELECT t.no('O02', 'outbox_topic', t.ob(2, '{"event_type": "OrderPlaced"}'));
SELECT t.no('O03', 'outbox_topic', t.ob(3, jsonb_build_object(
  'topic', 'kalakar.demand.order.v1', 'event_type', 'OrderPlaced',
  'aggregate_type', 'order', 'aggregate_id', t.ref('order', 3))));


-- P · dedup: DM-00 1.6's form, and the group is this engine's own
SELECT t.exec(t.pe(1));
SELECT t.no('P01', 'processed_event_'
  || to_char(t.ts(1) AT TIME ZONE 'Asia/Kolkata', 'YYYY_MM') || '_pk', t.pe(1));
SELECT t.no('P02', 'processed_event_own_group', t.pe(2, 'eng_other.test'));


-- G · DM-00 §11's four gates against the built schema
SELECT t.check('G1', $c$t.gate1(ARRAY['']::text[]) = 0$c$);
SELECT t.check('G2', 't.gate2() = 0');
SELECT t.check('G3', $c$t.gate3(ARRAY['rule_version.rule_version_guard', 'rule_version.rule_version_ao']::text[]) = 0$c$);
SELECT t.check('G4', 't.gate4() = 0');



-- E · revision 1.1. The factory runs to December 2027 (v1.0: January 2027).
CREATE FUNCTION t.ev_at(d timestamptz, n bigint) RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-7000-8'
          || substr(r, 1, 3) || '-' || substr(r, 4, 12))::uuid
    FROM (SELECT lpad(to_hex((extract(epoch FROM d) * 1000)::bigint + n), 12, '0')
            AS h, lpad(to_hex(n), 15, '0') AS r) x
$$;
SELECT t.check('E01', $c$EXISTS (SELECT 1 FROM pg_class
  WHERE relname = 'processed_event_2027_12' AND relispartition)$c$);
SELECT t.ok('E02', t.pe(9101, 'eng_pricing.test', jsonb_build_object('event_id',
  t.ev_at('2027-12-15T00:00:00+05:30', 9101))));
SELECT t.ok('E03', t.pe(9102, 'eng_pricing.test', jsonb_build_object('event_id',
  t.ev_at('2027-02-01T00:00:00+05:30', 9102))));

-- Summary
SELECT 'FAIL ' || id || ' · ' || detail FROM t.result WHERE NOT ok ORDER BY n;
SELECT format('RESULT kalakar_eng_pricing pass=%s fail=%s',
  count(*) FILTER (WHERE ok), count(*) FILTER (WHERE NOT ok)) FROM t.result;
SELECT 'UNCOVERED ' || string_agg(name, ' ' ORDER BY name) FROM t.uncovered;


-- ===========================================================================
-- Harness · kalakar_eng_promise (ENG-04). Owned by the superuser running the
-- suite; nothing here is granted to the application role.
-- ===========================================================================
\connect kalakar_eng_promise
SET client_min_messages = warning;
CREATE EXTENSION IF NOT EXISTS dblink;
CREATE SCHEMA t;
CREATE TABLE t.result (n serial, id text NOT NULL, ok boolean NOT NULL,
                       detail text);
-- A refusal whose rerun (constraint dropped) is refused by something else is
-- a failure unless its second line of defence is documented here.
CREATE TABLE t.second_cause (id text PRIMARY KEY, cause text NOT NULL);

CREATE FUNCTION t.role(r text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN r IN ('app', 'owner', 'migrator')
              THEN 'kalakar_eng_promise_' || r ELSE r END
$$;

-- Fixture IDs: deterministic UUIDv7s pinned to this month's first IST
-- midnight, n milliseconds after it. Never the clock (DM-14's lesson).
CREATE FUNCTION t.base_ms() RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT (extract(epoch FROM date_trunc('month',
            clock_timestamp() AT TIME ZONE 'Asia/Kolkata')
            AT TIME ZONE 'Asia/Kolkata') * 1000)::bigint
$$;
CREATE FUNCTION t.u(n bigint) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-7000-8'
          || substr(r, 1, 3) || '-' || substr(r, 4, 12))::uuid
    FROM (SELECT lpad(to_hex(t.base_ms() + n), 12, '0') AS h,
                 lpad(to_hex(n), 15, '0') AS r) x
$$;
CREATE FUNCTION t.ev(n bigint) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-7000-9'
          || substr(r, 1, 3) || '-' || substr(r, 4, 12))::uuid
    FROM (SELECT lpad(to_hex(t.base_ms() + n), 12, '0') AS h,
                 lpad(to_hex(n), 15, '0') AS r) x
$$;
CREATE FUNCTION t.ts(n bigint) RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT 'epoch'::timestamptz + (t.base_ms() + n) * interval '1 millisecond'
$$;
CREATE FUNCTION t.ref(p text, n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT p || '_' || app.crockford(t.u(n))
$$;
CREATE FUNCTION t.req(n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT 'req_' || app.crockford(t.u(n))
$$;
CREATE FUNCTION t.usr(n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT 'user_' || app.crockford(t.u(900000 + n))
$$;
CREATE FUNCTION t.tok(n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT 'tok_' || app.crockford(t.u(800000 + n))
$$;
CREATE FUNCTION t.today() RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date
$$;

-- An INSERT with an explicit column list built from the JSON's keys, so a
-- fixture never relies on column order (DM-05's lesson).
CREATE FUNCTION t.ins(tbl text, r jsonb) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT format('INSERT INTO app.%I (%s) SELECT %s FROM '
                'jsonb_populate_record(NULL::app.%I, %L::jsonb)',
                tbl, c, c, tbl, r)
    FROM (SELECT string_agg(quote_ident(k), ', ' ORDER BY k) AS c
            FROM jsonb_object_keys(r) k) x
$$;

-- Run sql as a role, fire deferred checks, always roll back.
CREATE FUNCTION t.attempt(sql text, role text,
                          OUT st text, OUT con text, OUT msg text)
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    IF role <> 'postgres' THEN
      EXECUTE format('SET LOCAL ROLE %I', t.role(role));
    END IF;
    EXECUTE sql;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION USING ERRCODE = 'T0000', MESSAGE = 'T.ROLLBACK';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, con = CONSTRAINT_NAME,
                            msg = MESSAGE_TEXT;
  END;
  IF st = 'T0000' THEN st := NULL; con := NULL; msg := NULL; END IF;
END $$;

CREATE FUNCTION t.is_constraint(expect text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT expect !~ '^KLK\.' AND expect !~ '^[0-9A-Z]{5}$'
$$;

-- What answered: a constraint name, a KLK code, or a SQLSTATE.
CREATE FUNCTION t.answer(st text, con text, msg text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN COALESCE(con, '') <> '' THEN con
              WHEN msg ~ '^KLK\.' THEN split_part(msg, ':', 1)
              ELSE st END
$$;

CREATE FUNCTION t.matches(expect text, st text, con text, msg text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN expect ~ '^KLK\.' THEN split_part(msg, ':', 1) = expect
              WHEN expect ~ '^[0-9A-Z]{5}$' THEN st = expect
              ELSE COALESCE(con, '') = expect END
$$;

-- The refusal audit, built in: drop the named constraint (its root, if it
-- is a partition's clone) and rerun. Acceptance means the constraint was the
-- sole cause; anything else is a second cause, and named.
CREATE FUNCTION t.rerun_without(expect text, sql text, role text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE c oid; rel regclass; nm text; ix oid; st text; cn text; m text;
        err text;
BEGIN
  BEGIN
    -- The root: an inherited CHECK has coninhcount > 0, a cloned key or
    -- foreign key a conparentid. Start from the least-inherited copy.
    SELECT oid INTO c FROM pg_constraint WHERE conname = expect
     ORDER BY coninhcount, conparentid LIMIT 1;
    IF c IS NOT NULL THEN
      WHILE (SELECT conparentid FROM pg_constraint WHERE oid = c) <> 0 LOOP
        c := (SELECT conparentid FROM pg_constraint WHERE oid = c);
      END LOOP;
      SELECT conrelid::regclass, conname INTO rel, nm FROM pg_constraint
       WHERE oid = c;
      EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I CASCADE', rel, nm);
    ELSE
      SELECT oid INTO ix FROM pg_class WHERE relname = expect AND relkind IN
        ('i', 'I');
      IF ix IS NULL THEN
        RAISE EXCEPTION 'T.NO_SUCH_CONSTRAINT %', expect;
      END IF;
      WHILE EXISTS (SELECT 1 FROM pg_inherits WHERE inhrelid = ix) LOOP
        ix := (SELECT inhparent FROM pg_inherits WHERE inhrelid = ix);
      END LOOP;
      EXECUTE format('DROP INDEX %s CASCADE', ix::regclass);
    END IF;
    BEGIN
      IF role <> 'postgres' THEN
        EXECUTE format('SET LOCAL ROLE %I', t.role(role));
      END IF;
      EXECUTE sql;
      SET CONSTRAINTS ALL IMMEDIATE;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, cn = CONSTRAINT_NAME,
                              m = MESSAGE_TEXT;
    END;
    RAISE EXCEPTION USING ERRCODE = 'T0000', MESSAGE = 'T.ROLLBACK';
  EXCEPTION
    WHEN SQLSTATE 'T0000' THEN NULL;
    WHEN OTHERS THEN err := SQLERRM;
  END;
  IF err IS NOT NULL THEN RETURN 'audit error: ' || err; END IF;
  IF st IS NULL THEN RETURN NULL; END IF;
  RETURN t.answer(st, cn, m);
END $$;

CREATE FUNCTION t.verdict_no(id text, expect text, sql text, role text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE a record; second text;
BEGIN
  a := t.attempt(sql, role);
  IF a.st IS NULL THEN RETURN 'accepted'; END IF;
  IF NOT t.matches(expect, a.st, a.con, a.msg) THEN
    RETURN 'refused by ' || t.answer(a.st, a.con, a.msg) || ' — '
           || left(a.msg, 140);
  END IF;
  IF t.is_constraint(expect) THEN
    second := t.rerun_without(expect, sql, role);
    IF second IS NOT NULL AND NOT EXISTS (SELECT 1 FROM t.second_cause s
         WHERE s.id = verdict_no.id AND s.cause = second) THEN
      RETURN 'second cause: ' || second;
    END IF;
  END IF;
  RETURN 'pass';
END $$;

CREATE FUNCTION t.no(id text, expect text, sql text, role text DEFAULT 'app')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v text := t.verdict_no(id, expect, sql, role);
BEGIN
  INSERT INTO t.result (id, ok, detail)
  VALUES (id, v = 'pass', CASE WHEN v = 'pass' THEN expect ELSE v END);
END $$;

CREATE FUNCTION t.verdict_ok(sql text, role text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE a record;
BEGIN
  a := t.attempt(sql, role);
  RETURN CASE WHEN a.st IS NULL THEN 'pass'
              ELSE 'refused by ' || t.answer(a.st, a.con, a.msg) || ' — '
                   || left(a.msg, 140) END;
END $$;

CREATE FUNCTION t.ok(id text, sql text, role text DEFAULT 'app') RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v text := t.verdict_ok(sql, role);
BEGIN
  INSERT INTO t.result (id, ok, detail) VALUES (id, v = 'pass', v);
END $$;

-- A fact about the database, read as the superuser.
CREATE FUNCTION t.check(id text, cond text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE b boolean;
BEGIN
  EXECUTE 'SELECT (' || cond || ')::boolean' INTO b;
  INSERT INTO t.result (id, ok, detail)
  VALUES (id, COALESCE(b, false), CASE WHEN b THEN 'holds' ELSE cond END);
EXCEPTION WHEN OTHERS THEN
  INSERT INTO t.result (id, ok, detail) VALUES (id, false, SQLERRM);
END $$;

-- The harness shown a wrong expectation must report it as a failure.
CREATE FUNCTION t.z(id text, verdict text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO t.result (id, ok, detail)
  VALUES (id, verdict <> 'pass', 'checker said: ' || verdict);
END $$;

-- Persistent setup, as a role. A failure is recorded, never silent.
CREATE FUNCTION t.exec(sql text, role text DEFAULT 'app') RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF role <> 'postgres' THEN
    EXECUTE format('SET LOCAL ROLE %I', t.role(role));
  END IF;
  EXECUTE sql;
  RESET ROLE;
EXCEPTION WHEN OTHERS THEN
  INSERT INTO t.result (id, ok, detail)
  VALUES ('SETUP', false, left(sql, 160) || ' :: ' || SQLERRM);
END $$;

-- DM-00 §11's four gates, run against the built schema.
CREATE FUNCTION t.gate1(tables text[]) RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM information_schema.role_table_grants g
    LEFT JOIN pg_roles r ON r.rolname = g.grantee
   WHERE g.table_schema = 'app'
     AND g.privilege_type IN ('UPDATE', 'DELETE', 'TRUNCATE')
     AND (g.table_name = ANY (tables) OR g.table_name IN (
          SELECT c.relname FROM pg_inherits i
            JOIN pg_class c ON c.oid = i.inhrelid
            JOIN pg_class p ON p.oid = i.inhparent
           WHERE p.relnamespace = 'app'::regnamespace
             AND p.relname = ANY (tables)))
     AND (g.grantee = 'PUBLIC' OR r.rolcanlogin)
$$;
CREATE FUNCTION t.gate2() RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM pg_class c
    JOIN pg_roles r ON r.oid = c.relowner
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'app' AND r.rolcanlogin
$$;
-- Gate 3: every relation listed carries every trigger listed, ENABLE ALWAYS;
-- and no user trigger in the schema is in any other state.
CREATE FUNCTION t.gate3(guards text[]) RETURNS bigint LANGUAGE sql AS $$
  SELECT (SELECT count(*) FROM unnest(guards) g
           WHERE NOT EXISTS (SELECT 1 FROM pg_trigger tr
                   JOIN pg_class c ON c.oid = tr.tgrelid
                  WHERE c.relnamespace = 'app'::regnamespace
                    AND c.relname || '.' || tr.tgname = g
                    AND tr.tgenabled = 'A'))
       + (SELECT count(*) FROM pg_trigger tr JOIN pg_class c ON c.oid = tr.tgrelid
           WHERE c.relnamespace = 'app'::regnamespace AND NOT tr.tgisinternal
             AND tr.tgenabled <> 'A')
$$;
-- Gate 4, widened: PostgreSQL numbers a second generated name (_fkey1).
CREATE FUNCTION t.gate4(pat text DEFAULT '(_check|_key|_pkey|_fkey)[0-9]*$')
RETURNS bigint LANGUAGE sql AS $$
  SELECT (SELECT count(*) FROM pg_constraint c
            JOIN pg_class tb ON tb.oid = c.conrelid
           WHERE tb.relnamespace = 'app'::regnamespace
             AND c.contype IN ('c','u','p','f','x') AND c.conname ~ pat)
       + (SELECT count(*) FROM pg_class i
           WHERE i.relnamespace = 'app'::regnamespace AND i.relkind IN ('i','I')
             AND i.relname ~ replace(pat, '|_fkey', '|_idx'))
$$;

-- Coverage: every constraint and KLK code in the schema should be some
-- assertion's expected answer. Listed after the run, not counted.
CREATE VIEW t.uncovered AS
  SELECT c.conname AS name FROM pg_constraint c
    JOIN pg_class tb ON tb.oid = c.conrelid
   WHERE tb.relnamespace = 'app'::regnamespace AND c.conparentid = 0
     AND c.contype IN ('c', 'u', 'f', 'x', 'p')
     AND NOT EXISTS (SELECT 1 FROM t.result r WHERE r.detail = c.conname)
  UNION
  SELECT DISTINCT k FROM pg_proc p
   CROSS JOIN LATERAL regexp_matches(p.prosrc, '(KLK\.[A-Z_]+)', 'g') m(a)
   CROSS JOIN LATERAL (SELECT m.a[1] AS k) x
   WHERE p.pronamespace = 'app'::regnamespace
     AND NOT EXISTS (SELECT 1 FROM t.result r WHERE r.detail = x.k);


CREATE FUNCTION t.v4(n bigint) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT replace(t.u(n)::text, '-7000-', '-4000-')::uuid
$$;
CREATE FUNCTION t.rv(n bigint, o jsonb DEFAULT '{}') RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT t.ins('rule_version', jsonb_build_object(
    'rule_version_id', t.u(n), 'rule_set', 'promise.policy', 'version_no', n,
    'effective_from', '2027-01-01T00:00:00+05:30',
    'body', (SELECT body FROM app.rule_version WHERE version_no = 1),
    'status', 'draft', 'created_by', t.usr(1)) || o)
$$;
-- The seed body with one key replaced.
CREATE FUNCTION t.body(k text, v jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_set(body, ARRAY[k], v) FROM app.rule_version WHERE version_no = 1
$$;


CREATE FUNCTION t.ob(n bigint, o jsonb DEFAULT '{}') RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT t.ins('outbox', jsonb_build_object(
    'event_id', t.ev(n), 'aggregate_type', 'audit_record',
    'aggregate_id', t.ref('audit', 3000 + n), 'event_type', 'AuditRecorded',
    'topic', 'kalakar.platform.audit.v1', 'envelope', '{}'::jsonb) || o)
$$;
CREATE FUNCTION t.pe(n bigint, grp text DEFAULT 'eng_promise.test',
                     o jsonb DEFAULT '{}') RETURNS text LANGUAGE sql STABLE AS $$
  SELECT t.ins('processed_event', jsonb_build_object(
    'consumer_group', grp, 'event_id', t.ev(n),
    'topic', 'kalakar.demand.order.v1') || o)
$$;


-- ============================ ENG-04 · Delivery Promise =======================
-- A promise computed at fixture instant n, quoting piece 60000+n as slowest.
CREATE FUNCTION t.pc(n bigint, o jsonb DEFAULT '{}') RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT t.ins('promise_computation', jsonb_build_object(
    'promise_computation_id', t.u(n), 'computed_at', t.ts(n),
    'request_context', 'checkout', 'destination_pincode', '176215',
    'serviceability_sync_id', t.u(70000 + n), 'outcome', 'promised',
    'dispatch_by_date', t.today() + 9, 'delivery_earliest_date', t.today() + 11,
    'delivery_latest_date', t.today() + 13, 'slowest_piece_id', t.u(60000 + n),
    'rule_version_id', '019fb970-b840-7000-8000-000000000001'::uuid, 'rule_version_no', 1,
    'correlation_id', t.req(n)) || o)
$$;
CREATE FUNCTION t.pcp(n bigint, p bigint, o jsonb DEFAULT '{}') RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT t.ins('promise_computation_piece', jsonb_build_object(
    'promise_computation_id', t.u(n), 'piece_id', t.u(60000 + p),
    'stock_posture', 'village_held', 'departure_slot_id', t.u(80000 + p),
    'piece_dispatch_by_date', t.today() + 9) || o)
$$;
-- A computation with its one slowest piece: dropping the CHECK under test
-- leaves a promise the commit check accepts.
CREATE FUNCTION t.pc1(n bigint, o jsonb DEFAULT '{}', po jsonb DEFAULT '{}')
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT t.pc(n, o) || '; ' || t.pcp(n, n, po)
$$;
CREATE FUNCTION t.refusal(n bigint) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT '{"outcome": "unserviceable", "dispatch_by_date": null,
    "delivery_earliest_date": null, "delivery_latest_date": null,
    "slowest_piece_id": null}'::jsonb
$$;

-- M · a promise and the pieces it was quoted on
-- D-26: two pieces, a village-held one and a hub-held one; the promise is the
-- slower one's, and it is accepted at commit.
SELECT t.ok('M01', t.pc(1) || '; ' || t.pcp(1, 1) || '; ' || t.pcp(1, 2,
  jsonb_build_object('stock_posture', 'hub_held', 'departure_slot_id', NULL,
  'piece_dispatch_by_date', t.today() + 2)));
SELECT t.no('M02', 'KLK.PROMISE_NOT_SLOWEST', t.pc(2) || '; ' || t.pcp(2, 2)
  || '; ' || t.pcp(2, 3, jsonb_build_object('piece_dispatch_by_date',
  t.today() + 10)));
SELECT t.no('M03', 'KLK.PROMISE_NOT_SLOWEST', t.pc(3));
SELECT t.no('M04', 'KLK.PROMISE_NOT_SLOWEST', t.pc(4) || '; ' || t.pcp(4, 4,
  jsonb_build_object('piece_dispatch_by_date', t.today() + 8)));
SELECT t.ok('M05', t.pc(5, t.refusal(5)));
SELECT t.no('M06', 'KLK.PROMISE_REFUSAL_HAS_PIECES', t.pc(6, t.refusal(6))
  || '; ' || t.pcp(6, 6));
SELECT t.no('M07', 'promise_computation_unserviceable_promises_nothing',
  t.pc(7, '{"outcome": "unserviceable"}'));
SELECT t.no('M08', 'promise_computation_promised_complete',
  t.pc1(8, '{"delivery_latest_date": null}'));
SELECT t.no('M09', 'promise_computation_dates_ordered', t.pc1(9,
  jsonb_build_object('delivery_earliest_date', t.today() + 14)));
SELECT t.no('M10', 'promise_computation_not_in_past', t.pc1(10,
  jsonb_build_object('dispatch_by_date', t.ts(10)::date - 3,
  'delivery_earliest_date', t.today() + 1, 'delivery_latest_date', t.today() + 2),
  jsonb_build_object('piece_dispatch_by_date', t.ts(10)::date - 3)));
SELECT t.no('M11', 'promise_computation_id_is_instant', t.pc1(11,
  jsonb_build_object('computed_at', t.ts(12))));
SELECT t.no('M12', 'promise_computation_id_is_v7', t.pc1(12,
  jsonb_build_object('promise_computation_id', t.v4(12)),
  jsonb_build_object('promise_computation_id', t.v4(12))));
SELECT t.no('M13', 'promise_computation_confidence_range',
  t.pc1(13, '{"promise_confidence_bp": 10001}'));
SELECT t.no('M14', 'promise_computation_revision_names_order',
  t.pc1(14, '{"request_context": "revision"}'));
SELECT t.no('M15', 'promise_computation_checkout_has_no_order',
  t.pc1(15, jsonb_build_object('order_ref', t.ref('order', 15))));
SELECT t.no('M16', 'promise_computation_order_ref_format',
  t.pc1(16, '{"request_context": "revision", "order_ref": "order_123"}'));
SELECT t.no('M17', 'promise_computation_pincode_format',
  t.pc1(17, '{"destination_pincode": "012345"}'));
SELECT t.no('M18', 'promise_computation_context',
  t.pc1(18, '{"request_context": "product_page"}'));
SELECT t.no('M19', 'promise_computation_outcome',
  t.pc(19, '{"outcome": "probably"}'));
SELECT t.no('M20', 'promise_computation_rule_version_fk',
  t.pc1(20, '{"rule_version_no": 2}'));
SELECT t.no('M21', 'promise_computation_correlation_format',
  t.pc1(21, '{"correlation_id": "trace-21"}'));
SELECT t.no('M22', 'promise_computation_piece_posture', t.pc(22) || '; '
  || t.pcp(22, 22, '{"stock_posture": "in_transit", "departure_slot_id": null}'));
SELECT t.no('M23', 'promise_computation_piece_village_names_departure',
  t.pc(23) || '; ' || t.pcp(23, 23, '{"departure_slot_id": null}'));
SELECT t.no('M24', 'promise_computation_piece_others_name_none', t.pc(24)
  || '; ' || t.pcp(24, 24, '{"stock_posture": "made_to_order"}'));
SELECT t.no('M25', 'promise_computation_piece_computation_fk', t.pcp(25, 25));
SELECT t.exec(t.pc(26) || '; ' || t.pcp(26, 26));
SELECT t.no('M26', 'promise_computation_'
  || to_char(t.ts(26) AT TIME ZONE 'Asia/Kolkata', 'YYYY_MM') || '_pk', t.pc(26));
SELECT t.no('M27', 'promise_computation_piece_'
  || to_char(t.ts(26) AT TIME ZONE 'Asia/Kolkata', 'YYYY_MM') || '_pk',
  t.pcp(26, 26));
SELECT t.no('M28', '23514', t.pc(28, jsonb_build_object(
  'promise_computation_id', '01890a5d-ac96-7ab2-80e2-4536629c90de',
  'computed_at', '2023-06-30T03:34:18.518Z')));
SELECT t.check('M29', $c$(SELECT engine_rule_ref = 'promise.policy@1'
  FROM app.promise_computation WHERE promise_computation_id = t.u(26))$c$);
SELECT t.ok('M30', t.pc(30, jsonb_build_object('request_context', 'revision',
  'order_ref', t.ref('order', 30), 'promise_confidence_bp', NULL)) || '; '
  || t.pcp(30, 30));
SELECT t.no('M31', '42501', $q$UPDATE app.promise_computation
  SET promise_confidence_bp = 5000$q$);
SELECT t.no('M32', 'KLK.APPEND_ONLY', $q$UPDATE app.promise_computation
  SET promise_confidence_bp = 5000$q$, 'owner');
SELECT t.no('M33', 'KLK.APPEND_ONLY', 'DELETE FROM app.promise_computation_piece_'
  || to_char(t.ts(26) AT TIME ZONE 'Asia/Kolkata', 'YYYY_MM'), 'owner');
SELECT t.no('M34', 'KLK.APPEND_ONLY', $q$TRUNCATE app.promise_computation_piece$q$,
  'owner');
-- The engine can write a promise, and nothing else can reach it.
SELECT t.no('M35', '42501', $q$DELETE FROM app.promise_computation$q$);


-- R · rule_version: the seed, the namespace, two people, no overlap, no edits
SELECT t.check('R01', $c$EXISTS (SELECT 1 FROM app.rule_version
  WHERE version_no = 1 AND status = 'active' AND created_by = 'seed:DM-18'
    AND approved_by ~ '^source:' AND effective_to IS NULL)$c$);
SELECT t.no('R02', 'rule_version_namespace',
  t.rv(2, '{"rule_set": "gst.hsn"}'));
SELECT t.no('R03', 'rule_version_body_shape', t.rv(3, '{"body": {}}'));
SELECT t.no('R04', 'rule_version_two_people',
  t.rv(4, jsonb_build_object('approved_by', t.usr(1))));
SELECT t.no('R05', 'rule_version_no_overlap_ex', t.rv(5, jsonb_build_object(
  'status', 'active', 'approved_by', t.usr(2),
  'effective_from', '2026-09-01T00:00:00+05:30')));
SELECT t.no('R06', '42501', $q$UPDATE app.rule_version SET body = '{}'$q$);
SELECT t.ok('R07', t.rv(7));

SELECT t.no('R08', 'rule_version_body_shape', t.rv(8, jsonb_build_object('body',
  t.body('path_hours', '{"hub_held": [48, 24], "village_held": [168, 168],
  "made_to_order": [240, 504]}'))));
SELECT t.no('R09', 'rule_version_body_shape', t.rv(9, jsonb_build_object('body',
  t.body('low_confidence_bp', '12000'))));
SELECT t.check('R10', $c$(SELECT body -> 'path_hours' = '{"hub_held": [24, 48],
  "village_held": [168, 168], "made_to_order": [240, 504]}'::jsonb
  AND body ->> 'low_confidence_bp' IS NULL FROM app.rule_version
  WHERE version_no = 1)$c$);

-- O · the outbox carries AuditRecorded and nothing else of anyone's
SELECT t.ok('O01', t.ob(1));
SELECT t.no('O02', 'outbox_topic', t.ob(2, '{"event_type": "OrderPlaced"}'));
SELECT t.no('O03', 'outbox_topic', t.ob(3, jsonb_build_object(
  'topic', 'kalakar.demand.order.v1', 'event_type', 'OrderPlaced',
  'aggregate_type', 'order', 'aggregate_id', t.ref('order', 3))));


-- G5 · Gate 4 shown a planted defect: a foreign key referencing a table of
-- two partitions. PostgreSQL names the second referenced partition's
-- constraint …_fkey1, which DM-00 2.2's pattern does not match.
CREATE FUNCTION t.plant() RETURNS text LANGUAGE plpgsql AS $$
DECLARE old_n bigint; new_n bigint;
BEGIN
  BEGIN
    CREATE TABLE app.plant_a (id int, CONSTRAINT plant_a_pk PRIMARY KEY (id))
      PARTITION BY RANGE (id);
    CREATE TABLE app.plant_a_1 PARTITION OF app.plant_a FOR VALUES FROM (0) TO (10);
    CREATE TABLE app.plant_a_2 PARTITION OF app.plant_a FOR VALUES FROM (10) TO (20);
    ALTER INDEX app.plant_a_1_pkey RENAME TO plant_a_1_pk;
    ALTER INDEX app.plant_a_2_pkey RENAME TO plant_a_2_pk;
    CREATE TABLE app.plant_b (a int, CONSTRAINT plant_b_a_fk FOREIGN KEY (a)
      REFERENCES app.plant_a (id));
    old_n := t.gate4('(_check|_key|_pkey|_fkey)$');
    new_n := t.gate4();
    RAISE EXCEPTION USING ERRCODE = 'T0000', MESSAGE = old_n || '|' || new_n;
  EXCEPTION WHEN SQLSTATE 'T0000' THEN RETURN SQLERRM;
  END;
END $$;
CREATE TABLE t.plant_out AS SELECT t.plant() AS v;
SELECT t.check('G5', $c$(SELECT v = '1|2' FROM t.plant_out)$c$);
SELECT t.check('G6', 't.gate4() = 0');

-- G · DM-00 §11's four gates against the built schema
SELECT t.check('G1', $c$t.gate1(ARRAY['promise_computation', 'promise_computation_piece']::text[]) = 0$c$);
SELECT t.check('G2', 't.gate2() = 0');
SELECT t.check('G3', $c$t.gate3(ARRAY['rule_version.rule_version_guard', 'rule_version.rule_version_ao', 'promise_computation.promise_computation_ao', 'promise_computation.promise_computation_quotes_slowest', 'promise_computation_2026_08.promise_computation_2026_08_ao', 'promise_computation_2026_08.promise_computation_quotes_slowest', 'promise_computation_2026_09.promise_computation_2026_09_ao', 'promise_computation_2026_09.promise_computation_quotes_slowest', 'promise_computation_2026_10.promise_computation_2026_10_ao', 'promise_computation_2026_10.promise_computation_quotes_slowest', 'promise_computation_2026_11.promise_computation_2026_11_ao', 'promise_computation_2026_11.promise_computation_quotes_slowest', 'promise_computation_2026_12.promise_computation_2026_12_ao', 'promise_computation_2026_12.promise_computation_quotes_slowest', 'promise_computation_2027_01.promise_computation_2027_01_ao', 'promise_computation_2027_01.promise_computation_quotes_slowest', 'promise_computation_piece.promise_computation_piece_ao', 'promise_computation_piece.promise_computation_piece_quotes_slowest', 'promise_computation_piece_2026_08.promise_computation_piece_2026_08_ao', 'promise_computation_piece_2026_08.promise_computation_piece_quotes_slowest', 'promise_computation_piece_2026_09.promise_computation_piece_2026_09_ao', 'promise_computation_piece_2026_09.promise_computation_piece_quotes_slowest', 'promise_computation_piece_2026_10.promise_computation_piece_2026_10_ao', 'promise_computation_piece_2026_10.promise_computation_piece_quotes_slowest', 'promise_computation_piece_2026_11.promise_computation_piece_2026_11_ao', 'promise_computation_piece_2026_11.promise_computation_piece_quotes_slowest', 'promise_computation_piece_2026_12.promise_computation_piece_2026_12_ao', 'promise_computation_piece_2026_12.promise_computation_piece_quotes_slowest', 'promise_computation_piece_2027_01.promise_computation_piece_2027_01_ao', 'promise_computation_piece_2027_01.promise_computation_piece_quotes_slowest']::text[]) = 0$c$);
SELECT t.check('G4', 't.gate4() = 0');



-- E · revision 1.1. Both computation families run to December 2027 (v1.0:
-- January 2027 — from February no promise, so no order, could be written).
SELECT t.check('E01', $c$EXISTS (SELECT 1 FROM pg_class
  WHERE relname = 'promise_computation_2027_12' AND relispartition)$c$);
SELECT t.check('E02', $c$EXISTS (SELECT 1 FROM pg_class
  WHERE relname = 'promise_computation_piece_2027_12' AND relispartition)$c$);
SELECT t.check('E03', $c$(SELECT count(*) FROM pg_inherits i
  JOIN pg_class p ON p.oid = i.inhparent
  WHERE p.relname = 'promise_computation') = 17$c$);

-- Summary
SELECT 'FAIL ' || id || ' · ' || detail FROM t.result WHERE NOT ok ORDER BY n;
SELECT format('RESULT kalakar_eng_promise pass=%s fail=%s',
  count(*) FILTER (WHERE ok), count(*) FILTER (WHERE NOT ok)) FROM t.result;
SELECT 'UNCOVERED ' || string_agg(name, ' ' ORDER BY name) FROM t.uncovered;


-- ===========================================================================
-- Harness · kalakar_eng_payout (ENG-05). Owned by the superuser running the
-- suite; nothing here is granted to the application role.
-- ===========================================================================
\connect kalakar_eng_payout
SET client_min_messages = warning;
CREATE EXTENSION IF NOT EXISTS dblink;
CREATE SCHEMA t;
CREATE TABLE t.result (n serial, id text NOT NULL, ok boolean NOT NULL,
                       detail text);
-- A refusal whose rerun (constraint dropped) is refused by something else is
-- a failure unless its second line of defence is documented here.
CREATE TABLE t.second_cause (id text PRIMARY KEY, cause text NOT NULL);

CREATE FUNCTION t.role(r text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN r IN ('app', 'owner', 'migrator')
              THEN 'kalakar_eng_payout_' || r ELSE r END
$$;

-- Fixture IDs: deterministic UUIDv7s pinned to this month's first IST
-- midnight, n milliseconds after it. Never the clock (DM-14's lesson).
CREATE FUNCTION t.base_ms() RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT (extract(epoch FROM date_trunc('month',
            clock_timestamp() AT TIME ZONE 'Asia/Kolkata')
            AT TIME ZONE 'Asia/Kolkata') * 1000)::bigint
$$;
CREATE FUNCTION t.u(n bigint) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-7000-8'
          || substr(r, 1, 3) || '-' || substr(r, 4, 12))::uuid
    FROM (SELECT lpad(to_hex(t.base_ms() + n), 12, '0') AS h,
                 lpad(to_hex(n), 15, '0') AS r) x
$$;
CREATE FUNCTION t.ev(n bigint) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-7000-9'
          || substr(r, 1, 3) || '-' || substr(r, 4, 12))::uuid
    FROM (SELECT lpad(to_hex(t.base_ms() + n), 12, '0') AS h,
                 lpad(to_hex(n), 15, '0') AS r) x
$$;
CREATE FUNCTION t.ts(n bigint) RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT 'epoch'::timestamptz + (t.base_ms() + n) * interval '1 millisecond'
$$;
CREATE FUNCTION t.ref(p text, n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT p || '_' || app.crockford(t.u(n))
$$;
CREATE FUNCTION t.req(n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT 'req_' || app.crockford(t.u(n))
$$;
CREATE FUNCTION t.usr(n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT 'user_' || app.crockford(t.u(900000 + n))
$$;
CREATE FUNCTION t.tok(n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT 'tok_' || app.crockford(t.u(800000 + n))
$$;
CREATE FUNCTION t.today() RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date
$$;

-- An INSERT with an explicit column list built from the JSON's keys, so a
-- fixture never relies on column order (DM-05's lesson).
CREATE FUNCTION t.ins(tbl text, r jsonb) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT format('INSERT INTO app.%I (%s) SELECT %s FROM '
                'jsonb_populate_record(NULL::app.%I, %L::jsonb)',
                tbl, c, c, tbl, r)
    FROM (SELECT string_agg(quote_ident(k), ', ' ORDER BY k) AS c
            FROM jsonb_object_keys(r) k) x
$$;

-- Run sql as a role, fire deferred checks, always roll back.
CREATE FUNCTION t.attempt(sql text, role text,
                          OUT st text, OUT con text, OUT msg text)
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    IF role <> 'postgres' THEN
      EXECUTE format('SET LOCAL ROLE %I', t.role(role));
    END IF;
    EXECUTE sql;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION USING ERRCODE = 'T0000', MESSAGE = 'T.ROLLBACK';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, con = CONSTRAINT_NAME,
                            msg = MESSAGE_TEXT;
  END;
  IF st = 'T0000' THEN st := NULL; con := NULL; msg := NULL; END IF;
END $$;

CREATE FUNCTION t.is_constraint(expect text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT expect !~ '^KLK\.' AND expect !~ '^[0-9A-Z]{5}$'
$$;

-- What answered: a constraint name, a KLK code, or a SQLSTATE.
CREATE FUNCTION t.answer(st text, con text, msg text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN COALESCE(con, '') <> '' THEN con
              WHEN msg ~ '^KLK\.' THEN split_part(msg, ':', 1)
              ELSE st END
$$;

CREATE FUNCTION t.matches(expect text, st text, con text, msg text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN expect ~ '^KLK\.' THEN split_part(msg, ':', 1) = expect
              WHEN expect ~ '^[0-9A-Z]{5}$' THEN st = expect
              ELSE COALESCE(con, '') = expect END
$$;

-- The refusal audit, built in: drop the named constraint (its root, if it
-- is a partition's clone) and rerun. Acceptance means the constraint was the
-- sole cause; anything else is a second cause, and named.
CREATE FUNCTION t.rerun_without(expect text, sql text, role text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE c oid; rel regclass; nm text; ix oid; st text; cn text; m text;
        err text;
BEGIN
  BEGIN
    -- The root: an inherited CHECK has coninhcount > 0, a cloned key or
    -- foreign key a conparentid. Start from the least-inherited copy.
    SELECT oid INTO c FROM pg_constraint WHERE conname = expect
     ORDER BY coninhcount, conparentid LIMIT 1;
    IF c IS NOT NULL THEN
      WHILE (SELECT conparentid FROM pg_constraint WHERE oid = c) <> 0 LOOP
        c := (SELECT conparentid FROM pg_constraint WHERE oid = c);
      END LOOP;
      SELECT conrelid::regclass, conname INTO rel, nm FROM pg_constraint
       WHERE oid = c;
      EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I CASCADE', rel, nm);
    ELSE
      SELECT oid INTO ix FROM pg_class WHERE relname = expect AND relkind IN
        ('i', 'I');
      IF ix IS NULL THEN
        RAISE EXCEPTION 'T.NO_SUCH_CONSTRAINT %', expect;
      END IF;
      WHILE EXISTS (SELECT 1 FROM pg_inherits WHERE inhrelid = ix) LOOP
        ix := (SELECT inhparent FROM pg_inherits WHERE inhrelid = ix);
      END LOOP;
      EXECUTE format('DROP INDEX %s CASCADE', ix::regclass);
    END IF;
    BEGIN
      IF role <> 'postgres' THEN
        EXECUTE format('SET LOCAL ROLE %I', t.role(role));
      END IF;
      EXECUTE sql;
      SET CONSTRAINTS ALL IMMEDIATE;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, cn = CONSTRAINT_NAME,
                              m = MESSAGE_TEXT;
    END;
    RAISE EXCEPTION USING ERRCODE = 'T0000', MESSAGE = 'T.ROLLBACK';
  EXCEPTION
    WHEN SQLSTATE 'T0000' THEN NULL;
    WHEN OTHERS THEN err := SQLERRM;
  END;
  IF err IS NOT NULL THEN RETURN 'audit error: ' || err; END IF;
  IF st IS NULL THEN RETURN NULL; END IF;
  RETURN t.answer(st, cn, m);
END $$;

CREATE FUNCTION t.verdict_no(id text, expect text, sql text, role text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE a record; second text;
BEGIN
  a := t.attempt(sql, role);
  IF a.st IS NULL THEN RETURN 'accepted'; END IF;
  IF NOT t.matches(expect, a.st, a.con, a.msg) THEN
    RETURN 'refused by ' || t.answer(a.st, a.con, a.msg) || ' — '
           || left(a.msg, 140);
  END IF;
  IF t.is_constraint(expect) THEN
    second := t.rerun_without(expect, sql, role);
    IF second IS NOT NULL AND NOT EXISTS (SELECT 1 FROM t.second_cause s
         WHERE s.id = verdict_no.id AND s.cause = second) THEN
      RETURN 'second cause: ' || second;
    END IF;
  END IF;
  RETURN 'pass';
END $$;

CREATE FUNCTION t.no(id text, expect text, sql text, role text DEFAULT 'app')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v text := t.verdict_no(id, expect, sql, role);
BEGIN
  INSERT INTO t.result (id, ok, detail)
  VALUES (id, v = 'pass', CASE WHEN v = 'pass' THEN expect ELSE v END);
END $$;

CREATE FUNCTION t.verdict_ok(sql text, role text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE a record;
BEGIN
  a := t.attempt(sql, role);
  RETURN CASE WHEN a.st IS NULL THEN 'pass'
              ELSE 'refused by ' || t.answer(a.st, a.con, a.msg) || ' — '
                   || left(a.msg, 140) END;
END $$;

CREATE FUNCTION t.ok(id text, sql text, role text DEFAULT 'app') RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v text := t.verdict_ok(sql, role);
BEGIN
  INSERT INTO t.result (id, ok, detail) VALUES (id, v = 'pass', v);
END $$;

-- A fact about the database, read as the superuser.
CREATE FUNCTION t.check(id text, cond text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE b boolean;
BEGIN
  EXECUTE 'SELECT (' || cond || ')::boolean' INTO b;
  INSERT INTO t.result (id, ok, detail)
  VALUES (id, COALESCE(b, false), CASE WHEN b THEN 'holds' ELSE cond END);
EXCEPTION WHEN OTHERS THEN
  INSERT INTO t.result (id, ok, detail) VALUES (id, false, SQLERRM);
END $$;

-- The harness shown a wrong expectation must report it as a failure.
CREATE FUNCTION t.z(id text, verdict text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO t.result (id, ok, detail)
  VALUES (id, verdict <> 'pass', 'checker said: ' || verdict);
END $$;

-- Persistent setup, as a role. A failure is recorded, never silent.
CREATE FUNCTION t.exec(sql text, role text DEFAULT 'app') RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF role <> 'postgres' THEN
    EXECUTE format('SET LOCAL ROLE %I', t.role(role));
  END IF;
  EXECUTE sql;
  RESET ROLE;
EXCEPTION WHEN OTHERS THEN
  INSERT INTO t.result (id, ok, detail)
  VALUES ('SETUP', false, left(sql, 160) || ' :: ' || SQLERRM);
END $$;

-- DM-00 §11's four gates, run against the built schema.
CREATE FUNCTION t.gate1(tables text[]) RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM information_schema.role_table_grants g
    LEFT JOIN pg_roles r ON r.rolname = g.grantee
   WHERE g.table_schema = 'app'
     AND g.privilege_type IN ('UPDATE', 'DELETE', 'TRUNCATE')
     AND (g.table_name = ANY (tables) OR g.table_name IN (
          SELECT c.relname FROM pg_inherits i
            JOIN pg_class c ON c.oid = i.inhrelid
            JOIN pg_class p ON p.oid = i.inhparent
           WHERE p.relnamespace = 'app'::regnamespace
             AND p.relname = ANY (tables)))
     AND (g.grantee = 'PUBLIC' OR r.rolcanlogin)
$$;
CREATE FUNCTION t.gate2() RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM pg_class c
    JOIN pg_roles r ON r.oid = c.relowner
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'app' AND r.rolcanlogin
$$;
-- Gate 3: every relation listed carries every trigger listed, ENABLE ALWAYS;
-- and no user trigger in the schema is in any other state.
CREATE FUNCTION t.gate3(guards text[]) RETURNS bigint LANGUAGE sql AS $$
  SELECT (SELECT count(*) FROM unnest(guards) g
           WHERE NOT EXISTS (SELECT 1 FROM pg_trigger tr
                   JOIN pg_class c ON c.oid = tr.tgrelid
                  WHERE c.relnamespace = 'app'::regnamespace
                    AND c.relname || '.' || tr.tgname = g
                    AND tr.tgenabled = 'A'))
       + (SELECT count(*) FROM pg_trigger tr JOIN pg_class c ON c.oid = tr.tgrelid
           WHERE c.relnamespace = 'app'::regnamespace AND NOT tr.tgisinternal
             AND tr.tgenabled <> 'A')
$$;
-- Gate 4, widened: PostgreSQL numbers a second generated name (_fkey1).
CREATE FUNCTION t.gate4(pat text DEFAULT '(_check|_key|_pkey|_fkey)[0-9]*$')
RETURNS bigint LANGUAGE sql AS $$
  SELECT (SELECT count(*) FROM pg_constraint c
            JOIN pg_class tb ON tb.oid = c.conrelid
           WHERE tb.relnamespace = 'app'::regnamespace
             AND c.contype IN ('c','u','p','f','x') AND c.conname ~ pat)
       + (SELECT count(*) FROM pg_class i
           WHERE i.relnamespace = 'app'::regnamespace AND i.relkind IN ('i','I')
             AND i.relname ~ replace(pat, '|_fkey', '|_idx'))
$$;

-- Coverage: every constraint and KLK code in the schema should be some
-- assertion's expected answer. Listed after the run, not counted.
CREATE VIEW t.uncovered AS
  SELECT c.conname AS name FROM pg_constraint c
    JOIN pg_class tb ON tb.oid = c.conrelid
   WHERE tb.relnamespace = 'app'::regnamespace AND c.conparentid = 0
     AND c.contype IN ('c', 'u', 'f', 'x', 'p')
     AND NOT EXISTS (SELECT 1 FROM t.result r WHERE r.detail = c.conname)
  UNION
  SELECT DISTINCT k FROM pg_proc p
   CROSS JOIN LATERAL regexp_matches(p.prosrc, '(KLK\.[A-Z_]+)', 'g') m(a)
   CROSS JOIN LATERAL (SELECT m.a[1] AS k) x
   WHERE p.pronamespace = 'app'::regnamespace
     AND NOT EXISTS (SELECT 1 FROM t.result r WHERE r.detail = x.k);


-- Fixture builders. Each returns one valid row as an INSERT; a refusal
-- changes one field of it (DM-13's base-row method).
CREATE FUNCTION t.saga(n bigint, typ text, bkey text, o jsonb DEFAULT '{}')
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT t.ins('saga_instance', jsonb_build_object(
    'saga_id', t.u(n), 'saga_ref', 'saga_' || app.crockford(t.u(n)),
    'engine_id', 'ENG-05', 'saga_type', typ, 'correlation_id', t.req(n),
    'business_key', bkey,
    'business_key_pattern', (SELECT business_key_pattern FROM app.saga_kind k
                              WHERE k.saga_type = typ),
    'current_step', (SELECT step_name FROM app.saga_step_definition d
                      WHERE d.saga_type = typ AND d.step_kind = 'forward'
                      ORDER BY ctid LIMIT 1),
    'current_step_kind', 'forward', 'status', 'running',
    'rule_version_id', '019fb970-b840-7000-8000-000000000001'::uuid, 'rule_set', 'payout.timing', 'rule_version_no', 1) || o)
$$;
CREATE FUNCTION t.step(sn bigint, seq int, name text, att int DEFAULT 1,
                       o jsonb DEFAULT '{}') RETURNS text LANGUAGE sql STABLE AS $$
  SELECT t.ins('saga_step', jsonb_build_object(
    'saga_id', t.u(sn), 'saga_ref', 'saga_' || app.crockford(t.u(sn)),
    'saga_type', (SELECT saga_type FROM app.saga_instance WHERE saga_id = t.u(sn)),
    'step_seq', seq, 'step_name', name, 'step_attempt', att, 'outcome', 'pending',
    'idempotency_key', 'saga_' || app.crockford(t.u(sn)) || ':' || name || ':'
                       || att) || o)
$$;
CREATE FUNCTION t.comp(n bigint, sn bigint, seq int, action text,
                       o jsonb DEFAULT '{}') RETURNS text LANGUAGE sql STABLE AS $$
  SELECT t.ins('compensation_log', jsonb_build_object(
    'compensation_id', t.u(n), 'saga_id', t.u(sn), 'for_step_seq', seq,
    'saga_type', (SELECT saga_type FROM app.saga_instance WHERE saga_id = t.u(sn)),
    'action', action, 'reason_code', 'QC.MATERIAL_MISMATCH',
    'outcome', 'succeeded', 'actor', 'system:eng_payout.orchestrator') || o)
$$;
CREATE FUNCTION t.sid(n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT quote_literal(t.u(n))
$$;


CREATE FUNCTION t.v4(n bigint) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT replace(t.u(n)::text, '-7000-', '-4000-')::uuid
$$;
CREATE FUNCTION t.rv(n bigint, o jsonb DEFAULT '{}') RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT t.ins('rule_version', jsonb_build_object(
    'rule_version_id', t.u(n), 'rule_set', 'payout.timing', 'version_no', n,
    'effective_from', '2027-01-01T00:00:00+05:30',
    'body', (SELECT body FROM app.rule_version WHERE version_no = 1),
    'status', 'draft', 'created_by', t.usr(1)) || o)
$$;
-- The seed body with one key replaced.
CREATE FUNCTION t.body(k text, v jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_set(body, ARRAY[k], v) FROM app.rule_version WHERE version_no = 1
$$;


CREATE FUNCTION t.ob(n bigint, o jsonb DEFAULT '{}') RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT t.ins('outbox', jsonb_build_object(
    'event_id', t.ev(n), 'aggregate_type', 'audit_record',
    'aggregate_id', t.ref('audit', 3000 + n), 'event_type', 'AuditRecorded',
    'topic', 'kalakar.platform.audit.v1', 'envelope', '{}'::jsonb) || o)
$$;
CREATE FUNCTION t.pe(n bigint, grp text DEFAULT 'eng_payout.test',
                     o jsonb DEFAULT '{}') RETURNS text LANGUAGE sql STABLE AS $$
  SELECT t.ins('processed_event', jsonb_build_object(
    'consumer_group', grp, 'event_id', t.ev(n),
    'topic', 'kalakar.demand.order.v1') || o)
$$;


-- ============================ ENG-05 · Payout =================================
SELECT t.check('B01', $c$(SELECT count(*) FROM app.saga_kind) = 1
  AND (SELECT count(*) FROM app.saga_step_definition) = 13
  AND (SELECT count(*) FROM app.compensation_action) = 6$c$);

-- S · the saga primitive, as this engine instantiates it
SELECT t.ok('S01', t.saga(1, 'artisan_payout', t.ref('order', 5001) || ':' || t.ref('piece', 6001)));
SELECT t.exec(t.saga(1, 'artisan_payout', t.ref('order', 5001) || ':' || t.ref('piece', 6001)));
SELECT t.no('S02', 'saga_instance_key_uq', t.saga(2, 'artisan_payout', t.ref('order', 5001) || ':' || t.ref('piece', 6001)));
SELECT t.no('S03', 'saga_instance_business_key_form', t.saga(3, 'artisan_payout', t.ref('quote', 5003) || ':' || t.ref('piece', 6003)));
SELECT t.no('S04', 'saga_instance_engine', t.saga(4, 'artisan_payout', t.ref('order', 5004) || ':' || t.ref('piece', 6004),
  '{"engine_id": "ENG-00"}'));
SELECT t.no('S05', 'saga_instance_reason_format', $q$UPDATE app.saga_instance
  SET status = 'failed', ended_at = clock_timestamp(),
      status_reason_code = 'WRONG.NAMESPACE' WHERE saga_id = $q$ || t.sid(1));
SELECT t.no('S06', 'KLK.SAGA_RULE_NOT_IN_FORCE', t.saga(6, 'artisan_payout', t.ref('order', 5006) || ':' || t.ref('piece', 6006),
  '{"started_at": "2026-07-01T00:00:00+05:30"}'));
SELECT t.exec(t.step(1, 1, 'execute_transfer'));
SELECT t.no('S07', 'saga_step_key_is_derived',
  t.step(1, 2, 'await_transfer_outcome', 1, '{"idempotency_key": "random"}'));
SELECT t.ok('S08', $q$UPDATE app.saga_step SET outcome = 'failed',
  reason_code = 'RAIL.UNAVAILABLE', ended_at = clock_timestamp()
  WHERE saga_id = $q$ || t.sid(1) || ';' || t.step(1, 2, 'execute_transfer', 2));
SELECT t.no('S09', 'KLK.SAGA_STEP_ATTEMPT_UNEARNED', t.step(1, 2, 'execute_transfer', 2));
SELECT t.ok('S10', t.comp(1001, 1, 1, 'retry_transfer'));
SELECT t.no('S11', 'compensation_log_actor_format',
  t.comp(1002, 1, 1, 'retry_transfer', '{"actor": "system:eng_other.orchestrator"}'));
SELECT t.no('S12', 'compensation_log_action_fk', t.comp(1003, 1, 1, 'teleport'));

-- One saga per (order, piece): a corporate order's piece is the same shape,
-- and the same piece sold again on another order is a new obligation. DM-03's
-- payout_line_piece_uq is what stops it being paid twice.
SELECT t.ok('S13', t.saga(13, 'artisan_payout',
  t.ref('corpord', 5013) || ':' || t.ref('piece', 6013)));
SELECT t.ok('S14', t.saga(14, 'artisan_payout',
  t.ref('order', 5014) || ':' || t.ref('piece', 6001)));
SELECT t.no('S15', 'saga_instance_business_key_form', t.saga(15,
  'artisan_payout', t.ref('order', 5015)));
SELECT t.ok('S16', t.comp(1016, 1, 1, 'alert_reserve_short',
  '{"actor": "system:eng_payout.scheduler", "outcome": "manual_required"}'));
SELECT t.no('S17', 'compensation_log_actor_format', t.comp(1017, 1, 1,
  'raise_exception', '{"actor": "system:eng_order.qc_resolver"}'));

-- R · rule_version: the seed, the namespace, two people, no overlap, no edits
SELECT t.check('R01', $c$EXISTS (SELECT 1 FROM app.rule_version
  WHERE version_no = 1 AND status = 'active' AND created_by = 'seed:DM-18'
    AND approved_by ~ '^source:' AND effective_to IS NULL)$c$);
SELECT t.no('R02', 'rule_version_namespace',
  t.rv(2, '{"rule_set": "gst.hsn"}'));
SELECT t.no('R03', 'rule_version_body_shape', t.rv(3, '{"body": {}}'));
SELECT t.no('R04', 'rule_version_two_people',
  t.rv(4, jsonb_build_object('approved_by', t.usr(1))));
SELECT t.no('R05', 'rule_version_no_overlap_ex', t.rv(5, jsonb_build_object(
  'status', 'active', 'approved_by', t.usr(2),
  'effective_from', '2026-09-01T00:00:00+05:30')));
SELECT t.no('R06', '42501', $q$UPDATE app.rule_version SET body = '{}'$q$);
SELECT t.ok('R07', t.rv(7));

-- Seven days is a ceiling no version may exceed; a shorter one is allowed.
SELECT t.no('R08', 'rule_version_body_shape', t.rv(8, jsonb_build_object('body',
  t.body('days_after_delivery', '8'))));
SELECT t.ok('R09', t.rv(9, jsonb_build_object('body',
  t.body('days_after_delivery', '5'))));
SELECT t.no('R10', 'rule_version_body_shape', t.rv(10, jsonb_build_object('body',
  t.body('release_time_ist', '"25:00"'))));
SELECT t.no('R12', 'rule_version_body_shape', t.rv(12, jsonb_build_object('body',
  t.body('coverage_alert_bp', '9500'))));
SELECT t.ok('R13', t.rv(13, jsonb_build_object('body',
  t.body('coverage_alert_bp', '12000'))));
SELECT t.check('R11', $c$(SELECT (body ->> 'days_after_delivery')::int = 7
  AND body ->> 'release_time_ist' = '11:00'
  AND (body ->> 'coverage_window_days')::int = 14
  AND body ->> 'coverage_alert_bp' IS NULL FROM app.rule_version
  WHERE version_no = 1)$c$);

-- O · the outbox carries AuditRecorded and nothing else of anyone's
SELECT t.ok('O01', t.ob(1));
SELECT t.no('O02', 'outbox_topic', t.ob(2, '{"event_type": "OrderPlaced"}'));
SELECT t.no('O03', 'outbox_topic', t.ob(3, jsonb_build_object(
  'topic', 'kalakar.demand.order.v1', 'event_type', 'OrderPlaced',
  'aggregate_type', 'order', 'aggregate_id', t.ref('order', 3))));


-- P · dedup: DM-00 1.6's form, and the group is this engine's own
SELECT t.exec(t.pe(1));
SELECT t.no('P01', 'processed_event_'
  || to_char(t.ts(1) AT TIME ZONE 'Asia/Kolkata', 'YYYY_MM') || '_pk', t.pe(1));
SELECT t.no('P02', 'processed_event_own_group', t.pe(2, 'eng_other.test'));


-- G · DM-00 §11's four gates against the built schema
SELECT t.check('G1', $c$t.gate1(ARRAY['compensation_log']::text[]) = 0$c$);
SELECT t.check('G2', 't.gate2() = 0');
SELECT t.check('G3', $c$t.gate3(ARRAY['rule_version.rule_version_guard', 'rule_version.rule_version_ao', 'saga_instance.saga_instance_guard', 'saga_instance.saga_instance_ao', 'saga_step.saga_step_guard', 'saga_step.saga_step_ao', 'compensation_log.compensation_log_ao']::text[]) = 0$c$);
SELECT t.check('G4', 't.gate4() = 0');



-- E · revision 1.1. The factory runs to December 2027 (v1.0: January 2027).
CREATE FUNCTION t.ev_at(d timestamptz, n bigint) RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-7000-8'
          || substr(r, 1, 3) || '-' || substr(r, 4, 12))::uuid
    FROM (SELECT lpad(to_hex((extract(epoch FROM d) * 1000)::bigint + n), 12, '0')
            AS h, lpad(to_hex(n), 15, '0') AS r) x
$$;
SELECT t.check('E01', $c$EXISTS (SELECT 1 FROM pg_class
  WHERE relname = 'processed_event_2027_12' AND relispartition)$c$);
SELECT t.ok('E02', t.pe(9101, 'eng_payout.test', jsonb_build_object('event_id',
  t.ev_at('2027-12-15T00:00:00+05:30', 9101))));
SELECT t.ok('E03', t.pe(9102, 'eng_payout.test', jsonb_build_object('event_id',
  t.ev_at('2027-02-01T00:00:00+05:30', 9102))));

-- Summary
SELECT 'FAIL ' || id || ' · ' || detail FROM t.result WHERE NOT ok ORDER BY n;
SELECT format('RESULT kalakar_eng_payout pass=%s fail=%s',
  count(*) FILTER (WHERE ok), count(*) FILTER (WHERE NOT ok)) FROM t.result;
SELECT 'UNCOVERED ' || string_agg(name, ' ' ORDER BY name) FROM t.uncovered;


-- ===========================================================================
-- Harness · kalakar_eng_commission (ENG-06). Owned by the superuser running the
-- suite; nothing here is granted to the application role.
-- ===========================================================================
\connect kalakar_eng_commission
SET client_min_messages = warning;
CREATE EXTENSION IF NOT EXISTS dblink;
CREATE SCHEMA t;
CREATE TABLE t.result (n serial, id text NOT NULL, ok boolean NOT NULL,
                       detail text);
-- A refusal whose rerun (constraint dropped) is refused by something else is
-- a failure unless its second line of defence is documented here.
CREATE TABLE t.second_cause (id text PRIMARY KEY, cause text NOT NULL);

CREATE FUNCTION t.role(r text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN r IN ('app', 'owner', 'migrator')
              THEN 'kalakar_eng_commission_' || r ELSE r END
$$;

-- Fixture IDs: deterministic UUIDv7s pinned to this month's first IST
-- midnight, n milliseconds after it. Never the clock (DM-14's lesson).
CREATE FUNCTION t.base_ms() RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT (extract(epoch FROM date_trunc('month',
            clock_timestamp() AT TIME ZONE 'Asia/Kolkata')
            AT TIME ZONE 'Asia/Kolkata') * 1000)::bigint
$$;
CREATE FUNCTION t.u(n bigint) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-7000-8'
          || substr(r, 1, 3) || '-' || substr(r, 4, 12))::uuid
    FROM (SELECT lpad(to_hex(t.base_ms() + n), 12, '0') AS h,
                 lpad(to_hex(n), 15, '0') AS r) x
$$;
CREATE FUNCTION t.ev(n bigint) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-7000-9'
          || substr(r, 1, 3) || '-' || substr(r, 4, 12))::uuid
    FROM (SELECT lpad(to_hex(t.base_ms() + n), 12, '0') AS h,
                 lpad(to_hex(n), 15, '0') AS r) x
$$;
CREATE FUNCTION t.ts(n bigint) RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT 'epoch'::timestamptz + (t.base_ms() + n) * interval '1 millisecond'
$$;
CREATE FUNCTION t.ref(p text, n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT p || '_' || app.crockford(t.u(n))
$$;
CREATE FUNCTION t.req(n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT 'req_' || app.crockford(t.u(n))
$$;
CREATE FUNCTION t.usr(n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT 'user_' || app.crockford(t.u(900000 + n))
$$;
CREATE FUNCTION t.tok(n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT 'tok_' || app.crockford(t.u(800000 + n))
$$;
CREATE FUNCTION t.today() RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date
$$;

-- An INSERT with an explicit column list built from the JSON's keys, so a
-- fixture never relies on column order (DM-05's lesson).
CREATE FUNCTION t.ins(tbl text, r jsonb) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT format('INSERT INTO app.%I (%s) SELECT %s FROM '
                'jsonb_populate_record(NULL::app.%I, %L::jsonb)',
                tbl, c, c, tbl, r)
    FROM (SELECT string_agg(quote_ident(k), ', ' ORDER BY k) AS c
            FROM jsonb_object_keys(r) k) x
$$;

-- Run sql as a role, fire deferred checks, always roll back.
CREATE FUNCTION t.attempt(sql text, role text,
                          OUT st text, OUT con text, OUT msg text)
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    IF role <> 'postgres' THEN
      EXECUTE format('SET LOCAL ROLE %I', t.role(role));
    END IF;
    EXECUTE sql;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION USING ERRCODE = 'T0000', MESSAGE = 'T.ROLLBACK';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, con = CONSTRAINT_NAME,
                            msg = MESSAGE_TEXT;
  END;
  IF st = 'T0000' THEN st := NULL; con := NULL; msg := NULL; END IF;
END $$;

CREATE FUNCTION t.is_constraint(expect text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT expect !~ '^KLK\.' AND expect !~ '^[0-9A-Z]{5}$'
$$;

-- What answered: a constraint name, a KLK code, or a SQLSTATE.
CREATE FUNCTION t.answer(st text, con text, msg text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN COALESCE(con, '') <> '' THEN con
              WHEN msg ~ '^KLK\.' THEN split_part(msg, ':', 1)
              ELSE st END
$$;

CREATE FUNCTION t.matches(expect text, st text, con text, msg text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN expect ~ '^KLK\.' THEN split_part(msg, ':', 1) = expect
              WHEN expect ~ '^[0-9A-Z]{5}$' THEN st = expect
              ELSE COALESCE(con, '') = expect END
$$;

-- The refusal audit, built in: drop the named constraint (its root, if it
-- is a partition's clone) and rerun. Acceptance means the constraint was the
-- sole cause; anything else is a second cause, and named.
CREATE FUNCTION t.rerun_without(expect text, sql text, role text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE c oid; rel regclass; nm text; ix oid; st text; cn text; m text;
        err text;
BEGIN
  BEGIN
    -- The root: an inherited CHECK has coninhcount > 0, a cloned key or
    -- foreign key a conparentid. Start from the least-inherited copy.
    SELECT oid INTO c FROM pg_constraint WHERE conname = expect
     ORDER BY coninhcount, conparentid LIMIT 1;
    IF c IS NOT NULL THEN
      WHILE (SELECT conparentid FROM pg_constraint WHERE oid = c) <> 0 LOOP
        c := (SELECT conparentid FROM pg_constraint WHERE oid = c);
      END LOOP;
      SELECT conrelid::regclass, conname INTO rel, nm FROM pg_constraint
       WHERE oid = c;
      EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I CASCADE', rel, nm);
    ELSE
      SELECT oid INTO ix FROM pg_class WHERE relname = expect AND relkind IN
        ('i', 'I');
      IF ix IS NULL THEN
        RAISE EXCEPTION 'T.NO_SUCH_CONSTRAINT %', expect;
      END IF;
      WHILE EXISTS (SELECT 1 FROM pg_inherits WHERE inhrelid = ix) LOOP
        ix := (SELECT inhparent FROM pg_inherits WHERE inhrelid = ix);
      END LOOP;
      EXECUTE format('DROP INDEX %s CASCADE', ix::regclass);
    END IF;
    BEGIN
      IF role <> 'postgres' THEN
        EXECUTE format('SET LOCAL ROLE %I', t.role(role));
      END IF;
      EXECUTE sql;
      SET CONSTRAINTS ALL IMMEDIATE;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, cn = CONSTRAINT_NAME,
                              m = MESSAGE_TEXT;
    END;
    RAISE EXCEPTION USING ERRCODE = 'T0000', MESSAGE = 'T.ROLLBACK';
  EXCEPTION
    WHEN SQLSTATE 'T0000' THEN NULL;
    WHEN OTHERS THEN err := SQLERRM;
  END;
  IF err IS NOT NULL THEN RETURN 'audit error: ' || err; END IF;
  IF st IS NULL THEN RETURN NULL; END IF;
  RETURN t.answer(st, cn, m);
END $$;

CREATE FUNCTION t.verdict_no(id text, expect text, sql text, role text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE a record; second text;
BEGIN
  a := t.attempt(sql, role);
  IF a.st IS NULL THEN RETURN 'accepted'; END IF;
  IF NOT t.matches(expect, a.st, a.con, a.msg) THEN
    RETURN 'refused by ' || t.answer(a.st, a.con, a.msg) || ' — '
           || left(a.msg, 140);
  END IF;
  IF t.is_constraint(expect) THEN
    second := t.rerun_without(expect, sql, role);
    IF second IS NOT NULL AND NOT EXISTS (SELECT 1 FROM t.second_cause s
         WHERE s.id = verdict_no.id AND s.cause = second) THEN
      RETURN 'second cause: ' || second;
    END IF;
  END IF;
  RETURN 'pass';
END $$;

CREATE FUNCTION t.no(id text, expect text, sql text, role text DEFAULT 'app')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v text := t.verdict_no(id, expect, sql, role);
BEGIN
  INSERT INTO t.result (id, ok, detail)
  VALUES (id, v = 'pass', CASE WHEN v = 'pass' THEN expect ELSE v END);
END $$;

CREATE FUNCTION t.verdict_ok(sql text, role text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE a record;
BEGIN
  a := t.attempt(sql, role);
  RETURN CASE WHEN a.st IS NULL THEN 'pass'
              ELSE 'refused by ' || t.answer(a.st, a.con, a.msg) || ' — '
                   || left(a.msg, 140) END;
END $$;

CREATE FUNCTION t.ok(id text, sql text, role text DEFAULT 'app') RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v text := t.verdict_ok(sql, role);
BEGIN
  INSERT INTO t.result (id, ok, detail) VALUES (id, v = 'pass', v);
END $$;

-- A fact about the database, read as the superuser.
CREATE FUNCTION t.check(id text, cond text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE b boolean;
BEGIN
  EXECUTE 'SELECT (' || cond || ')::boolean' INTO b;
  INSERT INTO t.result (id, ok, detail)
  VALUES (id, COALESCE(b, false), CASE WHEN b THEN 'holds' ELSE cond END);
EXCEPTION WHEN OTHERS THEN
  INSERT INTO t.result (id, ok, detail) VALUES (id, false, SQLERRM);
END $$;

-- The harness shown a wrong expectation must report it as a failure.
CREATE FUNCTION t.z(id text, verdict text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO t.result (id, ok, detail)
  VALUES (id, verdict <> 'pass', 'checker said: ' || verdict);
END $$;

-- Persistent setup, as a role. A failure is recorded, never silent.
CREATE FUNCTION t.exec(sql text, role text DEFAULT 'app') RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF role <> 'postgres' THEN
    EXECUTE format('SET LOCAL ROLE %I', t.role(role));
  END IF;
  EXECUTE sql;
  RESET ROLE;
EXCEPTION WHEN OTHERS THEN
  INSERT INTO t.result (id, ok, detail)
  VALUES ('SETUP', false, left(sql, 160) || ' :: ' || SQLERRM);
END $$;

-- DM-00 §11's four gates, run against the built schema.
CREATE FUNCTION t.gate1(tables text[]) RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM information_schema.role_table_grants g
    LEFT JOIN pg_roles r ON r.rolname = g.grantee
   WHERE g.table_schema = 'app'
     AND g.privilege_type IN ('UPDATE', 'DELETE', 'TRUNCATE')
     AND (g.table_name = ANY (tables) OR g.table_name IN (
          SELECT c.relname FROM pg_inherits i
            JOIN pg_class c ON c.oid = i.inhrelid
            JOIN pg_class p ON p.oid = i.inhparent
           WHERE p.relnamespace = 'app'::regnamespace
             AND p.relname = ANY (tables)))
     AND (g.grantee = 'PUBLIC' OR r.rolcanlogin)
$$;
CREATE FUNCTION t.gate2() RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM pg_class c
    JOIN pg_roles r ON r.oid = c.relowner
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'app' AND r.rolcanlogin
$$;
-- Gate 3: every relation listed carries every trigger listed, ENABLE ALWAYS;
-- and no user trigger in the schema is in any other state.
CREATE FUNCTION t.gate3(guards text[]) RETURNS bigint LANGUAGE sql AS $$
  SELECT (SELECT count(*) FROM unnest(guards) g
           WHERE NOT EXISTS (SELECT 1 FROM pg_trigger tr
                   JOIN pg_class c ON c.oid = tr.tgrelid
                  WHERE c.relnamespace = 'app'::regnamespace
                    AND c.relname || '.' || tr.tgname = g
                    AND tr.tgenabled = 'A'))
       + (SELECT count(*) FROM pg_trigger tr JOIN pg_class c ON c.oid = tr.tgrelid
           WHERE c.relnamespace = 'app'::regnamespace AND NOT tr.tgisinternal
             AND tr.tgenabled <> 'A')
$$;
-- Gate 4, widened: PostgreSQL numbers a second generated name (_fkey1).
CREATE FUNCTION t.gate4(pat text DEFAULT '(_check|_key|_pkey|_fkey)[0-9]*$')
RETURNS bigint LANGUAGE sql AS $$
  SELECT (SELECT count(*) FROM pg_constraint c
            JOIN pg_class tb ON tb.oid = c.conrelid
           WHERE tb.relnamespace = 'app'::regnamespace
             AND c.contype IN ('c','u','p','f','x') AND c.conname ~ pat)
       + (SELECT count(*) FROM pg_class i
           WHERE i.relnamespace = 'app'::regnamespace AND i.relkind IN ('i','I')
             AND i.relname ~ replace(pat, '|_fkey', '|_idx'))
$$;

-- Coverage: every constraint and KLK code in the schema should be some
-- assertion's expected answer. Listed after the run, not counted.
CREATE VIEW t.uncovered AS
  SELECT c.conname AS name FROM pg_constraint c
    JOIN pg_class tb ON tb.oid = c.conrelid
   WHERE tb.relnamespace = 'app'::regnamespace AND c.conparentid = 0
     AND c.contype IN ('c', 'u', 'f', 'x', 'p')
     AND NOT EXISTS (SELECT 1 FROM t.result r WHERE r.detail = c.conname)
  UNION
  SELECT DISTINCT k FROM pg_proc p
   CROSS JOIN LATERAL regexp_matches(p.prosrc, '(KLK\.[A-Z_]+)', 'g') m(a)
   CROSS JOIN LATERAL (SELECT m.a[1] AS k) x
   WHERE p.pronamespace = 'app'::regnamespace
     AND NOT EXISTS (SELECT 1 FROM t.result r WHERE r.detail = x.k);


-- Fixture builders. Each returns one valid row as an INSERT; a refusal
-- changes one field of it (DM-13's base-row method).
CREATE FUNCTION t.saga(n bigint, typ text, bkey text, o jsonb DEFAULT '{}')
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT t.ins('saga_instance', jsonb_build_object(
    'saga_id', t.u(n), 'saga_ref', 'saga_' || app.crockford(t.u(n)),
    'engine_id', 'ENG-06', 'saga_type', typ, 'correlation_id', t.req(n),
    'business_key', bkey,
    'business_key_pattern', (SELECT business_key_pattern FROM app.saga_kind k
                              WHERE k.saga_type = typ),
    'current_step', (SELECT step_name FROM app.saga_step_definition d
                      WHERE d.saga_type = typ AND d.step_kind = 'forward'
                      ORDER BY ctid LIMIT 1),
    'current_step_kind', 'forward', 'status', 'running',
    'rule_version_id', '019fb970-b840-7000-8000-000000000001'::uuid, 'rule_set', 'commission.policy', 'rule_version_no', 1) || o)
$$;
CREATE FUNCTION t.step(sn bigint, seq int, name text, att int DEFAULT 1,
                       o jsonb DEFAULT '{}') RETURNS text LANGUAGE sql STABLE AS $$
  SELECT t.ins('saga_step', jsonb_build_object(
    'saga_id', t.u(sn), 'saga_ref', 'saga_' || app.crockford(t.u(sn)),
    'saga_type', (SELECT saga_type FROM app.saga_instance WHERE saga_id = t.u(sn)),
    'step_seq', seq, 'step_name', name, 'step_attempt', att, 'outcome', 'pending',
    'idempotency_key', 'saga_' || app.crockford(t.u(sn)) || ':' || name || ':'
                       || att) || o)
$$;
CREATE FUNCTION t.comp(n bigint, sn bigint, seq int, action text,
                       o jsonb DEFAULT '{}') RETURNS text LANGUAGE sql STABLE AS $$
  SELECT t.ins('compensation_log', jsonb_build_object(
    'compensation_id', t.u(n), 'saga_id', t.u(sn), 'for_step_seq', seq,
    'saga_type', (SELECT saga_type FROM app.saga_instance WHERE saga_id = t.u(sn)),
    'action', action, 'reason_code', 'QC.MATERIAL_MISMATCH',
    'outcome', 'succeeded', 'actor', 'system:eng_commission.orchestrator') || o)
$$;
CREATE FUNCTION t.sid(n bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT quote_literal(t.u(n))
$$;


CREATE FUNCTION t.v4(n bigint) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT replace(t.u(n)::text, '-7000-', '-4000-')::uuid
$$;
CREATE FUNCTION t.rv(n bigint, o jsonb DEFAULT '{}') RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT t.ins('rule_version', jsonb_build_object(
    'rule_version_id', t.u(n), 'rule_set', 'commission.policy', 'version_no', n,
    'effective_from', '2027-01-01T00:00:00+05:30',
    'body', (SELECT body FROM app.rule_version WHERE version_no = 1),
    'status', 'draft', 'created_by', t.usr(1)) || o)
$$;
-- The seed body with one key replaced.
CREATE FUNCTION t.body(k text, v jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_set(body, ARRAY[k], v) FROM app.rule_version WHERE version_no = 1
$$;


CREATE FUNCTION t.ob(n bigint, o jsonb DEFAULT '{}') RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT t.ins('outbox', jsonb_build_object(
    'event_id', t.ev(n), 'aggregate_type', 'audit_record',
    'aggregate_id', t.ref('audit', 3000 + n), 'event_type', 'AuditRecorded',
    'topic', 'kalakar.platform.audit.v1', 'envelope', '{}'::jsonb) || o)
$$;
CREATE FUNCTION t.pe(n bigint, grp text DEFAULT 'eng_commission.test',
                     o jsonb DEFAULT '{}') RETURNS text LANGUAGE sql STABLE AS $$
  SELECT t.ins('processed_event', jsonb_build_object(
    'consumer_group', grp, 'event_id', t.ev(n),
    'topic', 'kalakar.demand.order.v1') || o)
$$;


-- ============================ ENG-06 · Commission =============================
-- Commission c runs under saga c and is keyed comm_ of fixture 10000 + c.
CREATE FUNCTION t.cid(c bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT quote_literal(t.u(10000 + c))
$$;
CREATE FUNCTION t.cm(c bigint, kind text, o jsonb DEFAULT '{}') RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT t.ins('commission', jsonb_build_object(
    'commission_id', t.u(10000 + c), 'commission_ref', t.ref('comm', 10000 + c),
    'saga_id', t.u(c), 'saga_type', kind, 'kind', kind, 'origin', 'buyer',
    'craft_id', t.u(20000), 'buyer_user_id', t.u(30000 + c), 'unit_count', 1)
    || CASE kind WHEN 'full_commission'
         THEN jsonb_build_object('state', 'requested', 'brief_token', t.tok(c))
         ELSE jsonb_build_object('state', 'accepted',
           'order_ref', t.ref('order', 40000 + c), 'accepted_at', t.ts(c),
           'agreed_completion_date', t.today() + 15) END
    || o)
$$;
-- A corporate production run of three units, for corporate order 5000 + c.
CREATE FUNCTION t.run(c bigint, o jsonb DEFAULT '{}') RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT t.cm(c, 'full_commission', jsonb_build_object('origin', 'corporate',
    'buyer_user_id', NULL, 'brief_token', NULL, 'unit_count', 3,
    'corporate_order_ref', t.ref('corpord', 5000 + c)) || o)
$$;
CREATE FUNCTION t.q(c bigint, a int, o jsonb DEFAULT '{}') RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT t.ins('commission_quote', jsonb_build_object(
    'commission_id', t.u(10000 + c), 'attempt_no', a,
    'unit_count', (SELECT unit_count FROM app.commission
                    WHERE commission_id = t.u(10000 + c)),
    'artisan_id', t.u(50000 + a)) || o)
$$;
-- The maker's answer: ₹1,500 per piece, ₹3,300 in the shop, a ₹400 advance.
-- Overrides replace a value; a JSON null sets SQL NULL.
CREATE FUNCTION t.quoted(c bigint, a int, o jsonb DEFAULT '{}') RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT format('UPDATE app.commission_quote SET %s WHERE commission_id = %L '
                'AND attempt_no = %s', string_agg(format('%I = %s', k,
                CASE WHEN jsonb_typeof(v) = 'null' THEN 'NULL'
                     ELSE quote_literal(v #>> '{}') END), ', ' ORDER BY k),
                t.u(10000 + c), a)
    FROM jsonb_each(jsonb_build_object('outcome', 'quoted',
           'responded_at', clock_timestamp(), 'payout_per_unit_minor', 150000,
           'shop_price_per_unit_minor', 330000,
           'pricing_rule_ref', 'pricing.bands@1',
           'completion_date', t.today() + 20, 'materials_advance_minor', 40000)
           || o) AS e(k, v)
$$;
CREATE FUNCTION t.cp(c bigint, unit int, p bigint, o jsonb DEFAULT '{}')
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT t.ins('commission_piece', jsonb_build_object(
    'commission_id', t.u(10000 + c), 'unit_no', unit,
    'unit_count', (SELECT unit_count FROM app.commission
                    WHERE commission_id = t.u(10000 + c)),
    'piece_id', t.u(60000 + p), 'piece_ref', t.ref('piece', 60000 + p)) || o)
$$;
CREATE FUNCTION t.rev(c bigint, r int, o jsonb DEFAULT '{}') RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT t.ins('commission_revision', jsonb_build_object(
    'commission_id', t.u(10000 + c), 'revision_no', r,
    'previous_completion_date', (SELECT agreed_completion_date
       FROM app.commission WHERE commission_id = t.u(10000 + c)),
    'proposed_completion_date', t.today() + 30,
    'reason_code', 'COMM.PRODUCTION_OVERRUN') || o)
$$;
CREATE FUNCTION t.upd(c bigint, s text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT 'UPDATE app.commission SET ' || s || ' WHERE commission_id = '
         || t.cid(c)
$$;
-- Sagas for commissions 20-39 (full), 40-49 (personalisation), 60 (wrong key).
SELECT t.exec(t.saga(c, 'full_commission', t.ref('comm', 10000 + c)))
  FROM generate_series(20, 39) c;
SELECT t.exec(t.saga(c, 'personalisation', t.ref('comm', 10000 + c)))
  FROM generate_series(40, 49) c;
SELECT t.exec(t.saga(60, 'full_commission', t.ref('comm', 99999)));


-- S · the saga primitive, as this engine instantiates it
SELECT t.ok('S01', t.saga(1, 'full_commission', t.ref('comm', 10901)));
SELECT t.exec(t.saga(1, 'full_commission', t.ref('comm', 10901)));
SELECT t.no('S02', 'saga_instance_key_uq', t.saga(2, 'full_commission', t.ref('comm', 10901)));
SELECT t.no('S03', 'saga_instance_business_key_form', t.saga(3, 'full_commission', t.ref('order', 5003)));
SELECT t.no('S04', 'saga_instance_engine', t.saga(4, 'full_commission', t.ref('comm', 10904),
  '{"engine_id": "ENG-00"}'));
SELECT t.no('S05', 'saga_instance_reason_format', $q$UPDATE app.saga_instance
  SET status = 'failed', ended_at = clock_timestamp(),
      status_reason_code = 'WRONG.NAMESPACE' WHERE saga_id = $q$ || t.sid(1));
SELECT t.no('S06', 'KLK.SAGA_RULE_NOT_IN_FORCE', t.saga(6, 'full_commission', t.ref('comm', 10906),
  '{"started_at": "2026-07-01T00:00:00+05:30"}'));
SELECT t.exec(t.step(1, 1, 'route_to_artisan'));
SELECT t.no('S07', 'saga_step_key_is_derived',
  t.step(1, 2, 'await_quote', 1, '{"idempotency_key": "random"}'));
SELECT t.ok('S08', $q$UPDATE app.saga_step SET outcome = 'failed',
  reason_code = 'RAIL.UNAVAILABLE', ended_at = clock_timestamp()
  WHERE saga_id = $q$ || t.sid(1) || ';' || t.step(1, 2, 'route_to_artisan', 2));
SELECT t.no('S09', 'KLK.SAGA_STEP_ATTEMPT_UNEARNED', t.step(1, 2, 'route_to_artisan', 2));
SELECT t.ok('S10', t.comp(1001, 1, 1, 'reroute_to_artisan'));
SELECT t.no('S11', 'compensation_log_actor_format',
  t.comp(1002, 1, 1, 'reroute_to_artisan', '{"actor": "system:eng_other.orchestrator"}'));
SELECT t.no('S12', 'compensation_log_action_fk', t.comp(1003, 1, 1, 'teleport'));

SELECT t.check('B01', $c$(SELECT count(*) FROM app.saga_kind) = 2
  AND (SELECT count(*) FROM app.saga_step_definition) = 15
  AND (SELECT count(*) FROM app.compensation_action) = 8
  AND (SELECT count(*) FROM app.commission_transition) = 12$c$);

-- K · the kill-switches: D-23's phasing and D-43's standing switch
SELECT t.no('K01', 'KLK.FULL_COMMISSION_SUSPENDED', t.cm(20, 'full_commission'));
SELECT t.ok('K02', t.cm(40, 'personalisation'));
SELECT t.no('K03', 'kill_switch_engaged_reason_present', format($q$UPDATE app.kill_switch
  SET changed_by = %L, changed_at = clock_timestamp(), is_engaged = true WHERE switch_key = 'custom_builds'$q$, t.usr(9)));
SELECT t.no('K04', 'kill_switch_engaged_says_why', format($q$UPDATE app.kill_switch
  SET changed_by = %L, changed_at = clock_timestamp(), is_engaged = true, engaged_reason = '   '
  WHERE switch_key = 'custom_builds'$q$, t.usr(9)));
SELECT t.no('K05', 'kill_switch_disengaged_is_silent', format($q$UPDATE app.kill_switch
  SET changed_by = %L, changed_at = clock_timestamp(), is_engaged = false WHERE switch_key = 'full_commission'$q$, t.usr(9)));
SELECT t.no('K06', 'kill_switch_changer_format', $q$UPDATE app.kill_switch
  SET changed_by = 'user_ops-desk', changed_at = clock_timestamp()
  WHERE switch_key = 'custom_builds'$q$);
SELECT t.no('K07', 'kill_switch_known', $q$INSERT INTO app.kill_switch
  (switch_key, is_engaged, changed_by) VALUES ('coupons', false, 'seed:DM-18')$q$,
  'owner');
SELECT t.no('K08', '42501', $q$INSERT INTO app.kill_switch
  (switch_key, is_engaged, changed_by) VALUES ('custom_builds', false,
  'seed:DM-18')$q$);
SELECT t.no('K09', 'KLK.CUSTOM_BUILDS_SUSPENDED', format($q$UPDATE app.kill_switch
  SET changed_by = %L, changed_at = clock_timestamp(), is_engaged = true, engaged_reason = 'artisan payout rail incident'
  WHERE switch_key = 'custom_builds'; $q$, t.usr(9)) || t.cm(41, 'personalisation'));
-- Fail closed: with the row gone, the switch reads as engaged.
SELECT t.no('K10', 'KLK.CUSTOM_BUILDS_SUSPENDED', $q$DELETE FROM app.kill_switch
  WHERE switch_key = 'custom_builds'; $q$ || t.cm(42, 'personalisation'), 'owner');
-- Phase 2 opens: a person disengages D-23's switch.
SELECT t.exec(format($q$UPDATE app.kill_switch SET is_engaged = false,
  engaged_reason = NULL, changed_by = %L, changed_at = clock_timestamp()
  WHERE switch_key = 'full_commission'$q$, t.usr(1)));
SELECT t.ok('K11', t.cm(21, 'full_commission'));

-- CM · the commission's shape
SELECT t.no('CM01', 'KLK.COMMISSION_BIRTH', t.cm(22, 'full_commission',
  '{"state": "quoted"}'));
SELECT t.no('CM02', 'commission_ref_encodes_id', t.cm(60, 'full_commission',
  jsonb_build_object('commission_ref', t.ref('comm', 99999))));
SELECT t.no('CM03', 'commission_saga_is_kind', t.cm(23, 'personalisation',
  '{"saga_type": "full_commission"}'));
SELECT t.no('CM04', 'commission_saga_fk', t.cm(43, 'full_commission'));
SELECT t.no('CM05', 'commission_buyer_named', t.cm(24, 'full_commission',
  '{"buyer_user_id": null}'));
SELECT t.no('CM06', 'commission_buyer_only_for_buyer', t.run(25,
  jsonb_build_object('buyer_user_id', t.u(30025))));
SELECT t.no('CM07', 'commission_run_names_order', t.run(26,
  '{"corporate_order_ref": null}'));
SELECT t.no('CM08', 'commission_run_only_for_corporate', t.cm(27,
  'full_commission', jsonb_build_object('corporate_order_ref',
  t.ref('corpord', 27))));
SELECT t.no('CM09', 'commission_corporate_ref_format', t.run(28,
  '{"corporate_order_ref": "corpord_42"}'));
SELECT t.no('CM10', 'commission_order_ref_format', t.cm(29, 'full_commission',
  '{"order_ref": "order_42"}'));
SELECT t.no('CM11', 'commission_run_has_no_order', t.run(30,
  jsonb_build_object('order_ref', t.ref('order', 30))));
SELECT t.no('CM12', 'commission_brief_token_format', t.cm(31, 'full_commission',
  '{"brief_token": "a portrait of my mother"}'));
SELECT t.no('CM13', 'commission_buyer_brief_present', t.cm(32, 'full_commission',
  '{"brief_token": null}'));
SELECT t.no('CM14', 'commission_personalisation_has_no_brief',
  t.cm(44, 'personalisation', jsonb_build_object('brief_token', t.tok(44))));
SELECT t.no('CM15', 'commission_units_positive', t.run(33, '{"unit_count": 0}'));
SELECT t.no('CM16', 'commission_buyer_single_unit', t.cm(34, 'full_commission',
  '{"unit_count": 2}'));
SELECT t.no('CM17', 'commission_personalisation_is_buyers', t.cm(45,
  'personalisation', jsonb_build_object('origin', 'corporate',
  'buyer_user_id', NULL, 'order_ref', NULL,
  'corporate_order_ref', t.ref('corpord', 45))));
SELECT t.no('CM18', 'commission_unaccepted_is_bare', t.cm(35, 'full_commission',
  jsonb_build_object('accepted_at', t.ts(35))));
-- An unknown kind always meets a second rule: its saga can be no kind of
-- the engine's, so either the kind-equals-type rule or the saga key answers.
INSERT INTO t.second_cause VALUES ('CM19', 'commission_saga_is_kind');
SELECT t.no('CM19', 'commission_kind', t.cm(36, 'full_commission',
  '{"kind": "bespoke"}'));
SELECT t.no('CM20', 'commission_origin', t.cm(37, 'full_commission',
  '{"origin": "gift", "buyer_user_id": null}'));
SELECT t.no('CM21', 'commission_state', 'ALTER TABLE app.commission '
  || 'DISABLE TRIGGER commission_guard; ' || t.cm(38, 'full_commission',
  '{"state": "drafted"}'), 'postgres');
SELECT t.exec(t.saga(61, 'full_commission', 'comm_' || app.crockford(t.v4(10061))));
SELECT t.no('CM22', 'commission_id_is_v7', t.cm(61, 'full_commission',
  jsonb_build_object('commission_id', t.v4(10061),
  'commission_ref', 'comm_' || app.crockford(t.v4(10061)))));
-- A personalisation has no quote to name, so the quote key answers too.
INSERT INTO t.second_cause VALUES ('CM23', 'commission_accepted_quote_fk');
SELECT t.no('CM23', 'commission_personalisation_unquoted', t.cm(46,
  'personalisation', '{"accepted_attempt_no": 1}'));

-- Q · quotes: one maker at a time, answered once
SELECT t.exec(t.cm(21, 'full_commission'));
SELECT t.ok('Q01', t.q(21, 1));
SELECT t.exec(t.q(21, 1));
SELECT t.no('Q02', 'KLK.COMMISSION_QUOTE_SEQ', t.q(21, 3));
SELECT t.no('Q03', 'KLK.COMMISSION_QUOTE_BIRTH', t.q(21, 2,
  '{"outcome": "quoted"}'));
SELECT t.no('Q04', 'commission_quote_one_live', t.q(21, 2));
SELECT t.no('Q05', 'commission_quote_commission_fk', $q$UPDATE app.commission_quote
  SET outcome = 'declined', outcome_reason_code = 'COMM.ARTISAN_DECLINED',
  responded_at = clock_timestamp(); $q$ || t.q(21, 2, '{"unit_count": 2}'));
SELECT t.no('Q06', 'commission_quote_quoted_complete',
  t.quoted(21, 1, '{"completion_date": null}'));
SELECT t.no('Q07', 'commission_quote_unquoted_bare', $q$UPDATE app.commission_quote
  SET outcome = 'declined', outcome_reason_code = 'COMM.ARTISAN_DECLINED',
  responded_at = clock_timestamp(), payout_per_unit_minor = 150000$q$);
SELECT t.no('Q08', 'commission_quote_refusal_says_why',
  $q$UPDATE app.commission_quote SET outcome = 'declined',
  responded_at = clock_timestamp()$q$);
SELECT t.no('Q09', 'commission_quote_reason_only_on_refusal',
  t.quoted(21, 1, '{"outcome_reason_code": "COMM.ARTISAN_DECLINED"}'));
SELECT t.no('Q10', 'commission_quote_reason_format', $q$UPDATE app.commission_quote
  SET outcome = 'declined', outcome_reason_code = 'too busy',
  responded_at = clock_timestamp()$q$);
SELECT t.no('Q11', 'commission_quote_payout_whole_rupees',
  t.quoted(21, 1, '{"payout_per_unit_minor": 150050}'));
SELECT t.no('Q12', 'commission_quote_price_whole_rupees',
  t.quoted(21, 1, '{"shop_price_per_unit_minor": 330050}'));
SELECT t.no('Q13', 'commission_quote_price_covers_payout',
  t.quoted(21, 1, '{"shop_price_per_unit_minor": 100000}'));
SELECT t.no('Q14', 'commission_quote_advance_bounded',
  t.quoted(21, 1, '{"materials_advance_minor": 150100}'));
SELECT t.no('Q15', 'commission_quote_pricing_ref_format',
  t.quoted(21, 1, '{"pricing_rule_ref": "pricing.bands@0"}'));
SELECT t.no('Q16', 'commission_quote_completes_later',
  t.quoted(21, 1, jsonb_build_object('completion_date', t.today() - 1)));
SELECT t.no('Q17', 'commission_quote_answered_has_time',
  t.quoted(21, 1, '{"responded_at": null}'));
SELECT t.no('Q18', 'commission_quote_pending_has_no_time',
  $q$UPDATE app.commission_quote SET responded_at = clock_timestamp()$q$);
SELECT t.no('Q19', 'commission_quote_outcome', $q$UPDATE app.commission_quote
  SET outcome = 'ghosted', outcome_reason_code = 'COMM.NO_RESPONSE',
  responded_at = clock_timestamp()$q$);
SELECT t.no('Q20', 'KLK.COMMISSION_QUOTE_ANSWERED', t.quoted(21, 1) || '; '
  || t.quoted(21, 1));
SELECT t.no('Q21', '42501',
  $q$UPDATE app.commission_quote SET artisan_id = respond_by::text::uuid$q$);
SELECT t.no('Q22', 'KLK.COMMISSION_QUOTE_PINNED', format(
  'UPDATE app.commission_quote SET artisan_id = %L', t.u(50009)), 'owner');
SELECT t.no('Q23', 'commission_quote_respond_after_request',
  $q$UPDATE app.commission_quote SET outcome = 'declined',
  outcome_reason_code = 'COMM.ARTISAN_DECLINED', responded_at = clock_timestamp();
  $q$ || t.q(21, 2, '{"respond_by": "2020-01-01T00:00Z"}'));
SELECT t.no('Q24', 'commission_quote_currency', $q$UPDATE app.commission_quote
  SET outcome = 'declined', outcome_reason_code = 'COMM.ARTISAN_DECLINED',
  responded_at = clock_timestamp(); $q$ || t.q(21, 2, '{"currency_code": "RUPEE"}'));
SELECT t.no('Q25', 'commission_quote_attempt_positive', 'ALTER TABLE '
  || 'app.commission_quote DISABLE TRIGGER commission_quote_guard; '
  || 'UPDATE app.commission_quote SET outcome = ''declined'', '
  || 'outcome_reason_code = ''COMM.X'', responded_at = clock_timestamp(); '
  || t.q(21, 0), 'postgres');
-- The first maker declines; the brief is routed to a second, who quotes.
SELECT t.exec($q$UPDATE app.commission_quote SET outcome = 'declined',
  outcome_reason_code = 'COMM.ARTISAN_DECLINED', responded_at = clock_timestamp()
  WHERE attempt_no = 1 AND commission_id = $q$ || t.cid(21));
SELECT t.exec(t.q(21, 2));
SELECT t.exec(t.quoted(21, 2));
SELECT t.exec(t.upd(21, $q$state = 'quoted'$q$));
SELECT t.no('Q26', 'KLK.COMMISSION_NOT_REQUESTING', t.q(21, 3));

-- A · acceptance: paid, dated, and on a quote that was a quote
SELECT t.no('A01', 'commission_buyer_paid_from_acceptance', t.upd(21, format(
  $q$state = 'accepted', accepted_attempt_no = 2, accepted_at = clock_timestamp(),
  agreed_completion_date = %L$q$, t.today() + 20)));
SELECT t.no('A02', 'commission_accepted_is_dated', t.upd(21, format(
  $q$state = 'accepted', accepted_attempt_no = 2, accepted_at = clock_timestamp(),
  order_ref = %L$q$, t.ref('order', 40021))));
SELECT t.no('A03', 'commission_full_names_its_quote', t.upd(21, format(
  $q$state = 'accepted', accepted_at = clock_timestamp(), order_ref = %L,
  agreed_completion_date = %L$q$, t.ref('order', 40021), t.today() + 20)));
SELECT t.no('A04', 'commission_accepted_quote_fk', t.upd(21, format(
  $q$state = 'accepted', accepted_attempt_no = 1, accepted_at = clock_timestamp(),
  order_ref = %L, agreed_completion_date = %L$q$, t.ref('order', 40021),
  t.today() + 20)));
SELECT t.exec(t.upd(21, format(
  $q$state = 'accepted', accepted_attempt_no = 2, accepted_at = clock_timestamp(),
  order_ref = %L, agreed_completion_date = %L$q$, t.ref('order', 40021),
  t.today() + 20)));

-- CP · pieces: bound at acceptance, one commission each, never edited
SELECT t.exec(t.cm(22, 'full_commission'));
SELECT t.no('CP01', 'KLK.COMMISSION_PIECE_UNEARNED', t.cp(22, 1, 22));
SELECT t.no('CP02', 'commission_piece_ref_encodes_id', t.cp(21, 1, 21,
  jsonb_build_object('piece_ref', t.ref('piece', 99))));
SELECT t.no('CP03', 'commission_piece_unit_in_range', t.cp(21, 2, 21));
SELECT t.no('CP04', 'commission_piece_commission_fk', t.cp(21, 2, 21,
  '{"unit_count": 2}'));
SELECT t.no('CP05', 'KLK.COMMISSION_PIECES_INCOMPLETE',
  t.upd(21, $q$state = 'in_production'$q$));
SELECT t.exec(t.cp(21, 1, 21));
SELECT t.exec(t.cm(40, 'personalisation'));
SELECT t.no('CP06', 'commission_piece_once_uq', t.cp(40, 1, 21));
SELECT t.no('CP07', '42501', $q$UPDATE app.commission_piece SET unit_no = 1$q$);
SELECT t.no('CP08', 'KLK.APPEND_ONLY', $q$UPDATE app.commission_piece
  SET unit_no = 1$q$, 'owner');

-- X · the machine: edges, terminals, and the facts each state carries
SELECT t.exec(t.upd(21, $q$state = 'in_production'$q$));
SELECT t.no('X01', 'KLK.COMMISSION_TRANSITION', t.upd(21, $q$state = 'quoted'$q$));
SELECT t.no('X02', 'commission_closed_says_why',
  t.upd(21, $q$state = 'closed', closed_at = clock_timestamp()$q$));
SELECT t.no('X03', 'commission_closed_has_time',
  t.upd(21, $q$state = 'closed', state_reason_code = 'COMM.OVERRUN_REFUSED'$q$));
SELECT t.no('X04', 'commission_completed_has_time',
  t.upd(21, $q$state = 'completed'$q$));
SELECT t.no('X05', 'commission_reason_only_when_closed',
  t.upd(21, $q$state_reason_code = 'COMM.LATE'$q$));
SELECT t.no('X06', 'commission_completion_only_when_completed',
  t.upd(21, $q$completed_at = clock_timestamp()$q$));
SELECT t.no('X07', 'commission_close_only_when_closed',
  t.upd(21, $q$closed_at = clock_timestamp()$q$));
SELECT t.no('X08', 'commission_reason_format', t.upd(21, $q$state = 'closed',
  closed_at = clock_timestamp(), state_reason_code = 'refunded'$q$));
SELECT t.no('X09', '42501', t.upd(21, $q$kind = 'personalisation'$q$));
SELECT t.no('X10', 'KLK.COMMISSION_PINNED',
  t.upd(21, $q$craft_id = buyer_user_id$q$), 'owner');
SELECT t.no('X11', 'KLK.COMMISSION_PINNED', t.upd(21, format('order_ref = %L',
  t.ref('order', 77))));
SELECT t.no('X12', '42501', $q$DELETE FROM app.commission$q$);
SELECT t.no('X13', 'KLK.APPEND_ONLY', $q$DELETE FROM app.commission$q$, 'owner');

-- V · a production overrun: a later date the buyer must accept
SELECT t.no('V01', 'KLK.COMMISSION_REVISION_STALE', t.rev(21, 1,
  jsonb_build_object('previous_completion_date', t.today() + 19)));
SELECT t.no('V02', 'KLK.COMMISSION_REVISION_STALE', t.rev(22, 1,
  jsonb_build_object('previous_completion_date', t.today() + 20)));
SELECT t.no('V03', 'commission_revision_later', t.rev(21, 1,
  jsonb_build_object('proposed_completion_date', t.today() + 18)));
SELECT t.no('V04', 'commission_revision_reason_format', t.rev(21, 1,
  '{"reason_code": "late"}'));
SELECT t.no('V05', 'KLK.COMMISSION_REVISION_BIRTH', t.rev(21, 1,
  '{"outcome": "accepted"}'));
SELECT t.no('V06', 'KLK.COMMISSION_REVISION_SEQ', t.rev(21, 3));
SELECT t.exec(t.rev(21, 1));
SELECT t.no('V07', 'commission_revision_one_pending', t.rev(21, 2));
SELECT t.no('V08', 'commission_revision_decided_has_time',
  $q$UPDATE app.commission_revision SET outcome = 'accepted'$q$);
SELECT t.no('V09', 'commission_revision_pending_undecided',
  $q$UPDATE app.commission_revision SET decided_at = clock_timestamp()$q$);
SELECT t.no('V10', 'commission_revision_decider_is_person',
  $q$UPDATE app.commission_revision SET outcome = 'accepted',
  decided_at = clock_timestamp(), decided_by = 'system:eng_commission.x'$q$);
SELECT t.no('V11', 'commission_revision_outcome', format(
  $q$UPDATE app.commission_revision SET outcome = 'maybe',
  decided_at = clock_timestamp(), decided_by = %L$q$, t.usr(21)));
SELECT t.no('V12', 'KLK.COMMISSION_DATE_UNAGREED', t.upd(21, format(
  'agreed_completion_date = %L', t.today() + 30)));
SELECT t.no('V13', 'KLK.COMMISSION_REVISION_PINNED', format(
  'UPDATE app.commission_revision SET proposed_completion_date = %L',
  t.today() + 40), 'owner');
SELECT t.no('V14', 'commission_revision_no_positive', 'ALTER TABLE '
  || 'app.commission_revision DISABLE TRIGGER commission_revision_guard; '
  || t.rev(21, 0, jsonb_build_object('outcome', 'rejected',
  'decided_at', clock_timestamp(), 'decided_by', t.usr(1))), 'postgres');
SELECT t.ok('V15', format($q$UPDATE app.commission_revision SET outcome =
  'accepted', decided_at = clock_timestamp(), decided_by = %L$q$, t.usr(21))
  || '; ' || t.upd(21, format('agreed_completion_date = %L', t.today() + 30)));
SELECT t.exec(format($q$UPDATE app.commission_revision SET outcome = 'accepted',
  decided_at = clock_timestamp(), decided_by = %L$q$, t.usr(21)));
SELECT t.no('V16', 'KLK.COMMISSION_REVISION_DECIDED',
  $q$UPDATE app.commission_revision SET outcome = 'rejected'$q$);
SELECT t.exec(t.upd(21, format('agreed_completion_date = %L', t.today() + 30)));
SELECT t.check('V17', $c$(SELECT agreed_completion_date = t.today() + 30
  FROM app.commission WHERE commission_id = t.u(10021))$c$);

-- Completion, and nothing after it
SELECT t.exec(t.upd(21, $q$state = 'completed', completed_at = clock_timestamp()$q$));
SELECT t.no('X14', 'KLK.COMMISSION_TERMINAL', t.upd(21, format(
  'agreed_completion_date = %L', t.today() + 31)));
SELECT t.no('X15', 'KLK.COMMISSION_TERMINAL',
  t.upd(21, $q$state = 'closed', closed_at = clock_timestamp(),
  state_reason_code = 'COMM.LATE'$q$));
-- Personalisation: born accepted on the buyer's order, its piece already
-- listed and sold; it goes to production and completes.
SELECT t.ok('X16', t.cp(40, 1, 40) || '; '
  || t.upd(40, $q$state = 'in_production'$q$) || '; '
  || t.upd(40, $q$state = 'completed', completed_at = clock_timestamp()$q$));
-- A production run of three: an advance up to three payouts, and three
-- pieces before production.
SELECT t.exec(t.run(23));
SELECT t.exec(t.q(23, 1));
SELECT t.no('X17', 'commission_quote_advance_bounded',
  t.quoted(23, 1, '{"materials_advance_minor": 450100}'));
SELECT t.ok('X18', t.quoted(23, 1, '{"materials_advance_minor": 450000}') || '; ' || t.upd(23, format(
  $q$state = 'quoted'$q$)) || '; ' || t.upd(23, format(
  $q$state = 'accepted', accepted_attempt_no = 1, accepted_at = clock_timestamp(),
  agreed_completion_date = %L$q$, t.today() + 20)) || '; ' || t.cp(23, 1, 231)
  || '; ' || t.cp(23, 2, 232) || '; ' || t.cp(23, 3, 233) || '; '
  || t.upd(23, $q$state = 'in_production'$q$));
SELECT t.ok('X19', t.upd(22, $q$state = 'closed', closed_at = clock_timestamp(),
  state_reason_code = 'COMM.NO_CAPABLE_ARTISAN'$q$));

SELECT t.no('V18', 'commission_revision_commission_fk', t.rev(99, 1,
  jsonb_build_object('previous_completion_date', t.today() + 1)));
SELECT t.no('F01', 'commission_transition_kind', $q$INSERT INTO
  app.commission_transition VALUES ('bespoke', 'requested', 'quoted', NULL)$q$,
  'owner');
SELECT t.no('F02', 'commission_transition_moves', $q$INSERT INTO
  app.commission_transition VALUES ('full_commission', 'quoted', 'quoted',
  NULL)$q$, 'owner');
SELECT t.no('F03', '42501', $q$INSERT INTO app.commission_transition VALUES
  ('full_commission', 'completed', 'quoted', NULL)$q$);

-- OC · the commission topic: six events, keyed by the commission
SELECT t.ok('OC01', t.ob(101, jsonb_build_object('topic',
  'kalakar.demand.commission.v1', 'event_type', 'CommissionAccepted',
  'aggregate_type', 'commission', 'aggregate_id', t.ref('comm', 10021))));
SELECT t.no('OC02', 'outbox_commission_vocabulary', t.ob(102, jsonb_build_object(
  'topic', 'kalakar.demand.commission.v1', 'event_type', 'CommissionStarted',
  'aggregate_type', 'commission', 'aggregate_id', t.ref('comm', 10021))));
SELECT t.no('OC03', 'outbox_commission_keyed', t.ob(103, jsonb_build_object(
  'topic', 'kalakar.demand.commission.v1', 'event_type', 'CommissionAccepted',
  'aggregate_type', 'order', 'aggregate_id', t.ref('order', 40021))));
SELECT t.no('OC04', 'outbox_commission_vocabulary', t.ob(104, jsonb_build_object(
  'topic', 'kalakar.demand.commission.v1', 'aggregate_type', 'commission',
  'aggregate_id', t.ref('comm', 10021))));
SELECT t.no('OC05', 'outbox_topic', t.ob(105, jsonb_build_object(
  'topic', 'kalakar.demand.order.v1', 'event_type', 'OrderPlaced')));


-- R · rule_version: the seed, the namespace, two people, no overlap, no edits
SELECT t.check('R01', $c$EXISTS (SELECT 1 FROM app.rule_version
  WHERE version_no = 1 AND status = 'active' AND created_by = 'seed:DM-18'
    AND approved_by ~ '^source:' AND effective_to IS NULL)$c$);
SELECT t.no('R02', 'rule_version_namespace',
  t.rv(2, '{"rule_set": "gst.hsn"}'));
SELECT t.no('R03', 'rule_version_body_shape', t.rv(3, '{"body": {}}'));
SELECT t.no('R04', 'rule_version_two_people',
  t.rv(4, jsonb_build_object('approved_by', t.usr(1))));
SELECT t.no('R05', 'rule_version_no_overlap_ex', t.rv(5, jsonb_build_object(
  'status', 'active', 'approved_by', t.usr(2),
  'effective_from', '2026-09-01T00:00:00+05:30')));
SELECT t.no('R06', '42501', $q$UPDATE app.rule_version SET body = '{}'$q$);
SELECT t.ok('R07', t.rv(7));

SELECT t.no('R08', 'rule_version_body_shape', t.rv(8, jsonb_build_object('body',
  t.body('artisan_response_hours', '0'))));

-- O · the outbox carries AuditRecorded and nothing else of anyone's
SELECT t.ok('O01', t.ob(1));
SELECT t.no('O02', 'outbox_topic', t.ob(2, '{"event_type": "OrderPlaced"}'));
SELECT t.no('O03', 'outbox_topic', t.ob(3, jsonb_build_object(
  'topic', 'kalakar.demand.order.v1', 'event_type', 'OrderPlaced',
  'aggregate_type', 'order', 'aggregate_id', t.ref('order', 3))));


-- P · dedup: DM-00 1.6's form, and the group is this engine's own
SELECT t.exec(t.pe(1));
SELECT t.no('P01', 'processed_event_'
  || to_char(t.ts(1) AT TIME ZONE 'Asia/Kolkata', 'YYYY_MM') || '_pk', t.pe(1));
SELECT t.no('P02', 'processed_event_own_group', t.pe(2, 'eng_other.test'));


-- G · DM-00 §11's four gates against the built schema
SELECT t.check('G1', $c$t.gate1(ARRAY['compensation_log', 'commission_piece']::text[]) = 0$c$);
SELECT t.check('G2', 't.gate2() = 0');
SELECT t.check('G3', $c$t.gate3(ARRAY['rule_version.rule_version_guard', 'rule_version.rule_version_ao', 'saga_instance.saga_instance_guard', 'saga_instance.saga_instance_ao', 'saga_step.saga_step_guard', 'saga_step.saga_step_ao', 'compensation_log.compensation_log_ao', 'commission.commission_guard', 'commission.commission_ao', 'commission_quote.commission_quote_guard', 'commission_quote.commission_quote_ao', 'commission_revision.commission_revision_guard', 'commission_revision.commission_revision_ao', 'commission_piece.commission_piece_guard', 'commission_piece.commission_piece_ao']::text[]) = 0$c$);
SELECT t.check('G4', 't.gate4() = 0');



-- E · revision 1.1. The factory runs to December 2027 (v1.0: January 2027).
CREATE FUNCTION t.ev_at(d timestamptz, n bigint) RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-7000-8'
          || substr(r, 1, 3) || '-' || substr(r, 4, 12))::uuid
    FROM (SELECT lpad(to_hex((extract(epoch FROM d) * 1000)::bigint + n), 12, '0')
            AS h, lpad(to_hex(n), 15, '0') AS r) x
$$;
SELECT t.check('E01', $c$EXISTS (SELECT 1 FROM pg_class
  WHERE relname = 'processed_event_2027_12' AND relispartition)$c$);
SELECT t.ok('E02', t.pe(9101, 'eng_commission.test', jsonb_build_object('event_id',
  t.ev_at('2027-12-15T00:00:00+05:30', 9101))));
SELECT t.ok('E03', t.pe(9102, 'eng_commission.test', jsonb_build_object('event_id',
  t.ev_at('2027-02-01T00:00:00+05:30', 9102))));

-- KS · revision 1.2. DM-00 2.5 §19's guard: a change is a person's and moves
-- the clock, a switch is never renamed, and the guard is ENABLE ALWAYS.
SELECT t.check('KS01', $c$(SELECT tgenabled FROM pg_trigger WHERE tgname = 'kill_switch_guard'
  AND tgrelid = 'app.kill_switch'::regclass) = 'A'$c$);
SELECT t.no('KS02', 'KLK.SWITCH_CHANGE_UNATTRIBUTED', $q$UPDATE app.kill_switch
  SET is_engaged = true, engaged_reason = 'payout rail incident',
      changed_by = 'seed:DM-18', changed_at = clock_timestamp()
  WHERE switch_key = 'custom_builds'$q$);
SELECT t.no('KS03', 'KLK.SWITCH_CHANGE_UNATTRIBUTED', format($q$UPDATE app.kill_switch
  SET is_engaged = true, engaged_reason = 'payout rail incident', changed_by = %L
  WHERE switch_key = 'custom_builds'$q$, t.usr(9)));
SELECT t.no('KS04', 'KLK.SWITCH_RENAMED', format($q$UPDATE app.kill_switch
  SET switch_key = 'custom_build', changed_by = %L, changed_at = clock_timestamp()
  WHERE switch_key = 'custom_builds'$q$, t.usr(9)), 'owner');
SELECT t.no('KS05', 'KLK.SWITCH_CHANGE_UNATTRIBUTED', $q$DO $d$ BEGIN
  PERFORM set_config('session_replication_role', 'replica', true);
  UPDATE app.kill_switch SET is_engaged = true, engaged_reason = 'x',
    changed_by = 'seed:DM-18', changed_at = clock_timestamp()
   WHERE switch_key = 'custom_builds';
END $d$$q$, 'postgres');
SELECT t.ok('KS06', format($q$UPDATE app.kill_switch SET is_engaged = true,
  engaged_reason = 'payout rail incident', changed_by = %L,
  changed_at = clock_timestamp() WHERE switch_key = 'custom_builds'$q$, t.usr(9)));
SELECT t.ok('KS07', format($q$UPDATE app.kill_switch SET is_engaged = true,
  engaged_reason = 'payout rail incident', changed_by = %L,
  changed_at = clock_timestamp() WHERE switch_key = 'custom_builds';
  INSERT INTO app.kill_switch (switch_key, is_engaged, engaged_reason, changed_by)
  VALUES ('custom_builds', false, NULL, 'seed:DM-18')
  ON CONFLICT (switch_key) DO NOTHING;
  DO $d$ BEGIN IF NOT app.switch_engaged('custom_builds') THEN
    RAISE EXCEPTION 'the seed undid a person'; END IF; END $d$$q$, t.usr(9)), 'owner');
SELECT t.ok('KS08', format($q$UPDATE app.kill_switch SET is_engaged = true,
  engaged_reason = 'payout rail incident', changed_by = %1$L,
  changed_at = clock_timestamp() WHERE switch_key = 'custom_builds';
  UPDATE app.kill_switch SET is_engaged = false, engaged_reason = NULL,
  changed_by = %1$L, changed_at = clock_timestamp()
  WHERE switch_key = 'custom_builds'$q$, t.usr(9)));
SELECT t.no('KS09', 'KLK.SWITCH_CHANGE_UNATTRIBUTED', format($q$UPDATE app.kill_switch
  SET is_engaged = true, engaged_reason = 'payout rail incident', changed_by = %1$L,
  changed_at = now() WHERE switch_key = 'custom_builds';
  UPDATE app.kill_switch SET is_engaged = false, engaged_reason = NULL,
  changed_by = %1$L, changed_at = now() WHERE switch_key = 'custom_builds'$q$, t.usr(9)));

-- Summary
SELECT 'FAIL ' || id || ' · ' || detail FROM t.result WHERE NOT ok ORDER BY n;
SELECT format('RESULT kalakar_eng_commission pass=%s fail=%s',
  count(*) FILTER (WHERE ok), count(*) FILTER (WHERE NOT ok)) FROM t.result;
SELECT 'UNCOVERED ' || string_agg(name, ' ' ORDER BY name) FROM t.uncovered;
