-- ===========================================================================
-- KALAKAR · DM-09 Hub Operations & Stock · migration 1.1 -> 1.2
-- stock_movement keyed and partitioned by its own UUIDv7 (DM-00 2.5 §11),
-- by expand, backfill and contract (DM-00 §24). Run against a v1.1 database
-- holding rows; each release is its own transaction, run by the migrator as
-- the owner. The application changes once, in release N, before the expand:
-- it mints the movement's UUIDv7 before the write, writes that ID's millisecond
-- as occurred_at, and reuses both on every retry. v1.1 accepts such rows.
-- §V asserts each step; every V fails loudly (RAISE) or prints "pass".
-- ===========================================================================
\set ON_ERROR_STOP on
SET client_min_messages = notice;
CREATE TEMP TABLE v_before AS
  SELECT l.supply_lot_id, l.remaining_qty, l.committed_qty, i.on_hand_qty
    FROM app.supply_lot l JOIN app.supply_item i USING (supply_item_id);
CREATE TEMP TABLE v_count AS SELECT count(*) n FROM app.stock_movement;

-- ---------------------------------------------------------------------------
-- Release N · EXPAND — additive only; the v1.1 table goes on taking writes
-- ---------------------------------------------------------------------------
BEGIN;
SET LOCAL ROLE kalakar_hub_owner;
CREATE FUNCTION app.uuidv7_ms(u uuid) RETURNS bigint
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT ('x' || substr(replace(u::text, '-', ''), 1, 12))::bit(48)::bigint
$$;
-- The new parent carries no instant rule yet: added now, it would refuse the
-- history the backfill is about to copy, which v1.1 wrote from the clock.
CREATE TABLE app.stock_movement_next (
  stock_movement_id uuid NOT NULL,
  occurred_at     timestamptz NOT NULL,
  supply_item_id  uuid NOT NULL,
  supply_lot_id   uuid NOT NULL,
  movement_kind   text COLLATE "C" NOT NULL,
  qty_delta       integer NOT NULL,
  reason_code     text COLLATE "C" NOT NULL,
  packing_record_id uuid NULL,
  commitment_id   uuid NULL,
  moved_by        text COLLATE "C" NOT NULL,
  approved_by     text COLLATE "C" NULL,
  note            text NULL,
  CONSTRAINT stock_movement_next_pk PRIMARY KEY (stock_movement_id)
) PARTITION BY RANGE (stock_movement_id);
DO $$ DECLARE c record; BEGIN   -- every v1.1 rule, verbatim, under its own name
  FOR c IN SELECT conname, pg_get_constraintdef(oid) d FROM pg_constraint
            WHERE conrelid = 'app.stock_movement'::regclass AND contype IN ('c','f')
  LOOP
    EXECUTE format('ALTER TABLE app.stock_movement_next ADD CONSTRAINT %I %s',
                   c.conname || '_next', c.d);
  END LOOP; END $$;
CREATE INDEX stock_movement_next_by_lot
  ON app.stock_movement_next (supply_lot_id, occurred_at DESC);
CREATE INDEX stock_movement_next_by_item
  ON app.stock_movement_next (supply_item_id, occurred_at DESC);
CREATE INDEX stock_movement_next_by_commitment
  ON app.stock_movement_next (commitment_id) WHERE commitment_id IS NOT NULL;
CREATE TRIGGER stock_movement_next_ao BEFORE UPDATE OR DELETE
  ON app.stock_movement_next FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.stock_movement_next ENABLE ALWAYS TRIGGER stock_movement_next_ao;
DO $$ DECLARE m date := DATE '2026-07-01'; p text; r record; BEGIN
  WHILE m <= DATE '2027-12-01' LOOP
    p := 'stock_movement_next_' || to_char(m, 'YYYY_MM');
    EXECUTE format('CREATE TABLE app.%I PARTITION OF app.stock_movement_next '
      'FOR VALUES FROM (%L) TO (%L)', p,
      app.uuidv7_floor(m::timestamp AT TIME ZONE 'Asia/Kolkata'),
      app.uuidv7_floor((m + interval '1 month')::timestamp AT TIME ZONE 'Asia/Kolkata'));
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I '
      'FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()', p || '_ao', p);
    EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', p, p || '_ao');
    EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_hub_app', p);
    FOR r IN SELECT ci.relname c, cp.relname pp FROM pg_inherits ix
        JOIN pg_class ci ON ci.oid = ix.inhrelid JOIN pg_class cp ON cp.oid = ix.inhparent
        JOIN pg_index i ON i.indexrelid = ci.oid
       WHERE i.indrelid = format('app.%I', p)::regclass LOOP
      EXECUTE format('ALTER INDEX app.%I RENAME TO %I', r.c,
        p || '_' || regexp_replace(r.pp, '^stock_movement_next_', ''));
    END LOOP;
    m := m + interval '1 month';
  END LOOP; END $$;
