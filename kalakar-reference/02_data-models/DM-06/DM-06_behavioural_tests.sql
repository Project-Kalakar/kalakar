-- ===========================================================================
-- KALAKAR · DM-06 PIECE & SIBLING SETS · BEHAVIOURAL TESTS
-- Every assertion proves a constraint REFUSES something it claims to refuse,
-- or that a legitimate operation is accepted. Run after DM-06_schema.sql
-- against the same database.
-- Revision 1.1: sections 01–18 are revision 1.0's, with three fixture
-- departures and five steps placed before one assertion, each named in the
-- amendment record. Section R proves the errata.
-- ===========================================================================

CREATE SCHEMA _t;

CREATE TABLE _t.result (
  id      integer GENERATED ALWAYS AS IDENTITY,
  section text    NOT NULL,
  name    text    NOT NULL,
  passed  boolean NOT NULL,
  detail  text    NULL
);

-- The statement must be refused. A subtransaction rolls back its effects.
CREATE FUNCTION _t.must_fail(p_section text, p_name text, p_sql text)
RETURNS void LANGUAGE plpgsql AS $fn$
BEGIN
  BEGIN
    EXECUTE p_sql;
    INSERT INTO _t.result (section, name, passed, detail)
      VALUES (p_section, p_name, false, 'ACCEPTED but should have been refused');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO _t.result (section, name, passed, detail)
      VALUES (p_section, p_name, true, left(SQLERRM, 88));
  END;
END $fn$;

-- The statement must be accepted. Effects persist and are used as fixtures.
CREATE FUNCTION _t.must_pass(p_section text, p_name text, p_sql text)
RETURNS void LANGUAGE plpgsql AS $fn$
BEGIN
  EXECUTE p_sql;
  INSERT INTO _t.result (section, name, passed, detail)
    VALUES (p_section, p_name, true, 'accepted');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO _t.result (section, name, passed, detail)
    VALUES (p_section, p_name, false, left(SQLERRM, 88));
END $fn$;

CREATE FUNCTION _t.must_hold(p_section text, p_name text, p_sql text)
RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE ok boolean;
BEGIN
  EXECUTE p_sql INTO ok;
  INSERT INTO _t.result (section, name, passed, detail)
    VALUES (p_section, p_name, COALESCE(ok, false),
            CASE WHEN ok THEN 'holds' ELSE 'DOES NOT HOLD' END);
END $fn$;

-- Revision 1.1: the refusal counts only if the named rule is in the error, so
-- a refusal for a missing column or partition does not pass. When the rule is
-- a CHECK or a unique index and the caller is the owner, the statement is
-- rerun with the rule dropped, inside a subtransaction that is rolled back,
-- and must then be accepted: a refusal with a second cause is a failure.
CREATE FUNCTION _t.must_fail_by(p_section text, p_name text, p_sql text,
                                p_rule text)
RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE msg text; tbl regclass; kind char; second text := NULL; audited bool := false;
BEGIN
  BEGIN
    EXECUTE p_sql;
    INSERT INTO _t.result (section, name, passed, detail)
      VALUES (p_section, p_name, false, 'ACCEPTED but should have been refused');
    RETURN;
  EXCEPTION WHEN OTHERS THEN msg := SQLERRM;
  END;
  IF strpos(msg, p_rule) = 0 THEN
    INSERT INTO _t.result (section, name, passed, detail)
      VALUES (p_section, p_name, false, left('not by ' || p_rule || ': ' || msg, 88));
    RETURN;
  END IF;
  IF current_user = 'kalakar_piece_owner' THEN
    SELECT c.conrelid::regclass, c.contype INTO tbl, kind FROM pg_constraint c
     WHERE c.conname = p_rule AND c.connamespace = 'app'::regnamespace
       AND c.contype = 'c' AND c.conparentid = 0 LIMIT 1;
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
        RAISE EXCEPTION 'audit rollback';
      EXCEPTION WHEN OTHERS THEN
        IF SQLERRM <> 'audit rollback' THEN second := 'audit: ' || SQLERRM; END IF;
      END;
    END IF;
  END IF;
  INSERT INTO _t.result (section, name, passed, detail)
    VALUES (p_section, p_name, second IS NULL,
      left(CASE WHEN second IS NOT NULL THEN 'SECOND CAUSE: ' || second
                WHEN audited THEN 'sole cause · ' || msg
                ELSE msg END, 88));
END $fn$;

-- The harness belongs to the owner, because the assertions run as the owner:
-- that is the role a migration runs as, and the role §11's layer 2 exists for.
ALTER SCHEMA _t OWNER TO kalakar_piece_owner;
ALTER TABLE _t.result OWNER TO kalakar_piece_owner;
ALTER FUNCTION _t.must_fail(text, text, text) OWNER TO kalakar_piece_owner;
ALTER FUNCTION _t.must_pass(text, text, text) OWNER TO kalakar_piece_owner;
ALTER FUNCTION _t.must_hold(text, text, text) OWNER TO kalakar_piece_owner;
ALTER FUNCTION _t.must_fail_by(text, text, text, text) OWNER TO kalakar_piece_owner;

SET ROLE kalakar_piece_owner;

