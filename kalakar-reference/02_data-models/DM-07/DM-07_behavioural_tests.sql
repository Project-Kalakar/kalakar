-- =====================================================================
-- KALAKAR · DM-07 Provenance · behavioural assertions
-- Run against a database built by DM-07_schema.sql.
-- Every assertion proves that a constraint REFUSES something it should
-- refuse, or that the application role can still do its job. The final
-- report prints, for every refusal, the constraint that actually fired —
-- because a test can pass for the wrong reason.
-- Revision 1.1: groups A-N are revision 1.0's, with four departures, each
-- named in the amendment record. Group R proves the errata; group Z proves
-- the new refusal check can fail.
-- =====================================================================
\set ON_ERROR_STOP on
-- pgcrypto is a harness dependency only: the application mints references
-- with a CSPRNG in packages/events, and the schema itself needs no extension.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
-- The harness lives in its own schema, created by the migrating superuser
-- before the role switch: the owner is NOLOGIN and holds no CREATE on the
-- database itself, which is the point of it.
CREATE SCHEMA test AUTHORIZATION kalakar_provenance_owner;
SET ROLE kalakar_provenance_owner;

CREATE TABLE test.result (
  n                 serial PRIMARY KEY,
  grp               text NOT NULL,
  name              text NOT NULL,
  kind              text NOT NULL,
  expect            text NULL,
  actual_state      text NULL,
  actual_constraint text NULL,
  actual_msg        text NULL,
  passed            boolean NOT NULL
);