GRANT SELECT, INSERT ON app.stock_movement_next TO kalakar_hub_app;
-- Dual-write. The copy carries no behavioural trigger: the v1.1 table's
-- triggers have already judged the movement and applied it to the counters,
-- and a second application here would count every movement twice.
CREATE FUNCTION app.stock_movement_dual_write() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO app.stock_movement_next VALUES (NEW.*)
    ON CONFLICT (stock_movement_id) DO NOTHING;
  RETURN NULL;
END $$;
CREATE TRIGGER stock_movement_dual_write_t AFTER INSERT ON app.stock_movement
  FOR EACH ROW EXECUTE FUNCTION app.stock_movement_dual_write();
ALTER TABLE app.stock_movement ENABLE ALWAYS TRIGGER stock_movement_dual_write_t;
COMMIT;

-- Precheck, then backfill: each row under the ID it already has, so nothing a
-- reader holds (DM-13's commit_movement_id) changes. A v1.1 ID whose own
-- millisecond falls outside the months created is named here, not discovered
-- as a failed batch.
DO $$ DECLARE bad text; BEGIN
  SELECT string_agg(stock_movement_id::text, ', ') INTO bad FROM app.stock_movement
   WHERE stock_movement_id < app.uuidv7_floor('2026-07-01 00:00+05:30')
      OR stock_movement_id >= app.uuidv7_floor('2028-01-01 00:00+05:30');
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'V01 IDs outside every month: %', bad; END IF;
  RAISE NOTICE 'pass V01 every v1.1 movement ID falls inside a created month';
END $$;
BEGIN;
SET LOCAL ROLE kalakar_hub_owner;
INSERT INTO app.stock_movement_next SELECT * FROM app.stock_movement
  ON CONFLICT (stock_movement_id) DO NOTHING;
-- The rules every new row is held to, added after history is in: NOT VALID
-- leaves the backfilled rows as v1.1 wrote them and refuses any later row
-- that breaks them (DM-00 Appendix §7).
ALTER TABLE app.stock_movement_next ADD CONSTRAINT stock_movement_next_id_is_v7
  CHECK (substr(stock_movement_id::text, 15, 1) = '7') NOT VALID;
ALTER TABLE app.stock_movement_next ADD CONSTRAINT stock_movement_next_id_is_occurrence
  CHECK (app.uuidv7_ms(stock_movement_id)
         = floor(extract(epoch FROM occurred_at) * 1000)::bigint) NOT VALID;
COMMIT;

DO $$ DECLARE a bigint; b bigint; BEGIN
  SELECT count(*) INTO a FROM app.stock_movement;
  SELECT count(*) INTO b FROM app.stock_movement_next;
  IF a <> b OR EXISTS (SELECT * FROM app.stock_movement
                       EXCEPT SELECT * FROM app.stock_movement_next)
  THEN RAISE EXCEPTION 'V02 % rows, % copied', a, b; END IF;
  RAISE NOTICE 'pass V02 the backfill copied every row, field for field (% rows)', a;
END $$;

-- An application write during the expand: release N's code, the v1.1 table.
SET SESSION AUTHORIZATION kalakar_hub_app;
INSERT INTO app.stock_movement (stock_movement_id, occurred_at, supply_item_id,
  supply_lot_id, movement_kind, qty_delta, reason_code, moved_by, approved_by, note)
SELECT (lpad(to_hex(floor(extract(epoch FROM t) * 1000)::bigint), 12, '0')
        || '7000' || '8000' || '0000000e0001')::uuid, t,
  supply_item_id, supply_lot_id, 'adjustment_down', -1, 'STOCK.COUNT_CORRECTION',
  'user_01JQ0000000000000000000006', 'user_01JQ0000000000000000000007',
  'Expand-window write.'
  FROM app.supply_lot, (SELECT timestamptz '2026-09-15 10:00:00.250+05:30' t) x
 WHERE remaining_qty > committed_qty AND status = 'available'
 ORDER BY supply_lot_id LIMIT 1;
RESET SESSION AUTHORIZATION;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM app.stock_movement_next
                  WHERE stock_movement_id::text LIKE '%0000000e0001') THEN
    RAISE EXCEPTION 'V03 the expand-window write was not dual-written'; END IF;
  IF (SELECT sum(remaining_qty) FROM app.supply_lot)
     <> (SELECT sum(remaining_qty) FROM v_before) - 1 THEN
    RAISE EXCEPTION 'V03 the write moved the counters other than once'; END IF;
  RAISE NOTICE 'pass V03 a write in the expand window lands in both, counted once';