-- ---------------------------------------------------------------------------
-- FIXTURES.  Explicit column lists everywhere: a positional insert on a wide
-- table produces failures that look like schema defects and are not.
-- ---------------------------------------------------------------------------
CREATE FUNCTION _t.mk_piece(p_n text, p_artisan uuid DEFAULT NULL,
  p_craft uuid DEFAULT NULL, p_synth boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql AS $fn$
DECLARE id uuid := ('01912f4c-0000-7000-8000-' || lpad(p_n, 12, '0'))::uuid;
BEGIN
  INSERT INTO app.piece
    (piece_id, display_id, artisan_id, craft_id, cluster_id,
     stock_posture, currency_code, is_synthetic)
  VALUES
    (id, 'piece_' || p_n,
     COALESCE(p_artisan, '01912f4c-0000-7000-8000-0000000000a1'::uuid),
     COALESCE(p_craft,   '01912f4c-0000-7000-8000-0000000000c1'::uuid),
     '01912f4c-0000-7000-8000-0000000000e1'::uuid,
     'village_held', 'INR', p_synth);
  RETURN id;
END $fn$;

-- Bring a piece to `listed` the way the platform does: document it, give it a
-- reference, a photograph and a price, then publish.
CREATE FUNCTION _t.list_piece(p_id uuid, p_ref text, p_price bigint DEFAULT 240000)
RETURNS void LANGUAGE plpgsql AS $fn$
BEGIN
  UPDATE app.piece SET
    verification_ref = p_ref,
    primary_asset_ref = '01912f4c-0000-7000-8000-0000000000f1'::uuid,
    -- Revision 1.1: listing requires Media's approval of that photograph.
    primary_asset_approved_id = '01912f4c-0000-7000-8000-0000000000f1'::uuid,
    primary_asset_approval_event_id = '01a1c3b8-5540-7000-8000-00000000a5f1'::uuid,
    shop_price_minor = p_price,
    pricing_rule_version_ref = '01912f4c-0000-7000-8000-0000000000b1'::uuid,
    agreed_payout_minor = 80000,
    payout_rate_version_ref = '01912f4c-0000-7000-8000-0000000000b2'::uuid,
    state = 'documented'
  WHERE piece_id = p_id;
  UPDATE app.piece SET state = 'listed' WHERE piece_id = p_id;
END $fn$;

-- Walk a piece to the hub, so D-25's precondition is genuinely satisfied.
CREATE FUNCTION _t.to_hub(p_id uuid) RETURNS void LANGUAGE plpgsql AS $fn$
BEGIN
  UPDATE app.piece SET location = 'in_transit_inbound' WHERE piece_id = p_id;
  UPDATE app.piece SET location = 'at_hub' WHERE piece_id = p_id;
END $fn$;

-- ===========================================================================
-- 01 · THE TRANSITION MATRIX IS ITSELF CONSTRAINED
-- ===========================================================================
SELECT _t.must_fail('01', 'no transition may leave a terminal state', $$
  INSERT INTO app.piece_state_transition (from_state, to_state, from_is_terminal,
    trigger_event, guard_key, emits, note)
  VALUES ('retired','listed', true, 'Resurrect', NULL, 'PieceListed', 'x') $$);

SELECT _t.must_fail('01', 'lying about terminality is refused by the composite FK', $$
  INSERT INTO app.piece_state_transition (from_state, to_state, from_is_terminal,
    trigger_event, guard_key, emits, note)
  VALUES ('retired','listed', false, 'Resurrect', NULL, 'PieceListed', 'x') $$);

SELECT _t.must_fail('01', 'a self-transition is refused', $$
  INSERT INTO app.piece_state_transition (from_state, to_state, from_is_terminal,
    trigger_event, guard_key, emits, note)
  VALUES ('listed','listed', false, 'Nothing', NULL, 'PieceListed', 'x') $$);

SELECT _t.must_fail('01', 'an unregistered target state is refused', $$
  INSERT INTO app.piece_state_transition (from_state, to_state, from_is_terminal,
    trigger_event, guard_key, emits, note)
  VALUES ('listed','on_hold', false, 'Hold', NULL, 'PieceStateChanged', 'x') $$);

SELECT _t.must_fail('01', 'an unimplemented guard key is refused', $$
  INSERT INTO app.piece_state_transition (from_state, to_state, from_is_terminal,
    trigger_event, guard_key, emits, note)
  VALUES ('listed','retired', false, 'X', 'trust_me', 'PieceRetired', 'x') $$);

SELECT _t.must_fail('01', 'a terminal state may not demand publication', $$
  INSERT INTO app.piece_state (state, ordinal, is_terminal, requires_reason,
    requires_publication, description)
  VALUES ('archived', 99, true, true, true, 'x') $$);

SELECT _t.must_hold('01', 'the app role cannot write the state machine', $$
  SELECT NOT EXISTS (SELECT 1 FROM information_schema.role_table_grants
    WHERE table_schema='app' AND grantee='kalakar_piece_app'
      AND table_name IN ('piece_state','piece_state_transition',
                         'piece_location_transition')
      AND privilege_type IN ('INSERT','UPDATE','DELETE','TRUNCATE')) $$);

SELECT _t.must_hold('01', 'the app role can still read the matrix it obeys', $$
  SELECT EXISTS (SELECT 1 FROM information_schema.role_table_grants
    WHERE table_schema='app' AND grantee='kalakar_piece_app'
      AND table_name='piece_state_transition' AND privilege_type='SELECT') $$);

-- ===========================================================================
-- 02 · IDENTITY
-- ===========================================================================
SELECT _t.must_pass('02', 'a piece is created', $$ SELECT _t.mk_piece('001') $$);

SELECT _t.must_fail('02', 'a piece cannot be created in any state but draft', $$
  INSERT INTO app.piece (piece_id, display_id, artisan_id, craft_id, cluster_id,
    stock_posture, state)
  VALUES ('01912f4c-0000-7000-8000-000000000902','piece_902',
    '01912f4c-0000-7000-8000-0000000000a1','01912f4c-0000-7000-8000-0000000000c1',
    '01912f4c-0000-7000-8000-0000000000e1','village_held','listed') $$);

SELECT _t.must_fail('02', 'a display ID without its prefix is refused', $$
  INSERT INTO app.piece (piece_id, display_id, artisan_id, craft_id, cluster_id,
    stock_posture)
  VALUES ('01912f4c-0000-7000-8000-000000000903','obj_903',
    '01912f4c-0000-7000-8000-0000000000a1','01912f4c-0000-7000-8000-0000000000c1',
    '01912f4c-0000-7000-8000-0000000000e1','village_held') $$);

SELECT _t.must_fail('02', 'a duplicate display ID is refused', $$
  INSERT INTO app.piece (piece_id, display_id, artisan_id, craft_id, cluster_id,
    stock_posture)
  VALUES ('01912f4c-0000-7000-8000-000000000904','piece_001',
    '01912f4c-0000-7000-8000-0000000000a1','01912f4c-0000-7000-8000-0000000000c1',
    '01912f4c-0000-7000-8000-0000000000e1','village_held') $$);

SELECT _t.must_fail('02', 'the display ID cannot be changed', $$
  UPDATE app.piece SET display_id = 'piece_renamed'
  WHERE display_id = 'piece_001' $$);

SELECT _t.must_pass('02', 'a verification reference is set once', $$
  UPDATE app.piece SET verification_ref = '7K4M2XQR8B3T'
  WHERE display_id = 'piece_001' $$);

SELECT _t.must_fail('02', 'the verification reference cannot then be changed', $$
  UPDATE app.piece SET verification_ref = 'AAAA1111BBBB'
  WHERE display_id = 'piece_001' $$);

SELECT _t.must_fail('02', 'the verification reference cannot be cleared', $$
  UPDATE app.piece SET verification_ref = NULL
  WHERE display_id = 'piece_001' $$);

SELECT _t.must_pass('02', 'a second piece exists', $$ SELECT _t.mk_piece('002') $$);

SELECT _t.must_fail('02', 'two pieces cannot share a verification reference', $$
  UPDATE app.piece SET verification_ref = '7K4M2XQR8B3T'
  WHERE display_id = 'piece_002' $$);

-- ===========================================================================
-- 03 · MONEY  (DM-00 §05)
-- ===========================================================================
SELECT _t.must_fail('03', 'a payout with paise is refused', $$
  UPDATE app.piece SET agreed_payout_minor = 185050,
    payout_rate_version_ref = '01912f4c-0000-7000-8000-0000000000b2'
  WHERE display_id = 'piece_001' $$);

SELECT _t.must_fail('03', 'a shop price with paise is refused', $$
  UPDATE app.piece SET shop_price_minor = 249999,
    pricing_rule_version_ref = '01912f4c-0000-7000-8000-0000000000b1'
  WHERE display_id = 'piece_001' $$);

SELECT _t.must_fail('03', 'an unpinned payout is refused', $$
  UPDATE app.piece SET agreed_payout_minor = 80000
  WHERE display_id = 'piece_001' $$);

SELECT _t.must_fail('03', 'an unpinned price is refused', $$
  UPDATE app.piece SET shop_price_minor = 240000
  WHERE display_id = 'piece_001' $$);

SELECT _t.must_fail('03', 'a price below the agreed payout is refused', $$
  UPDATE app.piece SET agreed_payout_minor = 80000,
    payout_rate_version_ref = '01912f4c-0000-7000-8000-0000000000b2',
    shop_price_minor = 50000,
    pricing_rule_version_ref = '01912f4c-0000-7000-8000-0000000000b1'
  WHERE display_id = 'piece_001' $$);

SELECT _t.must_fail('03', 'a zero payout is refused; null means not yet agreed', $$
  UPDATE app.piece SET agreed_payout_minor = 0,
    payout_rate_version_ref = '01912f4c-0000-7000-8000-0000000000b2'
  WHERE display_id = 'piece_001' $$);

SELECT _t.must_fail('03', 'a two-letter currency code is refused', $$
  UPDATE app.piece SET currency_code = 'IN' WHERE display_id = 'piece_001' $$);

-- ===========================================================================
-- 04 · PUBLICATION PREREQUISITES
-- ===========================================================================
SELECT _t.must_pass('04', 'a piece is documented', $$
  UPDATE app.piece SET
    primary_asset_ref = '01912f4c-0000-7000-8000-0000000000f1',
    shop_price_minor = 240000,
    pricing_rule_version_ref = '01912f4c-0000-7000-8000-0000000000b1',
    agreed_payout_minor = 80000,
    payout_rate_version_ref = '01912f4c-0000-7000-8000-0000000000b2',
    state = 'documented'
  WHERE display_id = 'piece_002' $$);

SELECT _t.must_fail('04', 'listing without a verification reference is refused', $$
  UPDATE app.piece SET state = 'listed' WHERE display_id = 'piece_002' $$);

SELECT _t.must_pass('04', 'the reference arrives from SVC-04', $$
  UPDATE app.piece SET verification_ref = 'B7Q2K9M4X1TC'
  WHERE display_id = 'piece_002' $$);

SELECT _t.must_fail('04', 'listing without a photograph is refused', $$
  UPDATE app.piece SET primary_asset_ref = NULL, state = 'listed'
  WHERE display_id = 'piece_002' $$);

SELECT _t.must_fail('04', 'listing without a price is refused', $$
  UPDATE app.piece SET shop_price_minor = NULL,
    pricing_rule_version_ref = NULL, state = 'listed'
  WHERE display_id = 'piece_002' $$);

-- Revision 1.1 (DM-15 §11): a fourth prerequisite, Media's approval of the
-- photograph actually on the piece, recorded from AssetApproved.
SELECT _t.must_fail_by('R', 'R01 listing with an unapproved photograph is refused', $$
  UPDATE app.piece SET state = 'listed' WHERE display_id = 'piece_002' $$,
  'piece_listed_asset_approved');

SELECT _t.must_fail_by('R', 'R02 an approval of another asset is refused', $$
  UPDATE app.piece SET primary_asset_approved_id = '01912f4c-0000-7000-8000-0000000000f2',
    primary_asset_approval_event_id = '01a1c3b8-5540-7000-8000-00000000a502'
  WHERE display_id = 'piece_002' $$, 'piece_asset_approval_is_current');

SELECT _t.must_fail_by('R', 'R03 an approval that cites no event is refused', $$
  UPDATE app.piece SET primary_asset_approved_id = '01912f4c-0000-7000-8000-0000000000f1'
  WHERE display_id = 'piece_002' $$, 'piece_asset_approval_has_event');

SELECT _t.must_fail_by('R', 'R04 an event that approved nothing is refused', $$
  UPDATE app.piece SET primary_asset_approval_event_id = '01a1c3b8-5540-7000-8000-00000000a502'
  WHERE display_id = 'piece_002' $$, 'piece_asset_event_has_approval');

SELECT _t.must_pass('R', 'R05 AssetApproved is recorded for the photograph', $$
  UPDATE app.piece SET primary_asset_approved_id = '01912f4c-0000-7000-8000-0000000000f1',
    primary_asset_approval_event_id = '01a1c3b8-5540-7000-8000-00000000a501'
  WHERE display_id = 'piece_002' $$);

SELECT _t.must_pass('04', 'with all three, the piece lists', $$
  UPDATE app.piece SET state = 'listed' WHERE display_id = 'piece_002' $$);

-- ===========================================================================
-- 05 · THE STATE MACHINE
-- ===========================================================================
SELECT _t.must_pass('05', 'a third piece is listed', $$
  SELECT _t.list_piece(_t.mk_piece('003'), 'C3M8P2W6R5NK') $$);

SELECT _t.must_fail('05', 'draft cannot jump to sold', $$
  UPDATE app.piece SET state = 'sold' WHERE display_id = 'piece_001' $$);

SELECT _t.must_fail('05', 'listed cannot jump to delivered', $$
  UPDATE app.piece SET state = 'delivered' WHERE display_id = 'piece_003' $$);

SELECT _t.must_fail('05', 'listed cannot jump to dispatched', $$
  UPDATE app.piece SET state = 'dispatched' WHERE display_id = 'piece_003' $$);

SELECT _t.must_fail('05', 'a piece cannot be reserved without a reservation', $$
  UPDATE app.piece SET state = 'reserved' WHERE display_id = 'piece_003' $$);

SELECT _t.must_fail('05', 'a reservation without its causing event is refused', $$
  UPDATE app.piece SET state = 'reserved',
    reservation_ref = '01912f4c-0000-7000-8000-0000000000d1'
  WHERE display_id = 'piece_003' $$);

SELECT _t.must_pass('05', 'SVC-08 reserves it, citing the event that did so', $$
  UPDATE app.piece SET state = 'reserved',
    reservation_ref = '01912f4c-0000-7000-8000-0000000000d1',
    availability_event_id = '01912f4c-0000-7000-8000-000000000e01',
    availability_event_seq = 1
  WHERE display_id = 'piece_003' $$);

SELECT _t.must_fail('05', 'confirming a sale without a new event is refused', $$
  UPDATE app.piece SET state = 'sold' WHERE display_id = 'piece_003' $$);

SELECT _t.must_fail('05', 'the mirror sequence cannot go backwards', $$
  UPDATE app.piece SET availability_event_seq = 0
  WHERE display_id = 'piece_003' $$);

SELECT _t.must_pass('05', 'ReservationConfirmed sells it', $$
  UPDATE app.piece SET state = 'sold',
    availability_event_id = '01912f4c-0000-7000-8000-000000000e02',
    availability_event_seq = 2
  WHERE display_id = 'piece_003' $$);

SELECT _t.must_fail('05', 'a sold piece cannot drop its reservation reference', $$
  UPDATE app.piece SET reservation_ref = NULL
  WHERE display_id = 'piece_003' $$);

SELECT _t.must_pass('05', 'a fourth piece is listed then reserved', $$
  SELECT _t.list_piece(_t.mk_piece('004'), 'D4N9Q3X7S6PL');
  UPDATE app.piece SET state = 'reserved',
    reservation_ref = '01912f4c-0000-7000-8000-0000000000d2',
    availability_event_id = '01912f4c-0000-7000-8000-000000000e03',
    availability_event_seq = 1
  WHERE display_id = 'piece_004' $$);

SELECT _t.must_fail('05', 'releasing without clearing the reservation is refused', $$
  UPDATE app.piece SET state = 'listed',
    availability_event_id = '01912f4c-0000-7000-8000-000000000e04',
    availability_event_seq = 2
  WHERE display_id = 'piece_004' $$);

SELECT _t.must_pass('05', 'ReservationExpired returns it to the catalogue', $$
  UPDATE app.piece SET state = 'listed', reservation_ref = NULL,
    availability_event_id = '01912f4c-0000-7000-8000-000000000e04',
    availability_event_seq = 2
  WHERE display_id = 'piece_004' $$);

-- ===========================================================================
-- 06 · D-25 — EVERY PIECE PASSES THROUGH THE HUB
-- ===========================================================================
SELECT _t.must_pass('06', 'the sold piece enters fulfilment', $$
  UPDATE app.piece SET state = 'in_fulfilment' WHERE display_id = 'piece_003' $$);

SELECT _t.must_fail('06', 'dispatch from the village is refused', $$
  UPDATE app.piece SET state = 'dispatched' WHERE display_id = 'piece_003' $$);

SELECT _t.must_pass('06', 'the piece travels to the hub', $$
  SELECT _t.to_hub('01912f4c-0000-7000-8000-000000000003') $$);

SELECT _t.must_hold('06', 'arriving at the hub records that it happened', $$
  SELECT has_been_at_hub FROM app.piece WHERE display_id = 'piece_003' $$);

SELECT _t.must_fail('06', 'the hub history cannot be erased', $$
  UPDATE app.piece SET has_been_at_hub = false
  WHERE display_id = 'piece_003' $$);

SELECT _t.must_pass('06', 'now it dispatches, and is delivered', $$
  UPDATE app.piece SET location = 'with_courier' WHERE display_id = 'piece_003';
  UPDATE app.piece SET state = 'dispatched' WHERE display_id = 'piece_003';
  UPDATE app.piece SET location = 'with_customer' WHERE display_id = 'piece_003';
  UPDATE app.piece SET state = 'delivered' WHERE display_id = 'piece_003' $$);

-- ===========================================================================
-- 07 · THE LOCATION AXIS
-- ===========================================================================
SELECT _t.must_fail('07', 'a village piece cannot teleport to a customer', $$
  UPDATE app.piece SET location = 'with_customer'
  WHERE display_id = 'piece_004' $$);

SELECT _t.must_fail('07', 'the hub is not reachable from the village directly', $$
  UPDATE app.piece SET location = 'at_hub' WHERE display_id = 'piece_004' $$);

SELECT _t.must_fail('07', 'a lost piece cannot re-enter the inbound leg', $$
  UPDATE app.piece SET location = 'unknown' WHERE display_id = 'piece_002';
  UPDATE app.piece SET location = 'in_transit_inbound'
  WHERE display_id = 'piece_002' $$);

SELECT _t.must_pass('07', 'a lost piece can be found at the hub', $$
  UPDATE app.piece SET location = 'unknown' WHERE display_id = 'piece_002';
  UPDATE app.piece SET location = 'at_hub' WHERE display_id = 'piece_002' $$);

SELECT _t.must_hold('07', 'no state value names a place', $$
  SELECT NOT EXISTS (SELECT 1 FROM app.piece_state s
    WHERE s.state IN (SELECT from_location FROM app.piece_location_transition)) $$);

-- ===========================================================================
-- 08 · REJECTION, AND THE REWORK CYCLE
-- ===========================================================================
SELECT _t.must_pass('08', 'a fifth piece reaches the hub and fails inspection', $$
  SELECT _t.list_piece(_t.mk_piece('005'), 'E5P1R4Y8T7QM');
  SELECT _t.to_hub('01912f4c-0000-7000-8000-000000000005');
  UPDATE app.piece SET state = 'documented' WHERE display_id = 'piece_005' $$);

SELECT _t.must_fail('08', 'a rejection without a reason code is refused', $$
  UPDATE app.piece SET state = 'rejected' WHERE display_id = 'piece_005' $$);

SELECT _t.must_fail('08', 'a free-text reason is refused', $$
  UPDATE app.piece SET state = 'rejected',
    state_reason_code = 'material was wrong' WHERE display_id = 'piece_005' $$);

SELECT _t.must_pass('08', 'a rejection with a registered code is accepted', $$
  UPDATE app.piece SET state = 'rejected',
    state_reason_code = 'QC.MATERIAL_MISMATCH' WHERE display_id = 'piece_005' $$);

SELECT _t.must_fail('08', 'a rejected piece can never be relisted directly', $$
  UPDATE app.piece SET state = 'listed' WHERE display_id = 'piece_005' $$);

SELECT _t.must_fail('08', 'rework without the object going home is refused', $$
  UPDATE app.piece SET state = 'documented' WHERE display_id = 'piece_005' $$);

SELECT _t.must_fail('08', 'going home is not enough; it must arrive again', $$
  UPDATE app.piece SET location = 'in_transit_return'
  WHERE display_id = 'piece_005';
  UPDATE app.piece SET location = 'with_artisan' WHERE display_id = 'piece_005';
  UPDATE app.piece SET state = 'documented' WHERE display_id = 'piece_005' $$);

SELECT _t.must_pass('08', 'home, back on a batch, and rework is accepted', $$
  UPDATE app.piece SET location = 'in_transit_return'
  WHERE display_id = 'piece_005';
  UPDATE app.piece SET location = 'with_artisan' WHERE display_id = 'piece_005';
  UPDATE app.piece SET location = 'in_transit_inbound'
  WHERE display_id = 'piece_005';
  UPDATE app.piece SET location = 'at_hub' WHERE display_id = 'piece_005';
  UPDATE app.piece SET state = 'documented' WHERE display_id = 'piece_005' $$);

SELECT _t.must_hold('08', 'the reworked piece kept its identity and reference', $$
  SELECT verification_ref = 'E5P1R4Y8T7QM'
  FROM app.piece WHERE display_id = 'piece_005' $$);

SELECT _t.must_pass('08', 'an unsold piece is retired with a reason', $$
  UPDATE app.piece SET state = 'retired', state_reason_code = 'PIECE.WITHDRAWN'
  WHERE display_id = 'piece_004' $$);

SELECT _t.must_fail('08', 'a retired piece has no way out', $$
  UPDATE app.piece SET state = 'listed' WHERE display_id = 'piece_004' $$);

SELECT _t.must_fail('08', 'not even to written_off', $$
  UPDATE app.piece SET state = 'written_off',
    state_reason_code = 'PIECE.LOST' WHERE display_id = 'piece_004' $$);

SELECT _t.must_fail('08', 'the pinned state rules cannot be tampered with', $$
  UPDATE app.piece SET state_requires_publication = false
  WHERE display_id = 'piece_003' $$);

SELECT _t.must_pass('08', 'a delivered piece comes back and is inspected', $$
  UPDATE app.piece SET location = 'in_transit_return'
  WHERE display_id = 'piece_003';
  UPDATE app.piece SET location = 'at_hub' WHERE display_id = 'piece_003';
  UPDATE app.piece SET state = 'returned',
    state_reason_code = 'RET.CHANGED_MIND' WHERE display_id = 'piece_003' $$);

SELECT _t.must_pass('08', 'and is relisted as the same object', $$
  UPDATE app.piece SET state = 'listed', reservation_ref = NULL,
    state_reason_code = NULL WHERE display_id = 'piece_003' $$);

SELECT _t.must_hold('08', 'the relisted piece kept its original reference', $$
  SELECT verification_ref = 'C3M8P2W6R5NK'
  FROM app.piece WHERE display_id = 'piece_003' $$);

-- ===========================================================================
-- 09 · SIBLING SETS
-- ===========================================================================
SELECT _t.must_pass('09', 'a sibling set is created', $$
  INSERT INTO app.sibling_set (sibling_set_id, display_id, artisan_id, craft_id,
    design_label, shop_price_minor, currency_code, is_synthetic)
  VALUES ('01912f4c-0000-7000-8000-000000005501', 'sibset_s01',
    '01912f4c-0000-7000-8000-0000000000a1',
    '01912f4c-0000-7000-8000-0000000000c1',
    'Kullu brass bell, small', 240000, 'INR', false) $$);

SELECT _t.must_pass('09', 'two pieces join it', $$
  SELECT _t.list_piece(_t.mk_piece('011'), 'F6Q2S5Z9V8RN');
  SELECT _t.list_piece(_t.mk_piece('012'), 'G7R3T6A1W9SP');
  UPDATE app.piece SET sibling_set_id = '01912f4c-0000-7000-8000-000000005501'
  WHERE display_id IN ('piece_011','piece_012') $$);

SELECT _t.must_fail('09', 'a piece by another maker cannot join', $$
  SELECT _t.list_piece(
    _t.mk_piece('013', '01912f4c-0000-7000-8000-0000000000a2'), 'H8S4U7B2X1TQ');
  UPDATE app.piece SET sibling_set_id = '01912f4c-0000-7000-8000-000000005501'
  WHERE display_id = 'piece_013' $$);

SELECT _t.must_fail('09', 'a piece of another craft cannot join', $$
  SELECT _t.list_piece(
    _t.mk_piece('014', NULL, '01912f4c-0000-7000-8000-0000000000c2'),
    'J9T5V8C3Y2UR');
  UPDATE app.piece SET sibling_set_id = '01912f4c-0000-7000-8000-000000005501'
  WHERE display_id = 'piece_014' $$);

SELECT _t.must_fail('09', 'a piece at another price cannot join', $$
  SELECT _t.list_piece(_t.mk_piece('015'), 'K1U6W9D4Z3VS', 300000);
  UPDATE app.piece SET sibling_set_id = '01912f4c-0000-7000-8000-000000005501'
  WHERE display_id = 'piece_015' $$);

SELECT _t.must_fail('09', 'an unpriced piece cannot join a quantity listing', $$
  SELECT _t.mk_piece('016');
  UPDATE app.piece SET sibling_set_id = '01912f4c-0000-7000-8000-000000005501'
  WHERE display_id = 'piece_016' $$);

SELECT _t.must_fail('09', 'a real piece cannot join a synthetic canary set', $$
  INSERT INTO app.sibling_set (sibling_set_id, display_id, artisan_id, craft_id,
    design_label, shop_price_minor, currency_code, is_synthetic)
  VALUES ('01912f4c-0000-7000-8000-000000005502', 'sibset_s02',
    '01912f4c-0000-7000-8000-0000000000a1',
    '01912f4c-0000-7000-8000-0000000000c1',
    'Canary bell', 240000, 'INR', true);
  UPDATE app.piece SET sibling_set_id = '01912f4c-0000-7000-8000-000000005502'
  WHERE display_id = 'piece_011' $$);

SELECT _t.must_fail('09', 'a synthetic piece cannot join a real set', $$
  SELECT _t.list_piece(_t.mk_piece('017', NULL, NULL, true), 'L2V7X1E5A4WT');
  UPDATE app.piece SET sibling_set_id = '01912f4c-0000-7000-8000-000000005501'
  WHERE display_id = 'piece_017' $$);

SELECT _t.must_pass('09', 'repricing the set cascades to every member', $$
  UPDATE app.sibling_set SET shop_price_minor = 260000
  WHERE display_id = 'sibset_s01' $$);

SELECT _t.must_hold('09', 'both members now carry the new price', $$
  SELECT count(*) = 2 FROM app.piece
  WHERE sibling_set_id = '01912f4c-0000-7000-8000-000000005501'
    AND shop_price_minor = 260000 $$);

SELECT _t.must_fail('09', 'repricing one member alone is refused', $$
  UPDATE app.piece SET shop_price_minor = 280000
  WHERE display_id = 'piece_011' $$);

SELECT _t.must_pass('09', 'leaving the set first is how a member is repriced', $$
  UPDATE app.piece SET sibling_set_id = NULL WHERE display_id = 'piece_011';
  UPDATE app.piece SET shop_price_minor = 280000
  WHERE display_id = 'piece_011' $$);

SELECT _t.must_fail('09', 'a set price with paise is refused', $$
  UPDATE app.sibling_set SET shop_price_minor = 260050
  WHERE display_id = 'sibset_s01' $$);

SELECT _t.must_hold('09', 'no member count is stored anywhere in this database', $$
  SELECT NOT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'app'
      AND (column_name LIKE '%available%' OR column_name LIKE '%member_count%'
           OR column_name LIKE '%quantity%')) $$);