-- Asserts that p_sql is refused, and that what refused it is what the
-- assertion claims. p_expect is a constraint name or a KLK.* prefix.
CREATE FUNCTION test.refuses(p_grp text, p_name text, p_expect text,
                             p_sql text, p_role text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE st text; msg text; con text; ok boolean;
BEGIN
  BEGIN
    IF p_role IS NOT NULL THEN EXECUTE format('SET LOCAL ROLE %I', p_role); END IF;
    EXECUTE p_sql;
    IF p_role IS NOT NULL THEN RESET ROLE; END IF;
    INSERT INTO test.result(grp,name,kind,expect,actual_state,actual_constraint,actual_msg,passed)
      VALUES (p_grp,p_name,'refuses',p_expect,NULL,NULL,'*** NO ERROR RAISED ***',false);
    RETURN;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, con = CONSTRAINT_NAME;
  END;
  RESET ROLE;
  ok := (COALESCE(con,'') = p_expect) OR (msg LIKE p_expect || '%')
        OR (st = p_expect);
  INSERT INTO test.result(grp,name,kind,expect,actual_state,actual_constraint,actual_msg,passed)
    VALUES (p_grp,p_name,'refuses',p_expect,st,con,left(msg,140),ok);
END $fn$;

-- Revision 1.1. Asserts that p_sql is refused and that p_rule — a
-- constraint name, a KLK. code or a fragment of the message — is in the
-- error, so a refusal for a missing column, table or partition does not
-- pass. A statement that is wrongly accepted is rolled back. When the rule
-- is a CHECK or a standalone unique index and the caller is the owner, the
-- statement is rerun with the rule dropped, inside a subtransaction that is
-- rolled back, and must then be accepted: a second cause is a failure.
CREATE FUNCTION test.refuses_by(p_grp text, p_name text, p_rule text,
                                p_sql text, p_role text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE st text; msg text; con text; tbl regclass; kind char;
        second text := NULL; audited boolean := false;
BEGIN
  BEGIN
    IF p_role IS NOT NULL THEN EXECUTE format('SET LOCAL ROLE %I', p_role); END IF;
    EXECUTE p_sql;
    RAISE EXCEPTION 'klk_test_accepted';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT,
                            con = CONSTRAINT_NAME;
  END;
  RESET ROLE;
  IF msg = 'klk_test_accepted' THEN
    INSERT INTO test.result(grp,name,kind,expect,actual_msg,passed)
      VALUES (p_grp,p_name,'refuses_by',p_rule,'*** ACCEPTED, rolled back ***',false);
    RETURN;
  END IF;
  IF strpos(COALESCE(con,'') || ' ' || msg, p_rule) = 0 THEN
    INSERT INTO test.result(grp,name,kind,expect,actual_state,actual_constraint,
                            actual_msg,passed)
      VALUES (p_grp,p_name,'refuses_by',p_rule,st,con,left('not by rule: '||msg,140),false);
    RETURN;
  END IF;
  IF p_role IS NULL THEN
    SELECT c.conrelid::regclass, c.contype INTO tbl, kind FROM pg_constraint c
     WHERE c.conname = p_rule AND c.connamespace = 'app'::regnamespace
       AND c.contype = 'c' AND c.conislocal LIMIT 1;
    IF NOT FOUND AND EXISTS (SELECT 1 FROM pg_class i
        WHERE i.relname = p_rule AND i.relnamespace = 'app'::regnamespace
          AND i.relkind = 'i'
          AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = p_rule))
    THEN kind := 'i';
    END IF;
    IF kind IN ('c', 'i') THEN
      audited := true;
      BEGIN
        IF kind = 'c' THEN
          EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', tbl, p_rule);
        ELSE
          EXECUTE format('DROP INDEX app.%I', p_rule);
        END IF;
        BEGIN EXECUTE p_sql;
        EXCEPTION WHEN OTHERS THEN second := SQLERRM;
        END;
        RAISE EXCEPTION 'klk_audit_rollback';
      EXCEPTION WHEN OTHERS THEN
        IF SQLERRM <> 'klk_audit_rollback' THEN second := 'audit: ' || SQLERRM; END IF;
      END;
    END IF;
  END IF;
  INSERT INTO test.result(grp,name,kind,expect,actual_state,actual_constraint,
                          actual_msg,passed)
    VALUES (p_grp,p_name,'refuses_by',p_rule,st,con,
      left(CASE WHEN second IS NOT NULL THEN 'SECOND CAUSE: ' || second
                WHEN audited THEN 'sole cause · ' || msg ELSE msg END, 140),
      second IS NULL);
END $fn$;

-- Asserts that p_sql is accepted. Side effects persist.
CREATE FUNCTION test.accepts(p_grp text, p_name text, p_sql text,
                             p_role text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE st text; msg text; con text;
BEGIN
  BEGIN
    IF p_role IS NOT NULL THEN EXECUTE format('SET LOCAL ROLE %I', p_role); END IF;
    EXECUTE p_sql;
    IF p_role IS NOT NULL THEN RESET ROLE; END IF;
    INSERT INTO test.result(grp,name,kind,passed) VALUES (p_grp,p_name,'accepts',true);
    RETURN;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT, con = CONSTRAINT_NAME;
  END;
  INSERT INTO test.result(grp,name,kind,expect,actual_state,actual_constraint,actual_msg,passed)
    VALUES (p_grp,p_name,'accepts','no error',st,con,left(msg,140),false);
END $fn$;

-- Asserts a boolean predicate expressed as SQL returning one boolean.
CREATE FUNCTION test.holds(p_grp text, p_name text, p_sql text)
RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE v boolean;
BEGIN
  EXECUTE p_sql INTO v;
  INSERT INTO test.result(grp,name,kind,expect,actual_msg,passed)
    VALUES (p_grp,p_name,'holds','true',COALESCE(v::text,'null'),COALESCE(v,false));
EXCEPTION WHEN OTHERS THEN
  INSERT INTO test.result(grp,name,kind,expect,actual_msg,passed)
    VALUES (p_grp,p_name,'holds','true','error: '||left(SQLERRM,120),false);
END $fn$;

-- ---------------------------------------------------------------------
-- Fixtures. Minting mirrors the application: eleven CSPRNG symbols plus
-- Crockford's mod-37 check symbol, redrawn when the check symbol falls
-- outside the 32-symbol alphabet.
-- ---------------------------------------------------------------------
CREATE FUNCTION test.mint_ref() RETURNS text LANGUAGE plpgsql AS $fn$
DECLARE
  a constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  c constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ*~$=U';
  body text; chk text; i int;
BEGIN
  LOOP
    body := '';
    FOR i IN 1..11 LOOP
      body := body || substr(a, (get_byte(gen_random_bytes(1),0) % 32) + 1, 1);
    END LOOP;
    chk := substr(c, (app.crockford_value(body) % 37)::int + 1, 1);
    EXIT WHEN position(chk IN a) > 0;
  END LOOP;
  RETURN body || chk;
END $fn$;

CREATE FUNCTION test.mint_display() RETURNS text LANGUAGE plpgsql AS $fn$
DECLARE a constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; s text := ''; i int;
BEGIN
  -- Revision 1.1: the first symbol is 0-7, as a 128-bit key's must be.
  s := substr(a, (get_byte(gen_random_bytes(1),0) % 8) + 1, 1);
  FOR i IN 2..26 LOOP
    s := s || substr(a, (get_byte(gen_random_bytes(1),0) % 32) + 1, 1);
  END LOOP;
  RETURN 'prov_' || s;
END $fn$;

-- Creates a chain header and returns the piece_id.
CREATE FUNCTION test.new_chain(p_artisan uuid DEFAULT NULL, p_craft uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql AS $fn$
DECLARE pid uuid := gen_random_uuid();
BEGIN
  INSERT INTO app.provenance_chain
    (chain_id, display_id, piece_id, verification_ref, artisan_id, craft_id,
     cluster_id, is_synthetic, minted_at)
  VALUES (gen_random_uuid(), test.mint_display(), pid, test.mint_ref(),
          COALESCE(p_artisan, gen_random_uuid()), COALESCE(p_craft, gen_random_uuid()),
          gen_random_uuid(), true, now());
  RETURN pid;
END $fn$;

-- Appends a correctly hashed event. Every argument that a test needs to
-- corrupt is exposed, and nothing is positional (DM-00 §18 trap 5).
CREATE FUNCTION test.append(
  p_piece uuid,
  p_type text,
  p_reason text DEFAULT NULL,
  p_actor text DEFAULT 'system:provenance.relay',
  p_on_behalf text DEFAULT NULL,
  p_token text DEFAULT NULL,
  p_asset uuid DEFAULT NULL,
  p_source_event uuid DEFAULT NULL,
  p_supersedes uuid DEFAULT NULL,
  p_occurred timestamptz DEFAULT NULL,
  p_client timestamptz DEFAULT NULL,
  p_offset bigint DEFAULT NULL,
  p_override_seq integer DEFAULT NULL,
  p_override_prev bytea DEFAULT NULL,
  p_override_hash bytea DEFAULT NULL,
  p_override_confidence text DEFAULT NULL,
  p_override_pins boolean[] DEFAULT NULL,
  p_null_client boolean DEFAULT false,
  p_null_prev boolean DEFAULT false
) RETURNS uuid LANGUAGE plpgsql AS $fn$
DECLARE
  t         record;
  ch        record;
  seq       integer;
  prev      bytea;
  conf      text;
  h         bytea;
  eid       uuid := gen_random_uuid();
  pins      boolean[];
  occ       timestamptz;
  cli       timestamptz;
  off       bigint;
BEGIN
  SELECT * INTO t FROM app.provenance_event_type WHERE event_type = p_type;
  SELECT * INTO ch FROM app.provenance_chain WHERE piece_id = p_piece;

  SELECT COALESCE(max(chain_seq),0)+1, (SELECT row_hash FROM app.provenance_event
      WHERE piece_id = p_piece ORDER BY chain_seq DESC LIMIT 1)
    INTO seq, prev FROM app.provenance_event WHERE piece_id = p_piece;

  seq  := COALESCE(p_override_seq, seq);
  prev := COALESCE(p_override_prev, prev);
  IF (seq = 1 AND p_override_prev IS NULL) OR p_null_prev THEN prev := NULL; END IF;

  conf := COALESCE(p_override_confidence,
                   CASE WHEN COALESCE(t.is_field_observed,false)
                        THEN 'reported' ELSE 'confirmed' END);
  occ  := COALESCE(p_occurred, now());
  -- Driven by the confidence actually being written, not by the type, so
  -- that overriding one does not silently satisfy the pairing CHECK that
  -- the assertion is aiming at.
  IF conf = 'reported' AND NOT p_null_client THEN
    cli := COALESCE(p_client, occ - interval '3 minutes');
    off := COALESCE(p_offset, 180000);
  ELSE
    cli := p_client; off := p_offset;
  END IF;

  pins := COALESCE(p_override_pins,
                   ARRAY[t.is_genesis, t.is_field_observed,
                         t.requires_reason, t.requires_asset]);

  h := COALESCE(p_override_hash, app.provenance_row_hash(prev,
        app.provenance_canonical(p_piece, seq, p_type, p_reason, p_actor,
          p_on_behalf, ch.artisan_id, ch.craft_id, p_token, p_asset, conf, occ)));

  INSERT INTO app.provenance_event
    (provenance_event_id, piece_id, chain_seq, event_type, reason_code, actor,
     on_behalf_of, artisan_name_token, payload, prev_row_hash, row_hash,
     observation_confidence, occurred_at, client_occurred_at, clock_offset_ms,
     artisan_id, craft_id, asset_ref, source_event_id, supersedes_event_id,
     type_is_genesis, type_is_field_observed, type_requires_reason, type_requires_asset)
  VALUES
    (eid, p_piece, seq, p_type, p_reason, p_actor,
     p_on_behalf, p_token, '{}'::jsonb, prev, h,
     conf, occ, cli, off,
     ch.artisan_id, ch.craft_id, p_asset, p_source_event, p_supersedes,
     pins[1], pins[2], pins[3], pins[4]);
  RETURN eid;
END $fn$;

-- Walks a piece through the seven happy-path events.
CREATE FUNCTION test.happy_path(p_piece uuid) RETURNS void LANGUAGE plpgsql AS $fn$
BEGIN
  PERFORM test.append(p_piece, 'PieceRegistered');
  PERFORM test.append(p_piece, 'ReadinessReported', p_actor := 'user_01J8BT9A62Y33FW0MFWTX1M0SM',
                      p_on_behalf := 'artisan_01J8BT9A62Y33FW0MFWTX1M0SM');
  PERFORM test.append(p_piece, 'BatchDeparted');
  PERFORM test.append(p_piece, 'IntakeCaptured');
  PERFORM test.append(p_piece, 'QualityCheckRecorded', p_reason := 'QC.PASSED_FIRST_ATTEMPT');
  PERFORM test.append(p_piece, 'DispatchedToBuyer');
  PERFORM test.append(p_piece, 'DeliveryConfirmed');
END $fn$;

-- =====================================================================
-- The assertions
-- =====================================================================
DO $suite$
DECLARE
  pid       uuid;
  pid2      uuid;
  pid3      uuid;
  ev        uuid;
  ev2       uuid;
  gi        uuid := gen_random_uuid();
  gi2       uuid := gen_random_uuid();
  art       uuid := gen_random_uuid();
  src       uuid := gen_random_uuid();
  tip       bytea;
  ref       text;
BEGIN

-- ---------------------------------------------------------------------
-- A · Append-only enforcement. Three layers, and the trigger gap runs in
--     both directions: seventeen relations, seventeen spellings.
-- ---------------------------------------------------------------------
pid := test.new_chain(art);
PERFORM test.happy_path(pid);

PERFORM test.refuses('A','app role cannot UPDATE provenance_event','42501',
  $$UPDATE app.provenance_event SET reason_code = 'X.Y'$$, 'kalakar_provenance_app');
PERFORM test.refuses('A','app role cannot DELETE from provenance_event','42501',
  $$DELETE FROM app.provenance_event$$, 'kalakar_provenance_app');
PERFORM test.refuses('A','app role cannot UPDATE a partition directly','42501',
  $$UPDATE app.provenance_event_p07 SET reason_code = 'X.Y'$$, 'kalakar_provenance_app');
PERFORM test.refuses('A','app role cannot DELETE from a partition directly','42501',
  $$DELETE FROM app.provenance_event_p07$$, 'kalakar_provenance_app');
PERFORM test.refuses('A','app role cannot TRUNCATE provenance_event','42501',
  $$TRUNCATE app.provenance_event$$, 'kalakar_provenance_app');
PERFORM test.refuses('A','owner UPDATE on the parent is refused by the guard',
  'KLK.APPEND_ONLY_VIOLATION',
  $$UPDATE app.provenance_event SET reason_code = 'X.Y'$$);
PERFORM test.refuses('A','owner DELETE on the parent is refused by the guard',
  'KLK.APPEND_ONLY_VIOLATION', $$DELETE FROM app.provenance_event$$);
PERFORM test.refuses('A','owner UPDATE naming a partition is refused by the guard',
  'KLK.APPEND_ONLY_VIOLATION',
  $$UPDATE app.provenance_event_p03 SET reason_code = 'X.Y'$$);
PERFORM test.refuses('A','owner DELETE naming a partition is refused by the guard',
  'KLK.APPEND_ONLY_VIOLATION', $$DELETE FROM app.provenance_event_p03$$);
PERFORM test.refuses('A','owner cannot UPDATE provenance_chain',
  'KLK.APPEND_ONLY_VIOLATION',
  $$UPDATE app.provenance_chain SET verification_ref = '000000000000'$$);
PERFORM test.refuses('A','owner cannot DELETE a provenance_chain row',
  'KLK.APPEND_ONLY_VIOLATION', $$DELETE FROM app.provenance_chain$$);
PERFORM test.refuses('A','owner cannot UPDATE piece_gi_claim',
  'KLK.APPEND_ONLY_VIOLATION', $$UPDATE app.piece_gi_claim SET decision = 'verified'$$);
PERFORM test.refuses('A','owner cannot UPDATE chain_verification_run',
  'KLK.APPEND_ONLY_VIOLATION', $$UPDATE app.chain_verification_run SET breaks_found = 0$$);
PERFORM test.refuses('A','app role cannot UPDATE provenance_chain','42501',
  $$UPDATE app.provenance_chain SET cluster_id = gen_random_uuid()$$,
  'kalakar_provenance_app');
PERFORM test.refuses('A','app role cannot DELETE a verification run','42501',
  $$DELETE FROM app.chain_verification_run$$, 'kalakar_provenance_app');

-- Gate 3, in the form DM-00 §11 specifies: the whole family, parent
-- included, with tgenabled = 'A' rather than mere existence.
PERFORM test.holds('A','gate 3 · all 17 relations of the provenance_event family are guarded ALWAYS',
  $$SELECT count(*) = 17 FROM pg_trigger t
      WHERE t.tgname LIKE 'provenance\_event%\_ao' AND t.tgenabled = 'A'$$);
PERFORM test.holds('A','gate 3 · every append-only table carries a guard enabled ALWAYS',
  $$SELECT count(DISTINCT c.relname) = 38 FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'app' AND t.tgname LIKE '%\_ao' AND t.tgenabled = 'A'$$);
PERFORM test.holds('A','gate 1 · no login role holds a mutating privilege on an append-only table',
  $$SELECT count(*) = 0 FROM information_schema.role_table_grants g
      JOIN pg_roles r ON r.rolname = g.grantee
     WHERE g.table_schema = 'app' AND r.rolcanlogin
       AND g.privilege_type IN ('UPDATE','DELETE','TRUNCATE')
       AND g.table_name IN ('provenance_event','provenance_chain','piece_gi_claim',
                            'chain_verification_run','processed_event')$$);
PERFORM test.holds('A','gate 2 · no relation in app is owned by a role that can log in',
  $$SELECT count(*) = 0 FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_roles r ON r.oid = c.relowner
     WHERE n.nspname = 'app' AND c.relkind IN ('r','p') AND r.rolcanlogin$$);
PERFORM test.holds('A','all sixteen hash partitions exist from the first migration',
  $$SELECT count(*) = 16 FROM pg_inherits i
     WHERE i.inhparent = 'app.provenance_event'::regclass$$);

-- ---------------------------------------------------------------------
-- B · Chain integrity. The genesis rule, contiguity, the predecessor,
--     and the hash that has to agree with its own row.
-- ---------------------------------------------------------------------
pid2 := test.new_chain();
PERFORM test.refuses('B','a genesis row may not carry a predecessor hash',
  'provenance_event_genesis',
  format($$SELECT test.append(%L::uuid,'PieceRegistered',
            p_override_prev := sha256('x'::bytea))$$, pid2));
PERFORM test.refuses('B','a non-genesis row must carry a predecessor hash',
  'KLK.CHAIN_GENESIS_REQUIRED',
  format($$SELECT test.append(%L::uuid,'IntakeCaptured',p_override_seq := 2,
            p_override_prev := NULL)$$, pid2));
PERFORM test.refuses('B','only the genesis type may occupy chain_seq 1',
  'provenance_event_genesis_type',
  format($$SELECT test.append(%L::uuid,'IntakeCaptured')$$, pid2));
PERFORM test.refuses('B','the first event of a chain must be chain_seq 1',
  'KLK.CHAIN_GENESIS_REQUIRED',
  format($$SELECT test.append(%L::uuid,'PieceRegistered',p_override_seq := 3,
            p_override_prev := sha256('x'::bytea))$$, pid2));
PERFORM test.refuses('B','chain_seq may not be zero','KLK.CHAIN_GENESIS_REQUIRED',
  format($$SELECT test.append(%L::uuid,'PieceRegistered',p_override_seq := 0)$$, pid2));
PERFORM test.accepts('B','a well-formed genesis row is accepted',
  format($$SELECT test.append(%L::uuid,'PieceRegistered')$$, pid2));
PERFORM test.refuses('B','the genesis type may not reappear later in the chain',
  'provenance_event_genesis_type',
  format($$SELECT test.append(%L::uuid,'PieceRegistered')$$, pid2));
PERFORM test.refuses('B','a second row may not reuse chain_seq 1',
  'KLK.CHAIN_SEQ_NOT_CONTIGUOUS',
  format($$SELECT test.append(%L::uuid,'IntakeCaptured',p_override_seq := 1)$$, pid2));
PERFORM test.refuses('B','a chain may not skip a sequence number',
  'KLK.CHAIN_SEQ_NOT_CONTIGUOUS',
  format($$SELECT test.append(%L::uuid,'IntakeCaptured',p_override_seq := 5,
            p_override_prev := (SELECT row_hash FROM app.provenance_event
              WHERE piece_id = %L::uuid ORDER BY chain_seq DESC LIMIT 1))$$, pid2, pid2));
PERFORM test.refuses('B','an append built on a stale predecessor is refused',
  'KLK.CHAIN_PREDECESSOR_STALE',
  format($$SELECT test.append(%L::uuid,'IntakeCaptured',
            p_override_prev := sha256('not the tip'::bytea))$$, pid2));
PERFORM test.refuses('B','row_hash must be the canonical hash of its own row',
  'KLK.CHAIN_HASH_MISMATCH',
  format($$SELECT test.append(%L::uuid,'IntakeCaptured',
            p_override_hash := sha256('fabricated'::bytea))$$, pid2));
PERFORM test.refuses('B','a short row_hash is caught by the append guard first',
  'KLK.CHAIN_HASH_MISMATCH',
  format($$SELECT test.append(%L::uuid,'IntakeCaptured',
            p_override_hash := '\x0102'::bytea)$$, pid2));
PERFORM test.refuses('B','a short prev_row_hash is caught by the append guard first',
  'KLK.CHAIN_PREDECESSOR_STALE',
  format($$SELECT test.append(%L::uuid,'IntakeCaptured',
            p_override_prev := '\x0102'::bytea)$$, pid2));
PERFORM test.refuses('B','the append guard answers before the chain foreign key',
  'KLK.CHAIN_HASH_MISMATCH',
  format($$INSERT INTO app.provenance_event (provenance_event_id, piece_id, chain_seq,
      event_type, actor, prev_row_hash, row_hash, observation_confidence, occurred_at,
      artisan_id, craft_id, type_is_genesis, type_is_field_observed,
      type_requires_reason, type_requires_asset)
    VALUES (gen_random_uuid(), %L::uuid, 1, 'PieceRegistered', 'system:provenance.relay',
            NULL, sha256('x'::bytea), 'confirmed', now(),
            gen_random_uuid(), gen_random_uuid(), true, false, false, false)$$,
    gen_random_uuid()));
PERFORM test.refuses('B','one piece cannot carry two chain headers',
  'provenance_chain_pk',
  format($$INSERT INTO app.provenance_chain
      (chain_id, display_id, piece_id, verification_ref, artisan_id, craft_id,
       cluster_id, is_synthetic, minted_at)
    VALUES (gen_random_uuid(), test.mint_display(), %L::uuid, test.mint_ref(),
            gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), true, now())$$, pid));
PERFORM test.holds('B','a seven-event happy-path chain verifies end to end',
  format($$SELECT app.verify_chain(%L::uuid) IS NULL$$, pid));
PERFORM test.holds('B','the chain walk recomputes exactly what the append trigger wrote',
  format($$SELECT bool_and(e.row_hash = app.provenance_row_hash(e.prev_row_hash,
      app.provenance_canonical(e.piece_id, e.chain_seq, e.event_type, e.reason_code,
        e.actor, e.on_behalf_of, e.artisan_id, e.craft_id, e.artisan_name_token,
        e.asset_ref, e.observation_confidence, e.occurred_at)))
    FROM app.provenance_event e WHERE e.piece_id = %L::uuid$$, pid));
PERFORM test.holds('B','altering one field changes that row''s hash',
  format($$SELECT app.provenance_row_hash(e.prev_row_hash,
      app.provenance_canonical(e.piece_id, e.chain_seq, 'DispatchedToBuyer', e.reason_code,
        e.actor, e.on_behalf_of, e.artisan_id, e.craft_id, e.artisan_name_token,
        e.asset_ref, e.observation_confidence, e.occurred_at)) <> e.row_hash
    FROM app.provenance_event e WHERE e.piece_id = %L::uuid AND e.chain_seq = 5$$, pid));
PERFORM test.holds('B','a null and an empty string do not hash identically',
  $$SELECT app.canonical_field(NULL) <> app.canonical_field('')$$);
PERFORM test.holds('B','the canonical instant is RFC 3339 UTC with six fractional digits',
  $$SELECT convert_from(substr(app.canonical_instant(
      '2026-08-09 14:30:00.123456+05:30'::timestamptz), 2), 'UTF8')
      = '2026-08-09T09:00:00.123456Z'$$);

-- ---------------------------------------------------------------------
-- C · Tamper detection. Layer 3 concedes prevention and takes
--     non-repudiable detection instead — so the test reproduces exactly
--     the threat model layer 3 exists for: a principal who can disable
--     the trigger.
-- ---------------------------------------------------------------------
ALTER TABLE app.provenance_event DISABLE TRIGGER provenance_event_ao;
EXECUTE format('ALTER TABLE app.%I DISABLE TRIGGER %I',
  (SELECT c.relname FROM pg_class c
     WHERE c.oid = (SELECT tableoid FROM app.provenance_event
                    WHERE piece_id = pid AND chain_seq = 5)),
  (SELECT c.relname FROM pg_class c
     WHERE c.oid = (SELECT tableoid FROM app.provenance_event
                    WHERE piece_id = pid AND chain_seq = 5)) || '_ao');
-- The tamper a determined actor would actually attempt: rewriting a
-- quality verdict on an object that has already shipped.
UPDATE app.provenance_event SET reason_code = 'QC.PASSED_AFTER_REWORK'
  WHERE piece_id = pid AND chain_seq = 5;
EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I',
  (SELECT c.relname FROM pg_class c
     WHERE c.oid = (SELECT tableoid FROM app.provenance_event
                    WHERE piece_id = pid AND chain_seq = 5)),
  (SELECT c.relname FROM pg_class c
     WHERE c.oid = (SELECT tableoid FROM app.provenance_event
                    WHERE piece_id = pid AND chain_seq = 5)) || '_ao');
ALTER TABLE app.provenance_event ENABLE ALWAYS TRIGGER provenance_event_ao;

PERFORM test.holds('C','the chain walk names the exact chain_seq that was altered',
  format($$SELECT app.verify_chain(%L::uuid) = 5$$, pid));
PERFORM test.holds('C','a chain that was never touched still verifies',
  format($$SELECT app.verify_chain(%L::uuid) IS NULL$$, pid2));
PERFORM test.holds('C','the guard is enabled ALWAYS again after the tamper test',
  $$SELECT count(*) = 17 FROM pg_trigger t
      WHERE t.tgname LIKE 'provenance\_event%\_ao' AND t.tgenabled = 'A'$$);

-- ---------------------------------------------------------------------
-- D · Idempotency. A duplicate delivery must not append a second link:
--     it would verify perfectly and be a lie.
-- ---------------------------------------------------------------------
pid3 := test.new_chain();
PERFORM test.accepts('D','an append carrying its source event is accepted',
  format($$SELECT test.append(%L::uuid,'PieceRegistered',p_source_event := %L::uuid)$$, pid3, src));
PERFORM test.refuses('D','the same upstream event cannot append twice to one chain',
  'duplicate key value violates unique constraint "provenance_event_p',
  format($$SELECT test.append(%L::uuid,'IntakeCaptured',p_source_event := %L::uuid)$$, pid3, src));
PERFORM test.accepts('D','the same upstream event may append to a different chain',
  format($$SELECT test.append(%L::uuid,'PieceRegistered',p_source_event := %L::uuid)$$,
         test.new_chain(), src));
PERFORM test.accepts('D','two appends with no source event are both accepted',
  format($$SELECT test.append(%L::uuid,'IntakeCaptured');
           SELECT test.append(%L::uuid,'QualityCheckRecorded',
             p_reason := 'QC.PASSED_FIRST_ATTEMPT')$$, pid3, pid3));
PERFORM test.holds('D','a repeated processed_event insert reports zero rows',
  $$WITH first AS (
      INSERT INTO app.processed_event (consumer_group, event_id, topic)
      VALUES ('provenance.chain_append','01a1c3b8-5540-7000-8000-00000000d048',
              'kalakar.supply.piece.v1')
      ON CONFLICT DO NOTHING RETURNING 1)
    SELECT count(*) = 1 FROM first$$);

-- ---------------------------------------------------------------------
-- E · The verification reference. Twelve characters, one alphabet, one
--     check symbol, and a mistype that fails cleanly.
-- ---------------------------------------------------------------------
PERFORM test.refuses('E','a reference of eleven characters is refused',
  'provenance_chain_verification_format',
  $$INSERT INTO app.provenance_chain (chain_id, display_id, piece_id, verification_ref,
      artisan_id, craft_id, cluster_id, is_synthetic, minted_at)
    VALUES (gen_random_uuid(), test.mint_display(), gen_random_uuid(), '7K4M2XQR8B3',
            gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), true, now())$$);
