-- ============================================================================
-- DM-17 · SVC-18 Audit · behavioural tests · PostgreSQL 16
-- Run as a superuser against a freshly built kalakar_audit (DM-17_schema.sql).
-- Every refusal passes only if the named constraint, KLK. code or SQLSTATE is
-- what fired; every acceptance runs as the application role and rolls back
-- unless it is a fixture. The suite is not idempotent: rebuild before a rerun.
-- Fixtures are placed relative to the current IST date; the build's partitions
-- (August 2026 to December 2027) must contain last month and this one.
-- ============================================================================
\set ON_ERROR_STOP on
\pset pager off
CREATE EXTENSION IF NOT EXISTS dblink;
CREATE SCHEMA t;
CREATE TABLE t.result (seq serial PRIMARY KEY, id text NOT NULL, pass boolean NOT NULL,
                       expect text, got text, audit text);

-- t.no: run q as role r; pass only if it is refused, and refused by `expect`
-- (a constraint name, LIKE pattern allowed; a KLK. code; or a SQLSTATE).
-- When `expect` is a constraint, the refusal is then audited: with that one
-- constraint dropped, the same statement must be accepted, so that nothing
-- else in the schema would have refused it (one rule, one job). Rolled back.
CREATE FUNCTION t.no(id text, expect text, q text, r text DEFAULT 'kalakar_audit_app')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE c text; m text; st text; ok boolean; tbl text; audit text; g text;
BEGIN
  BEGIN
    IF r <> 'postgres' THEN EXECUTE format('SET LOCAL ROLE %I', r); END IF;
    EXECUTE q;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'T.ACCEPTED';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS c = CONSTRAINT_NAME, m = MESSAGE_TEXT, st = RETURNED_SQLSTATE;
  END;
  RESET ROLE;
  ok := m <> 'T.ACCEPTED' AND (coalesce(c, '') LIKE expect
        OR split_part(m, ':', 1) = expect OR st = expect);
  g := CASE WHEN m = 'T.ACCEPTED' THEN 'accepted'
            ELSE coalesce(nullif(c, ''), split_part(m, ':', 1)) || ' [' || st || ']' END;
  SELECT con.conrelid::regclass::text INTO tbl FROM pg_constraint con
    JOIN pg_class k ON k.oid = con.conrelid
   WHERE con.conname = expect AND NOT k.relispartition LIMIT 1;
  IF ok AND tbl IS NOT NULL THEN
    BEGIN
      EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', tbl, expect);
      IF r <> 'postgres' THEN EXECUTE format('SET LOCAL ROLE %I', r); END IF;
      EXECUTE q;
      SET CONSTRAINTS ALL IMMEDIATE;
      RAISE EXCEPTION 'T.ACCEPTED';
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS c = CONSTRAINT_NAME, m = MESSAGE_TEXT;
      audit := CASE WHEN m = 'T.ACCEPTED' THEN 'sole'
                    ELSE 'also ' || coalesce(nullif(c, ''), split_part(m, ':', 1)) END;
    END;
    RESET ROLE;
  END IF;
  INSERT INTO t.result (id, pass, expect, got, audit)
  VALUES (id, ok, expect, g, audit);
END $$;

-- t.ok: run q as role r; pass if it succeeds. Rolled back.
CREATE FUNCTION t.ok(id text, q text, r text DEFAULT 'kalakar_audit_app')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE m text; st text;
BEGIN
  BEGIN
    IF r <> 'postgres' THEN EXECUTE format('SET LOCAL ROLE %I', r); END IF;
    EXECUTE q;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'T.ACCEPTED';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS m = MESSAGE_TEXT, st = RETURNED_SQLSTATE;
  END;
  RESET ROLE;
  INSERT INTO t.result (id, pass, expect, got) VALUES (id, m = 'T.ACCEPTED',
    'accepted', CASE WHEN m = 'T.ACCEPTED' THEN 'accepted' ELSE m || ' [' || st || ']' END);
END $$;