-- ===========================================================================
-- 10 · HOLD CLASSIFICATION  (the four hub-hold rules)
-- ===========================================================================
SELECT _t.must_fail('10', 'two overlapping active rule versions are refused', $$
  INSERT INTO app.rule_version (rule_version_id, rule_set, version_no,
    effective_from, effective_to, body, status, created_by, approved_by)
  VALUES ('01912f4c-0000-7000-8000-00000000fa01','hold.rules',1,
    '2026-08-01+05:30', NULL,
    '{"precedence":["corporate_stock","high_value","fragile"]}',
    'active','user_a','user_b');
  INSERT INTO app.rule_version (rule_version_id, rule_set, version_no,
    effective_from, effective_to, body, status, created_by, approved_by)
  VALUES ('01912f4c-0000-7000-8000-00000000fa02','hold.rules',2,
    '2026-09-01+05:30', NULL, '{}', 'active','user_a','user_b') $$);

SELECT _t.must_fail('10', 'an active rule version with no approver is refused', $$
  INSERT INTO app.rule_version (rule_version_id, rule_set, version_no,
    effective_from, body, status, created_by)
  VALUES ('01912f4c-0000-7000-8000-00000000fa03','hold.rules',3,
    '2026-08-01+05:30', '{}', 'active','user_a') $$);