PERFORM test.refuses('E','a reference of thirteen characters is refused',
  'provenance_chain_verification_format',
  $$INSERT INTO app.provenance_chain (chain_id, display_id, piece_id, verification_ref,
      artisan_id, craft_id, cluster_id, is_synthetic, minted_at)
    VALUES (gen_random_uuid(), test.mint_display(), gen_random_uuid(), '7K4M2XQR8B3TT',
            gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), true, now())$$);
PERFORM test.refuses('E','the letter I is not in the alphabet',
  'provenance_chain_verification_format',
  $$INSERT INTO app.provenance_chain (chain_id, display_id, piece_id, verification_ref,
      artisan_id, craft_id, cluster_id, is_synthetic, minted_at)
    VALUES (gen_random_uuid(), test.mint_display(), gen_random_uuid(), '7K4M2XQR8I3T',
            gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), true, now())$$);
PERFORM test.refuses('E','the letter L is not in the alphabet',
  'provenance_chain_verification_format',
  $$INSERT INTO app.provenance_chain (chain_id, display_id, piece_id, verification_ref,
      artisan_id, craft_id, cluster_id, is_synthetic, minted_at)
    VALUES (gen_random_uuid(), test.mint_display(), gen_random_uuid(), '7K4M2XQR8L3T',
            gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), true, now())$$);
PERFORM test.refuses('E','the letter O is not in the alphabet',
  'provenance_chain_verification_format',
  $$INSERT INTO app.provenance_chain (chain_id, display_id, piece_id, verification_ref,
      artisan_id, craft_id, cluster_id, is_synthetic, minted_at)
    VALUES (gen_random_uuid(), test.mint_display(), gen_random_uuid(), '7K4M2XQR8O3T',
            gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), true, now())$$);
PERFORM test.refuses('E','the letter U never appears in a minted reference',
  'provenance_chain_verification_format',
  $$INSERT INTO app.provenance_chain (chain_id, display_id, piece_id, verification_ref,
      artisan_id, craft_id, cluster_id, is_synthetic, minted_at)
    VALUES (gen_random_uuid(), test.mint_display(), gen_random_uuid(), '7K4M2XQR8U3T',
            gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), true, now())$$);
PERFORM test.refuses('E','a lowercase reference is refused at the column',
  'provenance_chain_verification_format',
  $$INSERT INTO app.provenance_chain (chain_id, display_id, piece_id, verification_ref,
      artisan_id, craft_id, cluster_id, is_synthetic, minted_at)
    VALUES (gen_random_uuid(), test.mint_display(), gen_random_uuid(), '7k4m2xqr8b3t',
            gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), true, now())$$);
PERFORM test.refuses('E','a well-formed reference with the wrong check symbol is refused',
  'provenance_chain_verification_checksum',
  $$INSERT INTO app.provenance_chain (chain_id, display_id, piece_id, verification_ref,
      artisan_id, craft_id, cluster_id, is_synthetic, minted_at)
    VALUES (gen_random_uuid(), test.mint_display(), gen_random_uuid(),
            substr(test.mint_ref(),1,11) ||
            CASE WHEN substr(test.mint_ref(),12,1) = '0' THEN '1' ELSE '0' END,
            gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), true, now())$$);
SELECT verification_ref INTO ref FROM app.provenance_chain WHERE piece_id = pid;
PERFORM test.refuses('E','two pieces cannot carry one verification reference',
  'provenance_chain_verification_uq',
  format($$INSERT INTO app.provenance_chain (chain_id, display_id, piece_id, verification_ref,
      artisan_id, craft_id, cluster_id, is_synthetic, minted_at)
    VALUES (gen_random_uuid(), test.mint_display(), gen_random_uuid(), %L,
            gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), true, now())$$, ref));
PERFORM test.holds('E','transposing two characters of a valid reference breaks the checksum',
  format($$SELECT NOT app.crockford_checksum_holds(
      substr(%L,2,1) || substr(%L,1,1) || substr(%L,3,10))$$, ref, ref, ref));
PERFORM test.holds('E','a single-character substitution breaks the checksum',
  format($$SELECT NOT app.crockford_checksum_holds(
      CASE WHEN substr(%L,1,1) = '0' THEN '1' ELSE '0' END || substr(%L,2,11))$$, ref, ref));
PERFORM test.holds('E','every minted reference passes its own checksum',
  $$SELECT bool_and(app.crockford_checksum_holds(test.mint_ref()))
      FROM generate_series(1,200)$$);
PERFORM test.holds('E','no minted reference contains I, L, O or U',
  $$SELECT bool_and(test.mint_ref() !~ '[ILOU]') FROM generate_series(1,200)$$);