END $$;
DO $$ BEGIN
  BEGIN
    INSERT INTO app.stock_movement_next (stock_movement_id, occurred_at,
      supply_item_id, supply_lot_id, movement_kind, qty_delta, reason_code,
      moved_by, approved_by, note)
    VALUES ('01a1f211-9140-7000-8000-0000000e0002', '2026-11-19 10:00:05+05:30',
      '01920000-0000-7000-8000-000000004002', '01920000-0000-7000-8000-000000005003',
      'adjustment_down', -1, 'STOCK.COUNT_CORRECTION',
      'user_01JQ0000000000000000000006', 'user_01JQ0000000000000000000007', 'V04.');
    RAISE EXCEPTION 'V04 accepted';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE '%stock_movement_next_id_is_occurrence%' THEN RAISE; END IF;
  END;
  IF (SELECT bool_and(NOT convalidated) FROM pg_constraint
       WHERE conrelid = 'app.stock_movement_next'::regclass
         AND conname LIKE 'stock_movement_next_id_is_%') IS NOT TRUE THEN
    RAISE EXCEPTION 'V04 the instant rules were validated against history'; END IF;
  RAISE NOTICE 'pass V04 history is exempt (NOT VALID); a new row off its ID is refused';
END $$;

-- ---------------------------------------------------------------------------
-- Release N+1 · SWAP — one transaction; the application is not redeployed.
-- The name it writes, app.stock_movement, goes on meaning "the ledger": the
-- v1.1 table is retired under a name no code uses, and the new one takes the
-- ledger's names, its triggers and its month function. A cached plan is
-- re-analysed by name on the DDL, so no session writes the retired table.
-- ---------------------------------------------------------------------------
BEGIN;
SET LOCAL ROLE kalakar_hub_owner;
LOCK TABLE app.stock_movement, app.stock_movement_next IN ACCESS EXCLUSIVE MODE;
DROP TRIGGER stock_movement_dual_write_t ON app.stock_movement;
DROP FUNCTION app.stock_movement_dual_write();
DROP TRIGGER receipt_matches_lot_t ON app.stock_movement;
DROP TRIGGER fefo_guard_t ON app.stock_movement;
DROP TRIGGER stock_apply_movement_t ON app.stock_movement;
DROP TRIGGER commitment_guard_t ON app.stock_movement;
-- The retired family takes new names first, so the ledger's are free.
DO $$ DECLARE r record; BEGIN
  -- triggers first (their names are per relation), then constraints, then
  -- indexes and relations; the retired family first, so its names are free.
  FOR r IN SELECT t.tgname, c.relname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
            WHERE NOT t.tgisinternal AND c.relnamespace = 'app'::regnamespace
              AND c.relname ~ '^stock_movement(_[0-9]{4}_[0-9]{2})?$' LOOP
    EXECUTE format('ALTER TRIGGER %I ON app.%I RENAME TO %I', r.tgname, r.relname,
      regexp_replace(r.tgname, '^stock_movement', 'stock_movement_retired'));
  END LOOP;
  FOR r IN SELECT con.conname, c.relname FROM pg_constraint con
             JOIN pg_class c ON c.oid = con.conrelid
            WHERE c.relname = 'stock_movement' AND c.relnamespace = 'app'::regnamespace
              AND con.contype IN ('c','f') AND con.conparentid = 0 LOOP
    EXECUTE format('ALTER TABLE app.stock_movement RENAME CONSTRAINT %I TO %I',
      r.conname, r.conname || '_retired');
  END LOOP;
  FOR r IN SELECT c.relname FROM pg_class c
            WHERE c.relnamespace = 'app'::regnamespace AND c.relkind IN ('i','I','r','p')
              AND c.relname ~ '^stock_movement(_[0-9]{4}_[0-9]{2})?(_.*)?$'
              AND c.relname !~ '^stock_movement_(next|retired)'
            ORDER BY c.relkind IN ('r','p'), length(c.relname) DESC LOOP
    EXECUTE format('ALTER %s app.%I RENAME TO %I',
      CASE WHEN (SELECT relkind FROM pg_class WHERE relname = r.relname
                   AND relnamespace = 'app'::regnamespace) IN ('i','I')
           THEN 'INDEX' ELSE 'TABLE' END,
      r.relname, regexp_replace(r.relname, '^stock_movement', 'stock_movement_retired'));
  END LOOP;
  -- now the new family takes the ledger's names
  FOR r IN SELECT t.tgname, c.relname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
            WHERE NOT t.tgisinternal AND c.relnamespace = 'app'::regnamespace
              AND c.relname ~ '^stock_movement_next' LOOP
    EXECUTE format('ALTER TRIGGER %I ON app.%I RENAME TO %I', r.tgname, r.relname,
      regexp_replace(r.tgname, '^stock_movement_next', 'stock_movement'));
  END LOOP;
  FOR r IN SELECT con.conname FROM pg_constraint con
            WHERE con.conrelid = 'app.stock_movement_next'::regclass
              AND con.contype IN ('c','f') LOOP
    EXECUTE format('ALTER TABLE app.stock_movement_next RENAME CONSTRAINT %I TO %I',
      r.conname, CASE WHEN r.conname LIKE 'stock_movement_next_id_is_%'
        THEN regexp_replace(r.conname, '^stock_movement_next_', 'stock_movement_')
        ELSE regexp_replace(r.conname, '_next$', '') END);
  END LOOP;
  -- A foreign key renamed on the parent keeps its old name on every partition's
  -- clone; each is renamed where it lives (found by V09 on the first run).
  FOR r IN SELECT con.conname, c.relname FROM pg_constraint con
             JOIN pg_inherits i ON i.inhrelid = con.conrelid
             JOIN pg_class c ON c.oid = con.conrelid
            WHERE i.inhparent = 'app.stock_movement_next'::regclass
              AND con.contype = 'f' AND con.conname LIKE '%\_next' LOOP
    EXECUTE format('ALTER TABLE app.%I RENAME CONSTRAINT %I TO %I', r.relname,
      r.conname, regexp_replace(r.conname, '_next$', ''));
  END LOOP;
  FOR r IN SELECT c.relname, c.relkind FROM pg_class c
            WHERE c.relnamespace = 'app'::regnamespace AND c.relkind IN ('i','I','r','p')
              AND c.relname ~ '^stock_movement_next'
            ORDER BY c.relkind IN ('r','p'), length(c.relname) DESC LOOP
    EXECUTE format('ALTER %s app.%I RENAME TO %I',
      CASE WHEN r.relkind IN ('i','I') THEN 'INDEX' ELSE 'TABLE' END, r.relname,
      regexp_replace(r.relname, '^stock_movement_next', 'stock_movement'));
  END LOOP;