SELECT _t.must_pass('10', 'version 1 of hold.rules is activated', $$
  INSERT INTO app.rule_version (rule_version_id, rule_set, version_no,
    effective_from, effective_to, body, status, created_by, approved_by)
  VALUES ('01912f4c-0000-7000-8000-00000000fa01','hold.rules',1,
    '2026-08-01+05:30', NULL,
    '{"precedence":["corporate_stock","high_value","fragile","proven_seller"]}',
    'active','user_a','user_b') $$);

SELECT _t.must_fail('10', 'a hub-held piece with no rule is refused', $$
  UPDATE app.piece SET stock_posture = 'hub_held'
  WHERE display_id = 'piece_012' $$);

SELECT _t.must_fail('10', 'a village-held piece with a hold rule is refused', $$
  UPDATE app.piece SET hold_rule = 'fragile',
    hold_rule_version_ref = '01912f4c-0000-7000-8000-00000000fa01'
  WHERE display_id = 'piece_012' $$);

SELECT _t.must_fail('10', 'a hold rule with no pinned version is refused', $$
  UPDATE app.piece SET stock_posture = 'hub_held', hold_rule = 'fragile'
  WHERE display_id = 'piece_012' $$);

SELECT _t.must_fail('10', 'an invented hold rule is refused', $$
  UPDATE app.piece SET stock_posture = 'hub_held', hold_rule = 'looks_nice',
    hold_rule_version_ref = '01912f4c-0000-7000-8000-00000000fa01'
  WHERE display_id = 'piece_012' $$);

SELECT _t.must_pass('10', 'hub-held, first matching rule, version pinned', $$
  UPDATE app.piece SET stock_posture = 'hub_held', hold_rule = 'high_value',
    hold_rule_version_ref = '01912f4c-0000-7000-8000-00000000fa01'
  WHERE display_id = 'piece_012' $$);

SELECT _t.must_fail('10', 'the pinned version cannot point at nothing', $$
  UPDATE app.piece SET hold_rule_version_ref =
    '01912f4c-0000-7000-8000-00000000fa09' WHERE display_id = 'piece_012' $$);

-- ===========================================================================
-- 11 · THE QR TAG  (it carries no identifier of its own)
-- ===========================================================================
SELECT _t.must_pass('11', 'a tag is printed at intake', $$
  INSERT INTO app.piece_tag (piece_tag_id, piece_id, tag_seq, status, printed_by)
  VALUES ('01912f4c-0000-7000-8000-000000007a01',
    '01912f4c-0000-7000-8000-000000000003', 1, 'active', 'user_hub1') $$);

SELECT _t.must_fail('11', 'a second live tag on one object is refused', $$
  INSERT INTO app.piece_tag (piece_tag_id, piece_id, tag_seq, status, printed_by)
  VALUES ('01912f4c-0000-7000-8000-000000007a02',
    '01912f4c-0000-7000-8000-000000000003', 2, 'active', 'user_hub1') $$);

SELECT _t.must_fail('11', 'an active tag cannot carry a retirement time', $$
  UPDATE app.piece_tag SET retired_at = clock_timestamp(),
    retired_reason_code = 'TAG.WATER_DAMAGE'
  WHERE piece_tag_id = '01912f4c-0000-7000-8000-000000007a01' $$);

SELECT _t.must_fail('11', 'retiring a tag without a reason is refused', $$
  UPDATE app.piece_tag SET status = 'damaged', retired_at = clock_timestamp()
  WHERE piece_tag_id = '01912f4c-0000-7000-8000-000000007a01' $$);

SELECT _t.must_pass('11', 'a damaged tag is retired and reprinted', $$
  UPDATE app.piece_tag SET status = 'damaged', retired_at = clock_timestamp(),
    retired_reason_code = 'TAG.WATER_DAMAGE'
  WHERE piece_tag_id = '01912f4c-0000-7000-8000-000000007a01';
  INSERT INTO app.piece_tag (piece_tag_id, piece_id, tag_seq, status, printed_by)
  VALUES ('01912f4c-0000-7000-8000-000000007a03',
    '01912f4c-0000-7000-8000-000000000003', 2, 'active', 'user_hub1') $$);

SELECT _t.must_hold('11', 'the reprint resolves to the same reference', $$
  SELECT count(DISTINCT p.verification_ref) = 1 FROM app.piece_tag t
  JOIN app.piece p ON p.piece_id = t.piece_id
  WHERE t.piece_id = '01912f4c-0000-7000-8000-000000000003' $$);

SELECT _t.must_fail('11', 'a tag cannot exist without its object', $$
  INSERT INTO app.piece_tag (piece_tag_id, piece_id, tag_seq, status, printed_by)
  VALUES ('01912f4c-0000-7000-8000-000000007a04',
    '01912f4c-0000-7000-8000-000000009999', 1, 'active', 'user_hub1') $$);

-- ===========================================================================
-- 12 · FIELD-OBSERVED READY REPORTS
-- ===========================================================================
SELECT _t.must_pass('12', 'a coordinator confirms for an artisan (F-02)', $$
  INSERT INTO app.piece_ready_report (piece_ready_report_id, piece_id, report_seq,
    is_confirmed, cluster_id, actor, on_behalf_of, observation_confidence,
    occurred_at, client_occurred_at, clock_offset_ms, recorded_at)
  VALUES ('01912f4c-0000-7000-8000-000000008b01',
    '01912f4c-0000-7000-8000-000000000005', 1, true,
    '01912f4c-0000-7000-8000-0000000000e1', 'user_coord1', 'artisan_01J7X9PD4Q',
    'reported', '2026-08-04T09:12:00Z', '2026-08-04T09:07:41Z', 259000,
    '2026-08-05T06:40:11Z') $$);

SELECT _t.must_fail('12', 'a report outside the 72-hour skew window is refused', $$
  INSERT INTO app.piece_ready_report (piece_ready_report_id, piece_id, report_seq,
    is_confirmed, cluster_id, actor, observation_confidence,
    occurred_at, client_occurred_at, clock_offset_ms, recorded_at)
  VALUES ('01912f4c-0000-7000-8000-000000008b02',
    '01912f4c-0000-7000-8000-000000000005', 2, true,
    '01912f4c-0000-7000-8000-0000000000e1', 'user_coord1', 'reported',
    '2026-07-28T09:12:00Z', '2026-07-28T09:00:00Z', 0,
    '2026-08-05T06:40:11Z') $$);

SELECT _t.must_fail('12', 'reported confidence without a device time is refused', $$
  INSERT INTO app.piece_ready_report (piece_ready_report_id, piece_id, report_seq,
    is_confirmed, cluster_id, actor, observation_confidence, occurred_at)
  VALUES ('01912f4c-0000-7000-8000-000000008b03',
    '01912f4c-0000-7000-8000-000000000005', 3, true,
    '01912f4c-0000-7000-8000-0000000000e1', 'user_coord1', 'reported',
    clock_timestamp()) $$);

SELECT _t.must_fail('12', 'confirmed confidence with a device time is refused', $$
  INSERT INTO app.piece_ready_report (piece_ready_report_id, piece_id, report_seq,
    is_confirmed, cluster_id, actor, observation_confidence, occurred_at,
    client_occurred_at, clock_offset_ms)
  VALUES ('01912f4c-0000-7000-8000-000000008b04',
    '01912f4c-0000-7000-8000-000000000005', 4, true,
    '01912f4c-0000-7000-8000-0000000000e1', 'user_coord1', 'confirmed',
    clock_timestamp(), clock_timestamp(), 12) $$);

SELECT _t.must_fail('12', 'not-ready without a reason code is refused', $$
  INSERT INTO app.piece_ready_report (piece_ready_report_id, piece_id, report_seq,
    is_confirmed, cluster_id, actor, observation_confidence, occurred_at)
  VALUES ('01912f4c-0000-7000-8000-000000008b05',
    '01912f4c-0000-7000-8000-000000000005', 5, false,
    '01912f4c-0000-7000-8000-0000000000e1', 'user_coord1', 'confirmed',
    clock_timestamp()) $$);

SELECT _t.must_fail('12', 'an unattributable report is refused', $$
  INSERT INTO app.piece_ready_report (piece_ready_report_id, piece_id, report_seq,
    is_confirmed, cluster_id, actor, observation_confidence, occurred_at)
  VALUES ('01912f4c-0000-7000-8000-000000008b06',
    '01912f4c-0000-7000-8000-000000000005', 6, true,
    '01912f4c-0000-7000-8000-0000000000e1', 'someone', 'confirmed',
    clock_timestamp()) $$);

SELECT _t.must_fail('12', 'a duplicate report sequence is refused', $$
  INSERT INTO app.piece_ready_report (piece_ready_report_id, piece_id, report_seq,
    is_confirmed, cluster_id, actor, observation_confidence, occurred_at)
  VALUES ('01912f4c-0000-7000-8000-000000008b07',
    '01912f4c-0000-7000-8000-000000000005', 1, true,
    '01912f4c-0000-7000-8000-0000000000e1', 'user_coord1', 'confirmed',
    clock_timestamp()) $$);

-- ===========================================================================
-- 13 · CONDITION EVIDENCE
-- ===========================================================================
SELECT _t.must_pass('13', 'an intake note is recorded', $$
  INSERT INTO app.piece_condition_note (condition_note_id, piece_id, note_seq,
    note_type, severity, reason_code, recorded_by, occurred_at)
  VALUES ('01912f4c-0000-7000-8000-000000009c01',
    '01912f4c-0000-7000-8000-000000000005', 1, 'intake', 'none',
    'COND.AS_EXPECTED', 'user_hub1', clock_timestamp()) $$);

SELECT _t.must_fail('13', 'damage claimed without a photograph is refused', $$
  INSERT INTO app.piece_condition_note (condition_note_id, piece_id, note_seq,
    note_type, severity, reason_code, recorded_by, occurred_at)
  VALUES ('01912f4c-0000-7000-8000-000000009c02',
    '01912f4c-0000-7000-8000-000000000005', 2, 'damage', 'major',
    'COND.CHIPPED_RIM', 'user_hub1', clock_timestamp()) $$);

SELECT _t.must_fail('13', 'natural variation cannot be graded as a defect', $$
  INSERT INTO app.piece_condition_note (condition_note_id, piece_id, note_seq,
    note_type, severity, reason_code, recorded_by, occurred_at)
  VALUES ('01912f4c-0000-7000-8000-000000009c03',
    '01912f4c-0000-7000-8000-000000000005', 3, 'natural_variation', 'minor',
    'COND.WEAVE_VARIATION', 'user_hub1', clock_timestamp()) $$);