PERFORM test.refuses('E','a display ID without the prov_ prefix is refused',
  'provenance_chain_display_format',
  $$INSERT INTO app.provenance_chain (chain_id, display_id, piece_id, verification_ref,
      artisan_id, craft_id, cluster_id, is_synthetic, minted_at)
    VALUES (gen_random_uuid(), 'piece_01J8BT9A62Y33FW0MFWTX1M0SM', gen_random_uuid(),
            test.mint_ref(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
            true, now())$$);

-- ---------------------------------------------------------------------
-- F · The pinned type. Three rules become CHECKs that cannot be lied to,
--     because the composite FK holds the booleans to the catalogue.
-- ---------------------------------------------------------------------
PERFORM test.refuses('F','an unknown event type has nothing to pin to',
  'provenance_event_type_fk',
  format($$SELECT test.append(%L::uuid,'SomethingInvented',
            p_override_pins := ARRAY[false,false,false,false])$$, pid3));
PERFORM test.refuses('F','a pinned flag that disagrees with the catalogue is refused',
  'provenance_event_type_fk',
  format($$SELECT test.append(%L::uuid,'MakingRecorded',p_asset := gen_random_uuid(),
            p_override_pins := ARRAY[false,false,false,false])$$, pid3));
PERFORM test.refuses('F','a type that requires a reason code cannot be written without one',
  'provenance_event_reason_required',
  format($$SELECT test.append(%L::uuid,'QualityCheckRecorded')$$, pid3));
PERFORM test.refuses('F','a type that requires no reason code cannot carry one',
  'provenance_event_reason_required',
  format($$SELECT test.append(%L::uuid,'DispatchedToBuyer',p_reason := 'X.SOMETHING')$$, pid3));
PERFORM test.refuses('F','a reason code must match NAMESPACE.CODE',
  'provenance_event_reason_format',
  format($$SELECT test.append(%L::uuid,'QualityCheckRecorded',
            p_reason := 'passed on the first go')$$, pid3));
PERFORM test.refuses('F','a type that requires a media asset cannot be written without one',
  'provenance_event_asset_required',
  format($$SELECT test.append(%L::uuid,'MakingRecorded')$$, pid3));
PERFORM test.accepts('F','a work-in-progress record carrying its asset is accepted',
  format($$SELECT test.append(%L::uuid,'MakingRecorded',p_asset := gen_random_uuid())$$, pid3));
PERFORM test.refuses('F','the application role cannot insert a new event type','42501',
  $$INSERT INTO app.provenance_event_type (event_type, source_service, source_event_type,
      is_genesis, is_field_observed, requires_reason, requires_asset,
      renders_on_public_page, canonical_field_set, description)
    VALUES ('Invented','SVC-04',NULL,false,false,false,false,false,1,'x')$$,
  'kalakar_provenance_app');
PERFORM test.refuses('F','the application role cannot widen an existing event type','42501',
  $$UPDATE app.provenance_event_type SET requires_reason = false
     WHERE event_type = 'QualityCheckRecorded'$$, 'kalakar_provenance_app');
PERFORM test.refuses('F','an event type name must be PascalCase',
  'provenance_event_type_name',
  $$INSERT INTO app.provenance_event_type (event_type, source_service, source_event_type,
      is_genesis, is_field_observed, requires_reason, requires_asset,
      renders_on_public_page, canonical_field_set, description)
    VALUES ('piece_registered','SVC-04',NULL,false,false,false,false,false,1,'x')$$);
PERFORM test.refuses('F','a field-observed type must name the upstream event it derives from',
  'provenance_event_type_field_observed_has_source',
  $$INSERT INTO app.provenance_event_type (event_type, source_service, source_event_type,
      is_genesis, is_field_observed, requires_reason, requires_asset,
      renders_on_public_page, canonical_field_set, description)
    VALUES ('FieldThing','SVC-12',NULL,false,true,false,false,false,1,'x')$$);
PERFORM test.holds('F','the field-observed set is exactly DM-00 §07''s three',
  $$SELECT array_agg(event_type ORDER BY event_type) =
      ARRAY['BatchDeparted','IntakeCaptured','ReadinessReported']
    FROM app.provenance_event_type WHERE is_field_observed$$);
PERFORM test.holds('F','exactly one type is the genesis type',
  $$SELECT count(*) = 1 FROM app.provenance_event_type WHERE is_genesis$$);

-- ---------------------------------------------------------------------
-- G · Time and confidence. Reported and confirmed are a description of
--     how a fact was witnessed, not a judgement someone makes.
-- ---------------------------------------------------------------------
PERFORM test.refuses('G','a field-observed row may not claim confirmed confidence',
  'provenance_event_confidence_type',
  format($$SELECT test.append(%L::uuid,'IntakeCaptured',
            p_override_confidence := 'confirmed')$$, pid3));
PERFORM test.refuses('G','a server-observed row may not claim reported confidence',
  'provenance_event_confidence_type',
  format($$SELECT test.append(%L::uuid,'DispatchedToBuyer',
            p_override_confidence := 'reported',
            p_client := now(), p_offset := 0)$$, pid3));
PERFORM test.refuses('G','reported confidence without a device time is refused',
  'provenance_event_confidence_pairing',
  format($$SELECT test.append(%L::uuid,'IntakeCaptured',p_null_client := true)$$, pid3));
PERFORM test.refuses('G','a device time without a clock offset is refused',
  'provenance_event_clock_offset_pairing',
  format($$SELECT test.append(%L::uuid,'DispatchedToBuyer',
            p_client := now(), p_offset := NULL)$$, pid3));
PERFORM test.refuses('G','a field observation eight days out of skew is refused',
  'provenance_event_skew_window',
  format($$SELECT test.append(%L::uuid,'IntakeCaptured',
            p_occurred := now() - interval '8 days')$$, pid3));
PERFORM test.accepts('G','a field observation seventy-one hours old is accepted',
  format($$SELECT test.append(%L::uuid,'IntakeCaptured',
            p_occurred := now() - interval '71 hours')$$, pid3));
PERFORM test.accepts('G','the skew window does not apply to a server-observed row',
  format($$SELECT test.append(%L::uuid,'DispatchedToBuyer',
            p_occurred := now() - interval '400 days')$$, pid3));
PERFORM test.refuses('G','observation_confidence has exactly two permitted values',
  'provenance_event_confidence',
  format($$SELECT test.append(%L::uuid,'DeliveryConfirmed',
            p_override_confidence := 'probably')$$, pid3));

-- ---------------------------------------------------------------------
-- H · Actor, delegation and correction.
-- ---------------------------------------------------------------------
PERFORM test.refuses('H','an actor must be a user or a system principal',
  'provenance_event_actor',
  format($$SELECT test.append(%L::uuid,'DeliveryConfirmed',p_actor := 'ravi')$$, pid3));
PERFORM test.refuses('H','on_behalf_of may only name an artisan',
  'provenance_event_delegation',
  format($$SELECT test.append(%L::uuid,'DeliveryConfirmed',
            p_on_behalf := 'user_01J8BT9A62Y33FW0MFWTX1M0SM')$$, pid3));
PERFORM test.accepts('H','a coordinator may report on an artisan''s behalf',
  format($$SELECT test.append(%L::uuid,'ReadinessReported',
            p_actor := 'user_01J8BT9A62Y33FW0MFWTX1M0SM',
            p_on_behalf := 'artisan_01J8BT9A62Y33FW0MFWTX1M0SM')$$, pid3));
SELECT provenance_event_id INTO ev FROM app.provenance_event
  WHERE piece_id = pid3 ORDER BY chain_seq LIMIT 1;
PERFORM test.refuses('H','a correction must cite the event it supersedes',
  'provenance_event_correction_pairing',
  format($$SELECT test.append(%L::uuid,'RecordCorrected',p_reason := 'PROV.RESTATED')$$, pid3));
PERFORM test.refuses('H','only a correction may cite a superseded event',
  'provenance_event_correction_pairing',
  format($$SELECT test.append(%L::uuid,'DeliveryConfirmed',p_supersedes := %L::uuid)$$,
         pid3, ev));
SELECT provenance_event_id INTO ev2 FROM app.provenance_event
  WHERE piece_id = pid ORDER BY chain_seq LIMIT 1;
PERFORM test.refuses('H','a correction cannot cite an event on another object',
  'provenance_event_supersedes_fk',
  format($$SELECT test.append(%L::uuid,'RecordCorrected',p_reason := 'PROV.RESTATED',
            p_supersedes := %L::uuid)$$, pid3, ev2));
PERFORM test.accepts('H','a well-formed correction is accepted',
  format($$SELECT test.append(%L::uuid,'RecordCorrected',p_reason := 'PROV.RESTATED',
            p_supersedes := %L::uuid)$$, pid3, ev));
PERFORM test.holds('H','the corrected chain still verifies end to end',
  format($$SELECT app.verify_chain(%L::uuid) IS NULL$$, pid3));

-- ---------------------------------------------------------------------
-- I · GI linkage. A legal assertion about a physical object, printed on
--     a card that goes into somebody's home.
-- ---------------------------------------------------------------------
INSERT INTO app.gi_registration (gi_registration_id, registration_number,
  application_number, gi_name, gi_class, goods_description, protected_scope,
  registered_proprietor, territory, journal_number, craft_id, status,
  registered_on, valid_until)
VALUES (gi, 'TEST-GI-0001', 'TEST-APP-0001', 'Test Craft Of Record', 24,
        'Hand-embroidered textiles of the test district.',
        'The name may be used only for goods hand-embroidered within the named district by registered producers.',
        'Test Producers Association', 'Test District, Test State', 'TEST-J-001',
        gen_random_uuid(), 'registered', DATE '2020-04-01', DATE '2030-03-31');

PERFORM test.refuses('I','a GI class outside the Nice Classification is refused',
  'gi_registration_class',
  format($$INSERT INTO app.gi_registration (gi_registration_id, registration_number,
      application_number, gi_name, gi_class, goods_description, protected_scope,
      registered_proprietor, territory, journal_number, craft_id, status,
      registered_on, valid_until)
    VALUES (%L::uuid,'TEST-GI-0002','TEST-APP-0002','Second',46,'d','s','p','t','j',
            gen_random_uuid(),'registered',DATE '2020-04-01',DATE '2030-03-31')$$, gi2));
PERFORM test.refuses('I','a registration cannot expire before it was granted',
  'gi_registration_validity',
  format($$INSERT INTO app.gi_registration (gi_registration_id, registration_number,
      application_number, gi_name, gi_class, goods_description, protected_scope,
      registered_proprietor, territory, journal_number, craft_id, status,
      registered_on, valid_until)
    VALUES (%L::uuid,'TEST-GI-0003','TEST-APP-0003','Third',24,'d','s','p','t','j',
            gen_random_uuid(),'registered',DATE '2030-04-01',DATE '2020-03-31')$$, gi2));
PERFORM test.refuses('I','a registration with no protected scope is refused',
  'gi_registration_scope_present',
  format($$INSERT INTO app.gi_registration (gi_registration_id, registration_number,
      application_number, gi_name, gi_class, goods_description, protected_scope,
      registered_proprietor, territory, journal_number, craft_id, status,
      registered_on, valid_until)
    VALUES (%L::uuid,'TEST-GI-0004','TEST-APP-0004','Fourth',24,'d','   ','p','t','j',
            gen_random_uuid(),'registered',DATE '2020-04-01',DATE '2030-03-31')$$, gi2));
PERFORM test.refuses('I','the Registry''s own scope wording is not the platform''s to edit',
  'KLK.GI_REGISTRY_FACT_IMMUTABLE',
  format($$UPDATE app.gi_registration SET protected_scope = 'anything we like'
     WHERE gi_registration_id = %L::uuid$$, gi));
PERFORM test.refuses('I','the registration number is not the platform''s to edit',
  'KLK.GI_REGISTRY_FACT_IMMUTABLE',
  format($$UPDATE app.gi_registration SET registration_number = 'TEST-GI-9999'
     WHERE gi_registration_id = %L::uuid$$, gi));
PERFORM test.accepts('I','a lapse is an operational fact and may be recorded',
  format($$UPDATE app.gi_registration SET status = 'lapsed'
     WHERE gi_registration_id = %L::uuid$$, gi), 'kalakar_provenance_app');
PERFORM test.accepts('I','a renewal extends validity without touching the Registry''s facts',
  format($$UPDATE app.gi_registration SET status = 'registered',
       valid_until = DATE '2040-03-31', journal_number = 'TEST-J-002'
     WHERE gi_registration_id = %L::uuid$$, gi), 'kalakar_provenance_app');
PERFORM test.refuses('I','the application role cannot delete a registration','42501',
  format($$DELETE FROM app.gi_registration WHERE gi_registration_id = %L::uuid$$, gi),
  'kalakar_provenance_app');

PERFORM test.refuses('I','a claim cannot be verified by the person who made it',
  'piece_gi_claim_verifier_differs',
  format($$INSERT INTO app.piece_gi_claim (gi_claim_id, piece_id, claim_seq,
      gi_registration_id, decision, basis, claimed_by, verified_by, decided_at, occurred_at)
    VALUES (gen_random_uuid(), %L::uuid, 1, %L::uuid, 'verified', 'GI.PRODUCER_REGISTERED',
            'user_01J8BT9A62Y33FW0MFWTX1M0SM','user_01J8BT9A62Y33FW0MFWTX1M0SM',
            now(), now())$$, pid, gi));
PERFORM test.refuses('I','a verified claim must name its verifier',
  'piece_gi_claim_decided_pairing',
  format($$INSERT INTO app.piece_gi_claim (gi_claim_id, piece_id, claim_seq,
      gi_registration_id, decision, basis, claimed_by, occurred_at)
    VALUES (gen_random_uuid(), %L::uuid, 1, %L::uuid, 'verified', 'GI.PRODUCER_REGISTERED',
            'user_01J8BT9A62Y33FW0MFWTX1M0SM', now())$$, pid, gi));
PERFORM test.refuses('I','a refusal without a reason code is refused',
  'piece_gi_claim_terminal_reason',
  format($$INSERT INTO app.piece_gi_claim (gi_claim_id, piece_id, claim_seq,
      gi_registration_id, decision, basis, claimed_by, verified_by, decided_at, occurred_at)
    VALUES (gen_random_uuid(), %L::uuid, 1, %L::uuid, 'refused', 'GI.PRODUCER_REGISTERED',
            'user_01J8BT9A62Y33FW0MFWTX1M0SM','user_02J8BT9A62Y33FW0MFWTX1M0SM',
            now(), now())$$, pid, gi));
PERFORM test.refuses('I','a free-text basis is refused',
  'piece_gi_claim_basis_format',
  format($$INSERT INTO app.piece_gi_claim (gi_claim_id, piece_id, claim_seq,
      gi_registration_id, decision, basis, claimed_by, occurred_at)
    VALUES (gen_random_uuid(), %L::uuid, 1, %L::uuid, 'claimed',
            'the coordinator said so', 'user_01J8BT9A62Y33FW0MFWTX1M0SM', now())$$, pid, gi));
PERFORM test.refuses('I','a claim cannot be recorded against a piece with no chain',
  'piece_gi_claim_chain_fk',
  format($$INSERT INTO app.piece_gi_claim (gi_claim_id, piece_id, claim_seq,
      gi_registration_id, decision, basis, claimed_by, occurred_at)
    VALUES (gen_random_uuid(), %L::uuid, 1, %L::uuid, 'claimed', 'GI.PRODUCER_REGISTERED',
            'user_01J8BT9A62Y33FW0MFWTX1M0SM', now())$$, gen_random_uuid(), gi));
PERFORM test.accepts('I','a claim is recorded, and a second pair of eyes verifies it',
  format($$INSERT INTO app.piece_gi_claim (gi_claim_id, piece_id, claim_seq,
      gi_registration_id, decision, basis, claimed_by, occurred_at)
    VALUES (gen_random_uuid(), %L::uuid, 1, %L::uuid, 'claimed', 'GI.PRODUCER_REGISTERED',
            'user_01J8BT9A62Y33FW0MFWTX1M0SM', now());
    INSERT INTO app.piece_gi_claim (gi_claim_id, piece_id, claim_seq,
      gi_registration_id, decision, basis, claimed_by, verified_by, decided_at, occurred_at)
    VALUES (gen_random_uuid(), %L::uuid, 2, %L::uuid, 'verified', 'GI.PRODUCER_REGISTERED',
            'user_01J8BT9A62Y33FW0MFWTX1M0SM','user_02J8BT9A62Y33FW0MFWTX1M0SM',
            now(), now())$$, pid, gi, pid, gi), 'kalakar_provenance_app');
PERFORM test.refuses('I','one object cannot carry two verified claims on one registration',
  'piece_gi_claim_one_verification',
  format($$INSERT INTO app.piece_gi_claim (gi_claim_id, piece_id, claim_seq,
      gi_registration_id, decision, basis, claimed_by, verified_by, decided_at, occurred_at)
    VALUES (gen_random_uuid(), %L::uuid, 3, %L::uuid, 'verified', 'GI.PRODUCER_REGISTERED',
            'user_01J8BT9A62Y33FW0MFWTX1M0SM','user_03J8BT9A62Y33FW0MFWTX1M0SM',
            now(), now())$$, pid, gi));
PERFORM test.refuses('I','a withdrawal must cite the claim it supersedes',
  'piece_gi_claim_withdrawal_cites',
  format($$INSERT INTO app.piece_gi_claim (gi_claim_id, piece_id, claim_seq,
      gi_registration_id, decision, basis, claimed_by, reason_code, occurred_at)
    VALUES (gen_random_uuid(), %L::uuid, 3, %L::uuid, 'withdrawn', 'GI.PRODUCER_REGISTERED',
            'user_01J8BT9A62Y33FW0MFWTX1M0SM', 'GI.ENTITLEMENT_LAPSED', now())$$, pid, gi));
PERFORM test.accepts('I','a withdrawal citing the verified claim is accepted',
  format($$INSERT INTO app.piece_gi_claim (gi_claim_id, piece_id, claim_seq,
      gi_registration_id, decision, basis, claimed_by, reason_code,
      supersedes_claim_id, occurred_at)
    SELECT gen_random_uuid(), %L::uuid, 3, %L::uuid, 'withdrawn', 'GI.PRODUCER_REGISTERED',
           'user_01J8BT9A62Y33FW0MFWTX1M0SM', 'GI.ENTITLEMENT_LAPSED',
           c.gi_claim_id, now()
      FROM app.piece_gi_claim c
     WHERE c.piece_id = %L::uuid AND c.decision = 'verified'$$, pid, gi, pid));

-- ---------------------------------------------------------------------
-- J · The maker projection, and the withheld render path. After a
--     crypto-shred the page must answer calmly rather than throw.
-- ---------------------------------------------------------------------
PERFORM test.accepts('J','a consented maker projection is written',
  format($$INSERT INTO app.maker_public_projection (artisan_id, public_display_name,
      public_village, public_story, is_withheld, vault_consent_seq)
    VALUES (%L::uuid, 'Devi', 'Test Village', 'Learned from her mother.', false, 4)$$, art),
  'kalakar_provenance_app');
PERFORM test.refuses('J','a projection cannot claim to be withheld while holding a name',
  'maker_public_projection_withheld_pairing',
  format($$UPDATE app.maker_public_projection SET is_withheld = true,
       withheld_reason = 'PRIVACY.CONSENT_WITHDRAWN', public_village = NULL,
       public_story = NULL, vault_consent_seq = 5
     WHERE artisan_id = %L::uuid$$, art));
PERFORM test.refuses('J','a projection cannot lose its name without becoming withheld',
  'maker_public_projection_withheld_pairing',
  format($$UPDATE app.maker_public_projection SET public_display_name = NULL,
       vault_consent_seq = 5 WHERE artisan_id = %L::uuid$$, art));
PERFORM test.refuses('J','withdrawal must clear the village and story too',
  'maker_public_projection_withheld_clears_all',
  format($$UPDATE app.maker_public_projection SET public_display_name = NULL,
       is_withheld = true, withheld_reason = 'PRIVACY.CONSENT_WITHDRAWN',
       vault_consent_seq = 5 WHERE artisan_id = %L::uuid$$, art));
PERFORM test.refuses('J','a withheld projection must say why it is withheld',
  'maker_public_projection_withheld_reason',
  format($$UPDATE app.maker_public_projection SET public_display_name = NULL,
       public_village = NULL, public_story = NULL, is_withheld = true,
       vault_consent_seq = 5 WHERE artisan_id = %L::uuid$$, art));
PERFORM test.accepts('J','a consent withdrawal clears all three consented columns at once',
  format($$UPDATE app.maker_public_projection SET public_display_name = NULL,
       public_village = NULL, public_story = NULL, is_withheld = true,
       withheld_reason = 'PRIVACY.CONSENT_WITHDRAWN', vault_consent_seq = 5
     WHERE artisan_id = %L::uuid$$, art), 'kalakar_provenance_app');
PERFORM test.refuses('J','a replayed older event cannot regress the mirror sequence',
  'KLK.PROJECTION_SEQ_REGRESSED',
  format($$UPDATE app.maker_public_projection SET vault_consent_seq = 3
     WHERE artisan_id = %L::uuid$$, art));
PERFORM test.accepts('J','a later event advances the mirror sequence',
  format($$UPDATE app.maker_public_projection SET vault_consent_seq = 9
     WHERE artisan_id = %L::uuid$$, art), 'kalakar_provenance_app');
PERFORM test.refuses('J','the application role cannot delete a maker projection','42501',
  format($$DELETE FROM app.maker_public_projection WHERE artisan_id = %L::uuid$$, art),
  'kalakar_provenance_app');
PERFORM test.holds('J','the verification page still resolves for a withheld maker',
  format($$SELECT c.verification_ref IS NOT NULL AND m.is_withheld
             AND m.public_display_name IS NULL
      FROM app.provenance_chain c
      JOIN app.maker_public_projection m ON m.artisan_id = c.artisan_id
     WHERE c.piece_id = %L::uuid$$, pid));
PERFORM test.holds('J','the chain keeps every event it ever recorded after a withdrawal',
  format($$SELECT count(*) = 7 FROM app.provenance_event WHERE piece_id = %L::uuid$$, pid));

-- ---------------------------------------------------------------------
-- K · Verification runs. The evidence that the control ran.
-- ---------------------------------------------------------------------
PERFORM test.refuses('K','a break count without a named break is refused',
  'chain_verification_run_break_pairing',
  $$INSERT INTO app.chain_verification_run (verification_run_id, run_kind,
      scope_description, chains_walked, events_walked, breaks_found,
      started_at, completed_at)
    VALUES (gen_random_uuid(),'sampled_daily','1,000 chains',1000,7000,1,
            now()-interval '5 min', now())$$);
PERFORM test.refuses('K','a named break must name the position it was found at',
  'chain_verification_run_break_seq_pairing',
  $$INSERT INTO app.chain_verification_run (verification_run_id, run_kind,
      scope_description, chains_walked, events_walked, breaks_found,
      first_break_piece_id, started_at, completed_at)
    VALUES (gen_random_uuid(),'sampled_daily','1,000 chains',1000,7000,1,
            gen_random_uuid(), now()-interval '5 min', now())$$);
PERFORM test.refuses('K','a full run must name the snapshot it was restored from',
  'chain_verification_run_snapshot',
  $$INSERT INTO app.chain_verification_run (verification_run_id, run_kind,
      scope_description, chains_walked, events_walked, breaks_found,
      started_at, completed_at)
    VALUES (gen_random_uuid(),'full_quarterly','every chain',100000,700000,0,
            now()-interval '3 hours', now())$$);
PERFORM test.refuses('K','a sampled daily run is not against a snapshot',
  'chain_verification_run_snapshot',
  $$INSERT INTO app.chain_verification_run (verification_run_id, run_kind,
      scope_description, chains_walked, events_walked, breaks_found,
      snapshot_label, started_at, completed_at)
    VALUES (gen_random_uuid(),'sampled_daily','1,000 chains',1000,7000,0,
            'snap-2026-08-09', now()-interval '5 min', now())$$);
PERFORM test.refuses('K','a run cannot walk fewer events than chains',
  'chain_verification_run_counts',
  $$INSERT INTO app.chain_verification_run (verification_run_id, run_kind,
      scope_description, chains_walked, events_walked, breaks_found,
      started_at, completed_at)
    VALUES (gen_random_uuid(),'sampled_daily','1,000 chains',1000,500,0,
            now()-interval '5 min', now())$$);
PERFORM test.refuses('K','a run cannot complete before it started',
  'chain_verification_run_window',
  $$INSERT INTO app.chain_verification_run (verification_run_id, run_kind,
      scope_description, chains_walked, events_walked, breaks_found,
      started_at, completed_at)
    VALUES (gen_random_uuid(),'sampled_daily','1,000 chains',1000,7000,0,
            now(), now()-interval '5 min')$$);
PERFORM test.refuses('K','the algorithm identifier is fixed until a migration changes it',
  'chain_verification_run_algo',
  $$INSERT INTO app.chain_verification_run (verification_run_id, run_kind,
      scope_description, chains_walked, events_walked, breaks_found, hash_algo,
      started_at, completed_at)
    VALUES (gen_random_uuid(),'sampled_daily','1,000 chains',1000,7000,0,'md5',
            now()-interval '5 min', now())$$);
PERFORM test.accepts('K','a clean daily run is recorded',
  $$INSERT INTO app.chain_verification_run (verification_run_id, run_kind,
      scope_description, chains_walked, events_walked, breaks_found,
      started_at, completed_at)
    VALUES (gen_random_uuid(),'sampled_daily','1,000 chains sampled at random',
            1000,7000,0, now()-interval '5 min', now())$$, 'kalakar_provenance_app');
PERFORM test.accepts('K','a quarterly run against a restored snapshot is recorded',
  $$INSERT INTO app.chain_verification_run (verification_run_id, run_kind,
      scope_description, chains_walked, events_walked, breaks_found,
      snapshot_label, started_at, completed_at)
    VALUES (gen_random_uuid(),'full_quarterly','every chain in the platform',
            100000,700000,0,'pitr-2026-07-01T00:00Z',
            now()-interval '3 hours', now())$$, 'kalakar_provenance_app');
PERFORM test.accepts('K','a run that found a break records where it was',
  format($$INSERT INTO app.chain_verification_run (verification_run_id, run_kind,
      scope_description, chains_walked, events_walked, breaks_found,
      first_break_piece_id, first_break_chain_seq, started_at, completed_at)
    VALUES (gen_random_uuid(),'sampled_daily','1,000 chains',1000,7000,1,
            %L::uuid, 5, now()-interval '5 min', now())$$, pid),
  'kalakar_provenance_app');

-- ---------------------------------------------------------------------
-- L · The outbox. One topic, one aggregate shape.
-- ---------------------------------------------------------------------
PERFORM test.refuses('L','an outbox row addressed to another topic is refused',
  'outbox_topic',
  $$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic, envelope)
    VALUES (gen_random_uuid(),'provenance_chain','prov_01J8BT9A62Y33FW0MFWTX1M0SM',
            'ProvenanceRecorded','kalakar.supply.piece.v1','{}'::jsonb)$$);