-- t.is: a boolean query, run as role r and kept (fixtures go through here).
-- `setup`, when given, runs first as its own statement, so that `q` sees it.
CREATE FUNCTION t.is(id text, q text, r text DEFAULT 'postgres', setup text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE b boolean; m text;
BEGIN
  BEGIN
    IF r <> 'postgres' THEN EXECUTE format('SET LOCAL ROLE %I', r); END IF;
    IF setup IS NOT NULL THEN EXECUTE setup; END IF;
    EXECUTE q INTO b;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS m = MESSAGE_TEXT;
  END;
  RESET ROLE;
  INSERT INTO t.result (id, pass, expect, got)
  VALUES (id, coalesce(b, false), 'true', coalesce(b::text, m, 'null'));
END $$;

-- ---------------------------------------------------------------- fixtures --
-- Deterministic IDs (DM-14's lesson): a UUIDv7 whose millisecond is the
-- instant given and whose random bits are n. Never read from the clock.
CREATE FUNCTION t.uid(n int, ts timestamptz, ver text DEFAULT '7') RETURNS uuid
LANGUAGE sql IMMUTABLE AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-' || ver
          || lpad(to_hex(n % 4096), 3, '0') || '-8'
          || lpad(to_hex((n / 4096) % 4096), 3, '0')
          || '-' || lpad(to_hex(n), 12, '0'))::uuid
    FROM (SELECT lpad(to_hex(floor(extract(epoch FROM ts) * 1000)::bigint), 12, '0')
            AS h) x
$$;
-- The first IST day of this month, or of a month before it.
CREATE FUNCTION t.month(months_back int DEFAULT 0) RETURNS date
LANGUAGE sql STABLE AS $$
  SELECT (date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata')
          - make_interval(months => months_back))::date $$;
CREATE FUNCTION t.part(months_back int DEFAULT 0) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT 'audit_record_' || to_char(t.month(months_back), 'YYYY_MM') $$;
-- Fixture instants: n minutes after a month's first IST midnight.
CREATE FUNCTION t.ts(n int, months_back int DEFAULT 0) RETURNS timestamptz
LANGUAGE sql STABLE AS $$
  SELECT (t.month(months_back) + make_interval(mins => n))::timestamp
         AT TIME ZONE 'Asia/Kolkata' $$;
CREATE FUNCTION t.iso(ts timestamptz) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT to_char(ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') $$;
CREATE FUNCTION t.tok(n int) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT 'tok_01J8BT9A62Y33FW0MFWTX' || lpad(n::text, 5, '0') $$;
CREATE FUNCTION t.d(prefix text, n int) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT prefix || '_01J8BT9A62Y33FW0MFWTX' || lpad(n::text, 5, '0') $$;
CREATE FUNCTION t.day(k int) RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date - k $$;
CREATE FUNCTION t.noon(d date) RETURNS timestamptz LANGUAGE sql IMMUTABLE AS $$
  SELECT (d + time '12:00') AT TIME ZONE 'Asia/Kolkata' $$;

-- One valid envelope per n: a piece listed by an admin through a role.
-- Overrides merge at the top level; "payload" merges into the payload.
CREATE FUNCTION t.env(n int, o jsonb DEFAULT '{}', months_back int DEFAULT 0,
                      ver text DEFAULT '7') RETURNS jsonb LANGUAGE sql STABLE AS $$
  WITH b AS (SELECT jsonb_build_object(
    'event_id', t.uid(n + 900000, t.ts(n, months_back))::text,
    'event_type', 'AuditRecorded', 'aggregate_type', 'audit_record',
    'aggregate_id', 'audit_' || app.uuid_to_crockford(t.uid(n, t.ts(n, months_back), ver)),
    'occurred_at', t.iso(t.ts(n, months_back)),
    'actor', 'user_01J8B7WK2M3N4P5Q6R7S8T9V0W', 'on_behalf_of', NULL,
    'correlation_id', 'req_01J8BTQ4C1', 'causation_id', NULL, 'is_synthetic', false,
    'payload', jsonb_build_object('service_id', 'SVC-03', 'entity_type', 'piece',
      'entity_id', 'piece_01J4QMS2HHFHH9Y11BFSEHMR1K', 'action', 'state_changed',
      'change_kind', 'update', 'permission_used', 'piece.list', 'granted_via', 'role',
      'role_id', '0191a000-0000-7000-8000-000000000001',
      'session_id', '0191a000-0000-7000-8000-0000000000aa', 'elevation', 'none',
      'elevation_id', NULL, 'approved_by', NULL, 'ip_token', t.tok(1),
      'user_agent_token', t.tok(2), 'before', '{"state": "documented"}'::jsonb,
      'after', '{"state": "listed"}'::jsonb)) AS e)
  SELECT (b.e || (o - 'payload'))
         || jsonb_build_object('payload', (b.e -> 'payload') || coalesce(o -> 'payload', '{}'))
    FROM b
$$;
CREATE FUNCTION t.ing(n int, o jsonb DEFAULT '{}', months_back int DEFAULT 0,
                      ver text DEFAULT '7') RETURNS text LANGUAGE sql STABLE AS $$
  SELECT format('SELECT app.ingest_audit(%L::jsonb)', t.env(n, o, months_back, ver)) $$;
-- The audit_id an envelope carries.
CREATE FUNCTION t.aid(n int, months_back int DEFAULT 0) RETURNS uuid
LANGUAGE sql STABLE AS $$ SELECT t.uid(n, t.ts(n, months_back)) $$;

-- A direct insert, bypassing the write path, built from an envelope. `rec`
-- is the stored recorded_at, `leaf_rec` the one the leaf is computed over,
-- `rc` a retention class to claim, `leaf` a stored leaf to use instead.
CREATE FUNCTION t.direct(e jsonb, rec text DEFAULT 'clock_timestamp()',
  leaf_rec text DEFAULT NULL, rc text DEFAULT NULL, leaf text DEFAULT NULL)
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT format($q$
  INSERT INTO app.audit_record (audit_id, event_id, occurred_at, recorded_at,
    service_id, entity_type, entity_id, entity_id_pattern, action, change_kind,
    retention_class, actor, on_behalf_of, permission_used, granted_via, role_id,
    session_id, elevation, elevation_id, approved_by, ip_token, user_agent_token,
    before_state, after_state, correlation_id, causation_id, is_synthetic,
    leaf_hash)
  SELECT v.*, coalesce(%s, app.audit_leaf(v.audit_id, v.event_id, v.occurred_at,
      %s, (%s AT TIME ZONE 'Asia/Kolkata')::date, v.service_id, v.entity_type,
      v.entity_id, v.entity_id_pattern, v.action, v.change_kind,
      v.retention_class, v.actor, v.on_behalf_of, v.permission_used,
      v.granted_via, v.role_id, v.session_id, v.elevation, v.elevation_id,
      v.approved_by, v.ip_token, v.user_agent_token, v.before_state,
      v.after_state, v.correlation_id, v.causation_id, v.is_synthetic))
    FROM (SELECT app.crockford_to_uuid(substr(e ->> 'aggregate_id', 7)) AS audit_id,
            (e ->> 'event_id')::uuid AS event_id,
            (e ->> 'occurred_at')::timestamptz AS occurred_at,
            %s AS recorded_at, p ->> 'service_id' AS service_id,
            a.entity_type, p ->> 'entity_id' AS entity_id, a.entity_id_pattern,
            a.action, p ->> 'change_kind' AS change_kind,
            coalesce(%L, a.retention_class) AS retention_class,
            e ->> 'actor' AS actor, e ->> 'on_behalf_of' AS on_behalf_of,
            p ->> 'permission_used' AS permission_used,
            p ->> 'granted_via' AS granted_via, (p ->> 'role_id')::uuid AS role_id,
            (p ->> 'session_id')::uuid AS session_id, p ->> 'elevation' AS elevation,
            (p ->> 'elevation_id')::uuid AS elevation_id,
            p ->> 'approved_by' AS approved_by, p ->> 'ip_token' AS ip_token,
            p ->> 'user_agent_token' AS user_agent_token,
            nullif(p -> 'before', 'null'::jsonb) AS before_state,
            nullif(p -> 'after', 'null'::jsonb) AS after_state,
            e ->> 'correlation_id' AS correlation_id,
            e ->> 'causation_id' AS causation_id,
            (e ->> 'is_synthetic')::boolean AS is_synthetic
            FROM (SELECT %L::jsonb AS e) x0,
                 LATERAL (SELECT x0.e -> 'payload' AS p) x1,
                 app.audit_action a
           WHERE a.entity_type = p ->> 'entity_type' AND a.action = p ->> 'action') v
  $q$, coalesce(leaf, 'NULL::bytea'), coalesce(leaf_rec, 'v.recorded_at'),
       coalesce(leaf_rec, 'v.recorded_at'), rec, rc, e)
$$;

-- The production write path with its clock as an argument, made from the
-- production function's own text so the two cannot drift. Fixtures only:
-- time travel needs the clock guard off for one statement (DM-14's t.age).
DO $$ DECLARE src text; BEGIN
  src := pg_get_functiondef('app.ingest_audit(jsonb)'::regprocedure);
  src := replace(src, 'app.ingest_audit(e jsonb)', 't.ingest_at(e jsonb, rec timestamptz)');
  src := replace(src, 'rec timestamptz := clock_timestamp();', '');
  EXECUTE src;
END $$;
CREATE FUNCTION t.at(e jsonb, rec timestamptz) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE r boolean;
BEGIN
  ALTER TABLE app.audit_record DISABLE TRIGGER audit_record_recorded_at_is_clock;
  r := t.ingest_at(e, rec);
  ALTER TABLE app.audit_record ENABLE ALWAYS TRIGGER audit_record_recorded_at_is_clock;
  RETURN r;
END $$;
CREATE FUNCTION t.atq(n int, rec timestamptz, o jsonb DEFAULT '{}',
                      months_back int DEFAULT 0) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT format('SELECT t.at(%L::jsonb, %L::timestamptz)', t.env(n, o, months_back), rec) $$;

-- Producers' contract rows the fixtures need (DM-00 §20: shipped with each
-- producer's contract; seeded here as the test environment's).
INSERT INTO app.audit_action (entity_type, action, service_id, entity_id_pattern,
  change_kind, retention_class, description) VALUES
 ('piece', 'state_changed', 'SVC-03', '^piece_[0-9A-HJKMNP-TV-Z]{26}$', 'update', 'standard', 'fixture'),
 ('piece', 'created', 'SVC-03', '^piece_[0-9A-HJKMNP-TV-Z]{26}$', 'create', 'standard', 'fixture'),
 ('payout', 'released', 'SVC-13', '^po_[0-9A-HJKMNP-TV-Z]{26}$', 'update', 'financial', 'fixture'),
 ('token', 'detokenised', 'SVC-20', '^tok_[0-9A-HJKMNP-TV-Z]{26}$', 'command', 'standard', 'fixture'),
 ('reservation', 'force_released', 'SVC-08', '^resv_[0-9A-HJKMNP-TV-Z]{26}$', 'update', 'standard', 'fixture'),
 ('artisan', 'payout_rate_reduced', 'SVC-02', '^artisan_[0-9A-HJKMNP-TV-Z]{26}$', 'update', 'financial', 'fixture'),
 ('consignment', 'label_generated', 'SVC-11', '^[0-9a-f-]{36}:[A-Z0-9]+$', 'create', 'standard', 'fixture'),
 ('cart_line', 'removed', 'SVC-09', '^[0-9a-f-]{36}$', 'delete', 'standard', 'fixture'),
 ('listing', 'updated', 'SVC-05', '^listing_[0-9A-HJKMNP-TV-Z]{26}$', 'update', 'standard', 'fixture');

-- ================================================ B · what the path accepts ==
SELECT t.is('B01', t.ing(1), 'kalakar_audit_app');
SELECT t.is('B02', format('SELECT NOT (%s) AND (SELECT count(*) = 1 FROM app.audit_record
  WHERE audit_id = %L)', t.ing(1), t.aid(1)), 'kalakar_audit_app');
-- The worked example: a payout released under dual control (§04).
SELECT t.is('B03', t.ing(3, '{"payload": {"service_id": "SVC-13", "entity_type": "payout",
  "entity_id": "po_01J8BT9A62Y33FW0MFWTX00003", "action": "released",
  "permission_used": "payout.release", "elevation": "dual_control",
  "elevation_id": "0191a000-0000-7000-8000-0000000000e1",
  "approved_by": "user_01J8B7WK2M3N4P5Q6R7S8T9V0X",
  "before": {"state": "window_checked"}, "after": {"state": "executing"}}}'),
  'kalakar_audit_app');
SELECT t.is('B04', t.ing(4, '{"payload": {"action": "created", "change_kind": "create",
  "permission_used": "piece.create", "before": null,
  "after": {"state": "documented", "craft_code": "kangra"}}}'), 'kalakar_audit_app');
SELECT t.is('B05', t.ing(5, '{"payload": {"service_id": "SVC-09",
  "entity_type": "cart_line", "entity_id": "0191a000-0000-7000-8000-00000000c001",
  "action": "removed", "change_kind": "delete", "permission_used": "cart.edit",
  "before": {"piece_id": "piece_01J4QMS2HHFHH9Y11BFSEHMR1K"}, "after": null}}'),
  'kalakar_audit_app');
SELECT t.is('B06', t.ing(6, '{"payload": {"service_id": "SVC-20", "entity_type": "token",
  "entity_id": "tok_01J8BT9A62Y33FW0MFWTX00009", "action": "detokenised",
  "change_kind": "command", "permission_used": "privacy.token.detokenize",
  "elevation": "step_up", "elevation_id": "0191a000-0000-7000-8000-0000000000e2",
  "before": null, "after": null}}'), 'kalakar_audit_app');
-- A natural key where the entity has no display ID (B07).
SELECT t.is('B07', t.ing(7, '{"actor": "system:logistics.label_writer",
  "payload": {"service_id": "SVC-11", "entity_type": "consignment",
  "entity_id": "0191a000-0000-7000-8000-00000000d001:DLV",
  "action": "label_generated", "change_kind": "create",
  "permission_used": "logistics.label.generate", "granted_via": "direct_grant",
  "role_id": null, "session_id": null, "ip_token": null, "user_agent_token": null,
  "before": null, "after": {"carrier_awb": "AWB7731"}}}'), 'kalakar_audit_app');
SELECT t.is('B08', t.ing(8, '{"on_behalf_of": "artisan_01KFAV9WD0EBC8PR8EKX63MB8Q",
  "payload": {"service_id": "SVC-08", "entity_type": "reservation",
  "entity_id": "resv_01J8BT9A62Y33FW0MFWTX00008", "action": "force_released",
  "permission_used": "reservation.force_release",
  "before": {"state": "held"}, "after": {"state": "released"}}}'),
  'kalakar_audit_app');
SELECT t.is('B09', format('SELECT is_synthetic FROM app.audit_record
  WHERE audit_id = %L', t.aid(9)), 'kalakar_audit_app',
  t.ing(9, '{"is_synthetic": true}'));
-- A document service's diff: dotted paths, every value a string (B10).
SELECT t.is('B10', t.ing(10, '{"payload": {"service_id": "SVC-05",
  "entity_type": "listing", "entity_id": "listing_01J8BT9A62Y33FW0MFWTX00010",
  "action": "updated", "permission_used": "catalogue.listing.edit",
  "before": {"seo.title": "Kangra miniature", "listing_version": "3",
             "images.0.alt": "front"},
  "after": {"seo.title": "Kangra miniature, gold leaf", "listing_version": "4",
            "images.0.alt": "front, raking light"}}}'), 'kalakar_audit_app');
SELECT t.is('B11', t.ing(11, '{"on_behalf_of": null, "payload": {"service_id": "SVC-02",
  "entity_type": "artisan", "entity_id": "artisan_01KFAV9WD0EBC8PR8EKX63MB8Q",
  "action": "payout_rate_reduced", "permission_used": "artisan.payout_rate.edit",
  "elevation": "break_glass", "elevation_id": "0191a000-0000-7000-8000-0000000000e3",
  "before": {"payout_rate_bp": "7000"}, "after": {"payout_rate_bp": "6500"}}}'),
  'kalakar_audit_app');
-- A ten-digit amount is money where the name says so (B12).
SELECT t.is('B12', t.ing(12, '{"payload": {"before": {"shop_price_minor": "1250000000"},
  "after": {"shop_price_minor": "1350000000"}}}'), 'kalakar_audit_app');
SELECT t.is('B13', t.ing(13, '{"payload": {"service_id": "SVC-02",
  "entity_type": "artisan", "entity_id": "artisan_01KFAV9WD0EBC8PR8EKX63MB8Q",
  "action": "payout_rate_reduced", "permission_used": "artisan.payout_rate.edit",
  "before": {"payout_upi_token": "tok_01J8BT9A62Y33FW0MFWTX00131"},
  "after": {"payout_upi_token": "tok_01J8BT9A62Y33FW0MFWTX00132"}}}'),
  'kalakar_audit_app');
-- Retention is the registry's: a producer's claim is ignored (B14).
SELECT t.is('B14', format('SELECT retention_class = %L
  FROM app.audit_record WHERE audit_id = %L', 'financial', t.aid(14)),
  'kalakar_audit_app', t.ing(14, '{"payload": {
  "service_id": "SVC-13", "entity_type": "payout",
  "entity_id": "po_01J8BT9A62Y33FW0MFWTX00014", "action": "released",
  "permission_used": "payout.release", "retention_class": "standard",
  "before": {"state": "window_checked"}, "after": {"state": "executing"}}}'));
-- Composed and decomposed: one leaf (B15). Stored decomposed, hashed as NFC.
SELECT t.is('B15', format('SELECT leaf_hash = app.audit_leaf(audit_id,
  event_id, occurred_at, recorded_at, anchor_date, service_id, entity_type,
  entity_id, entity_id_pattern, action, change_kind, retention_class, actor,
  on_behalf_of, permission_used, granted_via, role_id, session_id, elevation,
  elevation_id, approved_by, ip_token, user_agent_token, before_state,
  %L::jsonb, correlation_id, causation_id, is_synthetic)
  AND after_state ->> %L <> %L FROM app.audit_record WHERE audit_id = %L',
  jsonb_build_object('title', 'Ka' || chr(257) || 'la'), 'title',
  'Ka' || chr(257) || 'la', t.aid(15)), 'kalakar_audit_app',
  t.ing(15, jsonb_build_object('payload', jsonb_build_object('service_id', 'SVC-05',
    'entity_type', 'listing', 'entity_id', 'listing_01J8BT9A62Y33FW0MFWTX00015',
    'action', 'updated', 'permission_used', 'catalogue.listing.edit',
    'before', '{"title": "Kala"}'::jsonb,
    'after', jsonb_build_object('title', 'Ka' || chr(97) || chr(772) || 'la')))));
-- The consumer's whole transaction, twice: one dedup row, one record (B16).
CREATE FUNCTION t.consume(e jsonb) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  INSERT INTO app.processed_event (consumer_group, event_id, topic)
  VALUES ('audit.ingest', (e ->> 'event_id')::uuid, 'kalakar.platform.audit.v1')
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 1 THEN PERFORM app.ingest_audit(e); END IF;
  RETURN n = 1;
END $$;
GRANT USAGE ON SCHEMA t TO kalakar_audit_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO kalakar_audit_app;
SELECT t.is('B16a', format('SELECT t.consume(%L::jsonb)', t.env(16)), 'kalakar_audit_app');
SELECT t.is('B16', format('SELECT NOT t.consume(%L::jsonb)
  AND (SELECT count(*) = 1 FROM app.processed_event WHERE event_id = %L)
  AND (SELECT count(*) = 1 FROM app.audit_record WHERE audit_id = %L)',
  t.env(16), t.env(16) ->> 'event_id', t.aid(16)), 'kalakar_audit_app');
DELETE FROM t.result WHERE id = 'B16a';
SELECT t.is('B17', format('SELECT recorded_at >= %L::timestamptz
  AND anchor_date = %L::date FROM app.audit_record WHERE audit_id = %L',
  now() - interval '1 minute', t.day(0), t.aid(1)));

-- ========================================== C · what the path refuses, and why ==
SELECT t.no('C01', 'KLK.AUDIT_NOT_AN_AUDIT_EVENT', t.ing(101, '{"event_type": "PieceListed"}'));
SELECT t.no('C02', 'KLK.AUDIT_NOT_AN_AUDIT_EVENT',
  t.ing(102, '{"aggregate_id": "piece_01J4QMS2HHFHH9Y11BFSEHMR1K"}'));
SELECT t.no('C03', 'KLK.AUDIT_ACTION_UNREGISTERED', t.ing(103, '{"payload": {"action": "teleported"}}'));
SELECT t.no('C04', 'audit_record_action_fk', t.ing(104, '{"payload": {"service_id": "SVC-05"}}'));
SELECT t.no('C05', 'audit_record_action_fk', t.ing(105, '{"payload": {"change_kind": "command",
  "before": null, "after": null}}'));
SELECT t.no('C06', 'audit_record_id_is_v7', t.ing(106, '{}', 0, '4'));
SELECT t.no('C07', 'audit_record_event_is_v7', t.ing(107,
  jsonb_build_object('event_id', t.uid(107, t.ts(107), '4')::text)));
SELECT t.no('C08', 'audit_record_id_is_occurrence', t.ing(108,
  jsonb_build_object('occurred_at', t.iso(t.ts(108) + interval '1 millisecond'))));
SELECT t.no('C09', 'audit_record_entity_id_form', t.ing(109,
  '{"payload": {"entity_id": "PC-2026-000109"}}'));
SELECT t.no('C10', 'audit_record_actor_format', t.ing(110, '{"actor": "admin@kalakar"}'));
SELECT t.no('C11', 'audit_record_on_behalf_format', t.ing(111, '{"on_behalf_of": "Asha Devi"}'));
SELECT t.no('C12', 'audit_record_on_behalf_not_self',
  t.ing(112, '{"on_behalf_of": "user_01J8B7WK2M3N4P5Q6R7S8T9V0W"}'));
SELECT t.no('C13', 'audit_record_permission_format',
  t.ing(113, '{"payload": {"permission_used": "ListPiece"}}'));
SELECT t.no('C14', 'audit_record_granted_via', t.ing(114, '{"payload": {"granted_via": "inherited"}}'));
SELECT t.no('C15', 'audit_record_role_named', t.ing(115, '{"payload": {"role_id": null}}'));
SELECT t.no('C16', 'audit_record_direct_has_no_role',
  t.ing(116, '{"payload": {"granted_via": "direct_grant"}}'));
SELECT t.no('C17', 'audit_record_elevation', t.ing(117, '{"payload": {"elevation": "sudo",
  "elevation_id": "0191a000-0000-7000-8000-0000000000e4"}}'));
SELECT t.no('C18', 'audit_record_elevation_cited', t.ing(118, '{"payload": {"elevation": "step_up"}}'));
SELECT t.no('C19', 'audit_record_unelevated_cites_nothing',
  t.ing(119, '{"payload": {"elevation_id": "0191a000-0000-7000-8000-0000000000e5"}}'));
SELECT t.no('C20', 'audit_record_dual_control_approved', t.ing(120, '{"payload": {
  "elevation": "dual_control", "elevation_id": "0191a000-0000-7000-8000-0000000000e6"}}'));
SELECT t.no('C21', 'audit_record_approver_only_dual', t.ing(121, '{"payload": {
  "elevation": "step_up", "elevation_id": "0191a000-0000-7000-8000-0000000000e7",
  "approved_by": "user_01J8B7WK2M3N4P5Q6R7S8T9V0X"}}'));
SELECT t.no('C22', 'audit_record_approver_is_person', t.ing(122, '{"payload": {
  "elevation": "dual_control", "elevation_id": "0191a000-0000-7000-8000-0000000000e8",
  "approved_by": "system:payout.release_window"}}'));
SELECT t.no('C23', 'audit_record_approver_not_actor', t.ing(123, '{"payload": {
  "elevation": "dual_control", "elevation_id": "0191a000-0000-7000-8000-0000000000e9",
  "approved_by": "user_01J8B7WK2M3N4P5Q6R7S8T9V0W"}}'));
SELECT t.no('C24', 'audit_record_system_unelevated', t.ing(124, '{
  "actor": "system:piece.lister", "payload": {"granted_via": "direct_grant",
  "role_id": null, "session_id": null, "ip_token": null, "user_agent_token": null,
  "elevation": "step_up", "elevation_id": "0191a000-0000-7000-8000-0000000000ea"}}'));
SELECT t.no('C25', 'audit_record_system_sessionless', t.ing(125, '{
  "actor": "system:piece.lister", "payload": {"granted_via": "direct_grant",
  "role_id": null, "ip_token": null, "user_agent_token": null}}'));
SELECT t.no('C26', 'audit_record_ip_token_format', t.ing(126, '{"payload": {"ip_token": "203.0.113.7"}}'));
SELECT t.no('C27', 'audit_record_user_agent_token_format', t.ing(127, '{"payload": {
  "user_agent_token": "Mozilla/5.0 (Linux; Android 14)"}}'));
SELECT t.no('C28', 'audit_record_correlation_format', t.ing(128, '{"correlation_id": "trace-77"}'));
SELECT t.no('C29', 'audit_record_causation_format', t.ing(129, '{"causation_id": "PieceListed#4"}'));
SELECT t.no('C30', 'audit_record_create_shape', t.ing(130, '{"payload": {"action": "created",
  "change_kind": "create", "before": {"state": "draft"}}}'));
SELECT t.no('C31', 'audit_record_update_shape', t.ing(131, '{"payload": {"before": null}}'));
SELECT t.no('C32', 'audit_record_delete_shape', t.ing(132, '{"payload": {"service_id": "SVC-09",
  "entity_type": "cart_line", "entity_id": "0191a000-0000-7000-8000-00000000c002",
  "action": "removed", "change_kind": "delete", "permission_used": "cart.edit",
  "before": {"quantity": "1"}, "after": {"quantity": "0"}}}'));
SELECT t.no('C33', 'audit_record_command_shape', t.ing(133, '{"payload": {"service_id": "SVC-20",
  "entity_type": "token", "entity_id": "tok_01J8BT9A62Y33FW0MFWTX00133",
  "action": "detokenised", "change_kind": "command",
  "permission_used": "privacy.token.detokenize", "elevation": "step_up",
  "elevation_id": "0191a000-0000-7000-8000-0000000000eb", "before": null,
  "after": {"state": "read"}}}'));
SELECT t.no('C34', 'audit_record_before_is_flat', t.ing(134, '{"payload": {
  "before": ["documented"]}}'));
SELECT t.no('C35', 'audit_record_after_is_flat', t.ing(135, '{"payload": {
  "after": {"state": {"code": "listed"}}}}'));
SELECT t.no('C36', 'audit_record_before_is_flat', t.ing(136, '{"payload": {
  "service_id": "SVC-09", "entity_type": "cart_line",
  "entity_id": "0191a000-0000-7000-8000-00000000c036", "action": "removed",
  "change_kind": "delete", "permission_used": "cart.edit",
  "before": {"Quantity": "1"}, "after": null}}'));
SELECT t.no('C37', 'audit_record_after_is_flat', t.ing(137, '{"payload": {
  "before": {"stock": "1"}, "after": {"stock": 0}}}'));
SELECT t.no('C38', 'audit_record_update_same_fields', t.ing(138, '{"payload": {
  "before": {"state": "documented"}, "after": {"location": "at_hub"}}}'));
SELECT t.no('C39', 'audit_record_update_changes', t.ing(139, '{"payload": {
  "before": {"state": "listed"}, "after": {"state": "listed"}}}'));
SELECT t.no('C40', 'audit_record_diff_no_blind_index', t.ing(140, '{"payload": {
  "before": {"phone_bidx": "9f2c"}, "after": {"phone_bidx": "a01d"}}}'));
SELECT t.no('C41', 'audit_record_diff_no_contact_field', t.ing(141, '{"payload": {
  "before": {"phone": "unknown"}, "after": {"phone": "on file"}}}'));
SELECT t.no('C42', 'audit_record_diff_no_contact_field', t.ing(142, '{"payload": {
  "service_id": "SVC-05", "entity_type": "listing",
  "entity_id": "listing_01J8BT9A62Y33FW0MFWTX00142", "action": "updated",
  "permission_used": "catalogue.listing.edit",
  "before": {"maker.contact.email": "withheld"},
  "after": {"maker.contact.email": "shown"}}}'));
SELECT t.no('C43', 'audit_record_diff_tokens_are_tokens', t.ing(143, '{"payload": {
  "before": {"pickup_address_token": "tok_01J8BT9A62Y33FW0MFWTX00143"},
  "after": {"pickup_address_token": "12 Ward 4, Pragpur"}}}'));
SELECT t.no('C44', 'audit_record_diff_minor_is_digits', t.ing(144, '{"payload": {
  "before": {"shop_price_minor": "1250000"}, "after": {"shop_price_minor": "12500.00"}}}'));
SELECT t.no('C45', 'audit_record_diff_no_contact_value', t.ing(145, '{"payload": {
  "before": {"note": "none"}, "after": {"note": "call +91 98765 43210"}}}'));
SELECT t.no('C46', 'audit_record_diff_no_contact_value', t.ing(146, '{"payload": {
  "before": {"note": "none"}, "after": {"note": "write to asha@example.in"}}}'));
-- An action dated before the platform's first partition (C47).
SELECT t.no('C47', '23514', format('SELECT app.ingest_audit(%L::jsonb)',
  t.env(147) || jsonb_build_object(
    'aggregate_id', 'audit_' || app.uuid_to_crockford(t.uid(147, '2026-07-15 12:00+05:30')),
    'occurred_at', t.iso('2026-07-15 12:00+05:30'))));
-- Direct inserts that bypass the write path, as the application role.
SELECT t.no('C48', 'audit_record_leaf_is_honest',
  t.direct(t.env(148), 'clock_timestamp()', 'transaction_timestamp()'));
SELECT t.no('C49', 'audit_record_leaf_is_honest', t.direct(t.env(149),
  leaf => format('(SELECT leaf_hash FROM app.audit_record WHERE audit_id = %L)', t.aid(1))));
SELECT t.no('C50', 'audit_record_action_fk', t.direct(t.env(150, '{"payload": {
  "service_id": "SVC-13", "entity_type": "payout",
  "entity_id": "po_01J8BT9A62Y33FW0MFWTX00150", "action": "released",
  "permission_used": "payout.release", "before": {"state": "window_checked"},
  "after": {"state": "executing"}}}'), rc => 'standard'));
SELECT t.no('C51', t.part() || '_pk', t.direct(t.env(1)));
SELECT t.no('C52', 'KLK.AUDIT_RECORDED_AT_NOT_CLOCK',
  t.direct(t.env(152), 'clock_timestamp() - interval ''1 hour'''));
SELECT t.no('C53', 'KLK.AUDIT_RECORDED_AT_NOT_CLOCK',
  t.direct(t.env(153), 'clock_timestamp() + interval ''1 hour'''));
SELECT t.ok('C54', t.direct(t.env(154)));

-- ======================================================== H · the hash (§05) ==
SELECT t.is('H01', $$SELECT app.merkle_root(ARRAY[sha256('a')]) = sha256('a')$$);
SELECT t.is('H02', $$SELECT app.merkle_root(ARRAY[sha256('a'), sha256('b')])
  = sha256('\x01'::bytea || sha256('a') || sha256('b'))$$);
-- Three leaves: the third is carried up, never paired with itself (H03).
SELECT t.is('H03', $$SELECT app.merkle_root(ARRAY[sha256('a'), sha256('b'), sha256('c')])
  = sha256('\x01'::bytea || sha256('\x01'::bytea || sha256('a') || sha256('b'))
           || sha256('c'))$$);
SELECT t.is('H04', $$SELECT bool_and(leaf_hash = app.audit_leaf(audit_id, event_id,
  occurred_at, recorded_at, anchor_date, service_id, entity_type, entity_id,
  entity_id_pattern, action, change_kind, retention_class, actor, on_behalf_of,
  permission_used, granted_via, role_id, session_id, elevation, elevation_id,
  approved_by, ip_token, user_agent_token, before_state, after_state,
  correlation_id, causation_id, is_synthetic)) AND count(*) >= 15
  FROM app.audit_record$$);
SELECT t.is('H05', $$SELECT app.merkle_root('{}') = sha256(''::bytea)
  AND app.merkle_root(NULL) = sha256(''::bytea)$$);
SELECT t.is('H06', $$SELECT app.canon_text(NULL) = '\x00'::bytea
  AND app.canon_text('') = '\x01'::bytea$$);
SELECT t.is('H07', $$SELECT app.canon_ts('2026-10-01 00:03:00.5+05:30')
  = '\x01'::bytea || convert_to('2026-09-30T18:33:00.500000Z', 'UTF8')$$);
SELECT t.is('H08', $$SELECT app.canon_map('{"b": "1", "a": null}')
  = '\x01'::bytea || convert_to('a', 'UTF8') || '\x1d00'::bytea || '\x1c'::bytea
    || convert_to('b', 'UTF8') || '\x1d01'::bytea || convert_to('1', 'UTF8')$$);
-- DM-00 §06's worked key and the display ID it actually encodes (H09).
SELECT t.is('H09', $$SELECT app.uuid_to_crockford('01912f4c-8a31-7c62-9f04-2b7e5d1a6033')
  = '01J4QMS2HHFHH9Y11BFSEHMR1K'
  AND app.crockford_to_uuid('01J8BT9A62Y33FW0MFWTX1M0SM')
      <> '01912f4c-8a31-7c62-9f04-2b7e5d1a6033'$$);
-- The prefixes: a node's bytes presented as a leaf hash to something else (H10).
SELECT t.is('H10', $$SELECT sha256('\x00'::bytea || sha256('a') || sha256('b'))
  <> app.merkle_root(ARRAY[sha256('a'), sha256('b')])
  AND sha256('\x01'::bytea || sha256('a') || sha256('b'))
  = app.merkle_root(ARRAY[sha256('a'), sha256('b')])$$);
SELECT t.is('H11', $$SELECT bool_and(app.crockford_to_uuid(app.uuid_to_crockford(u)) = u)
  FROM (SELECT audit_id AS u FROM app.audit_record) x$$);

-- ================================================= D · the seal (§07) ==
GRANT USAGE ON SCHEMA t TO kalakar_audit_owner;
-- Three rows into the day three days ago, one into five days ago (fixtures).
SELECT t.at(t.env(n), t.noon(t.day(3)) + make_interval(secs => n - 300))
  FROM generate_series(301, 303) n;
SELECT t.at(t.env(501), t.noon(t.day(5)));
SELECT t.no('D01', 'audit_day_sealed_after_day_ends', format('UPDATE app.audit_day
  SET sealed_at = clock_timestamp(), sealed_by = %L WHERE anchor_date = %L',
  'system:audit.day_sealer', t.day(0)));
SELECT t.no('D16', 'audit_day_sealed_after_day_ends',
  format('SELECT app.seal_day(%L)', t.day(0)));
SELECT t.no('D02', 'audit_day_sealer', format('UPDATE app.audit_day
  SET sealed_at = clock_timestamp(), sealed_by = %L WHERE anchor_date = %L',
  'user_01J8B7WK2M3N4P5Q6R7S8T9V0W', t.day(5)));
SELECT t.no('D03', 'audit_day_seal_attributed', format('UPDATE app.audit_day
  SET sealed_at = clock_timestamp() WHERE anchor_date = %L', t.day(5)));
SELECT t.no('D04', 'audit_day_attribution_sealed', format('UPDATE app.audit_day
  SET sealed_by = %L WHERE anchor_date = %L', 'system:audit.day_sealer', t.day(5)));
SELECT t.is('D05', format('SELECT app.seal_day(%L)', t.day(3)), 'kalakar_audit_app');
SELECT t.no('D06', 'KLK.AUDIT_DAY_PERMANENT', format('UPDATE app.audit_day
  SET opened_at = opened_at - interval ''1 day'' WHERE anchor_date = %L', t.day(5)),
  'kalakar_audit_owner');
SELECT t.no('D07', '42501', format('UPDATE app.audit_day
  SET opened_at = opened_at - interval ''1 day'' WHERE anchor_date = %L', t.day(5)));
SELECT t.no('D08', 'KLK.AUDIT_SEAL_FINAL', format('UPDATE app.audit_day
  SET sealed_at = clock_timestamp() WHERE anchor_date = %L', t.day(3)));
SELECT t.is('D09', format('SELECT NOT app.seal_day(%L)', t.day(3)), 'kalakar_audit_app');
SELECT t.no('D10', '42501', format('DELETE FROM app.audit_day WHERE anchor_date = %L',
  t.day(5)));
SELECT t.no('D11', 'KLK.AUDIT_DAY_PERMANENT', format('DELETE FROM app.audit_day
  WHERE anchor_date = %L', t.day(5)), 'kalakar_audit_owner');
SELECT t.no('D12', 'KLK.APPEND_ONLY_VIOLATION', 'TRUNCATE app.audit_day',
  'kalakar_audit_owner');
SELECT t.no('D13', 'KLK.AUDIT_DAY_SEALED', t.atq(313, t.noon(t.day(3))), 'postgres');
-- A day nobody wrote into is born sealed (D14).
SELECT t.is('D14', format('SELECT sealed_at IS NOT NULL
  FROM app.audit_day WHERE anchor_date = %L', t.day(20)), 'kalakar_audit_app',
  format('SELECT app.seal_day(%L)', t.day(20)));
-- The seal recorded itself, as an audit row in the day it ran (D15).
SELECT t.is('D15', format('SELECT count(*) = 1 FROM app.audit_record
  WHERE entity_type = %L AND entity_id = %L AND actor = %L
    AND change_kind = %L AND anchor_date = %L', 'audit_day',
  to_char(t.day(3), 'YYYY-MM-DD'), 'system:audit.day_sealer', 'command', t.day(0)));

-- ========================================= R · the late commit, two sessions ==
-- Two rows into yesterday, committed, so its day row exists (fixtures).
SELECT t.at(t.env(n, '{}', 1), t.noon(t.day(1)) + make_interval(secs => n - 200))
  FROM generate_series(202, 203) n;
BEGIN;
-- This session stamps a row 23:59:59.9 IST yesterday and holds it open. The
-- row is last month's action, so the clock guard is off on that partition only.
DO $$ BEGIN EXECUTE format('ALTER TABLE app.%I DISABLE TRIGGER '
  'audit_record_recorded_at_is_clock', t.part(1)); END $$;
SELECT t.ingest_at(t.env(201, '{}', 1),
  (t.day(1) + time '23:59:59.9')::timestamp AT TIME ZONE 'Asia/Kolkata');
DO $$ BEGIN EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER '
  'audit_record_recorded_at_is_clock', t.part(1)); END $$;
SELECT dblink_connect('sealer',
  'host=/tmp port=5433 dbname=kalakar_audit user=kalakar_audit_app');
SELECT dblink_send_query('sealer', format('SELECT app.seal_day(%L)', t.day(1)));
SELECT pg_sleep(1.5);
SELECT t.is('R01', $$SELECT dblink_is_busy('sealer') = 1$$);
COMMIT;
SELECT t.is('R02', $$SELECT s FROM dblink_get_result('sealer') AS r(s boolean)$$);
SELECT dblink_disconnect('sealer');
SELECT t.is('R03', format('SELECT anchor_date = %L
  AND leaf_hash = ANY (app.audit_day_leaves(%L))
  AND array_length(app.audit_day_leaves(%L), 1) = 3
  FROM app.audit_record WHERE audit_id = %L', t.day(1), t.day(1), t.day(1),
  t.aid(201, 1)));
SELECT t.no('R04', 'KLK.AUDIT_DAY_SEALED',
  t.atq(204, t.noon(t.day(1)), '{}', 1), 'postgres');

-- ================================================== M · anchors (§08) ==
CREATE FUNCTION t.anchor(d date, root text DEFAULT NULL, cnt text DEFAULT NULL,
  tbl text DEFAULT 'audit_record', algo text DEFAULT 'sha256-rfc6962',
  k text DEFAULT NULL, v text DEFAULT 'v-3HZx7a') RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT format('INSERT INTO app.merkle_anchor (anchor_date, table_name, leaf_count,
    merkle_root, hash_algo, s3_object_key, s3_version_id) VALUES (%L, %L, %s, %s, %L,
    %L, %L)', d, tbl,
    coalesce(cnt, format('coalesce(array_length(app.audit_day_leaves(%L), 1), 0)', d)),
    coalesce(root, format('app.audit_day_root(%L)', d)), algo,
    coalesce(k, 'audit_record/' || to_char(d, 'YYYY-MM-DD') || '.json'), v)
$$;
SELECT t.no('M01', 'KLK.AUDIT_DAY_NOT_SEALED',
  format('SELECT app.record_anchor(%L, %L)', t.day(5), 'v-1'));
SELECT t.no('M02', 'KLK.AUDIT_ROOT_MISMATCH', t.anchor(t.day(3), root => 'sha256(''x'')'));
SELECT t.no('M03', 'KLK.AUDIT_ROOT_MISMATCH', t.anchor(t.day(3), cnt => '2'));
SELECT t.no('M04', 'merkle_anchor_key_names_day',
  t.anchor(t.day(3), k => 'audit_record/latest.json'));
SELECT t.no('M05', 'merkle_anchor_algo', t.anchor(t.day(3), algo => 'sha256'));
SELECT t.no('M06', 'merkle_anchor_table', t.anchor(t.day(3), tbl => 'payout'));
SELECT t.no('M07', 'merkle_anchor_version_present', t.anchor(t.day(3), v => '  '));
-- The guard answers a short root first; switched off, the CHECK is seen (M08).
SELECT t.no('M08', 'merkle_anchor_root_len', 'ALTER TABLE app.merkle_anchor
  DISABLE TRIGGER merkle_anchor_agrees; ' || t.anchor(t.day(3), root => '''\x00''::bytea'),
  'kalakar_audit_owner');
SELECT t.is('M09', $$SELECT tgenabled = 'A' FROM pg_trigger
  WHERE tgname = 'merkle_anchor_agrees'$$);
SELECT t.no('M10', 'merkle_anchor_count_non_negative', 'ALTER TABLE app.merkle_anchor
  DISABLE TRIGGER merkle_anchor_agrees; ' || t.anchor(t.day(3), cnt => '-1'),
  'kalakar_audit_owner');
SELECT t.is('M11', format('SELECT app.record_anchor(%L, %L) = app.audit_day_root(%L)',
  t.day(3), 'v-3HZx7a', t.day(3)), 'kalakar_audit_app');
-- An empty day, anchored: the proof that nothing happened (M12, M13).
SELECT t.is('M12', format('SELECT leaf_count = 0 FROM app.merkle_anchor
  WHERE anchor_date = %L', t.day(20)), 'kalakar_audit_app',
  format('SELECT app.record_anchor(%L, %L)', t.day(20), 'v-9QmP2c'));
SELECT t.is('M13', format('SELECT merkle_root = sha256(''''::bytea)
  FROM app.merkle_anchor WHERE anchor_date = %L', t.day(20)));
SELECT t.no('M14', 'merkle_anchor_pk',
  format('SELECT app.record_anchor(%L, %L)', t.day(3), 'v-again'));
SELECT t.no('M15', '42501', format('UPDATE app.merkle_anchor SET s3_version_id = %L',
  'v-forged'));
SELECT t.is('M16', format('SELECT app.record_anchor(%L, %L) = app.audit_day_root(%L)',
  t.day(1), 'v-7KdW1e', t.day(1)), 'kalakar_audit_app');
SELECT t.is('M17', format('SELECT count(*) = 3 FROM app.audit_record
  WHERE entity_type = %L AND actor = %L AND anchor_date = %L',
  'merkle_anchor', 'system:audit.merkle_anchor', t.day(0)));

-- ============================================ G · the registry (§09) ==
CREATE FUNCTION t.reg(et text, act text, svc text, pat text, ck text, rc text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT format('INSERT INTO app.audit_action (entity_type, action, service_id,
    entity_id_pattern, change_kind, retention_class, description)
    VALUES (%L, %L, %L, %L, %L, %L, %L)', et, act, svc, pat, ck, rc, 'test') $$;
SELECT t.no('G01', 'audit_action_one_owner_ex', t.reg('piece', 'destroyed', 'SVC-05',
  '^piece_[0-9A-HJKMNP-TV-Z]{26}$', 'command', 'standard'), 'kalakar_audit_owner');
SELECT t.no('G02', 'audit_action_one_id_form_ex', t.reg('piece', 'archived', 'SVC-03',
  '^piece_[0-9A-Z]{26}$', 'command', 'standard'), 'kalakar_audit_owner');
SELECT t.no('G03', 'audit_action_service_format', t.reg('widget', 'made', 'SVC-3',
  '^widget_[0-9]+$', 'create', 'standard'), 'kalakar_audit_owner');
SELECT t.no('G04', 'audit_action_entity_format', t.reg('Widget', 'made', 'SVC-30',
  '^widget_[0-9]+$', 'create', 'standard'), 'kalakar_audit_owner');
SELECT t.no('G05', 'audit_action_action_format', t.reg('widget', 'Made-Up', 'SVC-30',
  '^widget_[0-9]+$', 'create', 'standard'), 'kalakar_audit_owner');
SELECT t.no('G06', 'audit_action_pattern_anchored', t.reg('widget', 'made', 'SVC-30',
  'widget_', 'create', 'standard'), 'kalakar_audit_owner');
SELECT t.no('K01', 'audit_action_change_kind', t.reg('widget', 'made', 'SVC-30',
  '^widget_[0-9]+$', 'upsert', 'standard'), 'kalakar_audit_owner');
SELECT t.no('K02', 'audit_action_retention_class', t.reg('widget', 'made', 'SVC-30',
  '^widget_[0-9]+$', 'create', 'forever'), 'kalakar_audit_owner');
SELECT t.no('K03', 'audit_action_pk', t.reg('piece', 'state_changed', 'SVC-03',
  '^piece_[0-9A-HJKMNP-TV-Z]{26}$', 'update', 'standard'), 'kalakar_audit_owner');
SELECT t.no('K04', 'KLK.APPEND_ONLY_VIOLATION', 'UPDATE app.audit_action
  SET retention_class = ''standard'' WHERE action = ''released''', 'kalakar_audit_owner');
SELECT t.no('K05', 'KLK.APPEND_ONLY_VIOLATION', 'DELETE FROM app.audit_action
  WHERE action = ''removed''', 'kalakar_audit_owner');
SELECT t.ok('K06', t.reg('widget', 'made', 'SVC-30', '^widget_[0-9]+$', 'create',
  'standard'), 'kalakar_audit_owner');
SELECT t.no('K11', 'KLK.PARTITION_NOT_A_MONTH', 'SELECT app.add_audit_month(''2028-01-15'')',
  'kalakar_audit_owner');
-- Next month's partition cannot forget its names or its trigger states (K12).
SELECT t.ok('K12', $k$SELECT app.add_audit_month('2028-01-01');
  DO $x$ BEGIN
    IF to_regclass('app.audit_record_2028_01_pk') IS NULL
       OR to_regclass('app.audit_record_2028_01_by_anchor_day') IS NULL
       OR to_regclass('app.processed_event_2028_01_pk') IS NULL
       OR (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgenabled = 'A'
            AND tgrelid = 'app.audit_record_2028_01'::regclass) <> 3 THEN
      RAISE EXCEPTION 'factory incomplete';
    END IF;
  END $x$$k$, 'kalakar_audit_owner');
-- ======================================= P · the consumer's dedup row (§11) ==
SELECT t.no('P01', 'processed_event_uuidv7', format('INSERT INTO app.processed_event
  (consumer_group, event_id, topic) VALUES (%L, %L, %L)', 'audit.ingest',
  t.uid(1, now(), '4'), 'kalakar.platform.audit.v1'));
SELECT t.no('P02', 'processed_event_' || to_char(t.month(0), 'YYYY_MM') || '_pk',
  format('INSERT INTO app.processed_event (consumer_group, event_id, topic)
  VALUES (%L, %L, %L)', 'audit.ingest', t.env(16) ->> 'event_id',
  'kalakar.platform.audit.v1'));
SELECT t.ok('P03', 'DROP TABLE app.processed_event_2027_12', 'kalakar_audit_owner');

-- ==================================================== V · retention (§09) ==
CREATE FUNCTION t.rv(n int, rs text, body text, status text, cb text, ab text,
  ef text DEFAULT 'clock_timestamp()') RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT format('INSERT INTO app.rule_version (rule_version_id, rule_set, version_no,
    effective_from, body, status, created_by, approved_by)
    VALUES (%L, %L, %s, %s, %L, %L, %L, %L)',
    '01990000-0000-7000-8000-' || lpad(n::text, 12, '0'), rs, n, ef, body, status,
    cb, ab) $$;
SELECT t.is('V01', $$SELECT financial_years = 7 AND standard_years IS NULL
  AND status = 'active' AND effective_to IS NULL FROM app.rule_version
  WHERE rule_set = 'audit.retention' AND version_no = 1$$, 'kalakar_audit_app');
SELECT t.no('V02', 'rule_version_audit_namespace', t.rv(2, 'pricing.bands',
  '{"financial_years": 7, "standard_years": 1}', 'draft', 'user_A', NULL));
SELECT t.no('V03', 'rule_version_financial_floor', t.rv(2, 'audit.retention',
  '{"financial_years": 5, "standard_years": 1}', 'draft', 'user_A', NULL));
SELECT t.no('V04', 'rule_version_retention_shape', t.rv(2, 'audit.retention',
  '{"financial_years": 7, "standard_years": 1, "pii_years": 2}', 'draft', 'user_A', NULL));
SELECT t.no('V05', 'rule_version_standard_positive', t.rv(2, 'audit.retention',
  '{"financial_years": 7, "standard_years": 0}', 'draft', 'user_A', NULL));
SELECT t.no('V06', 'rule_version_two_people', t.rv(2, 'audit.retention',
  '{"financial_years": 7, "standard_years": 1}', 'draft', 'user_A', 'user_A'));
SELECT t.no('V07', 'rule_version_no_overlap_ex', t.rv(2, 'audit.retention',
  '{"financial_years": 7, "standard_years": 1}', 'active', 'user_A', 'user_B'));
SELECT t.no('V08', '42501', 'UPDATE app.rule_version
  SET body = ''{"financial_years": 7, "standard_years": 1}''');

-- ===================================================== X · disposal (§10) ==
CREATE FUNCTION t.early(mo date, fin int, std int) RETURNS timestamptz
LANGUAGE sql IMMUTABLE AS $$
  SELECT (mo + make_interval(months => 1, years => greatest(fin, std)))::timestamp
         AT TIME ZONE 'Asia/Kolkata' $$;
-- A disposal as of a date the suite travels to: the clock guard is off for
-- the one statement, as the owner (fixtures and refusals alike).
CREATE FUNCTION t.disp(mo date, ver uuid, fin int, std int, early timestamptz,
  req text, appr text, req_at timestamptz, appr_at timestamptz, rec_at timestamptz,
  pname text DEFAULT NULL, did uuid DEFAULT NULL) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT format('ALTER TABLE app.audit_disposal DISABLE TRIGGER
    audit_disposal_recorded_at_is_clock;
    INSERT INTO app.audit_disposal (disposal_id, partition_month, partition_name,
      requested_by, approved_by, requested_at, approved_at,
      retention_rule_version_id, financial_years, standard_years,
      earliest_disposal_at, recorded_at)
    VALUES (%L, %L, %L, %L, %L, %L, %L, %L, %s, %s, %L, %L);
    ALTER TABLE app.audit_disposal ENABLE ALWAYS TRIGGER
      audit_disposal_recorded_at_is_clock',
    coalesce(did, t.uid(extract(day FROM mo)::int, mo::timestamptz)), mo,
    coalesce(pname, 'audit_record_' || to_char(mo, 'YYYY_MM')), req, appr, req_at,
    appr_at, ver, fin, coalesce(std::text, 'NULL'), early, rec_at) $$;
CREATE FUNCTION t.v(n int) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT rule_version_id FROM app.rule_version
   WHERE rule_set = 'audit.retention' AND version_no = n $$;
-- The base disposal: last month, version 2, approved in 2040 by a second person.
CREATE FUNCTION t.dx(o jsonb DEFAULT '{}') RETURNS text LANGUAGE sql STABLE AS $$
  SELECT t.disp(coalesce((o ->> 'mo')::date, t.month(1)),
    coalesce((o ->> 'ver')::uuid, t.v(2)),
    coalesce((o ->> 'fin')::int, 7), coalesce((o ->> 'std')::int, 1),
    coalesce((o ->> 'early')::timestamptz,
             t.early(coalesce((o ->> 'mo')::date, t.month(1)),
                     coalesce((o ->> 'fin')::int, 7), coalesce((o ->> 'std')::int, 1))),
    coalesce(o ->> 'req', 'user_01J8B7WK2M3N4P5Q6R7S8T9VA1'),
    coalesce(o ->> 'appr', 'user_01J8B7WK2M3N4P5Q6R7S8T9VB2'),
    coalesce((o ->> 'req_at')::timestamptz, '2040-01-01 10:00+05:30'),
    coalesce((o ->> 'appr_at')::timestamptz, '2040-01-02 10:00+05:30'),
    coalesce((o ->> 'rec_at')::timestamptz, '2040-01-02 10:00+05:30'),
    o ->> 'pname', (o ->> 'did')::uuid) $$;

-- Version 1 has no clock for the standard class: no month can go (X01).
SELECT t.no('X01', 'audit_disposal_every_class_has_retention',
  t.disp(t.month(1), t.v(1), 7, NULL, t.early(t.month(1), 7, NULL),
    'user_01J8B7WK2M3N4P5Q6R7S8T9VA1', 'user_01J8B7WK2M3N4P5Q6R7S8T9VB2',
    '2040-01-01 10:00+05:30', '2040-01-02 10:00+05:30', '2040-01-02 10:00+05:30'),
  'kalakar_audit_owner');
-- The fixture the rest of the series needs: a figure for the standard class.
-- Version 1 is closed and version 2 opened at one instant, by the app (V09).
SELECT t.is('V09', $$SELECT count(*) = 2 FROM app.rule_version
  WHERE rule_set = 'audit.retention' AND status <> 'draft'$$, 'kalakar_audit_app',
  $$UPDATE app.rule_version SET effective_to = '2026-10-01 00:00+05:30',
      status = 'superseded' WHERE rule_set = 'audit.retention' AND version_no = 1;
    INSERT INTO app.rule_version (rule_version_id, rule_set, version_no,
      effective_from, body, status, created_by, approved_by)
    VALUES ('01990000-0000-7000-8000-000000000002', 'audit.retention', 2,
      '2026-10-01 00:00+05:30', '{"financial_years": 7, "standard_years": 1}',
      'active', 'user_01J8B7WK2M3N4P5Q6R7S8T9VA1',
      'user_01J8B7WK2M3N4P5Q6R7S8T9VB2')$$);
SELECT t.no('X02', 'audit_disposal_retention_elapsed', t.dx('{"req_at":
  "2030-01-01 10:00+05:30", "appr_at": "2030-01-02 10:00+05:30",
  "rec_at": "2030-01-02 10:00+05:30"}'), 'kalakar_audit_owner');
SELECT t.no('X03', 'audit_disposal_two_people',
  t.dx('{"appr": "user_01J8B7WK2M3N4P5Q6R7S8T9VA1"}'), 'kalakar_audit_owner');
SELECT t.no('X04', 'audit_disposal_requester_is_person',
  t.dx('{"req": "system:audit.disposal_executor"}'), 'kalakar_audit_owner');
SELECT t.no('X05', 'audit_disposal_approver_is_person',
  t.dx('{"appr": "ops-lead"}'), 'kalakar_audit_owner');
SELECT t.no('X06', 'audit_disposal_earliest_is_computed',
  t.dx(jsonb_build_object('early', t.early(t.month(1), 6, 1))), 'kalakar_audit_owner');
SELECT t.no('X07', 'audit_disposal_is_month',
  t.dx(jsonb_build_object('mo', t.month(1) + 14)), 'kalakar_audit_owner');
SELECT t.no('X08', 'audit_disposal_names_partition',
  t.dx('{"pname": "audit_record_current"}'), 'kalakar_audit_owner');
SELECT t.no('X09', 'audit_disposal_approved_after_request',
  t.dx('{"req_at": "2040-01-03 10:00+05:30"}'), 'kalakar_audit_owner');
SELECT t.no('X10', 'audit_disposal_rule_fk', t.dx('{"fin": 8}'), 'kalakar_audit_owner');
SELECT t.no('X11', 'KLK.AUDIT_RETENTION_NOT_IN_FORCE',
  t.dx(jsonb_build_object('ver', t.v(1))), 'kalakar_audit_owner');
SELECT t.no('X12', 'audit_disposal_approved_before_recorded',
  t.dx('{"rec_at": "2040-01-01 12:00+05:30"}'), 'kalakar_audit_owner');
SELECT t.no('X13', 'KLK.AUDIT_RECORDED_AT_NOT_CLOCK', format('INSERT INTO
  app.audit_disposal (disposal_id, partition_month, partition_name, requested_by,
  approved_by, requested_at, approved_at, retention_rule_version_id,
  financial_years, standard_years, earliest_disposal_at, recorded_at)
  VALUES (%L, %L, %L, %L, %L, %L, %L, %L, 7, 1, %L, %L)', t.uid(99, now()),
  t.month(1), t.part(1), 'user_01J8B7WK2M3N4P5Q6R7S8T9VA1',
  'user_01J8B7WK2M3N4P5Q6R7S8T9VB2', '2040-01-01 10:00+05:30',
  '2040-01-02 10:00+05:30', t.v(2), t.early(t.month(1), 7, 1),
  '2040-01-02 10:00+05:30'));
SELECT t.no('X14', '42501', format('SELECT app.dispose_partition(%L)', t.month(1)));
SELECT t.no('X15', 'KLK.AUDIT_DROP_UNAPPROVED', 'DROP TABLE app.audit_record_2027_06',
  'kalakar_audit_owner');
SELECT t.no('X16', 'KLK.AUDIT_DROP_FORBIDDEN', 'DROP TABLE app.audit_day',
  'kalakar_audit_owner');
SELECT t.no('X17', 'KLK.AUDIT_DROP_UNAPPROVED',
  'SELECT app.dispose_partition(''2027-06-01'')', 'kalakar_audit_owner');
SELECT t.no('X18', 'KLK.AUDIT_DROP_UNRECORDED',
  t.dx('{"mo": "2027-06-01"}') || '; DROP TABLE app.audit_record_2027_06',
  'kalakar_audit_owner');

-- The drop, end to end, in a year the suite travels to. Three actions from last
-- month are recorded today and one was recorded last month (fixtures).
SELECT app.ingest_audit(t.env(n, '{}', 1)) FROM generate_series(401, 403) n;
SELECT t.at(t.env(404, '{}', 1), t.noon(t.month(1) + 9));
-- What the drop must find: today's leaves, the month's rows, and the rows
-- whose day lies outside the month -- yesterday's late commit among them.
DO $$ BEGIN EXECUTE format('CREATE TABLE t.snap AS
  SELECT app.audit_day_leaves(t.day(0)) AS l,
         (SELECT count(*) FROM app.%I) AS n,
         (SELECT array_agg(audit_id ORDER BY audit_id) FROM app.%I
           WHERE anchor_date >= %L) AS kept', t.part(1), t.part(1), t.month(0));
END $$;
SET ROLE kalakar_audit_owner;
DO $$ BEGIN EXECUTE t.dx(); END $$;
RESET ROLE;
SELECT t.is('X19', format('SELECT to_regclass(%L) IS NULL', 'app.' || t.part(1)),
  'kalakar_audit_owner', format('SELECT app.dispose_partition(%L)', t.month(1)));
SELECT t.is('X20', format('SELECT before_state ->> %L = (SELECT n FROM t.snap)::text
  AND before_state ->> %L = (SELECT cardinality(kept) FROM t.snap)::text
  AND before_state ->> %L = %L AND before_state ->> %L = %L
  AND actor = %L AND change_kind = %L AND anchor_date = %L
  FROM app.audit_record WHERE entity_type = %L AND entity_id = %L',
  'rows_dropped', 'leaves_kept', 'requester_id',
  'user_01J8B7WK2M3N4P5Q6R7S8T9VA1', 'approver_id', 'user_01J8B7WK2M3N4P5Q6R7S8T9VB2',
  'system:audit.disposal_executor', 'delete', t.day(0), 'audit_partition', t.part(1)));
SELECT t.is('X21', format('SELECT array_agg(audit_id ORDER BY audit_id)
  = (SELECT kept FROM t.snap) AND %L::uuid = ANY ((SELECT kept FROM t.snap)::uuid[])
  AND %L::uuid <> ALL ((SELECT kept FROM t.snap)::uuid[]) FROM app.audit_disposal_leaf',
  t.aid(401, 1), t.aid(404, 1)));
SELECT t.is('X22', format('SELECT (SELECT array_agg(x ORDER BY x)
    FROM unnest(app.audit_day_leaves(%L)) x)
  = (SELECT array_agg(x ORDER BY x) FROM unnest((SELECT l FROM t.snap)
       || (SELECT leaf_hash FROM app.audit_record
            WHERE entity_type = %L AND entity_id = %L)) x)',
  t.day(0), 'audit_partition', t.part(1)));
SELECT t.no('X23', 'audit_disposal_month_uq', t.dx(jsonb_build_object('did',
  t.uid(77, now()))), 'kalakar_audit_owner');

-- The kept-leaf table's own rules, now that a disposal exists to cite.
SELECT t.no('K13', 'audit_disposal_leaf_hash_len', format('INSERT INTO
  app.audit_disposal_leaf (audit_id, anchor_date, leaf_hash, disposal_id)
  VALUES (%L, %L, %L, %L)', t.aid(1), t.day(0), '\x00', t.uid(1, t.month(1)::timestamptz)),
  'kalakar_audit_owner');
SELECT t.no('K14', 'audit_disposal_leaf_id_is_v7', format('INSERT INTO
  app.audit_disposal_leaf (audit_id, anchor_date, leaf_hash, disposal_id)
  VALUES (%L, %L, sha256(''x''), %L)', t.uid(1, now(), '4'), t.day(0),
  t.uid(1, t.month(1)::timestamptz)), 'kalakar_audit_owner');
SELECT t.no('K15', 'audit_disposal_leaf_disposal_fk', format('INSERT INTO
  app.audit_disposal_leaf (audit_id, anchor_date, leaf_hash, disposal_id)
  VALUES (%L, %L, sha256(''x''), %L)', t.uid(2, now()), t.day(0),
  t.uid(1, now())), 'kalakar_audit_owner');

-- ============================================ A · access and the gates (§11) ==
SELECT t.no('A01', '42501', 'UPDATE app.audit_record SET actor = actor');
SELECT t.no('A02', '42501', 'DELETE FROM app.audit_record');
SELECT t.no('A03', '42501', 'TRUNCATE app.audit_record');
SELECT t.no('A04', 'KLK.APPEND_ONLY_VIOLATION', 'UPDATE app.audit_record
  SET actor = actor', 'kalakar_audit_owner');
SELECT t.no('A05', 'KLK.APPEND_ONLY_VIOLATION', format('DELETE FROM app.%I', t.part()),
  'kalakar_audit_owner');
SELECT t.no('A06', 'KLK.APPEND_ONLY_VIOLATION', 'TRUNCATE app.audit_record',
  'kalakar_audit_owner');
SELECT t.no('A07', 'KLK.APPEND_ONLY_VIOLATION', format('TRUNCATE app.%I', t.part()),
  'kalakar_audit_owner');
-- Replication mode does not switch an ALWAYS trigger off (A08).
SELECT t.no('A08', 'KLK.APPEND_ONLY_VIOLATION', format('SET LOCAL
  session_replication_role = replica; UPDATE app.%I SET actor = actor', t.part()),
  'postgres');
SELECT t.no('A09', 'KLK.APPEND_ONLY_VIOLATION', 'UPDATE app.merkle_anchor
  SET s3_version_id = s3_version_id', 'kalakar_audit_owner');
SELECT t.no('A10', '42501', 'UPDATE app.audit_disposal SET approved_by = approved_by');
SELECT t.no('A11', '42501', format('INSERT INTO app.audit_disposal_leaf (audit_id,
  anchor_date, leaf_hash, disposal_id) VALUES (%L, %L, sha256(''x''), %L)',
  t.uid(3, now()), t.day(0), t.uid(1, now())));
SELECT t.no('A12', '42501', t.reg('widget', 'made', 'SVC-30', '^widget_[0-9]+$',
  'create', 'standard'));
SELECT t.no('A13', 'KLK.APPEND_ONLY_VIOLATION', 'DELETE FROM app.audit_disposal_leaf',
  'kalakar_audit_owner');
-- Gate 3: the parent and every partition carry an ALWAYS guard (A14).
SELECT t.is('A14', $$SELECT count(*) = 0 FROM pg_class c
  WHERE (c.oid = 'app.audit_record'::regclass
      OR c.oid IN (SELECT i.inhrelid FROM pg_inherits i
                    WHERE i.inhparent = 'app.audit_record'::regclass))
    AND NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = c.oid
                     AND t.tgenabled = 'A' AND NOT t.tgisinternal
                     AND t.tgfoid = 'app.deny_mutation'::regproc)$$);
SELECT t.is('A15', $$SELECT count(*) = 0 FROM pg_trigger t JOIN pg_class c
  ON c.oid = t.tgrelid WHERE c.relnamespace = 'app'::regnamespace
  AND NOT t.tgisinternal AND t.tgenabled <> 'A'$$);
-- Gate 1 and Gate 2 over the append-only family (A16, A17).
CREATE FUNCTION t.append_only() RETURNS text[] LANGUAGE sql STABLE AS $$
  SELECT ARRAY['audit_record', 'merkle_anchor', 'audit_disposal',
               'audit_disposal_leaf']
         || ARRAY(SELECT c.relname::text FROM pg_inherits i
                    JOIN pg_class c ON c.oid = i.inhrelid
                   WHERE i.inhparent = 'app.audit_record'::regclass) $$;
SELECT t.is('A16', $$SELECT count(*) = 0
  FROM information_schema.role_table_grants g
  LEFT JOIN pg_roles r ON r.rolname = g.grantee
 WHERE g.table_schema = 'app'
   AND g.privilege_type IN ('UPDATE','DELETE','TRUNCATE')
   AND g.table_name = ANY (t.append_only())
   AND (g.grantee = 'PUBLIC' OR r.rolcanlogin)$$);
SELECT t.is('A17', $$SELECT count(*) = 0 FROM pg_class c
  JOIN pg_roles r ON r.oid = c.relowner
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'app' AND r.rolcanlogin$$);
-- Gate 4, and the gate shown a planted offender (A18, A19).
CREATE FUNCTION t.gate4() RETURNS text[] LANGUAGE sql STABLE AS $$
  SELECT coalesce(array_agg(o ORDER BY o), '{}') FROM (
  SELECT c.conname::text AS o FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace ns ON ns.oid = t.relnamespace
   WHERE ns.nspname = 'app' AND c.contype IN ('c','u','p','f','x')
     AND c.conname ~ '(_check|_key|_pkey|_fkey)$'
  UNION ALL
  SELECT i.relname::text FROM pg_class i
    JOIN pg_namespace ns ON ns.oid = i.relnamespace
   WHERE ns.nspname = 'app' AND i.relkind IN ('i','I')
     AND i.relname ~ '(_idx|_pkey|_key)$') g $$;
SELECT t.is('A18', $$SELECT t.gate4() = '{}'$$);
CREATE FUNCTION t.gate4_planted() RETURNS text[] LANGUAGE plpgsql AS $$
DECLARE r text[];
BEGIN
  BEGIN
    CREATE TABLE app.planted (x int CHECK (x > 0), y text UNIQUE);
    r := t.gate4();
    RAISE EXCEPTION 'T.ROLLBACK';
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  RETURN r;
END $$;
SELECT t.is('A19', $$SELECT t.gate4_planted()
  = ARRAY['planted_x_check', 'planted_y_key', 'planted_y_key']$$);
SELECT t.is('A20', $$SELECT bool_and(n = 3) AND count(*) = 16 FROM (
  SELECT i.inhrelid, count(*) FILTER (WHERE t.tgenabled = 'A'
           AND t.tgname IN ('audit_record_day_open', 'audit_record_recorded_at_is_clock')
            OR t.tgenabled = 'A' AND t.tgfoid = 'app.deny_mutation'::regproc) AS n
    FROM pg_inherits i JOIN pg_trigger t ON t.tgrelid = i.inhrelid
   WHERE i.inhparent = 'app.audit_record'::regclass AND NOT t.tgisinternal
   GROUP BY i.inhrelid) x$$);
SELECT t.no('A21', 'KLK.APPEND_ONLY_VIOLATION', 'DELETE FROM app.audit_disposal',
  'kalakar_audit_owner');
SELECT t.no('A22', '42501', 'DELETE FROM app.merkle_anchor');

-- ======================================== E · revision 1.1: the engines ==
-- DM-18 §03: every engine audits its people's actions, so the registry admits
-- ENG- producers and carries the six engines' entity types. Each assertion
-- below fails against v1.0's schema and passes against v1.1's.
SELECT t.ok('E01', t.reg('test_engine_thing', 'made', 'ENG-07',
  '^thing_[0-9]+$', 'create', 'standard'), 'kalakar_audit_owner');
SELECT t.no('E02', 'audit_action_service_format', t.reg('widget', 'made', 'ENG-7',
  '^widget_[0-9]+$', 'create', 'standard'), 'kalakar_audit_owner');
SELECT t.no('E03', 'audit_action_one_owner_ex', t.reg('order_saga', 'resumed',
  'ENG-02', '^saga_[0-7][0-9A-HJKMNP-TV-Z]{25}$', 'command', 'standard'),
  'kalakar_audit_owner');
SELECT t.is('E04', $$SELECT count(*) = 30 AND count(DISTINCT entity_type) = 12
  AND count(DISTINCT service_id) = 6 FROM app.audit_action
  WHERE service_id ~ '^ENG-'$$);
-- A person abandons a stuck payout saga: ingested, and kept as financial.
SELECT t.is('E05', t.ing(701, jsonb_build_object('payload',
  jsonb_build_object('service_id', 'ENG-05', 'entity_type', 'payout_saga',
    'entity_id', 'saga_' || app.uuid_to_crockford(t.uid(7001, t.ts(701))),
    'action', 'saga_abandoned', 'change_kind', 'update',
    'permission_used', 'engine.exception.resolve',
    'before', '{"status": "failed"}'::jsonb,
    'after', '{"status": "abandoned"}'::jsonb))), 'kalakar_audit_app');
SELECT t.is('E06', format('SELECT retention_class = %L AND service_id = %L
  FROM app.audit_record WHERE audit_id = %L', 'financial', 'ENG-05', t.aid(701)));
-- A machine drafts a pricing-bands version: no session, address or browser.
SELECT t.is('E07', t.ing(702, jsonb_build_object(
  'actor', 'system:eng_pricing.taxonomy_drafter', 'payload',
  jsonb_build_object('service_id', 'ENG-03', 'entity_type', 'pricing_bands',
    'entity_id', 'rule_' || app.uuid_to_crockford(t.uid(7002, t.ts(702))),
    'action', 'version_created', 'change_kind', 'create',
    'permission_used', 'engine.rule_version.draft', 'session_id', NULL,
    'ip_token', NULL, 'user_agent_token', NULL, 'before', NULL,
    'after', '{"status": "draft"}'::jsonb))), 'kalakar_audit_app');
-- An engine cannot describe another engine's entity (DM-18 §03's reason).
SELECT t.no('E08', 'audit_record_action_fk',
  t.ing(703, jsonb_build_object('payload',
  jsonb_build_object('service_id', 'ENG-02', 'entity_type', 'order_saga',
    'entity_id', 'saga_' || app.uuid_to_crockford(t.uid(7003, t.ts(703))),
    'action', 'saga_abandoned', 'change_kind', 'update',
    'permission_used', 'engine.exception.resolve',
    'before', '{"status": "failed"}'::jsonb,
    'after', '{"status": "abandoned"}'::jsonb))));
-- DM-18 §14: Gate 4 widened to a numbered generated name finds nothing here,
-- because no foreign key in this schema references a partitioned table.
SELECT t.is('E09', $$SELECT count(*) = 0 FROM (
  SELECT c.conname FROM pg_constraint c
   WHERE c.connamespace = 'app'::regnamespace
     AND c.conname ~ '(_check|_key|_pkey|_fkey)[0-9]*$'
  UNION ALL
  SELECT i.relname FROM pg_class i
   WHERE i.relnamespace = 'app'::regnamespace AND i.relkind IN ('i', 'I')
     AND i.relname ~ '(_idx|_pkey|_key)[0-9]*$') g$$);

-- ================================================================ summary ==
\pset tuples_only on
SELECT id || '  expected ' || expect || '  got ' || got FROM t.result
 WHERE NOT pass ORDER BY seq;
SELECT 'DM-17 audit suite: ' || count(*) || ' assertions, '
       || count(*) FILTER (WHERE pass) || ' passing; '
       || count(audit) || ' refusals by a named constraint, '
       || count(*) FILTER (WHERE audit = 'sole') || ' its sole cause' FROM t.result;
SELECT id || '  ' || expect || '  ' || audit FROM t.result
 WHERE audit IS DISTINCT FROM 'sole' AND audit IS NOT NULL ORDER BY seq;