END $$;
-- The behavioural triggers move to the ledger the application now writes,
-- with v1.2's decline: a posted ID is a retry, and the key answers it.
CREATE FUNCTION app.stock_movement_posted(id uuid) RETURNS boolean
LANGUAGE sql STABLE STRICT AS $$
  SELECT EXISTS (SELECT 1 FROM app.stock_movement WHERE stock_movement_id = id)
$$;
DO $$ DECLARE f text; src text; BEGIN
  FOREACH f IN ARRAY ARRAY['receipt_matches_lot','fefo_guard','commitment_guard'] LOOP
    SELECT pg_get_functiondef(('app.' || f)::regproc) INTO src;
    src := regexp_replace(src,
      '(IF NEW\.(movement_kind <> ''(receipt|issue)''|commitment_id IS NULL)'
      || ' THEN RETURN NEW; END IF;)', '\1' || chr(10)
      || '  IF app.stock_movement_posted(NEW.stock_movement_id) THEN RETURN NEW; END IF;');
    IF src !~ 'stock_movement_posted' THEN RAISE EXCEPTION 'decline not added to %', f; END IF;
    EXECUTE src;
  END LOOP; END $$;
CREATE TRIGGER receipt_matches_lot_t BEFORE INSERT ON app.stock_movement
  FOR EACH ROW EXECUTE FUNCTION app.receipt_matches_lot();