PERFORM test.refuses('L','an outbox row whose aggregate is not a chain is refused',
  'outbox_aggregate',
  $$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic, envelope)
    VALUES (gen_random_uuid(),'piece','piece_01J8BT9A62Y33FW0MFWTX1M0SM',
            'ProvenanceRecorded','kalakar.supply.provenance.v1','{}'::jsonb)$$);
PERFORM test.refuses('L','a row marked sent must carry the instant it was sent',
  'outbox_sent_at',
  $$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic,
      envelope, status)
    VALUES (gen_random_uuid(),'provenance_chain','prov_01J8BT9A62Y33FW0MFWTX1M0SM',
            'ProvenanceRecorded','kalakar.supply.provenance.v1','{}'::jsonb,'sent')$$);
PERFORM test.accepts('L','the relay may publish and mark a row sent',
  $$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic, envelope)
    VALUES ('22222222-2222-4222-8222-222222222222','provenance_chain',
            'prov_01J8BT9A62Y33FW0MFWTX1M0SM','VerificationReferenceMinted',
            'kalakar.supply.provenance.v1','{}'::jsonb);
    UPDATE app.outbox SET status = 'sent', sent_at = clock_timestamp()
      WHERE event_id = '22222222-2222-4222-8222-222222222222'$$,
  'kalakar_provenance_app');
PERFORM test.refuses('L','one event cannot occupy two outbox rows',
  'outbox_event_uq',
  $$INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic, envelope)
    VALUES ('22222222-2222-4222-8222-222222222222','provenance_chain',
            'prov_01J8BT9A62Y33FW0MFWTX1M0SM','VerificationReferenceMinted',
            'kalakar.supply.provenance.v1','{}'::jsonb)$$);
