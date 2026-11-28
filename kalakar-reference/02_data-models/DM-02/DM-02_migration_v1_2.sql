-- ===========================================================================
-- KALAKAR · DM-02 Identity & Access · migration 1.1 -> 1.2
-- auth_event keyed and partitioned by its own UUIDv7 (DM-00 2.5 §11), by
-- restore, expand, backfill, swap and contract (DM-00 §24). Run against a v1.1
-- database holding rows; each release is its own transaction, run by the
-- migrator as the owner. The application changes once, in release N, before
-- the expand: it mints the event's UUIDv7 before the write, writes that ID's
-- millisecond as recorded_at, and reuses both on every retry. v1.1 accepts such
-- rows. §V asserts each step; every V fails loudly (RAISE) or prints "pass".
-- The model is DM-09's stock_movement migration; auth_event carries no
-- behavioural trigger (only its append-only guard), so nothing is re-pointed.
-- ===========================================================================
\set ON_ERROR_STOP on
SET client_min_messages = notice;
CREATE TEMP TABLE v_before AS SELECT * FROM app.auth_event;

-- ---------------------------------------------------------------------------
-- Release N-1 · RESTORE — v1.1's last month ended on 30 September 2026, so no
-- login has been recorded since. The v1.1 table is given its months, in its own
-- form (keyed by recorded_at, each copy named by the v1.1 rule), through
-- December 2027, so that logins are recorded again while the rest runs.
-- ---------------------------------------------------------------------------
BEGIN;
SET LOCAL ROLE kalakar_identity_owner;
DO $$ DECLARE m date := DATE '2026-10-01'; p text; r record; BEGIN
  WHILE m <= DATE '2027-12-01' LOOP
    p := 'auth_event_' || to_char(m, 'YYYY"m"MM');
    EXECUTE format('CREATE TABLE app.%I PARTITION OF app.auth_event '
      'FOR VALUES FROM (%L) TO (%L)', p,
      m::timestamp AT TIME ZONE 'Asia/Kolkata',
      (m + interval '1 month')::timestamp AT TIME ZONE 'Asia/Kolkata');
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I '
      'FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()', p || '_ao', p);
    EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', p, p || '_ao');
    EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_identity_app', p);
    FOR r IN SELECT ci.relname c, cp.relname pp FROM pg_inherits ix
        JOIN pg_class ci ON ci.oid = ix.inhrelid JOIN pg_class cp ON cp.oid = ix.inhparent
        JOIN pg_index i ON i.indexrelid = ci.oid
       WHERE i.indrelid = format('app.%I', p)::regclass LOOP
      EXECUTE format('ALTER INDEX app.%I RENAME TO %I', r.c,
        p || substr(r.pp, length('auth_event') + 1));
    END LOOP;
    m := m + interval '1 month';
  END LOOP; END $$;
COMMIT;

SET SESSION AUTHORIZATION kalakar_identity_app;
INSERT INTO app.auth_event VALUES
 ('2026-11-19 09:00:00.100+05:30', '01a1f1db-6a24-7000-8000-0000000f0001', NULL,
  'login', 'success', NULL, 'password_totp', NULL, NULL, NULL, false,
  'req_01J8BT9A62Y33FW0MFWTX1M0V0', false);
RESET SESSION AUTHORIZATION;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM app.auth_event_2026m11) THEN
    RAISE EXCEPTION 'V00 the restored month took no write'; END IF;
  RAISE NOTICE 'pass V00 the v1.1 table records a login today again';
END $$;