SELECT _t.must_fail('13', 'a free-text reason is refused', $$
  INSERT INTO app.piece_condition_note (condition_note_id, piece_id, note_seq,
    note_type, severity, reason_code, recorded_by, occurred_at)
  VALUES ('01912f4c-0000-7000-8000-000000009c04',
    '01912f4c-0000-7000-8000-000000000005', 4, 'intake', 'cosmetic',
    'small scratch on the base', 'user_hub1', clock_timestamp()) $$);

SELECT _t.must_fail('13', 'a note cannot supersede itself', $$
  INSERT INTO app.piece_condition_note (condition_note_id, piece_id, note_seq,
    note_type, severity, reason_code, recorded_by, occurred_at,
    supersedes_note_id)
  VALUES ('01912f4c-0000-7000-8000-000000009c05',
    '01912f4c-0000-7000-8000-000000000005', 5, 'intake', 'none',
    'COND.AS_EXPECTED', 'user_hub1', clock_timestamp(),
    '01912f4c-0000-7000-8000-000000009c05') $$);

SELECT _t.must_fail('13', 'a correction cannot cite a note on another object', $$
  INSERT INTO app.piece_condition_note (condition_note_id, piece_id, note_seq,
    note_type, severity, reason_code, recorded_by, occurred_at,
    supersedes_note_id)
  VALUES ('01912f4c-0000-7000-8000-000000009c06',
    '01912f4c-0000-7000-8000-000000000003', 1, 'intake', 'none',
    'COND.AS_EXPECTED', 'user_hub1', clock_timestamp(),
    '01912f4c-0000-7000-8000-000000009c01') $$);

SELECT _t.must_pass('13', 'a correction on the same object is accepted', $$
  INSERT INTO app.piece_condition_note (condition_note_id, piece_id, note_seq,
    note_type, severity, reason_code, recorded_by, occurred_at,
    supersedes_note_id)
  VALUES ('01912f4c-0000-7000-8000-000000009c07',
    '01912f4c-0000-7000-8000-000000000005', 6, 'intake', 'cosmetic',
    'COND.MISATTRIBUTED', 'user_hub2', clock_timestamp(),
    '01912f4c-0000-7000-8000-000000009c01') $$);

-- ===========================================================================
-- 14 · APPEND-ONLY, IN BOTH DIRECTIONS  (DM-00 §11, Appendix A)
-- ===========================================================================
SELECT _t.must_fail('14', 'UPDATE naming the ready-report parent is refused', $$
  UPDATE app.piece_ready_report SET is_confirmed = false
  WHERE piece_id = '01912f4c-0000-7000-8000-000000000005' $$);

SELECT _t.must_fail('14', 'DELETE naming the ready-report parent is refused', $$
  DELETE FROM app.piece_ready_report
  WHERE piece_id = '01912f4c-0000-7000-8000-000000000005' $$);

SELECT _t.must_fail('14', 'UPDATE naming the condition-note parent is refused', $$
  UPDATE app.piece_condition_note SET severity = 'none'
  WHERE piece_id = '01912f4c-0000-7000-8000-000000000005' $$);

SELECT _t.must_fail('14', 'DELETE naming the condition-note parent is refused', $$
  DELETE FROM app.piece_condition_note
  WHERE piece_id = '01912f4c-0000-7000-8000-000000000005' $$);

SELECT _t.must_fail('14', 'UPDATE naming a partition directly is refused', $$
  DO $x$ DECLARE r text;
  BEGIN
    SELECT c.relname INTO r FROM pg_class c JOIN pg_inherits i
      ON i.inhrelid = c.oid
    WHERE i.inhparent = 'app.piece_condition_note'::regclass LIMIT 1;
    EXECUTE format('UPDATE app.%I SET severity = ''none''', r);
  END $x$ $$);

SELECT _t.must_fail('14', 'DELETE naming a partition directly is refused', $$
  DO $x$ DECLARE r text;
  BEGIN
    SELECT c.relname INTO r FROM pg_class c JOIN pg_inherits i
      ON i.inhrelid = c.oid
    WHERE i.inhparent = 'app.piece_ready_report'::regclass LIMIT 1;
    EXECUTE format('DELETE FROM app.%I', r);
  END $x$ $$);

-- Gate 1 — no role that can authenticate holds a mutating privilege.
SELECT _t.must_hold('14', 'gate 1: no login role can mutate an append-only table', $$
  SELECT NOT EXISTS (
    SELECT 1 FROM information_schema.role_table_grants g
    LEFT JOIN pg_roles r ON r.rolname = g.grantee
    WHERE g.table_schema = 'app'
      AND g.privilege_type IN ('UPDATE','DELETE','TRUNCATE')
      AND g.table_name IN ('piece_ready_report','piece_condition_note')
      AND (g.grantee = 'PUBLIC' OR r.rolcanlogin)) $$);

-- Gate 2 — no append-only table is owned by a role that can log in.
SELECT _t.must_hold('14', 'gate 2: no append-only table is owned by a login role', $$
  SELECT NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'app'
      AND c.relname LIKE ANY (ARRAY['piece_ready_report%','piece_condition_note%'])
      AND r.rolcanlogin) $$);

-- Gate 3 — the whole family, parent included, carries an ENABLE ALWAYS guard.
SELECT _t.must_hold('14', 'gate 3: all 34 relations carry an ALWAYS guard', $$
  SELECT NOT EXISTS (
    SELECT c.oid FROM pg_class c
    WHERE (c.oid IN ('app.piece_ready_report'::regclass,
                     'app.piece_condition_note'::regclass)
        OR c.oid IN (SELECT i.inhrelid FROM pg_inherits i
                     WHERE i.inhparent IN ('app.piece_ready_report'::regclass,
                                           'app.piece_condition_note'::regclass)))
      AND NOT EXISTS (SELECT 1 FROM pg_trigger t
        WHERE t.tgrelid = c.oid AND t.tgenabled = 'A'
          AND NOT t.tgisinternal)) $$);

-- Gate 4 — the transition guard is present and ALWAYS. A matrix that stops
-- firing is a state machine that has quietly become advisory.
SELECT _t.must_hold('14', 'gate 4: the transition guard is ENABLE ALWAYS', $$
  SELECT EXISTS (SELECT 1 FROM pg_trigger t
    WHERE t.tgrelid = 'app.piece'::regclass
      AND t.tgname = 'piece_transition_guard'
      AND t.tgenabled = 'A' AND NOT t.tgisinternal) $$);

SELECT _t.must_hold('14', 'all sixteen partitions exist for both families', $$
  SELECT count(*) = 32 FROM pg_inherits i
  WHERE i.inhparent IN ('app.piece_ready_report'::regclass,
                        'app.piece_condition_note'::regclass) $$);

-- ===========================================================================
-- 15 · SUBMISSIONS  (D-28: schema-ready, unused at launch)
-- ===========================================================================
SELECT _t.must_pass('15', 'a submission is created', $$
  INSERT INTO app.piece_submission (submission_id, artisan_id, craft_id,
    cluster_id, status, submitted_by, proposed_payout_minor)
  VALUES ('01912f4c-0000-7000-8000-00000000ab01',
    '01912f4c-0000-7000-8000-0000000000a1',
    '01912f4c-0000-7000-8000-0000000000c1',
    '01912f4c-0000-7000-8000-0000000000e1', 'submitted',
    'user_artisan1', 80000) $$);

SELECT _t.must_fail('15', 'the submitter cannot be the reviewer', $$
  UPDATE app.piece_submission SET status = 'rejected',
    reviewed_by = 'user_artisan1', reason_code = 'SUB.NOT_ELIGIBLE'
  WHERE submission_id = '01912f4c-0000-7000-8000-00000000ab01' $$);

SELECT _t.must_fail('15', 'a decision without a reason code is refused', $$
  UPDATE app.piece_submission SET status = 'rejected', reviewed_by = 'user_ops1'
  WHERE submission_id = '01912f4c-0000-7000-8000-00000000ab01' $$);

SELECT _t.must_fail('15', 'acceptance without a created piece is refused', $$
  UPDATE app.piece_submission SET status = 'accepted', reviewed_by = 'user_ops1',
    reason_code = 'SUB.ACCEPTED'
  WHERE submission_id = '01912f4c-0000-7000-8000-00000000ab01' $$);

SELECT _t.must_pass('15', 'acceptance creates and binds a piece', $$
  SELECT _t.mk_piece('021');
  UPDATE app.piece_submission SET status = 'accepted', reviewed_by = 'user_ops1',
    reason_code = 'SUB.ACCEPTED',
    piece_id = '01912f4c-0000-7000-8000-000000000021'
  WHERE submission_id = '01912f4c-0000-7000-8000-00000000ab01' $$);

SELECT _t.must_fail('15', 'two submissions cannot claim one piece', $$
  INSERT INTO app.piece_submission (submission_id, artisan_id, craft_id,
    cluster_id, status, submitted_by, reviewed_by, reason_code, piece_id)
  VALUES ('01912f4c-0000-7000-8000-00000000ab02',
    '01912f4c-0000-7000-8000-0000000000a1',
    '01912f4c-0000-7000-8000-0000000000c1',
    '01912f4c-0000-7000-8000-0000000000e1', 'accepted', 'user_artisan1',
    'user_ops1', 'SUB.ACCEPTED', '01912f4c-0000-7000-8000-000000000021') $$);

-- ===========================================================================
-- 16 · THE OUTBOX AND DEDUP PRIMITIVES  (DM-00 §15)
-- ===========================================================================
SELECT _t.must_pass('16', 'an event is enqueued with its state change', $$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
    topic, envelope)
  VALUES ('01912f4c-0000-7000-8000-00000000ba01', 'piece', 'piece_003',
    'PieceStateChanged', 'kalakar.supply.piece.v1', '{"payload":{}}') $$);

SELECT _t.must_fail('16', 'a duplicate event ID is refused', $$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
    topic, envelope)
  VALUES ('01912f4c-0000-7000-8000-00000000ba01', 'piece', 'piece_003',
    'PieceListed', 'kalakar.supply.piece.v1', '{"payload":{}}') $$);

SELECT _t.must_fail('16', 'this service cannot publish to another topic', $$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
    topic, envelope)
  VALUES ('01912f4c-0000-7000-8000-00000000ba02', 'piece', 'piece_003',
    'PieceListed', 'kalakar.demand.order.v1', '{"payload":{}}') $$);

SELECT _t.must_fail('16', 'a row marked sent with no send time is refused', $$
  UPDATE app.outbox SET status = 'sent'
  WHERE event_id = '01912f4c-0000-7000-8000-00000000ba01' $$);

SELECT _t.must_fail('16', 'the same event cannot be processed twice by a group', $$
  INSERT INTO app.processed_event (processed_at, consumer_group, event_id, topic)
  VALUES ('2026-08-10T10:00:00+05:30', 'piece.availability-projection',
    '01a1c3b8-5540-7000-8000-00000000bb01', 'kalakar.demand.availability.v1');
  INSERT INTO app.processed_event (processed_at, consumer_group, event_id, topic)
  VALUES ('2026-08-10T10:00:00+05:30', 'piece.availability-projection',
    '01a1c3b8-5540-7000-8000-00000000bb01', 'kalakar.demand.availability.v1') $$);

SELECT _t.must_pass('16', 'two consumer groups may each process one event', $$
  INSERT INTO app.processed_event (processed_at, consumer_group, event_id, topic)
  VALUES ('2026-08-10T10:00:00+05:30', 'piece.availability-projection',
    '01a1c3b8-5540-7000-8000-00000000bb02', 'kalakar.demand.availability.v1'),
    ('2026-08-10T10:00:00+05:30', 'piece.qc-projection',
    '01a1c3b8-5540-7000-8000-00000000bb02', 'kalakar.demand.availability.v1') $$);