PERFORM test.accepts('L','the sweep runs by status with SKIP LOCKED',
  $$SELECT outbox_id FROM app.outbox WHERE status = 'unsent'
     ORDER BY aggregate_id, outbox_id LIMIT 500 FOR UPDATE SKIP LOCKED$$,
  'kalakar_provenance_app');

-- ---------------------------------------------------------------------
-- M · The application role can still do its job. A grant matrix that
--     refused everything would have passed every assertion above.
-- ---------------------------------------------------------------------
PERFORM test.accepts('M','the application role can mint a chain and its genesis row',
  format($$INSERT INTO app.provenance_chain (chain_id, display_id, piece_id, verification_ref,
      artisan_id, craft_id, cluster_id, is_synthetic, minted_at)
    VALUES ('33333333-3333-4333-8333-333333333333','prov_0000000000000000000000000A',
            '44444444-4444-4444-8444-444444444444', %L,
            gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), true, now())$$,
    test.mint_ref()), 'kalakar_provenance_app');
PERFORM test.accepts('M','the application role can walk seven events onto a chain',
  format($$SELECT test.happy_path(%L::uuid)$$, test.new_chain()));
PERFORM test.accepts('M','the application role can read the composed verification page',
  format($$SELECT c.verification_ref, m.public_display_name, g.protected_scope,
             max(e.occurred_at) FILTER (WHERE e.event_type = 'IntakeCaptured'),
             max(e.occurred_at) FILTER (WHERE e.event_type = 'DispatchedToBuyer')
        FROM app.provenance_chain c
        JOIN app.provenance_event e ON e.piece_id = c.piece_id
        LEFT JOIN app.maker_public_projection m ON m.artisan_id = c.artisan_id
        LEFT JOIN app.piece_gi_claim k ON k.piece_id = c.piece_id AND k.decision = 'verified'
        LEFT JOIN app.gi_registration g ON g.gi_registration_id = k.gi_registration_id
       WHERE c.verification_ref = %L
       GROUP BY c.verification_ref, m.public_display_name, g.protected_scope$$, ref),
  'kalakar_provenance_app');
PERFORM test.accepts('M','the application role can run a chain walk',
  format($$SELECT app.verify_chain(%L::uuid)$$, pid), 'kalakar_provenance_app');
PERFORM test.accepts('M','the application role can read the event vocabulary',
  $$SELECT count(*) FROM app.provenance_event_type$$, 'kalakar_provenance_app');
PERFORM test.accepts('M','the application role can record a consumer''s dedup row',
  $$INSERT INTO app.processed_event (consumer_group, event_id, topic)
    VALUES ('provenance.chain_append','01a1c3b8-5540-7000-8000-00000000d141',
            'kalakar.supply.hub.v1') ON CONFLICT DO NOTHING$$,
  'kalakar_provenance_app');
PERFORM test.holds('M','the genesis of every chain is a PieceRegistered row',
  $$SELECT bool_and(event_type = 'PieceRegistered')
      FROM app.provenance_event WHERE chain_seq = 1$$);
PERFORM test.holds('M','every chain in the database verifies',
  $$SELECT bool_and(app.verify_chain(piece_id) IS NULL)
      FROM app.provenance_chain WHERE piece_id <> $$ ||
      quote_literal(pid::text) || $$::uuid$$);

-- ---------------------------------------------------------------------
-- N · The CHECKs behind the trigger. The append guard is a BEFORE ROW
--     trigger, so it fires before every CHECK on the table and answers
--     first. That makes the CHECKs' own error messages unreachable while
--     it is enabled — and the CHECKs are precisely the layer that has to
--     survive the trigger being turned off. So they are proved with it
--     off, which is the only state in which their intent is observable.
-- ---------------------------------------------------------------------
ALTER TABLE app.provenance_event DISABLE TRIGGER provenance_event_append_guard;

PERFORM test.refuses('N','CHECK · a genesis row may not carry a predecessor hash',
  'provenance_event_genesis',
  format($$SELECT test.append(%L::uuid,'PieceRegistered',p_override_seq := 1,
            p_override_prev := sha256('x'::bytea))$$, pid3));
PERFORM test.refuses('N','CHECK · a non-genesis row must carry a predecessor hash',
  'provenance_event_genesis',
  format($$SELECT test.append(%L::uuid,'IntakeCaptured',p_override_seq := 40,
            p_null_prev := true)$$, pid3));
PERFORM test.refuses('N','CHECK · chain_seq may not be zero',
  'provenance_event_seq_positive',
  format($$SELECT test.append(%L::uuid,'IntakeCaptured',p_override_seq := 0,
            p_override_prev := sha256('x'::bytea))$$, pid3));
PERFORM test.refuses('N','CHECK · row_hash must be thirty-two bytes',
  'provenance_event_hash_len',
  format($$SELECT test.append(%L::uuid,'IntakeCaptured',
            p_override_hash := '\x0102'::bytea)$$, pid3));
PERFORM test.refuses('N','CHECK · prev_row_hash must be thirty-two bytes',
  'provenance_event_prev_hash_len',
  format($$SELECT test.append(%L::uuid,'IntakeCaptured',
            p_override_prev := '\x0102'::bytea)$$, pid3));
PERFORM test.refuses('N','CHECK · only the genesis type may sit at chain_seq 1',
  'provenance_event_genesis_type',
  format($$SELECT test.append(%L::uuid,'IntakeCaptured',p_override_seq := 1)$$, pid3));
PERFORM test.refuses('N','FK · an event cannot be recorded against a piece with no chain',
  'provenance_event_chain_fk',
  format($$INSERT INTO app.provenance_event (provenance_event_id, piece_id, chain_seq,
      event_type, actor, prev_row_hash, row_hash, observation_confidence, occurred_at,
      artisan_id, craft_id, type_is_genesis, type_is_field_observed,
      type_requires_reason, type_requires_asset)
    VALUES (gen_random_uuid(), %L::uuid, 1, 'PieceRegistered', 'system:provenance.relay',
            NULL, sha256('x'::bytea), 'confirmed', now(),
            gen_random_uuid(), gen_random_uuid(), true, false, false, false)$$,
    gen_random_uuid()));
PERFORM test.refuses('N','UNIQUE · one chain position cannot hold two events',
  'duplicate key value violates unique constraint "provenance_event_p',
  format($$SELECT test.append(%L::uuid,'IntakeCaptured',p_override_seq := 2,
            p_override_prev := sha256('x'::bytea))$$, pid3));

ALTER TABLE app.provenance_event ENABLE ALWAYS TRIGGER provenance_event_append_guard;
PERFORM test.holds('N','the append guard is enabled ALWAYS again',
  $$SELECT tgenabled = 'A' FROM pg_trigger
     WHERE tgname = 'provenance_event_append_guard'$$);
PERFORM test.holds('N','no index in the provenance_event family carries a generated name',
  $$SELECT count(*) = 0 FROM pg_index x
      JOIN pg_class i ON i.oid = x.indexrelid
      JOIN pg_class c ON c.oid = x.indrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'app' AND c.relname LIKE 'provenance\_event\_p%'
       AND (i.relname LIKE '%\_key' OR i.relname LIKE '%\_pkey'
            OR i.relname LIKE '%\_idx')$$);

END $suite$;

-- =====================================================================
-- R · REVISION 1.1 — THE ERRATA. Each refusal names its rule.
-- =====================================================================
DO $r$
DECLARE pr uuid; pm uuid; g uuid; part text;
BEGIN

-- DM-00 1.6 §15: the dedup table deduplicates, and has a partition today.
PERFORM test.accepts('R','R01 a redelivered event is suppressed', $q$
  DO $x$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, topic)
      VALUES ('provenance.chain_append', '01a1c3b8-5540-7000-8000-00000000d001', 'kalakar.supply.hub.v1') ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, topic)
      VALUES ('provenance.chain_append', '01a1c3b8-5540-7000-8000-00000000d001', 'kalakar.supply.hub.v1') ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $x$ $q$);
PERFORM test.accepts('R','R02 a redelivery stamped seven seconds later still conflicts', $q$
  DO $x$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, topic, processed_at)
      VALUES ('provenance.chain_append', '01a1c3b8-5540-7000-8000-00000000d002', 'kalakar.supply.hub.v1', '2026-11-10 10:00:00+05:30')
      ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, topic, processed_at)
      VALUES ('provenance.chain_append', '01a1c3b8-5540-7000-8000-00000000d002', 'kalakar.supply.hub.v1', '2026-11-10 10:00:07+05:30')
      ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $x$ $q$);
PERFORM test.refuses_by('R','R03 an event id that is not UUIDv7 is refused',
  'processed_event_uuidv7', $q$
  INSERT INTO app.processed_event (consumer_group, event_id, topic)
    VALUES ('provenance.chain_append', '01a1c3b8-5540-4000-8000-00000000d003',
            'kalakar.supply.hub.v1') $q$);
PERFORM test.refuses_by('R','R04 a dedup row cannot be edited through its partition',
  'KLK.APPEND_ONLY_VIOLATION', $q$
  UPDATE app.processed_event_2026_11 SET topic = 'kalakar.supply.piece.v1' $q$);
PERFORM test.refuses_by('R','R05 a duplicate names processed_event_2026_11_pk',
  'processed_event_2026_11_pk"', $q$
  INSERT INTO app.processed_event (consumer_group, event_id, topic)
      VALUES ('provenance.chain_append', '01a1c3b8-5540-7000-8000-00000000d001', 'kalakar.supply.hub.v1') $q$);
PERFORM test.refuses_by('R','R06 the order topic revision 1.0 named is refused',
  'processed_event_topic_consumed', $q$
  INSERT INTO app.processed_event (consumer_group, event_id, topic)
      VALUES ('provenance.chain_append', '01a1c3b8-5540-7000-8000-00000000d006', 'kalakar.commerce.order.v1') $q$);
PERFORM test.refuses_by('R','R07 the artisan topic revision 1.0 named is refused',
  'processed_event_topic_consumed', $q$
  INSERT INTO app.processed_event (consumer_group, event_id, topic)
      VALUES ('provenance.chain_append', '01a1c3b8-5540-7000-8000-00000000d007', 'kalakar.identity.artisan.v1') $q$);
PERFORM test.accepts('R','R08 the app role records the order, corporate, artisan and media topics', $q$
  INSERT INTO app.processed_event (consumer_group, event_id, topic)
      VALUES ('provenance.chain_append', '01a1c3b8-5540-7000-8000-00000000d081', 'kalakar.demand.order.v1');
  INSERT INTO app.processed_event (consumer_group, event_id, topic)
      VALUES ('provenance.chain_append', '01a1c3b8-5540-7000-8000-00000000d082', 'kalakar.demand.corporate.v1');
  INSERT INTO app.processed_event (consumer_group, event_id, topic)
      VALUES ('provenance.chain_append', '01a1c3b8-5540-7000-8000-00000000d083', 'kalakar.supply.artisan.v1');
  INSERT INTO app.processed_event (consumer_group, event_id, topic)
      VALUES ('provenance.chain_append', '01a1c3b8-5540-7000-8000-00000000d084', 'kalakar.platform.media.v1') $q$, 'kalakar_provenance_app');
PERFORM test.holds('R','R09 seventeen monthly dedup partitions, each guarded, with the parent', $q$
  SELECT count(*) = 18 FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid
   WHERE c.relname ~ '^processed_event(_20[0-9]{2}_[0-9]{2})?$'
     AND tg.tgname = c.relname || '_ao' AND tg.tgenabled = 'A'
     AND (SELECT count(*) FROM pg_inherits
           WHERE inhparent = 'app.processed_event'::regclass) = 17 $q$);

-- DM-00 2.2 §15 and DM-18 §13: the audit exception, two events, their key.
PERFORM test.accepts('R','R10 the outbox admits AuditRecorded on the audit topic', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id,
      event_type, topic, envelope)
    VALUES ('01a1c3b8-5540-7000-8000-00000000ba10', 'audit_record', 'audit_01JQ8Z9K2M3N4P5Q6R7S8T9V01', 'AuditRecorded', 'kalakar.platform.audit.v1', '{}') $q$,
  'kalakar_provenance_app');
PERFORM test.refuses_by('R','R11 a provenance event on the audit topic is refused',
  'outbox_topic', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id,
      event_type, topic, envelope)
    VALUES ('01a1c3b8-5540-7000-8000-00000000ba11', 'provenance_chain', 'prov_01J8BT9A62Y33FW0MFWTX1M0SM', 'ProvenanceRecorded', 'kalakar.platform.audit.v1', '{}') $q$);
PERFORM test.refuses_by('R','R12 AuditRecorded on the provenance topic is refused',
  'outbox_event_type', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id,
      event_type, topic, envelope)
    VALUES ('01a1c3b8-5540-7000-8000-00000000ba12', 'audit_record', 'audit_01JQ8Z9K2M3N4P5Q6R7S8T9V12', 'AuditRecorded', 'kalakar.supply.provenance.v1', '{}') $q$);