-- ---------------------------------------------------------------------------
-- Release N · EXPAND — additive only; the v1.1 table goes on taking writes
-- ---------------------------------------------------------------------------
BEGIN;
SET LOCAL ROLE kalakar_identity_owner;
CREATE FUNCTION app.uuidv7_ms(u uuid) RETURNS bigint
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT ('x' || substr(replace(u::text, '-', ''), 1, 12))::bit(48)::bigint
$$;
-- The new parent carries no instant rule yet: added now, it would refuse the
-- history the backfill is about to copy, which v1.1 wrote from the clock.
CREATE TABLE app.auth_event_next (
  recorded_at          timestamptz NOT NULL,
  auth_event_id        uuid     NOT NULL,
  user_id              uuid     NULL,
  event_type           text     COLLATE "C" NOT NULL,
  outcome              text     COLLATE "C" NOT NULL,
  failure_reason_code  text     COLLATE "C" NULL,
  auth_method          text     COLLATE "C" NULL,
  session_id           uuid     NULL,
  ip_token             text     COLLATE "C" NULL,
  user_agent_hash      bytea    NULL,
  is_new_device        boolean  NOT NULL DEFAULT false,
  correlation_id       text     COLLATE "C" NOT NULL,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  CONSTRAINT auth_event_next_pk PRIMARY KEY (auth_event_id)
) PARTITION BY RANGE (auth_event_id);
DO $$ DECLARE c record; BEGIN   -- every v1.1 rule, verbatim, under its own name
  FOR c IN SELECT conname, pg_get_constraintdef(oid) d FROM pg_constraint
            WHERE conrelid = 'app.auth_event'::regclass AND contype = 'c'
  LOOP
    EXECUTE format('ALTER TABLE app.auth_event_next ADD CONSTRAINT %I %s',
                   c.conname || '_next', c.d);
  END LOOP; END $$;
CREATE INDEX auth_event_next_user_ix ON app.auth_event_next (user_id, recorded_at DESC);
CREATE INDEX auth_event_next_failure_ix ON app.auth_event_next (recorded_at DESC)
  WHERE outcome = 'failure';
CREATE INDEX auth_event_next_reuse_ix ON app.auth_event_next (recorded_at DESC)
  WHERE event_type = 'refresh_reuse_detected';
CREATE TRIGGER auth_event_next_ao BEFORE UPDATE OR DELETE
  ON app.auth_event_next FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.auth_event_next ENABLE ALWAYS TRIGGER auth_event_next_ao;
DO $$ DECLARE m date := DATE '2026-08-01'; p text; r record; BEGIN
  WHILE m <= DATE '2027-12-01' LOOP
    p := 'auth_event_next_' || to_char(m, 'YYYY"m"MM');
    EXECUTE format('CREATE TABLE app.%I PARTITION OF app.auth_event_next '
      'FOR VALUES FROM (%L) TO (%L)', p,
      app.uuidv7_floor(m::timestamp AT TIME ZONE 'Asia/Kolkata'),
      app.uuidv7_floor((m + interval '1 month')::timestamp AT TIME ZONE 'Asia/Kolkata'));
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I '
      'FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()', p || '_ao', p);
    EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', p, p || '_ao');
    EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_identity_app', p);
    FOR r IN SELECT ci.relname c, cp.relname pp FROM pg_inherits ix
        JOIN pg_class ci ON ci.oid = ix.inhrelid JOIN pg_class cp ON cp.oid = ix.inhparent
        JOIN pg_index i ON i.indexrelid = ci.oid
       WHERE i.indrelid = format('app.%I', p)::regclass LOOP
      EXECUTE format('ALTER INDEX app.%I RENAME TO %I', r.c,
        p || '_' || regexp_replace(r.pp, '^auth_event_next_', ''));
    END LOOP;
    m := m + interval '1 month';
  END LOOP; END $$;
GRANT SELECT, INSERT ON app.auth_event_next TO kalakar_identity_app;
-- Dual-write: every row the v1.1 table accepts is copied under the same ID.
CREATE FUNCTION app.auth_event_dual_write() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO app.auth_event_next VALUES (NEW.*)
    ON CONFLICT (auth_event_id) DO NOTHING;
  RETURN NULL;
END $$;
CREATE TRIGGER auth_event_dual_write_t AFTER INSERT ON app.auth_event
  FOR EACH ROW EXECUTE FUNCTION app.auth_event_dual_write();
ALTER TABLE app.auth_event ENABLE ALWAYS TRIGGER auth_event_dual_write_t;
COMMIT;

-- Precheck, then backfill: each row under the ID it already has. A v1.1 ID
-- whose own millisecond falls outside the months created (an ID that is not a
-- UUIDv7 of its time) is named here, not discovered as a failed batch.
DO $$ DECLARE bad text; BEGIN
  SELECT string_agg(auth_event_id::text, ', ') INTO bad FROM app.auth_event
   WHERE auth_event_id < app.uuidv7_floor('2026-08-01 00:00+05:30')
      OR auth_event_id >= app.uuidv7_floor('2028-01-01 00:00+05:30');
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'V01 IDs outside every month: %', bad; END IF;
  RAISE NOTICE 'pass V01 every v1.1 auth event ID falls inside a created month';