ALTER TABLE app.stock_movement ENABLE ALWAYS TRIGGER receipt_matches_lot_t;
CREATE TRIGGER fefo_guard_t BEFORE INSERT ON app.stock_movement
  FOR EACH ROW EXECUTE FUNCTION app.fefo_guard();
ALTER TABLE app.stock_movement ENABLE ALWAYS TRIGGER fefo_guard_t;
CREATE TRIGGER stock_apply_movement_t AFTER INSERT ON app.stock_movement
  FOR EACH ROW EXECUTE FUNCTION app.stock_apply_movement();
ALTER TABLE app.stock_movement ENABLE ALWAYS TRIGGER stock_apply_movement_t;
CREATE TRIGGER commitment_guard_t BEFORE INSERT ON app.stock_movement
  FOR EACH ROW EXECUTE FUNCTION app.commitment_guard();
ALTER TABLE app.stock_movement ENABLE ALWAYS TRIGGER commitment_guard_t;
-- The month function, as v1.2 defines it; from here the scheduled job calls it.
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
-- The retired ledger takes no more writes from anyone.
REVOKE INSERT ON app.stock_movement_retired FROM kalakar_hub_app;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT c.relname FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
            WHERE i.inhparent = 'app.stock_movement_retired'::regclass LOOP
    EXECUTE format('REVOKE INSERT ON app.%I FROM kalakar_hub_app', r.relname);
  END LOOP; END $$;
COMMIT;

DO $$ BEGIN
  IF pg_get_partkeydef('app.stock_movement'::regclass) <> 'RANGE (stock_movement_id)'
  THEN RAISE EXCEPTION 'V05 the ledger is still partitioned by the clock'; END IF;
  IF (SELECT count(*) FROM app.stock_movement)
     <> (SELECT n + 1 FROM v_count) THEN RAISE EXCEPTION 'V05 rows lost'; END IF;
  RAISE NOTICE 'pass V05 after the swap the ledger is the ID-keyed table, every row in it';
END $$;
SET SESSION AUTHORIZATION kalakar_hub_app;
DO $$ DECLARE id uuid; BEGIN
  SELECT stock_movement_id INTO id FROM app.stock_movement
   WHERE movement_kind = 'receipt' ORDER BY stock_movement_id DESC LIMIT 1;
  BEGIN
    INSERT INTO app.stock_movement SELECT * FROM app.stock_movement
     WHERE stock_movement_id = id;
    RAISE EXCEPTION 'V06 a retried receipt was accepted';
  EXCEPTION WHEN unique_violation THEN
    IF SQLERRM !~ 'stock_movement_[0-9]{4}_[0-9]{2}_pk' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'pass V06 a retried v1.1 receipt is answered by the new key';
END $$;
RESET SESSION AUTHORIZATION;

-- ---------------------------------------------------------------------------
-- Release N+2 · CONTRACT — reconcile, then retire. Dropping append-only rows
-- is a DDL act under dual control (DM-00 §11): the ledger already holds every
-- one of them, field for field, and that is checked in the same transaction.
-- ---------------------------------------------------------------------------
BEGIN;
SET LOCAL ROLE kalakar_hub_owner;
DO $$ BEGIN
  IF EXISTS (SELECT * FROM app.stock_movement_retired
             EXCEPT SELECT * FROM app.stock_movement) THEN
    RAISE EXCEPTION 'V07 the retired ledger holds a row the ledger does not'; END IF;
  RAISE NOTICE 'pass V07 every retired row is in the ledger before anything is dropped';
END $$;
ALTER TABLE app.stock_movement_retired DISABLE TRIGGER USER;
DROP TABLE app.stock_movement_retired;
COMMIT;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM v_before b JOIN app.supply_lot l USING (supply_lot_id)
              JOIN app.supply_item i ON i.supply_item_id = l.supply_item_id
             WHERE (l.remaining_qty, l.committed_qty)
                   IS DISTINCT FROM (b.remaining_qty, b.committed_qty)
               AND l.supply_lot_id <> (SELECT supply_lot_id FROM app.stock_movement
                     WHERE stock_movement_id::text LIKE '%0000000e0001')) THEN
    RAISE EXCEPTION 'V08 a counter moved during the migration'; END IF;
  RAISE NOTICE 'pass V08 no lot counter moved except by the one write made in the window';
END $$;
-- V09 is run beside this file: the migrated ledger's catalogue (constraints,
-- indexes, triggers, partition bounds, owners, grants, function bodies and
-- columns) must equal a fresh v1.2 build's, with NOT VALID the one difference.