-- ===========================================================================
-- 17 · DIMENSIONS
-- ===========================================================================
SELECT _t.must_fail('17', 'a partial dimension set is refused', $$
  UPDATE app.piece SET length_mm = 120, width_mm = 80
  WHERE display_id = 'piece_001' $$);

SELECT _t.must_fail('17', 'a zero dimension is refused', $$
  UPDATE app.piece SET length_mm = 120, width_mm = 80, height_mm = 0
  WHERE display_id = 'piece_001' $$);

SELECT _t.must_pass('17', 'three dimensions and a weight are accepted', $$
  UPDATE app.piece SET length_mm = 120, width_mm = 80, height_mm = 95,
    weight_g = 640 WHERE display_id = 'piece_001' $$);

SELECT _t.must_hold('17', 'no volumetric weight is stored here', $$
  SELECT NOT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'app' AND column_name LIKE '%volumetric%') $$);

-- ===========================================================================
-- 18 · THE APPLICATION ROLE CAN DO ITS JOB
-- A grant matrix that refuses everything would pass every test above.
-- ===========================================================================
RESET ROLE;
GRANT USAGE ON SCHEMA _t TO kalakar_piece_app;
GRANT SELECT, INSERT ON _t.result TO kalakar_piece_app;
SET ROLE kalakar_piece_app;

SELECT _t.must_pass('18', 'the app role creates a piece', $$
  INSERT INTO app.piece (piece_id, display_id, artisan_id, craft_id, cluster_id,
    stock_posture)
  VALUES ('01912f4c-0000-7000-8000-000000000031','piece_031',
    '01912f4c-0000-7000-8000-0000000000a1','01912f4c-0000-7000-8000-0000000000c1',
    '01912f4c-0000-7000-8000-0000000000e1','village_held') $$);

SELECT _t.must_pass('18', 'the app role appends condition evidence', $$
  INSERT INTO app.piece_condition_note (condition_note_id, piece_id, note_seq,
    note_type, severity, reason_code, recorded_by, occurred_at)
  VALUES ('01912f4c-0000-7000-8000-00000000dc01',
    '01912f4c-0000-7000-8000-000000000031', 1, 'intake', 'none',
    'COND.AS_EXPECTED', 'user_hub1', clock_timestamp()) $$);

SELECT _t.must_fail('18', 'the app role cannot edit that evidence', $$
  UPDATE app.piece_condition_note SET severity = 'major'
  WHERE piece_id = '01912f4c-0000-7000-8000-000000000031' $$);

SELECT _t.must_fail('18', 'the app role cannot widen the state machine', $$
  INSERT INTO app.piece_state_transition (from_state, to_state, from_is_terminal,
    trigger_event, guard_key, emits, note)
  VALUES ('draft','sold', false, 'Shortcut', NULL, 'PieceStateChanged', 'x') $$);

SELECT _t.must_fail('18', 'the app role cannot rewrite the hold rules', $$
  UPDATE app.rule_version SET body = '{}' WHERE rule_set = 'hold.rules' $$);


-- ===========================================================================
-- R · REVISION 1.1 — THE ERRATA
-- Each refusal names its rule; R01–R05 sit in section 04, before the listing.
-- ===========================================================================
RESET ROLE;
SET ROLE kalakar_piece_owner;

-- DM-00 1.6 §15: the dedup table deduplicates.
SELECT _t.must_pass('R', 'R06 a redelivered availability event is suppressed', $q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, topic)
    VALUES ('piece.availability-projection', '01a1c3b8-5540-7000-8000-00000000bd01', 'kalakar.demand.availability.v1') ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, topic)
    VALUES ('piece.availability-projection', '01a1c3b8-5540-7000-8000-00000000bd01', 'kalakar.demand.availability.v1') ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $$ $q$);

SELECT _t.must_pass('R', 'R07 a redelivery stamped seven seconds later still conflicts', $q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, topic, processed_at)
    VALUES ('piece.availability-projection', '01a1c3b8-5540-7000-8000-00000000bd02', 'kalakar.demand.availability.v1', '2026-11-10 10:00:00+05:30') ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, topic, processed_at)
    VALUES ('piece.availability-projection', '01a1c3b8-5540-7000-8000-00000000bd02', 'kalakar.demand.availability.v1', '2026-11-10 10:00:07+05:30') ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $$ $q$);

SELECT _t.must_fail_by('R', 'R08 an event id that is not UUIDv7 is refused', $q$
  INSERT INTO app.processed_event (consumer_group, event_id, topic)
  VALUES ('piece.availability-projection', '01a1c3b8-5540-4000-8000-00000000bd03',
    'kalakar.demand.availability.v1') $q$, 'processed_event_uuidv7');

SELECT _t.must_fail_by('R', 'R09 a dedup row cannot be edited through its partition', $q$
  UPDATE app.processed_event_2026_11 SET topic = 'x' $q$, 'KLK.APPEND_ONLY_VIOLATION');

SELECT _t.must_fail_by('R', 'R10 a duplicate consumption names processed_event_2026_11_pk', $q$
  INSERT INTO app.processed_event (consumer_group, event_id, topic)
    VALUES ('piece.availability-projection', '01a1c3b8-5540-7000-8000-00000000bd01', 'kalakar.demand.availability.v1') $q$, 'processed_event_2026_11_pk"');

-- DM-00 2.2 §15 and DM-18 §13: the audit exception, seven events, their keys.
SELECT _t.must_pass('R', 'R11 the outbox admits AuditRecorded on the audit topic', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
    topic, envelope)
  VALUES ('01a1c3b8-5540-7000-8000-00000000ba11', 'audit_record', 'audit_01JQ8Z9K2M3N4P5Q6R7S8T9V01', 'AuditRecorded', 'kalakar.platform.audit.v1', '{}') $q$);

SELECT _t.must_fail_by('R', 'R12 a piece event on the audit topic is refused', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
    topic, envelope)
  VALUES ('01a1c3b8-5540-7000-8000-00000000ba12', 'piece', 'piece_003', 'PieceStateChanged', 'kalakar.platform.audit.v1', '{}') $q$, 'outbox_topic');

SELECT _t.must_fail_by('R', 'R13 AuditRecorded on the piece topic is refused', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
    topic, envelope)
  VALUES ('01a1c3b8-5540-7000-8000-00000000ba13', 'audit_record', 'audit_01JQ8Z9K2M3N4P5Q6R7S8T9V02', 'AuditRecorded', 'kalakar.supply.piece.v1', '{}') $q$,
  'outbox_event_type');

SELECT _t.must_fail_by('R', 'R14 an audit key that decodes to no UUID is refused', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
    topic, envelope)
  VALUES ('01a1c3b8-5540-7000-8000-00000000ba14', 'audit_record', 'audit_81JQ8Z9K2M3N4P5Q6R7S8T9V03', 'AuditRecorded', 'kalakar.platform.audit.v1', '{}') $q$,
  'outbox_topic');

SELECT _t.must_pass('R', 'R15 PieceReadyReported is published, keyed by the piece', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
    topic, envelope)
  VALUES ('01a1c3b8-5540-7000-8000-00000000ba15', 'piece', 'piece_003', 'PieceReadyReported', 'kalakar.supply.piece.v1', '{}') $q$);

SELECT _t.must_fail_by('R', 'R16 an event DM-18 §13 does not list is refused', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
    topic, envelope)
  VALUES ('01a1c3b8-5540-7000-8000-00000000ba16', 'piece', 'piece_003', 'PieceSold', 'kalakar.supply.piece.v1', '{}') $q$, 'outbox_event_type');

SELECT _t.must_fail_by('R', 'R17 a piece event keyed by its sibling set is refused', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
    topic, envelope)
  VALUES ('01a1c3b8-5540-7000-8000-00000000ba17', 'sibling_set', 'sibset_s01', 'PieceListed', 'kalakar.supply.piece.v1', '{}') $q$, 'outbox_key_form');

SELECT _t.must_fail_by('R', 'R18 SiblingSetChanged keyed by a piece is refused', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
    topic, envelope)
  VALUES ('01a1c3b8-5540-7000-8000-00000000ba18', 'piece', 'piece_003', 'SiblingSetChanged', 'kalakar.supply.piece.v1', '{}') $q$, 'outbox_key_form');

SELECT _t.must_fail_by('R', 'R19 a piece event keyed by a bare internal key is refused', $q$
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type,
    topic, envelope)
  VALUES ('01a1c3b8-5540-7000-8000-00000000ba19', 'piece', '01912f4c-0000-7000-8000-000000000003', 'PieceLocationChanged', 'kalakar.supply.piece.v1', '{}') $q$,
  'outbox_key_form');

-- DM-00 §04 and §11: the error a developer meets names a declared constraint.
SELECT _t.must_fail_by('R', 'R20 a second report at one number names piece_ready_report_pNN_seq_uq', $q$
  INSERT INTO app.piece_ready_report (piece_ready_report_id, piece_id, report_seq,
    is_confirmed, cluster_id, actor, occurred_at, client_occurred_at, clock_offset_ms)
  VALUES ('01a1c3b8-5540-7000-8000-0000000000f1', '01912f4c-0000-7000-8000-000000000001', 1, true,
    '01912f4c-0000-7000-8000-0000000000e1', 'user_artisan1', now(), now(), 0),
   ('01a1c3b8-5540-7000-8000-0000000000f2', '01912f4c-0000-7000-8000-000000000001', 1, true,
    '01912f4c-0000-7000-8000-0000000000e1', 'user_artisan1', now(), now(), 0) $q$, '_seq_uq"');

SELECT _t.must_fail_by('R', 'R21 a supersession citing another object names its partition''s key', $q$
  INSERT INTO app.piece_condition_note (condition_note_id, piece_id, note_seq,
    note_type, severity, reason_code, supersedes_note_id, recorded_by, occurred_at)
  VALUES ('01a1c3b8-5540-7000-8000-0000000000d1', '01912f4c-0000-7000-8000-000000000001', 90, 'intake', 'none',
    'COND.AS_EXPECTED', '01912f4c-0000-7000-8000-00000000dc01', 'user_hub1', now()) $q$,
  'piece_condition_note_supersedes_fk');

SELECT _t.must_hold('R', 'R22 Gate 4 · no generated constraint or index name', $q$
  SELECT count(*) = 0 FROM (
    SELECT c.conname FROM pg_constraint c
     WHERE c.connamespace = 'app'::regnamespace AND c.contype IN ('c','u','p','f','x')
       AND c.conname ~ '(_check|_key|_pkey|_fkey)[0-9]*$'
    UNION ALL
    SELECT i.relname FROM pg_class i
     WHERE i.relnamespace = 'app'::regnamespace AND i.relkind IN ('i','I')
       AND i.relname ~ '(_idx|_key|_pkey)[0-9]*$') g $q$);

SELECT _t.must_hold('R', 'R23 seventeen monthly dedup partitions, each guarded, with the parent', $q$
  SELECT count(*) = 18 FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid
   WHERE c.relname ~ '^processed_event(_20[0-9]{2}_[0-9]{2})?$'
     AND tg.tgname = c.relname || '_ao' AND tg.tgenabled = 'A'
     AND (SELECT count(*) FROM pg_inherits
           WHERE inhparent = 'app.processed_event'::regclass) = 17 $q$);