END $$;
BEGIN;
SET LOCAL ROLE kalakar_identity_owner;
INSERT INTO app.auth_event_next SELECT * FROM app.auth_event
  ON CONFLICT (auth_event_id) DO NOTHING;
-- The rules every new row is held to, added after history is in: NOT VALID
-- leaves the backfilled rows as v1.1 wrote them and refuses any later row
-- that breaks them (DM-00 Appendix §7).
ALTER TABLE app.auth_event_next ADD CONSTRAINT auth_event_next_id_is_v7
  CHECK (substr(auth_event_id::text, 15, 1) = '7') NOT VALID;
ALTER TABLE app.auth_event_next ADD CONSTRAINT auth_event_next_id_is_occurrence
  CHECK (app.uuidv7_ms(auth_event_id)
         = floor(extract(epoch FROM recorded_at) * 1000)::bigint) NOT VALID;
COMMIT;

DO $$ DECLARE a bigint; b bigint; BEGIN
  SELECT count(*) INTO a FROM app.auth_event;
  SELECT count(*) INTO b FROM app.auth_event_next;
  IF a <> b OR EXISTS (SELECT * FROM app.auth_event
                       EXCEPT SELECT * FROM app.auth_event_next)
  THEN RAISE EXCEPTION 'V02 % rows, % copied', a, b; END IF;
  RAISE NOTICE 'pass V02 the backfill copied every row, field for field (% rows)', a;
END $$;

-- An application write during the expand: release N's code, the v1.1 table.
SET SESSION AUTHORIZATION kalakar_identity_app;
INSERT INTO app.auth_event VALUES
 ('2026-11-19 10:00:00.250+05:30', '01a1f211-923a-7000-8000-0000000e0001', NULL,
  'login', 'failure', 'AUTH.BAD_CREDENTIALS', 'password_totp', NULL, NULL, NULL,
  false, 'req_01J8BT9A62Y33FW0MFWTX1M0V1', false);
RESET SESSION AUTHORIZATION;
DO $$ BEGIN
  IF (SELECT count(*) FROM app.auth_event_next
       WHERE auth_event_id = '01a1f211-923a-7000-8000-0000000e0001') <> 1 THEN
    RAISE EXCEPTION 'V03 the expand-window write was not dual-written'; END IF;
  RAISE NOTICE 'pass V03 a write in the expand window lands in both tables';
END $$;
DO $$ BEGIN
  BEGIN
    INSERT INTO app.auth_event_next VALUES
     ('2026-11-19 10:00:05+05:30', '01a1f211-9140-7000-8000-0000000e0002', NULL,
      'logout', 'success', NULL, NULL, NULL, NULL, NULL, false,
      'req_01J8BT9A62Y33FW0MFWTX1M0V2', false);
    RAISE EXCEPTION 'V04 accepted';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE '%auth_event_next_id_is_occurrence%' THEN RAISE; END IF;
  END;
  IF (SELECT bool_and(NOT convalidated) FROM pg_constraint
       WHERE conrelid = 'app.auth_event_next'::regclass
         AND conname LIKE 'auth_event_next_id_is_%') IS NOT TRUE THEN
    RAISE EXCEPTION 'V04 the instant rules were validated against history'; END IF;
  RAISE NOTICE 'pass V04 history is exempt (NOT VALID); a new row off its ID is refused';
END $$;