PERFORM test.refuses_by('R','R13 an audit key that decodes to no UUID is refused',
  'outbox_topic', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id,
      event_type, topic, envelope)
    VALUES ('01a1c3b8-5540-7000-8000-00000000ba13', 'audit_record', 'audit_81JQ8Z9K2M3N4P5Q6R7S8T9V13', 'AuditRecorded', 'kalakar.platform.audit.v1', '{}') $q$);
PERFORM test.refuses_by('R','R14 an event DM-18 §13 does not list is refused',
  'outbox_event_type', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id,
      event_type, topic, envelope)
    VALUES ('01a1c3b8-5540-7000-8000-00000000ba14', 'provenance_chain', 'prov_01J8BT9A62Y33FW0MFWTX1M0SM', 'ProvenanceCorrected', 'kalakar.supply.provenance.v1', '{}') $q$);
PERFORM test.refuses_by('R','R15 a chain key that decodes to no UUID is refused',
  'outbox_aggregate', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id,
      event_type, topic, envelope)
    VALUES ('01a1c3b8-5540-7000-8000-00000000ba15', 'provenance_chain', 'prov_81J8BT9A62Y33FW0MFWTX1M0SM', 'ProvenanceRecorded', 'kalakar.supply.provenance.v1', '{}') $q$);
PERFORM test.refuses_by('R','R16 an event keyed by a bare internal key is refused',
  'outbox_aggregate', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id,
      event_type, topic, envelope)
    VALUES ('01a1c3b8-5540-7000-8000-00000000ba16', 'provenance_chain', '01a1c3b8-5540-7000-8000-000000000016', 'ProvenanceRecorded', 'kalakar.supply.provenance.v1', '{}') $q$);
PERFORM test.accepts('R','R17 VerificationReferenceMinted is published, keyed by the chain', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id,
      event_type, topic, envelope)
    VALUES ('01a1c3b8-5540-7000-8000-00000000ba17', 'provenance_chain', 'prov_01J8BT9A62Y33FW0MFWTX1M0SM', 'VerificationReferenceMinted', 'kalakar.supply.provenance.v1', '{}') $q$,
  'kalakar_provenance_app');

-- DM-00 2.2 §06: a display ID decodes to the UUID it names.
PERFORM test.refuses_by('R','R18 a chain display ID that decodes to nothing is refused',
  'provenance_chain_display_format', $q$
  INSERT INTO app.provenance_chain (chain_id, display_id, piece_id, verification_ref,
      artisan_id, craft_id, cluster_id, is_synthetic, minted_at)
    VALUES (gen_random_uuid(), 'prov_81J8BT9A62Y33FW0MFWTX1M0SM', gen_random_uuid(),
            test.mint_ref(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
            true, now()) $q$);

-- DM-00 §04 and §11, Gate 4 with DM-00 2.3's numbered pattern.
PERFORM test.holds('R','R19 Gate 4 · no generated constraint or index name', $q$
  SELECT count(*) = 0 FROM (
    SELECT c.conname FROM pg_constraint c
     WHERE c.connamespace = 'app'::regnamespace AND c.contype IN ('c','u','p','f','x')
       AND c.conname ~ '(_check|_key|_pkey|_fkey)[0-9]*$'
    UNION ALL
    SELECT i.relname FROM pg_class i
     WHERE i.relnamespace = 'app'::regnamespace AND i.relkind IN ('i','I')
       AND i.relname ~ '(_idx|_key|_pkey)[0-9]*$') g $q$);
PERFORM test.holds('R','R20 sixteen supersession clones, each named for its partition', $q$
  SELECT count(*) = 16 FROM pg_constraint
   WHERE conrelid = 'app.provenance_event'::regclass AND contype = 'f'
     AND conname ~ '^provenance_event_supersedes_fk_p[0-9]{2}$' $q$);

pr := test.new_chain();
PERFORM test.append(pr, 'PieceRegistered');
g := test.append(pr, 'IntakeCaptured');
PERFORM test.append(pr, 'RecordCorrected', p_reason := 'PROV.RESTATED', p_supersedes := g);
SELECT c.relname INTO part FROM app.provenance_event e
  JOIN pg_class c ON c.oid = e.tableoid WHERE e.provenance_event_id = g;
PERFORM test.refuses_by('R','R21 with the guards off, deleting a superseded event names its partition''s key',
  'provenance_event_supersedes_fk_p', format($q$
  ALTER TABLE app.provenance_event DISABLE TRIGGER provenance_event_ao;
  ALTER TABLE app.%I DISABLE TRIGGER %I;
  DELETE FROM app.provenance_event WHERE provenance_event_id = %L $q$,
    part, part || '_ao', g));
PERFORM test.holds('R','R22 and both guards are ENABLE ALWAYS again', format($q$
  SELECT count(*) = 2 FROM pg_trigger
   WHERE tgname IN ('provenance_event_ao', %L) AND tgenabled = 'A' $q$, part || '_ao'));

-- DM-15 §11: a work-in-progress picture, approved by Media, withheld after.
PERFORM test.holds('R','R23 MakingRecorded is derived from Media''s AssetApproved', $q$
  SELECT source_service = 'SVC-07' AND source_event_type = 'AssetApproved'
    FROM app.provenance_event_type WHERE event_type = 'MakingRecorded' $q$);
PERFORM test.accepts('R','R24 AssetWithdrawn is recorded for a work-in-progress picture', $q$
  INSERT INTO app.withheld_asset (asset_id, withheld_state, reason_code,
      source_event_id)
    VALUES ('01a1c3b8-5540-7000-8000-00000000a024', 'withdrawn', 'MEDIA.CONSENT_WITHDRAWN',
            '01a1c3b8-5540-7000-8000-00000000be24') $q$,
  'kalakar_provenance_app');
PERFORM test.refuses_by('R','R25 a withheld state Media does not have is refused',
  'withheld_asset_state', $q$
  INSERT INTO app.withheld_asset (asset_id, withheld_state, reason_code,
      source_event_id)
    VALUES ('01a1c3b8-5540-7000-8000-00000000a025', 'hidden', 'MEDIA.TAKEDOWN',
            '01a1c3b8-5540-7000-8000-00000000be25') $q$);
PERFORM test.refuses_by('R','R26 a withdrawal with an erasure''s reason is refused',
  'withheld_asset_withdrawal_reason', $q$
  INSERT INTO app.withheld_asset (asset_id, withheld_state, reason_code,
      source_event_id)
    VALUES ('01a1c3b8-5540-7000-8000-00000000a026', 'withdrawn', 'MEDIA.PRINCIPAL_ERASED',
            '01a1c3b8-5540-7000-8000-00000000be26') $q$);
PERFORM test.refuses_by('R','R27 an erasure with a withdrawal''s reason is refused',
  'withheld_asset_erasure_reason', $q$
  INSERT INTO app.withheld_asset (asset_id, withheld_state, reason_code,
      source_event_id)
    VALUES ('01a1c3b8-5540-7000-8000-00000000a027', 'erased', 'MEDIA.REPLACED',
            '01a1c3b8-5540-7000-8000-00000000be27') $q$);
PERFORM test.refuses_by('R','R28 a source event that is not UUIDv7 is refused',
  'withheld_asset_uuidv7', $q$
  INSERT INTO app.withheld_asset (asset_id, withheld_state, reason_code,
      source_event_id)
    VALUES ('01a1c3b8-5540-7000-8000-00000000a028', 'withdrawn', 'MEDIA.TAKEDOWN',
            '01a1c3b8-5540-4000-8000-00000000be28') $q$);
PERFORM test.refuses_by('R','R29 one asset is one row; a second event updates it',
  'withheld_asset_pk', $q$
  INSERT INTO app.withheld_asset (asset_id, withheld_state, reason_code,
      source_event_id)
    VALUES ('01a1c3b8-5540-7000-8000-00000000a024', 'erased', 'MEDIA.PRINCIPAL_ERASED',
            '01a1c3b8-5540-7000-8000-00000000be29') $q$);
PERFORM test.accepts('R','R30 AssetErased moves the withdrawn picture to erased', $q$
  UPDATE app.withheld_asset SET withheld_state = 'erased',
    reason_code = 'MEDIA.PRINCIPAL_ERASED',
    source_event_id = '01a1c3b8-5540-7000-8000-00000000be30'
  WHERE asset_id = '01a1c3b8-5540-7000-8000-00000000a024' $q$, 'kalakar_provenance_app');
PERFORM test.refuses_by('R','R31 an erased picture is never withdrawn again',
  'KLK.ASSET_WITHHOLD_FINAL', $q$
  UPDATE app.withheld_asset SET withheld_state = 'withdrawn',
    reason_code = 'MEDIA.REPLACED'
  WHERE asset_id = '01a1c3b8-5540-7000-8000-00000000a024' $q$);
PERFORM test.refuses_by('R','R32 an erased row cannot be re-pointed at another event',
  'KLK.ASSET_WITHHOLD_FINAL', $q$
  UPDATE app.withheld_asset
    SET source_event_id = '01a1c3b8-5540-7000-8000-00000000be32'
  WHERE asset_id = '01a1c3b8-5540-7000-8000-00000000a024' $q$);
PERFORM test.refuses_by('R','R33 the app role cannot delete a withheld picture''s row',
  'permission denied', $q$
  DELETE FROM app.withheld_asset WHERE asset_id = '01a1c3b8-5540-7000-8000-00000000a024' $q$,
  'kalakar_provenance_app');

pm := test.new_chain();
PERFORM test.append(pm, 'PieceRegistered');
PERFORM test.accepts('R','R34 AssetApproved appends MakingRecorded with its dedup row, once', format($q$
  INSERT INTO app.processed_event (consumer_group, event_id, topic)
    VALUES ('provenance.chain_append', '01a1c3b8-5540-7000-8000-00000000be34', 'kalakar.platform.media.v1');
  SELECT test.append(%L::uuid, 'MakingRecorded',
    p_asset := '01a1c3b8-5540-7000-8000-00000000a024', p_source_event := '01a1c3b8-5540-7000-8000-00000000be34');
  INSERT INTO app.processed_event (consumer_group, event_id, topic)
    VALUES ('provenance.chain_append', '01a1c3b8-5540-7000-8000-00000000be35', 'kalakar.platform.media.v1');
  SELECT test.append(%L::uuid, 'MakingRecorded',
    p_asset := '01a1c3b8-5540-7000-8000-00000000a035', p_source_event := '01a1c3b8-5540-7000-8000-00000000be35') $q$, pm, pm));
PERFORM test.holds('R','R35 the page withholds the erased picture and shows the other', format($q$
  SELECT array_agg(CASE WHEN w.asset_id IS NULL THEN 'shown' ELSE 'image withheld' END
                   ORDER BY e.chain_seq) = ARRAY['image withheld', 'shown']
    FROM app.provenance_event e
    LEFT JOIN app.withheld_asset w ON w.asset_id = e.asset_ref
   WHERE e.piece_id = %L::uuid AND e.event_type = 'MakingRecorded' $q$, pm));
PERFORM test.holds('R','R36 the chain that cites the erased picture still verifies',
  format($q$SELECT app.verify_chain(%L::uuid) IS NULL $q$, pm));

-- U · rules revision 1.0 never named. A coverage check after the first green
-- run (every constraint and KLK. code against the file) found twenty-eight;
-- each that an input can reach is proved here, by name, on a row that is
-- otherwise valid.
INSERT INTO app.gi_registration (gi_registration_id, registration_number,
  application_number, gi_name, gi_class, goods_description, protected_scope,
  registered_proprietor, territory, journal_number, craft_id, status,
  registered_on, valid_until)
VALUES ('01a1c3b8-5540-7000-8000-0000000c0001', 'TEST-GI-0101', 'TEST-APP-0101', 'Coverage Craft', 24,
        'd', 'The name may be used only within the district.', 'p', 't', 'j',
        gen_random_uuid(), 'registered', DATE '2020-04-01', DATE '2030-03-31');
PERFORM test.refuses_by('U','U01 a registration status the Registry does not use is refused',
  'gi_registration_status', $q$
  INSERT INTO app.gi_registration (gi_registration_id, registration_number,
    application_number, gi_name, gi_class, goods_description, protected_scope,
    registered_proprietor, territory, journal_number, craft_id, status,
    registered_on, valid_until)
  VALUES ('01a1c3b8-5540-7000-8000-0000000c0002', 'TEST-GI-0102', 'TEST-APP-0102', 'x', 24, 'd', 's',
          'p', 't', 'j', gen_random_uuid(), 'pending', DATE '2020-04-01',
          DATE '2030-03-31') $q$);
PERFORM test.refuses_by('U','U02 one registration number is one registration',
  'gi_registration_number_uq', $q$
  INSERT INTO app.gi_registration (gi_registration_id, registration_number,
    application_number, gi_name, gi_class, goods_description, protected_scope,
    registered_proprietor, territory, journal_number, craft_id, status,
    registered_on, valid_until)
  VALUES ('01a1c3b8-5540-7000-8000-0000000c0003', 'TEST-GI-0101', 'TEST-APP-0103', 'x', 24, 'd', 's',
          'p', 't', 'j', gen_random_uuid(), 'registered', DATE '2020-04-01',
          DATE '2030-03-31') $q$);
PERFORM test.refuses_by('U','U03 a claim decision outside the four is refused',
  'piece_gi_claim_decision', format($q$
  INSERT INTO app.piece_gi_claim (gi_claim_id, piece_id, claim_seq,
    gi_registration_id, decision, basis, claimed_by, occurred_at)
  VALUES (gen_random_uuid(), %L::uuid, 1, '01a1c3b8-5540-7000-8000-0000000c0001', 'approved',
          'GI.PRODUCER_REGISTERED', 'user_01J8BT9A62Y33FW0MFWTX1M0SM', now()) $q$, pm));
PERFORM test.refuses_by('U','U04 a claim made by neither a user nor a system is refused',
  'piece_gi_claim_actors', format($q$
  INSERT INTO app.piece_gi_claim (gi_claim_id, piece_id, claim_seq,
    gi_registration_id, decision, basis, claimed_by, occurred_at)
  VALUES (gen_random_uuid(), %L::uuid, 1, '01a1c3b8-5540-7000-8000-0000000c0001', 'claimed',
          'GI.PRODUCER_REGISTERED', 'ravi', now()) $q$, pm));
PERFORM test.refuses_by('U','U05 a verification with no decision instant is refused',
  'piece_gi_claim_decided_at_pairing', format($q$
  INSERT INTO app.piece_gi_claim (gi_claim_id, piece_id, claim_seq,
    gi_registration_id, decision, basis, claimed_by, verified_by, occurred_at)
  VALUES (gen_random_uuid(), %L::uuid, 1, '01a1c3b8-5540-7000-8000-0000000c0001', 'verified',
          'GI.PRODUCER_REGISTERED', 'user_01J8BT9A62Y33FW0MFWTX1M0SM',
          'user_02J8BT9A62Y33FW0MFWTX1M0SM', now()) $q$, pm));
PERFORM test.refuses_by('U','U06 a refusal''s reason must be NAMESPACE.CODE',
  'piece_gi_claim_reason_format', format($q$
  INSERT INTO app.piece_gi_claim (gi_claim_id, piece_id, claim_seq,
    gi_registration_id, decision, basis, claimed_by, verified_by, reason_code,
    decided_at, occurred_at)
  VALUES (gen_random_uuid(), %L::uuid, 1, '01a1c3b8-5540-7000-8000-0000000c0001', 'refused',
          'GI.PRODUCER_REGISTERED', 'user_01J8BT9A62Y33FW0MFWTX1M0SM',
          'user_02J8BT9A62Y33FW0MFWTX1M0SM', 'not entitled', now(), now()) $q$, pm));
PERFORM test.refuses_by('U','U07 a claim sequence starts at one',
  'piece_gi_claim_seq_positive', format($q$
  INSERT INTO app.piece_gi_claim (gi_claim_id, piece_id, claim_seq,
    gi_registration_id, decision, basis, claimed_by, occurred_at)
  VALUES (gen_random_uuid(), %L::uuid, 0, '01a1c3b8-5540-7000-8000-0000000c0001', 'claimed',
          'GI.PRODUCER_REGISTERED', 'user_01J8BT9A62Y33FW0MFWTX1M0SM', now()) $q$, pm));
PERFORM test.refuses_by('U','U08 two claims cannot share one position on a piece',
  'piece_gi_claim_seq_uq', format($q$
  INSERT INTO app.piece_gi_claim (gi_claim_id, piece_id, claim_seq,
    gi_registration_id, decision, basis, claimed_by, occurred_at)
  VALUES (gen_random_uuid(), %L::uuid, 1, '01a1c3b8-5540-7000-8000-0000000c0001', 'claimed',
          'GI.PRODUCER_REGISTERED', 'user_01J8BT9A62Y33FW0MFWTX1M0SM', now()),
         (gen_random_uuid(), %L::uuid, 1, '01a1c3b8-5540-7000-8000-0000000c0001', 'claimed',
          'GI.PRODUCER_REGISTERED', 'user_01J8BT9A62Y33FW0MFWTX1M0SM', now()) $q$,
  pm, pm));
PERFORM test.refuses_by('U','U09 a claim on a registration that does not exist is refused',
  'piece_gi_claim_registration_fk', format($q$
  INSERT INTO app.piece_gi_claim (gi_claim_id, piece_id, claim_seq,
    gi_registration_id, decision, basis, claimed_by, occurred_at)
  VALUES (gen_random_uuid(), %L::uuid, 1, '01a1c3b8-5540-7000-8000-0000000c0009', 'claimed',
          'GI.PRODUCER_REGISTERED', 'user_01J8BT9A62Y33FW0MFWTX1M0SM', now()) $q$, pm));
PERFORM test.refuses_by('U','U10 a withdrawal citing a claim that does not exist is refused',
  'piece_gi_claim_supersedes_fk', format($q$
  INSERT INTO app.piece_gi_claim (gi_claim_id, piece_id, claim_seq,
    gi_registration_id, decision, basis, claimed_by, reason_code,
    supersedes_claim_id, occurred_at)
  VALUES (gen_random_uuid(), %L::uuid, 1, '01a1c3b8-5540-7000-8000-0000000c0001', 'withdrawn',
          'GI.PRODUCER_REGISTERED', 'user_01J8BT9A62Y33FW0MFWTX1M0SM',
          'GI.ENTITLEMENT_LAPSED', '01a1c3b8-5540-7000-8000-0000000c0010', now()) $q$, pm));
PERFORM test.refuses_by('U','U11 a withheld maker''s reason must be NAMESPACE.CODE',
  'maker_public_projection_reason_format', $q$
  INSERT INTO app.maker_public_projection (artisan_id, is_withheld, withheld_reason,
    vault_consent_seq)
  VALUES ('01a1c3b8-5540-7000-8000-0000000c0011', true, 'withdrawn by her', 1) $q$);
PERFORM test.refuses_by('U','U12 a mirror sequence cannot be negative',
  'maker_public_projection_seq_nonneg', $q$
  INSERT INTO app.maker_public_projection (artisan_id, public_display_name,
    is_withheld, vault_consent_seq)
  VALUES ('01a1c3b8-5540-7000-8000-0000000c0012', 'Devi', false, -1) $q$);
PERFORM test.refuses_by('U','U13 a run kind outside the two controls is refused',
  'chain_verification_run_kind', $q$
  INSERT INTO app.chain_verification_run (verification_run_id, run_kind,
    scope_description, chains_walked, events_walked, breaks_found,
    started_at, completed_at)
  VALUES (gen_random_uuid(), 'weekly', '1,000 chains', 1000, 7000, 0,
          now() - interval '5 min', now()) $q$);
PERFORM test.refuses_by('U','U14 an outbox status outside the three is refused',
  'outbox_status', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
      topic, envelope, status)
    VALUES ('01a1c3b8-5540-7000-8000-00000000ba41', 'provenance_chain', 'prov_01J8BT9A62Y33FW0MFWTX1M0SM', 'ProvenanceRecorded',
            'kalakar.supply.provenance.v1', '{}', 'queued') $q$);