-- DM-11's gapless per-piece sequence: apply at +1, skip below, hold above.
SELECT _t.must_pass('R', 'R24 a piece is listed for the availability tests', $q$
  SELECT _t.list_piece(_t.mk_piece('041'), 'R4K8N2P6T9WX') $q$);

SELECT _t.must_fail_by('R', 'R25 a first event numbered 3 (revision 1.0''s fixture) is refused', $q$
  UPDATE app.piece SET state = 'reserved',
    reservation_ref = '01912f4c-0000-7000-8000-0000000000d2',
    availability_event_id = '01912f4c-0000-7000-8000-000000000e03', availability_event_seq = 3
  WHERE display_id = 'piece_041' $q$, 'KLK.AVAILABILITY_SEQ_GAP');

SELECT _t.must_fail_by('R', 'R26 the sequence cannot advance without a new event', $q$
  UPDATE app.piece SET availability_event_seq = 3 WHERE display_id = 'piece_003' $q$,
  'KLK.AVAILABILITY_EVENT_UNSEQUENCED');

SELECT _t.must_fail_by('R', 'R27 a new event cannot be applied without advancing', $q$
  UPDATE app.piece SET availability_event_id = '01a1c3b8-5540-7000-8000-00000000e099'
  WHERE display_id = 'piece_003' $q$, 'KLK.AVAILABILITY_EVENT_UNSEQUENCED');

SELECT _t.must_pass('R', 'R28 event 2 arriving before event 1 is held', $q$
  INSERT INTO app.availability_event_held (piece_id, availability_event_seq,
    event_id, event_type, reservation_ref, envelope)
  VALUES ('01912f4c-0000-7000-8000-000000000041', 2, '01a1c3b8-5540-7000-8000-00000000be02', 'ReservationReleased',
    '01912f4c-0000-7000-8000-0000000000d9', '{}') $q$);

SELECT _t.must_fail_by('R', 'R29 the next event in sequence is not held: it is applied', $q$
  INSERT INTO app.availability_event_held (piece_id, availability_event_seq,
    event_id, event_type, reservation_ref, envelope)
  VALUES ('01912f4c-0000-7000-8000-000000000041', 1, '01a1c3b8-5540-7000-8000-00000000be01', 'PiecesReserved',
    '01912f4c-0000-7000-8000-0000000000d9', '{}') $q$, 'KLK.AVAILABILITY_HOLD_NOT_AHEAD');

SELECT _t.must_fail_by('R', 'R30 only availability events are held', $q$
  INSERT INTO app.availability_event_held (piece_id, availability_event_seq,
    event_id, event_type, reservation_ref, envelope)
  VALUES ('01912f4c-0000-7000-8000-000000000041', 4, '01a1c3b8-5540-7000-8000-00000000be04', 'OrderPaid',
    '01912f4c-0000-7000-8000-0000000000d9', '{}') $q$, 'availability_event_held_type');

SELECT _t.must_fail_by('R', 'R31 one number is held once', $q$
  INSERT INTO app.availability_event_held (piece_id, availability_event_seq,
    event_id, event_type, reservation_ref, envelope)
  VALUES ('01912f4c-0000-7000-8000-000000000041', 2, '01a1c3b8-5540-7000-8000-00000000be03', 'ReservationReleased',
    '01912f4c-0000-7000-8000-0000000000d9', '{}') $q$, 'availability_event_held_pk');

SELECT _t.must_fail_by('R', 'R32 a held event must be a UUIDv7', $q$
  INSERT INTO app.availability_event_held (piece_id, availability_event_seq,
    event_id, event_type, envelope)
  VALUES ('01912f4c-0000-7000-8000-000000000041', 5, '01a1c3b8-5540-4000-8000-00000000be05',
    'ReservationExpired', '{}') $q$, 'availability_event_held_uuidv7');

SELECT _t.must_fail_by('R', 'R33 with its guard disabled, number 1 is still never held', $q$
  ALTER TABLE app.availability_event_held DISABLE TRIGGER availability_event_held_ahead;
  INSERT INTO app.availability_event_held (piece_id, availability_event_seq,
    event_id, event_type, reservation_ref, envelope)
  VALUES ('01912f4c-0000-7000-8000-000000000041', 1, '01a1c3b8-5540-7000-8000-00000000be06', 'PiecesReserved',
    '01912f4c-0000-7000-8000-0000000000d9', '{}') $q$, 'availability_event_held_never_first');

SELECT _t.must_hold('R', 'R34 and the guard is ENABLE ALWAYS again', $q$
  SELECT tgenabled = 'A' FROM pg_trigger
   WHERE tgname = 'availability_event_held_ahead' $q$);

SELECT _t.must_pass('R', 'R35 event 1 arrives and is applied', $q$
  UPDATE app.piece SET state = 'reserved', reservation_ref = '01912f4c-0000-7000-8000-0000000000d9',
    availability_event_id = '01a1c3b8-5540-7000-8000-00000000be01', availability_event_seq = 1
  WHERE display_id = 'piece_041' $q$);

SELECT _t.must_pass('R', 'R36 the held event 2 is applied and released in one transaction', $q$
  DO $$ DECLARE h app.availability_event_held%ROWTYPE; BEGIN
    DELETE FROM app.availability_event_held
     WHERE piece_id = '01912f4c-0000-7000-8000-000000000041' AND availability_event_seq = 2
    RETURNING * INTO h;
    UPDATE app.piece SET state = 'listed', reservation_ref = NULL,
      availability_event_id = h.event_id, availability_event_seq = h.availability_event_seq
    WHERE piece_id = h.piece_id;
  END $$ $q$);

SELECT _t.must_hold('R', 'R37 the mirror reads 2, listed, with nothing held', $q$
  SELECT p.availability_event_seq = 2 AND p.state = 'listed'
     AND p.availability_event_id = '01a1c3b8-5540-7000-8000-00000000be02'
     AND NOT EXISTS (SELECT 1 FROM app.availability_event_held h
                      WHERE h.piece_id = p.piece_id)
    FROM app.piece p WHERE p.display_id = 'piece_041' $q$);

SELECT _t.must_fail_by('R', 'R38 a late redelivery at or below the mirror is not held: it is skipped', $q$
  INSERT INTO app.availability_event_held (piece_id, availability_event_seq,
    event_id, event_type, reservation_ref, envelope)
  VALUES ('01912f4c-0000-7000-8000-000000000041', 2, '01a1c3b8-5540-7000-8000-00000000be07', 'ReservationReleased',
    '01912f4c-0000-7000-8000-0000000000d9', '{}') $q$, 'KLK.AVAILABILITY_HOLD_NOT_AHEAD');

-- DM-18 §11: a made-to-order piece is created on ENG-06's command at
-- acceptance, in draft, with its maker; it is never offered to anyone else.
SELECT _t.must_pass('R', 'R39 create_pieces makes unit 1 of a commission, in draft, with the maker', $q$
  INSERT INTO app.piece (piece_id, display_id, artisan_id, craft_id,
    cluster_id, stock_posture, location, commission_id, commission_unit_no)
  VALUES ('01912f4c-0000-7000-8000-000000000051', 'piece_051', '01912f4c-0000-7000-8000-0000000000a1', '01912f4c-0000-7000-8000-0000000000c1',
    '01912f4c-0000-7000-8000-0000000000e1', 'made_to_order', 'with_artisan', '01a1c3b8-5540-7000-8000-0000000c0001', 1) $q$);

SELECT _t.must_fail_by('R', 'R40 the resumed command cannot make unit 1 twice', $q$
  INSERT INTO app.piece (piece_id, display_id, artisan_id, craft_id,
    cluster_id, stock_posture, location, commission_id, commission_unit_no)
  VALUES ('01912f4c-0000-7000-8000-000000000052', 'piece_052', '01912f4c-0000-7000-8000-0000000000a1', '01912f4c-0000-7000-8000-0000000000c1',
    '01912f4c-0000-7000-8000-0000000000e1', 'made_to_order', 'with_artisan', '01a1c3b8-5540-7000-8000-0000000c0001', 1) $q$, 'piece_one_per_commission_unit_uq');

SELECT _t.must_fail_by('R', 'R41 a made-to-order piece with no commission is refused', $q$
  INSERT INTO app.piece (piece_id, display_id, artisan_id, craft_id,
    cluster_id, stock_posture, location, commission_id, commission_unit_no)
  VALUES ('01912f4c-0000-7000-8000-000000000053', 'piece_053', '01912f4c-0000-7000-8000-0000000000a1', '01912f4c-0000-7000-8000-0000000000c1',
    '01912f4c-0000-7000-8000-0000000000e1', 'made_to_order', 'with_artisan', NULL, NULL) $q$, 'piece_made_to_order_has_commission');

SELECT _t.must_fail_by('R', 'R42 a commission on a village-held piece is refused', $q$
  INSERT INTO app.piece (piece_id, display_id, artisan_id, craft_id,
    cluster_id, stock_posture, location, commission_id, commission_unit_no)
  VALUES ('01912f4c-0000-7000-8000-000000000054', 'piece_054', '01912f4c-0000-7000-8000-0000000000a1', '01912f4c-0000-7000-8000-0000000000c1',
    '01912f4c-0000-7000-8000-0000000000e1', 'village_held', 'with_artisan', '01a1c3b8-5540-7000-8000-0000000c0002', 1) $q$, 'piece_commission_is_made_to_order');

SELECT _t.must_fail_by('R', 'R43 a commission that names no unit is refused', $q$
  INSERT INTO app.piece (piece_id, display_id, artisan_id, craft_id,
    cluster_id, stock_posture, location, commission_id, commission_unit_no)
  VALUES ('01912f4c-0000-7000-8000-000000000055', 'piece_055', '01912f4c-0000-7000-8000-0000000000a1', '01912f4c-0000-7000-8000-0000000000c1',
    '01912f4c-0000-7000-8000-0000000000e1', 'made_to_order', 'with_artisan', '01a1c3b8-5540-7000-8000-0000000c0002', NULL) $q$, 'piece_commission_has_unit');

SELECT _t.must_fail_by('R', 'R44 a unit with no commission is refused', $q$
  INSERT INTO app.piece (piece_id, display_id, artisan_id, craft_id,
    cluster_id, stock_posture, location, commission_id, commission_unit_no)
  VALUES ('01912f4c-0000-7000-8000-000000000056', 'piece_056', '01912f4c-0000-7000-8000-0000000000a1', '01912f4c-0000-7000-8000-0000000000c1',
    '01912f4c-0000-7000-8000-0000000000e1', 'village_held', 'with_artisan', NULL, 1) $q$, 'piece_unit_has_commission');

SELECT _t.must_fail_by('R', 'R45 unit zero is refused', $q$
  INSERT INTO app.piece (piece_id, display_id, artisan_id, craft_id,
    cluster_id, stock_posture, location, commission_id, commission_unit_no)
  VALUES ('01912f4c-0000-7000-8000-000000000057', 'piece_057', '01912f4c-0000-7000-8000-0000000000a1', '01912f4c-0000-7000-8000-0000000000c1',
    '01912f4c-0000-7000-8000-0000000000e1', 'made_to_order', 'with_artisan', '01a1c3b8-5540-7000-8000-0000000c0002', 0) $q$, 'piece_commission_unit_positive');