-- ---------------------------------------------------------------------------
-- Release N+1 · SWAP — one transaction; the application is not redeployed.
-- The name it writes, app.auth_event, goes on meaning "the auth log": the v1.1
-- table is retired under a name no code uses, and the new one takes the log's
-- names and its month function.
-- ---------------------------------------------------------------------------
BEGIN;
SET LOCAL ROLE kalakar_identity_owner;
LOCK TABLE app.auth_event, app.auth_event_next IN ACCESS EXCLUSIVE MODE;
DROP TRIGGER auth_event_dual_write_t ON app.auth_event;
DROP FUNCTION app.auth_event_dual_write();
DO $$ DECLARE r record; BEGIN
  -- triggers first (their names are per relation), then constraints, then
  -- indexes and relations; the retired family first, so its names are free.
  FOR r IN SELECT t.tgname, c.relname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
            WHERE NOT t.tgisinternal AND c.relnamespace = 'app'::regnamespace
              AND c.relname ~ '^auth_event(_[0-9]{4}m[0-9]{2})?$' LOOP
    EXECUTE format('ALTER TRIGGER %I ON app.%I RENAME TO %I', r.tgname, r.relname,
      regexp_replace(r.tgname, '^auth_event', 'auth_event_retired'));
  END LOOP;
  FOR r IN SELECT con.conname FROM pg_constraint con
            WHERE con.conrelid = 'app.auth_event'::regclass
              AND con.contype = 'c' AND con.conparentid = 0 LOOP
    EXECUTE format('ALTER TABLE app.auth_event RENAME CONSTRAINT %I TO %I',
      r.conname, r.conname || '_retired');
  END LOOP;
  FOR r IN SELECT c.relname, c.relkind FROM pg_class c
            WHERE c.relnamespace = 'app'::regnamespace AND c.relkind IN ('i','I','r','p')
              AND c.relname ~ '^auth_event(_[0-9]{4}m[0-9]{2})?(_.*)?$'
              AND c.relname !~ '^auth_event_(next|retired)'
            ORDER BY c.relkind IN ('r','p'), length(c.relname) DESC LOOP
    EXECUTE format('ALTER %s app.%I RENAME TO %I',
      CASE WHEN r.relkind IN ('i','I') THEN 'INDEX' ELSE 'TABLE' END,
      r.relname, regexp_replace(r.relname, '^auth_event', 'auth_event_retired'));
  END LOOP;
  -- now the new family takes the log's names
  FOR r IN SELECT t.tgname, c.relname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
            WHERE NOT t.tgisinternal AND c.relnamespace = 'app'::regnamespace
              AND c.relname ~ '^auth_event_next' LOOP
    EXECUTE format('ALTER TRIGGER %I ON app.%I RENAME TO %I', r.tgname, r.relname,
      regexp_replace(r.tgname, '^auth_event_next', 'auth_event'));
  END LOOP;
  FOR r IN SELECT con.conname FROM pg_constraint con
            WHERE con.conrelid = 'app.auth_event_next'::regclass
              AND con.contype = 'c' LOOP
    EXECUTE format('ALTER TABLE app.auth_event_next RENAME CONSTRAINT %I TO %I',
      r.conname, CASE WHEN r.conname LIKE 'auth_event_next_id_is_%'
        THEN regexp_replace(r.conname, '^auth_event_next_', 'auth_event_')
        ELSE regexp_replace(r.conname, '_next$', '') END);
  END LOOP;
  FOR r IN SELECT c.relname, c.relkind FROM pg_class c
            WHERE c.relnamespace = 'app'::regnamespace AND c.relkind IN ('i','I','r','p')
              AND c.relname ~ '^auth_event_next'
            ORDER BY c.relkind IN ('r','p'), length(c.relname) DESC LOOP
    EXECUTE format('ALTER %s app.%I RENAME TO %I',
      CASE WHEN r.relkind IN ('i','I') THEN 'INDEX' ELSE 'TABLE' END, r.relname,
      regexp_replace(r.relname, '^auth_event_next', 'auth_event'));
  END LOOP;