PERFORM test.refuses_by('U','U15 two chains cannot share a display ID',
  'provenance_chain_display_uq', $q$
  INSERT INTO app.provenance_chain (chain_id, display_id, piece_id, verification_ref,
      artisan_id, craft_id, cluster_id, is_synthetic, minted_at)
    VALUES (gen_random_uuid(), 'prov_0000000000000000000000000A', gen_random_uuid(),
            test.mint_ref(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
            true, now()) $q$);
PERFORM test.refuses_by('U','U16 two chains cannot share a chain id',
  'provenance_chain_id_uq', $q$
  INSERT INTO app.provenance_chain (chain_id, display_id, piece_id, verification_ref,
      artisan_id, craft_id, cluster_id, is_synthetic, minted_at)
    VALUES ('33333333-3333-4333-8333-333333333333', test.mint_display(),
            gen_random_uuid(), test.mint_ref(), gen_random_uuid(), gen_random_uuid(),
            gen_random_uuid(), true, now()) $q$);
PERFORM test.refuses_by('U','U17 an event type names its source as SVC-nn',
  'provenance_event_type_service', $q$
  INSERT INTO app.provenance_event_type (event_type, source_service, source_event_type,
      is_genesis, is_field_observed, requires_reason, requires_asset,
      renders_on_public_page, canonical_field_set, description)
    VALUES ('Invented', 'Provenance', NULL, false, false, false, false, false, 1, 'x') $q$);
PERFORM test.refuses_by('U','U18 a canonical field set is numbered from one',
  'provenance_event_type_field_set', $q$
  INSERT INTO app.provenance_event_type (event_type, source_service, source_event_type,
      is_genesis, is_field_observed, requires_reason, requires_asset,
      renders_on_public_page, canonical_field_set, description)
    VALUES ('Invented', 'SVC-04', NULL, false, false, false, false, false, 0, 'x') $q$);

-- Prove the checker can fail: each wrong expectation must be a failure.
CREATE FUNCTION test.z_verdict(p_sql text, p_rule text) RETURNS boolean
LANGUAGE plpgsql AS $fn$
DECLARE v boolean; k integer;
BEGIN
  PERFORM test.refuses_by('Z', 'z', p_rule, p_sql);
  SELECT passed, n INTO v, k FROM test.result WHERE grp = 'Z' ORDER BY n DESC LIMIT 1;
  DELETE FROM test.result WHERE n = k;
  RETURN v;
END $fn$;
PERFORM test.holds('R','Z1 a refusal claimed for the wrong rule is a failure', $q$
  SELECT NOT test.z_verdict($s$INSERT INTO app.withheld_asset (asset_id, withheld_state, reason_code,
      source_event_id)
    VALUES ('01a1c3b8-5540-7000-8000-00000000a091', 'withdrawn', 'MEDIA.PRINCIPAL_ERASED',
            '01a1c3b8-5540-7000-8000-00000000be91')$s$,
    'withheld_asset_erasure_reason') $q$);
PERFORM test.holds('R','Z2 a refusal with two causes is a failure', $q$
  SELECT NOT test.z_verdict($s$INSERT INTO app.withheld_asset (asset_id, withheld_state, reason_code,
      source_event_id)
    VALUES ('01a1c3b8-5540-7000-8000-00000000a092', 'erased', 'MEDIA.TAKEDOWN',
            '01a1c3b8-5540-4000-8000-00000000be92')$s$,
    'withheld_asset_erasure_reason') $q$);
PERFORM test.holds('R','Z3 a refusal claimed for an accepted statement is a failure', $q$
  SELECT NOT test.z_verdict($s$INSERT INTO app.withheld_asset (asset_id, withheld_state, reason_code,
      source_event_id)
    VALUES ('01a1c3b8-5540-7000-8000-00000000a093', 'withdrawn', 'MEDIA.TAKEDOWN',
            '01a1c3b8-5540-7000-8000-00000000be93')$s$,
    'withheld_asset_withdrawal_reason') $q$);
PERFORM test.holds('R','Z4 the same refusal, rightly claimed, passes', $q$
  SELECT test.z_verdict($s$INSERT INTO app.withheld_asset (asset_id, withheld_state, reason_code,
      source_event_id)
    VALUES ('01a1c3b8-5540-7000-8000-00000000a094', 'withdrawn', 'MEDIA.PRINCIPAL_ERASED',
            '01a1c3b8-5540-7000-8000-00000000be94')$s$,
    'withheld_asset_withdrawal_reason') $q$);
PERFORM test.holds('R','Z5 and the accepted statement Z3 tried left nothing behind', $q$
  SELECT NOT EXISTS (SELECT 1 FROM app.withheld_asset
                      WHERE asset_id = '01a1c3b8-5540-7000-8000-00000000a093') $q$);

END $r$;

-- =====================================================================
-- The report. Every refusal is printed beside the constraint that
-- actually fired, because a test can pass for the wrong reason.
-- =====================================================================
\echo ''
\echo '=== REFUSAL AUDIT: assertion -> what actually refused it ==='
SELECT n, grp, left(name,62) AS assertion, expect,
       COALESCE(actual_constraint, actual_state) AS fired_by,
       CASE WHEN passed THEN 'ok' ELSE 'FAIL' END AS r
FROM test.result ORDER BY n;

\echo ''
\echo '=== SUMMARY ==='
SELECT count(*) AS assertions,
       count(*) FILTER (WHERE passed) AS passed,
       count(*) FILTER (WHERE NOT passed) AS failed
FROM test.result;

SELECT n, grp, name, expect, actual_state, actual_constraint, actual_msg
FROM test.result WHERE NOT passed ORDER BY n;