SELECT _t.must_fail_by('R', 'R46 a commissioned piece is not born at the hub', $q$
  INSERT INTO app.piece (piece_id, display_id, artisan_id, craft_id,
    cluster_id, stock_posture, location, commission_id, commission_unit_no)
  VALUES ('01912f4c-0000-7000-8000-000000000058', 'piece_058', '01912f4c-0000-7000-8000-0000000000a1', '01912f4c-0000-7000-8000-0000000000c1',
    '01912f4c-0000-7000-8000-0000000000e1', 'made_to_order', 'at_hub', '01a1c3b8-5540-7000-8000-0000000c0002', 1) $q$,
  'KLK.COMMISSION_PIECE_NOT_WITH_ARTISAN');

SELECT _t.must_fail_by('R', 'R47 a piece cannot be moved to another commission', $q$
  UPDATE app.piece SET commission_id = '01a1c3b8-5540-7000-8000-0000000c0002' WHERE display_id = 'piece_051' $q$,
  'KLK.PIECE_COMMISSION_IMMUTABLE');

SELECT _t.must_pass('R', 'R48 the commissioned piece is documented', $q$
  UPDATE app.piece SET verification_ref = 'C5M1Q8R3V7YZ',
    primary_asset_ref = '01912f4c-0000-7000-8000-0000000000f4', shop_price_minor = 330000,
    pricing_rule_version_ref = '01912f4c-0000-7000-8000-0000000000b1', agreed_payout_minor = 150000,
    payout_rate_version_ref = '01912f4c-0000-7000-8000-0000000000b2', state = 'documented'
  WHERE display_id = 'piece_051' $q$);

SELECT _t.must_fail_by('R', 'R49 a commissioned piece is never listed, even with an approved photograph', $q$
  UPDATE app.piece SET state = 'listed', primary_asset_approved_id = '01912f4c-0000-7000-8000-0000000000f4',
    primary_asset_approval_event_id = '01a1c3b8-5540-7000-8000-00000000a504'
  WHERE display_id = 'piece_051' $q$, 'piece_commission_never_offered');

SELECT _t.must_pass('R', 'R50 an ordinary piece is documented', $q$
  SELECT _t.mk_piece('061');
  UPDATE app.piece SET verification_ref = 'D6N2R9S4W8ZA',
    primary_asset_ref = '01912f4c-0000-7000-8000-0000000000f1', shop_price_minor = 240000,
    pricing_rule_version_ref = '01912f4c-0000-7000-8000-0000000000b1', agreed_payout_minor = 80000,
    payout_rate_version_ref = '01912f4c-0000-7000-8000-0000000000b2', state = 'documented'
  WHERE display_id = 'piece_061' $q$);

SELECT _t.must_fail_by('R', 'R51 an ordinary piece cannot take the commission path to fulfilment', $q$
  UPDATE app.piece SET state = 'in_fulfilment' WHERE display_id = 'piece_061' $q$,
  'KLK.COMMISSION_PIECE_REQUIRED');

SELECT _t.must_pass('R', 'R52 CommissionCompleted: ENG-01 takes the commissioned piece', $q$
  UPDATE app.piece SET state = 'in_fulfilment' WHERE display_id = 'piece_051' $q$);

SELECT _t.must_hold('R', 'R53 it reached fulfilment with no reservation, bound to its commission', $q$
  SELECT state = 'in_fulfilment' AND reservation_ref IS NULL
     AND commission_id = '01a1c3b8-5540-7000-8000-0000000c0001' AND commission_unit_no = 1
    FROM app.piece WHERE display_id = 'piece_051' $q$);

-- DM-15 §11: a withdrawn or erased photograph unlists the piece.
SELECT _t.must_fail_by('R', 'R54 AssetWithdrawn cannot leave a listed piece unapproved', $q$
  UPDATE app.piece SET primary_asset_approved_id = NULL,
    primary_asset_approval_event_id = NULL
  WHERE display_id = 'piece_041' $q$, 'piece_listed_asset_approved');

SELECT _t.must_pass('R', 'R55 AssetWithdrawn clears the approval and unlists, together', $q$
  UPDATE app.piece SET primary_asset_approved_id = NULL,
    primary_asset_approval_event_id = NULL, state = 'documented'
  WHERE display_id = 'piece_041' $q$);

SELECT _t.must_fail_by('R', 'R56 it is not relisted until a photograph is approved again', $q$
  UPDATE app.piece SET state = 'listed' WHERE display_id = 'piece_041' $q$,
  'piece_listed_asset_approved');

SELECT _t.must_fail_by('R', 'R57 a new photograph does not inherit the old one''s approval', $q$
  UPDATE app.piece SET primary_asset_ref = '01912f4c-0000-7000-8000-0000000000f3'
  WHERE display_id = 'piece_002' $q$, 'piece_asset_approval_is_current');

-- Prove the checker can fail (DM-16's Z-series): each wrong expectation must
-- be recorded as a failure. The verdict row is read and removed.
CREATE FUNCTION _t.z_verdict(p_sql text, p_rule text) RETURNS boolean
LANGUAGE plpgsql AS $fn$
DECLARE v boolean; n integer;
BEGIN
  PERFORM _t.must_fail_by('Z', 'z', p_sql, p_rule);
  SELECT passed, id INTO v, n FROM _t.result WHERE section = 'Z' ORDER BY id DESC LIMIT 1;
  DELETE FROM _t.result WHERE id = n;
  RETURN v;
END $fn$;

SELECT _t.must_hold('R', 'Z1 a refusal claimed for the wrong rule is a failure', $q$
  SELECT NOT _t.z_verdict($s$INSERT INTO app.piece (piece_id, display_id, artisan_id, craft_id,
    cluster_id, stock_posture, location, commission_id, commission_unit_no)
  VALUES ('01912f4c-0000-7000-8000-000000000071', 'piece_071', '01912f4c-0000-7000-8000-0000000000a1', '01912f4c-0000-7000-8000-0000000000c1',
    '01912f4c-0000-7000-8000-0000000000e1', 'made_to_order', 'with_artisan', '01a1c3b8-5540-7000-8000-0000000c0002', 0)$s$, 'piece_commission_has_unit') $q$);

SELECT _t.must_hold('R', 'Z2 a refusal with two causes is a failure', $q$
  SELECT NOT _t.z_verdict($s$INSERT INTO app.piece (piece_id, display_id, artisan_id, craft_id,
    cluster_id, stock_posture, location, commission_id, commission_unit_no)
  VALUES ('01912f4c-0000-7000-8000-000000000072', 'piece_072', '01912f4c-0000-7000-8000-0000000000a1', '01912f4c-0000-7000-8000-0000000000c1',
    '01912f4c-0000-7000-8000-0000000000e1', 'village_held', 'with_artisan', '01a1c3b8-5540-7000-8000-0000000c0002', 0)$s$,
    'piece_commission_unit_positive') $q$);

SELECT _t.must_hold('R', 'Z3 a refusal claimed for an accepted statement is a failure', $q$
  SELECT NOT _t.z_verdict($s$INSERT INTO app.piece (piece_id, display_id, artisan_id, craft_id,
    cluster_id, stock_posture, location, commission_id, commission_unit_no)
  VALUES ('01912f4c-0000-7000-8000-000000000073', 'piece_073', '01912f4c-0000-7000-8000-0000000000a1', '01912f4c-0000-7000-8000-0000000000c1',
    '01912f4c-0000-7000-8000-0000000000e1', 'made_to_order', 'with_artisan', '01a1c3b8-5540-7000-8000-0000000c0002', 3)$s$, 'piece_commission_has_unit') $q$);

SELECT _t.must_hold('R', 'Z4 the same refusal, rightly claimed, passes', $q$
  SELECT _t.z_verdict($s$INSERT INTO app.piece (piece_id, display_id, artisan_id, craft_id,
    cluster_id, stock_posture, location, commission_id, commission_unit_no)
  VALUES ('01912f4c-0000-7000-8000-000000000074', 'piece_074', '01912f4c-0000-7000-8000-0000000000a1', '01912f4c-0000-7000-8000-0000000000c1',
    '01912f4c-0000-7000-8000-0000000000e1', 'made_to_order', 'with_artisan', '01a1c3b8-5540-7000-8000-0000000c0002', 0)$s$, 'piece_commission_unit_positive') $q$);

-- The application role does each new job as itself.
SET ROLE kalakar_piece_app;

SELECT _t.must_pass('R', 'R58 the app role dedups a redelivered event', $q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, topic)
    VALUES ('piece.availability-projection', '01a1c3b8-5540-7000-8000-00000000bd58', 'kalakar.demand.availability.v1') ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, topic)
    VALUES ('piece.availability-projection', '01a1c3b8-5540-7000-8000-00000000bd58', 'kalakar.demand.availability.v1') ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $$ $q$);

SELECT _t.must_pass('R', 'R59 the app role holds an early event and releases it', $q$
  INSERT INTO app.availability_event_held (piece_id, availability_event_seq,
    event_id, event_type, reservation_ref, envelope)
  VALUES ('01912f4c-0000-7000-8000-000000000041', 4, '01a1c3b8-5540-7000-8000-00000000be59', 'ReservationReleased',
    '01912f4c-0000-7000-8000-0000000000d9', '{}');
  DELETE FROM app.availability_event_held
   WHERE piece_id = '01912f4c-0000-7000-8000-000000000041' AND availability_event_seq = 4 $q$);

SELECT _t.must_fail_by('R', 'R60 the app role cannot edit a held event', $q$
  INSERT INTO app.availability_event_held (piece_id, availability_event_seq,
    event_id, event_type, reservation_ref, envelope)
  VALUES ('01912f4c-0000-7000-8000-000000000041', 5, '01a1c3b8-5540-7000-8000-00000000be60', 'ReservationReleased',
    '01912f4c-0000-7000-8000-0000000000d9', '{}');
  UPDATE app.availability_event_held SET event_type = 'ReservationConfirmed'
   WHERE piece_id = '01912f4c-0000-7000-8000-000000000041' $q$, 'permission denied');

SELECT _t.must_pass('R', 'R61 the app role creates a commissioned piece on ENG-06''s command', $q$
  INSERT INTO app.piece (piece_id, display_id, artisan_id, craft_id,
    cluster_id, stock_posture, location, commission_id, commission_unit_no)
  VALUES ('01912f4c-0000-7000-8000-000000000062', 'piece_062', '01912f4c-0000-7000-8000-0000000000a1', '01912f4c-0000-7000-8000-0000000000c1',
    '01912f4c-0000-7000-8000-0000000000e1', 'made_to_order', 'with_artisan', '01a1c3b8-5540-7000-8000-0000000c0002', 1) $q$);

SELECT _t.must_fail_by('R', 'R62 the app role cannot widen the commission path', $q$
  INSERT INTO app.piece_state_transition (from_state, to_state, from_is_terminal,
    trigger_event, guard_key, emits, note)
  VALUES ('draft','in_fulfilment', false, 'Shortcut', 'commission_bound',
    'PieceStateChanged', 'x') $q$, 'permission denied');

-- ===========================================================================
-- RESULTS
-- ===========================================================================
RESET ROLE;
SELECT section, count(*) FILTER (WHERE passed) AS passed,
       count(*) FILTER (WHERE NOT passed) AS failed
FROM _t.result GROUP BY section ORDER BY section;
SELECT id, section, name, detail FROM _t.result WHERE NOT passed ORDER BY id;
SELECT count(*) AS assertions, count(*) FILTER (WHERE passed) AS passed,
       count(*) FILTER (WHERE NOT passed) AS failed FROM _t.result;