END $$;
-- The month function, as v1.2 defines it; from here the scheduled job calls it.
CREATE FUNCTION app.add_auth_event_month(m date) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE p text := 'auth_event_' || to_char(m, 'YYYY"m"MM'); r record;
BEGIN
  IF m <> date_trunc('month', m)::date THEN
    RAISE EXCEPTION 'KLK.PARTITION_NOT_A_MONTH: % is not the first of a month', m
      USING ERRCODE = '22023';
  END IF;
  EXECUTE format('CREATE TABLE app.%I PARTITION OF app.auth_event '
    'FOR VALUES FROM (%L) TO (%L)', p,
    app.uuidv7_floor(m::timestamp AT TIME ZONE 'Asia/Kolkata'),
    app.uuidv7_floor((m + interval '1 month')::timestamp
                     AT TIME ZONE 'Asia/Kolkata'));
  -- Whoever runs the job, the month belongs to the owner (DM-00 §11 Gate 2): a
  -- month created by a login role would be a month its owner cannot guard.
  EXECUTE format('ALTER TABLE app.%I OWNER TO kalakar_identity_owner', p);
  EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I '
    'FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()', p || '_ao', p);
  EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', p, p || '_ao');
  EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_identity_app', p);
  FOR r IN
    SELECT ci.relname AS child_index, cp.relname AS parent_index
      FROM pg_inherits ix
      JOIN pg_class ci ON ci.oid = ix.inhrelid
      JOIN pg_class cp ON cp.oid = ix.inhparent
      JOIN pg_index i  ON i.indexrelid = ci.oid
     WHERE i.indrelid = format('app.%I', p)::regclass
  LOOP
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', r.child_index,
      p || '_' || regexp_replace(r.parent_index, '^auth_event_', ''));
  END LOOP;
  RETURN p;
END $$;
REVOKE EXECUTE ON FUNCTION app.add_auth_event_month(date) FROM PUBLIC;
-- The retired log takes no more writes from anyone.
REVOKE INSERT ON app.auth_event_retired FROM kalakar_identity_app;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT c.relname FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
            WHERE i.inhparent = 'app.auth_event_retired'::regclass LOOP
    EXECUTE format('REVOKE INSERT ON app.%I FROM kalakar_identity_app', r.relname);
  END LOOP; END $$;
COMMIT;

DO $$ BEGIN
  IF pg_get_partkeydef('app.auth_event'::regclass) <> 'RANGE (auth_event_id)'
  THEN RAISE EXCEPTION 'V05 the log is still partitioned by the clock'; END IF;
  IF (SELECT count(*) FROM app.auth_event)
     <> (SELECT count(*) + 2 FROM v_before) THEN RAISE EXCEPTION 'V05 rows lost'; END IF;
  RAISE NOTICE 'pass V05 after the swap the log is the ID-keyed table, every row in it';
END $$;
SET SESSION AUTHORIZATION kalakar_identity_app;
DO $$ BEGIN
  BEGIN
    INSERT INTO app.auth_event SELECT * FROM app.auth_event
     WHERE auth_event_id = '01a1f211-923a-7000-8000-0000000e0001';
    RAISE EXCEPTION 'V06 a retried event was accepted';
  EXCEPTION WHEN unique_violation THEN
    IF SQLERRM !~ 'auth_event_[0-9]{4}m[0-9]{2}_pk' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'pass V06 a retried event is answered by the new key';
END $$;
RESET SESSION AUTHORIZATION;

-- ---------------------------------------------------------------------------
-- Release N+2 · CONTRACT — reconcile, then retire. Dropping append-only rows
-- is a DDL act under dual control (DM-00 §11): the log already holds every one
-- of them, field for field, and that is checked in the same transaction.
-- ---------------------------------------------------------------------------
BEGIN;
SET LOCAL ROLE kalakar_identity_owner;
DO $$ BEGIN
  IF EXISTS (SELECT * FROM app.auth_event_retired
             EXCEPT SELECT * FROM app.auth_event) THEN
    RAISE EXCEPTION 'V07 the retired log holds a row the log does not'; END IF;
  RAISE NOTICE 'pass V07 every retired row is in the log before anything is dropped';
END $$;
ALTER TABLE app.auth_event_retired DISABLE TRIGGER USER;
DROP TABLE app.auth_event_retired;
COMMIT;

DO $$ BEGIN
  IF EXISTS (SELECT * FROM v_before EXCEPT SELECT * FROM app.auth_event) THEN
    RAISE EXCEPTION 'V08 a pre-migration event changed or was lost'; END IF;
  RAISE NOTICE 'pass V08 every pre-migration event is in the log, field for field';
END $$;
-- V09 is run beside this file: the migrated log's catalogue (constraints,
-- indexes, triggers, partition bounds, owners, grants, function bodies and
-- columns) must equal a fresh v1.2 build's, with NOT VALID the one difference.
