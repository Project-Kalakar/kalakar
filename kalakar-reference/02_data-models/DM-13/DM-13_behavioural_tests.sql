-- DM-13 Corporate · behavioural tests · revision 1.1
-- Run against a freshly built kalakar_corporate, as a superuser. Not idempotent:
-- rebuild the database before every run (the audit reads one run only).
\set ON_ERROR_STOP 1
\o /dev/null
SET client_min_messages = warning;

-- ====================================================================== harness
CREATE SCHEMA t;
CREATE TABLE t.result (n serial, id text PRIMARY KEY, kind text, expect text,
                       got text, passed boolean);
-- Fixture IDs: valid UUIDv7 shapes, generated, never typed by hand.
CREATE FUNCTION t.u(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS
$$ SELECT ('01920000-0000-7000-8000-' || lpad(to_hex(n), 12, '0'))::uuid $$;
-- Event IDs inside the October 2026 dedup partition.
CREATE FUNCTION t.ev(n int) RETURNS uuid LANGUAGE sql AS
$$ SELECT (substr(app.uuidv7_floor('2026-10-15 00:00+05:30')::text, 1, 14)
           || '7000-8000-' || lpad(to_hex(n), 12, '0'))::uuid $$;
CREATE FUNCTION t.ref(p text, n int) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT p || '_01J' || lpad(n::text, 23, '0') $$;
-- A GSTIN body of fourteen characters, with its real check digit appended.
CREATE FUNCTION t.gstin(b text) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE cs text := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'; s int := 0; v int;
BEGIN
  FOR i IN 1..14 LOOP
    v := (strpos(cs, substr(b, i, 1)) - 1) * (CASE WHEN i % 2 = 0 THEN 2 ELSE 1 END);
    s := s + v / 36 + v % 36;
  END LOOP;
  RETURN b || substr(cs, (36 - s % 36) % 36 + 1, 1);
END $$;

-- Explicit column lists, always: the row's own keys become the list.
CREATE FUNCTION t.ins(p_table text, p_row jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT format('INSERT INTO app.%I (%s) SELECT %s FROM jsonb_populate_record('
                'NULL::app.%I, %L::jsonb)', p_table, string_agg(quote_ident(k), ', '),
                string_agg(quote_ident(k), ', '), p_table, p_row::text)
    FROM jsonb_object_keys(p_row) k
$$;
CREATE TABLE t.base (name text PRIMARY KEY, tbl text NOT NULL, r jsonb NOT NULL);
CREATE FUNCTION t.row(p_name text, p_over jsonb DEFAULT '{}') RETURNS text
LANGUAGE sql AS $$ SELECT t.ins(b.tbl, b.r || p_over) FROM t.base b
                    WHERE b.name = p_name $$;

-- A refusal passes only if the named constraint, KLK. code or SQLSTATE fired.
CREATE FUNCTION t.no(p_id text, p_expect text, p_sql text,
                     p_role text DEFAULT 'kalakar_corporate_app') RETURNS void
LANGUAGE plpgsql AS $$
DECLARE got text; st text; msg text; cn text;
BEGIN
  BEGIN
    IF p_role IS NOT NULL THEN EXECUTE format('SET LOCAL ROLE %I', p_role); END IF;
    EXECUTE p_sql;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'T.ACCEPTED';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS st = RETURNED_SQLSTATE, msg = MESSAGE_TEXT,
                            cn = CONSTRAINT_NAME;
    IF msg = 'T.ACCEPTED' THEN got := 'ACCEPTED';
    ELSIF msg ~ '^KLK\.[A-Z_]+' THEN got := substring(msg FROM '^(KLK\.[A-Z_]+)');
    ELSIF coalesce(cn, '') <> '' THEN got := cn;
    ELSE got := st || ' ' || left(msg, 70);
    END IF;
  END;
  INSERT INTO t.result (id, kind, expect, got, passed)
  VALUES (p_id, 'refusal', p_expect, got,
          got = p_expect OR got LIKE p_expect || ' %');
END $$;

-- An acceptance runs, fires deferred checks, optionally asserts, rolls back.
CREATE FUNCTION t.ok(p_id text, p_sql text,
                     p_role text DEFAULT 'kalakar_corporate_app',
                     p_check text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE got text; msg text; b boolean;
BEGIN
  BEGIN
    IF p_role IS NOT NULL THEN EXECUTE format('SET LOCAL ROLE %I', p_role); END IF;
    EXECUTE p_sql;
    SET CONSTRAINTS ALL IMMEDIATE;
    IF p_check IS NOT NULL THEN
      EXECUTE p_check INTO b;
      IF b IS NOT TRUE THEN RAISE EXCEPTION 'T.CHECK_FALSE'; END IF;
    END IF;
    RAISE EXCEPTION 'T.ACCEPTED';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
    got := CASE WHEN msg = 'T.ACCEPTED' THEN 'ACCEPTED' ELSE left(msg, 90) END;
  END;
  INSERT INTO t.result (id, kind, expect, got, passed)
  VALUES (p_id, 'acceptance', 'ACCEPTED', got, got = 'ACCEPTED');
END $$;
-- A persistent step that committed, recorded as an acceptance by the app role.
CREATE FUNCTION t.pass(p_id text, p_check boolean DEFAULT true) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO t.result (id, kind, expect, got, passed)
  VALUES (p_id, 'acceptance', 'ACCEPTED',
          CASE WHEN p_check THEN 'ACCEPTED' ELSE 'CHECK FALSE' END, p_check) $$;

GRANT USAGE ON SCHEMA t TO kalakar_corporate_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO kalakar_corporate_app;
GRANT SELECT ON t.base TO kalakar_corporate_app;

-- ===================================================================== fixtures
-- K01 · the application role builds the reference world it needs.
SET ROLE kalakar_corporate_app;
BEGIN;
INSERT INTO app.corporate_account (corporate_account_id, account_ref, legal_name,
  entity_kind, owner_principal_id) VALUES
  (t.u(1), t.ref('corp', 1), 'Indraprastha Software Pvt Ltd', 'company', t.u(9001)),
  (t.u(2), t.ref('corp', 2), 'Konkan Ports LLP', 'llp', t.u(9001));
INSERT INTO app.corporate_contact (corporate_contact_id, corporate_account_id,
  principal_id, name_token, email_token, email_bidx_v1, contact_role) VALUES
  (t.u(11), t.u(1), t.u(9011), t.ref('tok', 11), t.ref('tok', 12),
   decode(repeat('ab', 32), 'hex'), 'procurement'),
  (t.u(12), t.u(2), NULL, t.ref('tok', 13), t.ref('tok', 14), NULL, 'procurement'),
  (t.u(13), t.u(1), NULL, t.ref('tok', 15), t.ref('tok', 16), NULL, 'approver');
INSERT INTO app.corporate_site (corporate_site_id, corporate_account_id,
  address_token, pincode, state_code, gstin) VALUES
  (t.u(21), t.u(1), t.ref('tok', 21), '110020', '07', t.gstin('07AABCK1234L1Z')),
  (t.u(22), t.u(1), t.ref('tok', 22), '122002', '06', NULL),
  (t.u(23), t.u(2), t.ref('tok', 23), '400001', '27', t.gstin('27AABFK5678M1Z'));
INSERT INTO app.hamper_definition (hamper_definition_id, corporate_account_id,
  title, tier, packing_spec_version_id, card_text) VALUES
  (t.u(31), t.u(1), 'Diwali desk hamper', 2, t.u(9031), 'With gratitude, IPS'),
  (t.u(32), t.u(1), 'Draft winter hamper', 1, t.u(9031), NULL),
  (t.u(33), t.u(2), 'Port hamper', 3, t.u(9031), NULL);
INSERT INTO app.hamper_component (hamper_component_id, hamper_definition_id,
  component_no, component_kind, craft_id, sibling_set_id, supply_item_id,
  description, units_per_hamper) VALUES
  (t.u(41), t.u(31), 1, 'craft', t.u(901), t.u(902), NULL, 'Brass bell', 1),
  (t.u(42), t.u(31), 2, 'craft', t.u(907), NULL, NULL, 'Kangra miniature card', 2),
  (t.u(43), t.u(31), 3, 'supply', NULL, NULL, t.u(903), 'Kangra tea 100 g', 1),
  (t.u(44), t.u(33), 1, 'craft', t.u(901), NULL, NULL, 'Brass bell', 1),
  (t.u(45), t.u(32), 1, 'craft', t.u(901), NULL, NULL, 'Brass bell', 1);
UPDATE app.hamper_definition SET status = 'active'
 WHERE hamper_definition_id IN (t.u(31), t.u(33));
INSERT INTO app.quote (quote_id, quote_ref, corporate_account_id, channel,
  requested_by_contact_id, state, requested_at) VALUES
  (t.u(51), t.ref('quote', 51), t.u(1), 'portal', t.u(11), 'requested',
   '2026-10-05 10:00+05:30'),
  (t.u(52), t.ref('quote', 52), t.u(1), 'sales', NULL, 'requested',
   '2026-10-05 11:00+05:30'),
  (t.u(53), t.ref('quote', 53), t.u(1), 'sales', NULL, 'requested',
   '2026-10-05 12:00+05:30');
INSERT INTO app.purchase_order (purchase_order_id, corporate_account_id,
  buyer_po_number, po_date, amount_minor, currency_code, document_asset_id,
  received_at) VALUES
  (t.u(71), t.u(1), 'PO/IPS/2026/0412', '2026-10-07', 708000, 'INR', t.u(9071),
   '2026-10-07 09:00+05:30'),
  (t.u(72), t.u(1), 'PO/IPS/2026/0413', '2026-10-07', 708000, 'INR', t.u(9072),
   '2026-10-07 09:05+05:30');
COMMIT;
-- Q3: issued and accepted, so a second order can be tried against it.
BEGIN;
INSERT INTO app.quote_version (quote_version_id, quote_id, corporate_account_id,
  version_no, hamper_definition_id, hamper_count, unit_price_minor,
  service_fee_minor, total_minor, currency_code, pricing_rule_ref, feasibility_ref,
  required_by_date, valid_until_date, approval_mode, prepared_by, approved_by,
  issued_at) VALUES
  (t.u(63), t.u(53), t.u(1), 1, t.u(31), 2, 250000, 100000, 600000, 'INR',
   t.ref('rule', 7001), t.u(9063), '2026-11-20', '2026-10-20', 'ops_reviewed',
   t.ref('user', 101), t.ref('user', 102), '2026-10-06 10:00+05:30');
UPDATE app.quote SET state = 'issued' WHERE quote_id = t.u(53);
UPDATE app.quote_version SET accepted_at = '2026-10-07 11:00+05:30',
  accepted_by_contact_id = t.u(11) WHERE quote_version_id = t.u(63);
UPDATE app.quote SET state = 'accepted', closed_at = '2026-10-07 11:00+05:30'
 WHERE quote_id = t.u(53);
COMMIT;
RESET ROLE;
SELECT t.pass('K01', (SELECT count(*) = 3 FROM app.quote)
  AND (SELECT state = 'accepted' FROM app.quote WHERE quote_id = t.u(53)));

-- ================================================================== base rows
-- Each base row is a valid insert (proved by the B-series). A refusal changes
-- one field, so every other clause on the row is true.
INSERT INTO t.base (name, tbl, r) VALUES
('acct', 'corporate_account', jsonb_build_object('corporate_account_id', t.u(1001),
  'account_ref', t.ref('corp', 1001), 'legal_name', 'Saffron Ledger Pvt Ltd',
  'entity_kind', 'company', 'owner_principal_id', t.u(9001))),
('contact', 'corporate_contact', jsonb_build_object('corporate_contact_id',
  t.u(1011), 'corporate_account_id', t.u(1), 'name_token', t.ref('tok', 1011),
  'email_token', t.ref('tok', 1012), 'email_bidx_v1', '\x' || repeat('cd', 32),
  'contact_role', 'finance')),
('site', 'corporate_site', jsonb_build_object('corporate_site_id', t.u(1021),
  'corporate_account_id', t.u(1), 'address_token', t.ref('tok', 1021),
  'pincode', '560001', 'state_code', '29', 'gstin', t.gstin('29AABCK1234L1Z'))),
('defn', 'hamper_definition', jsonb_build_object('hamper_definition_id', t.u(1031),
  'corporate_account_id', t.u(1), 'title', 'Holi hamper', 'tier', 1,
  'packing_spec_version_id', t.u(9031))),
('comp', 'hamper_component', jsonb_build_object('hamper_component_id', t.u(1041),
  'hamper_definition_id', t.u(32), 'component_no', 2, 'component_kind', 'craft',
  'craft_id', t.u(9041), 'description', 'Phulkari runner', 'units_per_hamper', 1)),
('sample', 'sample_kit', jsonb_build_object('sample_kit_id', t.u(1051),
  'corporate_account_id', t.u(1), 'hamper_definition_id', t.u(31),
  'recipient_contact_id', t.u(11))),
('quote', 'quote', jsonb_build_object('quote_id', t.u(1061), 'quote_ref',
  t.ref('quote', 1061), 'corporate_account_id', t.u(1), 'channel', 'portal',
  'requested_by_contact_id', t.u(11), 'state', 'requested',
  'requested_at', '2026-10-05 10:00+05:30')),
('qv', 'quote_version', jsonb_build_object('quote_version_id', t.u(1071),
  'quote_id', t.u(52), 'corporate_account_id', t.u(1), 'version_no', 1,
  'hamper_definition_id', t.u(31), 'hamper_count', 2, 'unit_price_minor', 250000,
  'service_fee_minor', 100000, 'total_minor', 600000, 'currency_code', 'INR',
  'pricing_rule_ref', t.ref('rule', 7001), 'feasibility_ref', t.u(9071),
  'required_by_date', '2026-11-20', 'valid_until_date', '2026-10-20',
  'approval_mode', 'ops_reviewed', 'prepared_by', t.ref('user', 101),
  'approved_by', t.ref('user', 102), 'issued_at', '2026-10-06 10:00+05:30')),
('po', 'purchase_order', jsonb_build_object('purchase_order_id', t.u(1081),
  'corporate_account_id', t.u(1), 'buyer_po_number', 'PO/IPS/2026/0499',
  'po_date', '2026-10-07', 'amount_minor', 708000, 'currency_code', 'INR',
  'document_asset_id', t.u(9081), 'received_at', '2026-10-07 09:00+05:30')),
('order', 'corporate_order', jsonb_build_object('corporate_order_id', t.u(1091),
  'corporate_order_ref', t.ref('corpord', 1091), 'corporate_account_id', t.u(1),
  'quote_id', t.u(53), 'quote_version_id', t.u(63),
  'version_accepted_at', '2026-10-07 11:00+05:30', 'hamper_definition_id', t.u(31),
  'hamper_count', 2, 'total_minor', 600000, 'required_by_date', '2026-11-20',
  'currency_code', 'INR', 'purchase_order_id', t.u(72), 'billing_site_id', t.u(21),
  'billing_gstin', t.gstin('07AABCK1234L1Z'), 'delivery_site_id', t.u(22),
  'advance_bp', 5000, 'advance_minor', 300000, 'balance_minor', 300000,
  'balance_basis', 'before_dispatch', 'terms_requested_by', t.ref('user', 103),
  'escalation_trigger_date', '2026-11-05', 'state', 'confirmed',
  'confirmed_at', '2026-10-08 10:00+05:30')),
('unit1', 'hamper_unit', jsonb_build_object('hamper_unit_id', t.u(1101),
  'corporate_order_id', t.u(1091), 'hamper_definition_id', t.u(31),
  'hamper_count', 2, 'unit_no', 1)),
('unit2', 'hamper_unit', jsonb_build_object('hamper_unit_id', t.u(1102),
  'corporate_order_id', t.u(1091), 'hamper_definition_id', t.u(31),
  'hamper_count', 2, 'unit_no', 2)),
('plan1', 'plan_line', jsonb_build_object('plan_line_id', t.u(1111),
  'corporate_order_id', t.u(1091), 'hamper_definition_id', t.u(31),
  'hamper_component_id', t.u(41), 'component_kind', 'craft',
  'source_kind', 'hub_stock', 'planned_units', 2)),
('plan2', 'plan_line', jsonb_build_object('plan_line_id', t.u(1112),
  'corporate_order_id', t.u(1091), 'hamper_definition_id', t.u(31),
  'hamper_component_id', t.u(42), 'component_kind', 'craft',
  'source_kind', 'production_run', 'artisan_id', t.u(904),
  'commission_ref', t.u(905), 'planned_units', 4)),
('plan3', 'plan_line', jsonb_build_object('plan_line_id', t.u(1113),
  'corporate_order_id', t.u(1091), 'hamper_definition_id', t.u(31),
  'hamper_component_id', t.u(43), 'component_kind', 'supply',
  'source_kind', 'supply_lot', 'planned_units', 2)),
('supply', 'supply_commitment', jsonb_build_object('supply_commitment_id',
  t.u(1121), 'plan_line_id', t.u(1113), 'corporate_order_id', t.u(1091),
  'hamper_component_id', t.u(43), 'hamper_definition_id', t.u(31),
  'component_kind', 'supply', 'required_by_date', '2026-11-20',
  'supply_lot_id', t.u(906), 'lot_expires_on', '2027-03-31', 'quantity', 2,
  'committed_at', '2026-10-08 10:00+05:30', 'commit_movement_id', t.u(1131)));

-- An order, its boxes, its plan and its lot earmark: one transaction, always.
CREATE FUNCTION t.bundle(o jsonb DEFAULT '{}', u2 jsonb DEFAULT '{}',
                         p2 jsonb DEFAULT '{}', s jsonb DEFAULT '{}') RETURNS text
LANGUAGE sql AS $$
  SELECT t.row('order', o) || '; ' || t.row('unit1') || '; ' || t.row('unit2', u2)
      || '; ' || t.row('plan1') || '; ' || t.row('plan2', p2) || '; '
      || t.row('plan3') || '; ' || t.row('supply', s) $$;

-- B · every base row is itself accepted, as the app role.
SELECT t.ok('B01', t.row('acct'));
SELECT t.ok('B02', t.row('contact'));
SELECT t.ok('B03', t.row('site'));
SELECT t.ok('B04', t.row('defn'));
SELECT t.ok('B05', t.row('comp'));
SELECT t.ok('B06', t.row('sample'));
SELECT t.ok('B07', t.row('quote'));
SELECT t.ok('B08', t.row('qv'));
SELECT t.ok('B09', t.row('po'));
SELECT t.ok('B10', t.bundle());

-- =====================================================================
-- Revision 1.1 · harness additions and the R-series that needs a bundle
-- (an order, its boxes, its plan and its earmark), placed here because the
-- base order is written for good by K14.
-- t.sole runs the refusal through t.no, then drops the constraint or unique
-- index it names and runs the same statement again: it must now be
-- accepted, deferred checks included, or the assertion fails. Every helper
-- is plpgsql, so these blocks also load against revision 1.0's schema,
-- where each R assertion that tests a change fails.
-- =====================================================================
CREATE FUNCTION t.sole(tid text, expect text, q text,
                       as_role text DEFAULT 'kalakar_corporate_app') RETURNS void
LANGUAGE plpgsql AS $$
DECLARE msg text; con text; rel regclass;
BEGIN
  PERFORM t.no(tid, expect, q, as_role);
  IF NOT (SELECT passed FROM t.result WHERE id = tid) THEN RETURN; END IF;
  SELECT c.conrelid::regclass INTO rel FROM pg_constraint c
   WHERE c.conname = expect AND c.connamespace = 'app'::regnamespace LIMIT 1;
  BEGIN
    IF rel IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', rel, expect);
    ELSE
      EXECUTE format('DROP INDEX app.%I', expect);
    END IF;
    IF as_role IS NOT NULL THEN EXECUTE format('SET LOCAL ROLE %I', as_role); END IF;
    EXECUTE q;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'T.ROLLBACK';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT, con = CONSTRAINT_NAME;
  END;
  IF msg <> 'T.ROLLBACK' THEN
    UPDATE t.result SET passed = false,
           got = got || ' · without it: ' || coalesce(nullif(con, ''), msg)
     WHERE id = tid;
  END IF;
END $$;
-- An event ID of a given instant.
CREATE FUNCTION t.evat(ts timestamptz, n int) RETURNS uuid LANGUAGE sql AS
$$ SELECT (substr(app.uuidv7_floor(ts)::text, 1, 14)
           || '7000-8000-' || lpad(to_hex(n), 12, '0'))::uuid $$;
-- A UUID of the right shape whose version digit is not 7.
CREATE FUNCTION t.u4(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS
$$ SELECT ('01920000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO kalakar_corporate_app;

-- R01–R04 · the deadline edge DM-18 §07 left to this document, and the
-- production run's commission (DM-18 §11, open item 13)
SELECT t.sole('R01', 'corporate_order_confirmed_before_deadline',
  t.bundle('{"confirmed_at": "2026-11-20 10:00+05:30"}'));
SELECT t.sole('R02', 'corporate_order_confirmed_before_deadline',
  t.bundle('{"confirmed_at": "2026-11-25 10:00+05:30"}'));
SELECT t.ok('R03', t.bundle('{"confirmed_at": "2026-11-19 10:00+05:30",
  "escalation_trigger_date": "2026-11-19"}'));
SELECT t.sole('R04', 'plan_line_commission_is_v7',
  t.bundle(p2 => jsonb_build_object('commission_ref', t.u4(905))));
-- R05–R06 · an earmark cites the movement that holds its lot (DM-09 1.1)
SELECT t.no('R05', '23502',
  t.bundle(s => '{"commit_movement_id": null}'));
SELECT t.ok('R06', t.bundle(), 'kalakar_corporate_app',
  $q$SELECT commit_movement_id IS NOT NULL AND release_movement_id IS NULL
       FROM app.supply_commitment WHERE supply_commitment_id = t.u(1121)$q$);
-- R07 · a corporate order's display ID decodes to a UUID
SELECT t.sole('R07', 'corporate_order_ref_format',
  t.bundle(jsonb_build_object('corporate_order_ref',
                              'corpord_8' || repeat('0', 25))));

-- C-series helpers. A row CHECK that a guard or a commit-time check would
-- answer first is asked with them off, as the owner, inside the statement,
-- so the sole-cause rerun turns them off again (DM-12 v1.1's precedent).
CREATE FUNCTION t.offs(VARIADIC tbls text[]) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(format('ALTER TABLE app.%I DISABLE TRIGGER USER; ', x), '')
    FROM unnest(tbls) x $$;
-- A copy of an existing row with some fields changed, as one INSERT.
CREATE FUNCTION t.copy(tbl text, idcol text, id uuid, over jsonb) RETURNS text
LANGUAGE sql AS $$
  SELECT format('INSERT INTO app.%I SELECT (jsonb_populate_record(NULL::app.%I, '
                'to_jsonb(x) || %L::jsonb)).* FROM app.%I x WHERE %I = %L',
                tbl, tbl, over::text, tbl, idcol, id) $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO kalakar_corporate_app;

-- C01–C13 · the order's own rules that no v1.0 assertion named. Each is
-- asked of the base bundle with the order's guard and the commit-time check
-- off, so only the row's CHECKs speak.
CREATE FUNCTION t.ob(o jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT t.offs('corporate_order', 'hamper_unit', 'plan_line', 'supply_commitment')
         || t.bundle(o) $$;
CREATE FUNCTION t.paid() RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('advance_payment_intent_id', t.u(9101),
    'advance_capture_event_id', t.ev(1), 'advance_received_at', '2026-10-09 10:00+05:30',
    'balance_payment_intent_id', t.u(9102), 'balance_capture_event_id', t.ev(2),
    'balance_received_at', '2026-10-15 10:00+05:30') $$;
SELECT t.sole('C01', 'corporate_order_state',
  t.ob(t.paid() || '{"state": "pending"}'), NULL);
SELECT t.sole('C02', 'corporate_order_currency', t.ob('{"currency_code": "USD"}'), NULL);
SELECT t.sole('C03', 'corporate_order_balance_basis',
  t.ob('{"balance_basis": "credit"}'), NULL);
SELECT t.sole('C04', 'corporate_order_advance_time_has_capture',
  t.ob('{"advance_received_at": "2026-10-09 10:00+05:30"}'), NULL);
SELECT t.sole('C05', 'corporate_order_balance_time_has_capture',
  t.ob('{"balance_received_at": "2026-10-15 10:00+05:30"}'), NULL);
SELECT t.sole('C06', 'corporate_order_balance_capture_complete',
  t.ob(jsonb_build_object('balance_capture_event_id', t.ev(2))), NULL);
SELECT t.sole('C07', 'corporate_order_reason_format', t.ob('{"state": "cancelled",
  "cancelled_at": "2026-10-12 10:00+05:30", "cancel_reason_code": "CORP.missed"}'), NULL);
SELECT t.sole('C08', 'corporate_order_dispatched_has_time',
  t.ob(t.paid() || '{"state": "dispatched"}'), NULL);
SELECT t.sole('C09', 'corporate_order_delivered_has_time', t.ob(t.paid()
  || '{"state": "delivered", "dispatched_at": "2026-10-16 10:00+05:30"}'), NULL);
SELECT t.sole('C10', 'corporate_order_closed_has_time', t.ob(t.paid()
  || '{"state": "closed", "dispatched_at": "2026-10-16 10:00+05:30",
       "delivered_at": "2026-10-18 10:00+05:30"}'), NULL);
SELECT t.sole('C11', 'corporate_order_delivery_only_when_delivered',
  t.ob('{"delivered_at": "2026-10-18 10:00+05:30"}'), NULL);
SELECT t.sole('C12', 'corporate_order_delivered_after_dispatch', t.ob(t.paid()
  || '{"state": "delivered", "dispatched_at": "2026-10-18 10:00+05:30",
       "delivered_at": "2026-10-17 10:00+05:30"}'), NULL);
SELECT t.sole('C13', 'corporate_order_closed_is_paid', t.ob(t.paid()
  - 'balance_payment_intent_id' - 'balance_capture_event_id' - 'balance_received_at'
  || jsonb_build_object('state', 'closed', 'balance_basis', 'on_dispatch',
     'terms_approved_by', t.ref('user', 104),
     'dispatched_at', '2026-10-16 10:00+05:30', 'delivered_at', '2026-10-18 10:00+05:30',
     'closed_at', '2026-10-28 10:00+05:30')), NULL);
SELECT t.sole('C14', 'corporate_order_purchase_order_fk',
  t.bundle(jsonb_build_object('purchase_order_id', t.u(999))));
SELECT t.sole('C15', 'plan_line_order_fk', t.offs('plan_line')
  || t.row('plan1', jsonb_build_object('plan_line_id', t.u(1119),
     'corporate_order_id', t.u(999))), NULL);

-- ============================================================ §04 accounts
SELECT t.no('A01', 'corporate_account_ref_format',
  t.row('acct', '{"account_ref": "corp_lowercase0000000000000000"}'));
SELECT t.no('A02', 'corporate_account_name_present',
  t.row('acct', '{"legal_name": "   "}'));
SELECT t.no('A03', 'corporate_account_not_a_person_v1',
  t.row('acct', '{"entity_kind": "proprietorship"}'));
SELECT t.no('A04', 'corporate_account_entity_kind',
  t.row('acct', '{"entity_kind": "huf"}'));
SELECT t.no('A05', 'corporate_account_stage',
  t.row('acct', '{"pipeline_stage": "hot"}'));
SELECT t.no('A06', 'corporate_contact_token_shape',
  t.row('contact', '{"email_token": "ananya@example.com"}'));
SELECT t.no('A07', 'corporate_contact_bidx_length',
  t.row('contact', jsonb_build_object('email_bidx_v1', '\x' || repeat('cd', 16))));
SELECT t.no('A08', 'corporate_contact_email_once',
  t.row('contact', jsonb_build_object('email_bidx_v1', '\x' || repeat('ab', 32))));
SELECT t.no('A09', 'corporate_contact_role',
  t.row('contact', '{"contact_role": "ceo"}'));
SELECT t.ok('A10', $q$UPDATE app.corporate_contact SET status = 'departed'
  WHERE corporate_contact_id = t.u(13)$q$);
SELECT t.no('A11', '42501', $q$UPDATE app.corporate_contact
  SET name_token = t.ref('tok', 99) WHERE corporate_contact_id = t.u(13)$q$);

-- ============================================================== §04 sites
SELECT t.no('S01', 'corporate_site_gstin_format',
  t.row('site', jsonb_build_object('gstin', lower(t.gstin('29AABCK1234L1Z')))));
SELECT t.no('S02', 'corporate_site_gstin_checksum',
  t.row('site', jsonb_build_object('gstin',
    left(t.gstin('29AABCK1234L1Z'), 14) || CASE WHEN right(
      t.gstin('29AABCK1234L1Z'), 1) = 'A' THEN 'B' ELSE 'A' END)));
SELECT t.no('S03', 'corporate_site_gstin_in_state',
  t.row('site', jsonb_build_object('gstin', t.gstin('07AABCK1234L1Z'))));
SELECT t.no('S04', 'corporate_site_gstin_not_a_person_v1',
  t.row('site', jsonb_build_object('gstin', t.gstin('29AAAPK1234L1Z'))));
SELECT t.no('S05', 'corporate_site_pincode_shape',
  t.row('site', '{"pincode": "056001"}'));
SELECT t.no('S06', 'corporate_site_state_code_shape',
  t.row('site', '{"state_code": "39", "gstin": null}'));
SELECT t.no('S07', 'corporate_site_token_shape',
  t.row('site', '{"address_token": "12 MG Road, Bengaluru"}'));
SELECT t.ok('S08', $q$UPDATE app.corporate_site SET status = 'retired'
  WHERE corporate_site_id = t.u(23)$q$);
SELECT t.no('S09', '42501', $q$UPDATE app.corporate_site SET pincode = '400002'
  WHERE corporate_site_id = t.u(23)$q$);

-- ===================================================== §04 definitions, BOM
SELECT t.no('H01', 'hamper_definition_tier', t.row('defn', '{"tier": 4}'));
SELECT t.no('H02', 'KLK.DEFINITION_BIRTH', t.row('defn', '{"status": "active"}'));
SELECT t.no('H03', 'hamper_component_craft_shape',
  t.row('comp', jsonb_build_object('supply_item_id', t.u(903))));
SELECT t.no('H04', 'hamper_component_supply_shape',
  t.row('comp', jsonb_build_object('component_kind', 'supply',
        'supply_item_id', t.u(903))));
SELECT t.no('H05', 'hamper_component_units_positive',
  t.row('comp', '{"units_per_hamper": 0}'));
SELECT t.no('H06', 'KLK.DEFINITION_FROZEN',
  t.row('comp', jsonb_build_object('hamper_definition_id', t.u(31),
        'component_no', 4)));
SELECT t.no('H07', 'KLK.DEFINITION_FROZEN', $q$UPDATE app.hamper_component
  SET units_per_hamper = 3 WHERE hamper_component_id = t.u(42)$q$);
SELECT t.no('H08', 'KLK.DEFINITION_FROZEN', $q$UPDATE app.hamper_definition
  SET title = 'Renamed after quoting' WHERE hamper_definition_id = t.u(31)$q$);
SELECT t.no('H09', 'KLK.DEFINITION_FROZEN', $q$UPDATE app.hamper_definition
  SET status = 'draft' WHERE hamper_definition_id = t.u(31)$q$);
SELECT t.no('H10', 'hamper_definition_supersedes_fk',
  t.row('defn', jsonb_build_object('supersedes_definition_id', t.u(33))));
SELECT t.ok('H11', $q$UPDATE app.hamper_component SET units_per_hamper = 2
  WHERE hamper_component_id = t.u(45)$q$);

-- ============================================================ sample kits
SELECT t.no('H12', 'sample_kit_definition_fk',
  t.row('sample', jsonb_build_object('hamper_definition_id', t.u(33))));
SELECT t.no('H13', 'sample_kit_recipient_fk',
  t.row('sample', jsonb_build_object('recipient_contact_id', t.u(12))));
SELECT t.no('H14', 'KLK.SAMPLE_KIT_BIRTH', t.row('sample', '{"state": "sent"}'));
SELECT t.ok('H15', t.row('sample') || $q$;
  UPDATE app.sample_kit SET state = 'sent', sent_at = '2026-10-08 10:00+05:30'
   WHERE sample_kit_id = t.u(1051);
  UPDATE app.sample_kit SET state = 'retained', closed_at = '2026-10-15 10:00+05:30',
   close_reason_code = 'SAMPLE.KEPT_BY_PROSPECT' WHERE sample_kit_id = t.u(1051)$q$);
SELECT t.no('H16', 'sample_kit_closed_is_explained', t.row('sample') || $q$;
  UPDATE app.sample_kit SET state = 'sent', sent_at = '2026-10-08 10:00+05:30'
   WHERE sample_kit_id = t.u(1051);
  UPDATE app.sample_kit SET state = 'returned', closed_at = '2026-10-15 10:00+05:30'
   WHERE sample_kit_id = t.u(1051)$q$);
SELECT t.no('H17', 'KLK.SAMPLE_KIT_TRANSITION', t.row('sample') || $q$;
  UPDATE app.sample_kit SET state = 'returned', closed_at = now(),
   close_reason_code = 'SAMPLE.RETURNED', sent_at = now()
   WHERE sample_kit_id = t.u(1051)$q$);

-- ================================================================ §05 quotes
SELECT t.no('Q01', 'quote_ref_format',
  t.row('quote', '{"quote_ref": "quote_0000000000000000000000000O"}'));
SELECT t.no('Q02', 'quote_portal_names_contact',
  t.row('quote', '{"requested_by_contact_id": null}'));
SELECT t.no('Q03', 'quote_requester_fk',
  t.row('quote', jsonb_build_object('requested_by_contact_id', t.u(12))));
SELECT t.no('Q04', 'KLK.QUOTE_BIRTH', t.row('quote', '{"state": "issued"}'));
SELECT t.no('Q05', 'KLK.QUOTE_NOTHING_ISSUED', $q$UPDATE app.quote
  SET state = 'issued' WHERE quote_id = t.u(52)$q$);
SELECT t.no('Q06', 'KLK.QUOTE_TRANSITION', $q$UPDATE app.quote
  SET state = 'accepted', closed_at = now() WHERE quote_id = t.u(52)$q$);
SELECT t.no('Q07', 'quote_lost_is_explained', $q$UPDATE app.quote
  SET state = 'withdrawn', closed_at = now() WHERE quote_id = t.u(52)$q$);
SELECT t.no('Q08', 'quote_open_has_no_close', $q$UPDATE app.quote
  SET closed_at = now() WHERE quote_id = t.u(52)$q$);
SELECT t.no('Q09', 'KLK.QUOTE_TERMINAL', $q$UPDATE app.quote
  SET state = 'withdrawn', close_reason_code = 'QUOTE.LOST'
  WHERE quote_id = t.u(53)$q$);
SELECT t.no('Q10', 'KLK.QUOTE_IMMUTABLE', $q$UPDATE app.quote
  SET corporate_account_id = t.u(2) WHERE quote_id = t.u(52)$q$, NULL);
SELECT t.ok('Q11', $q$UPDATE app.quote SET state = 'withdrawn',
  closed_at = '2026-10-06 10:00+05:30', close_reason_code = 'QUOTE.BUYER_WITHDREW'
  WHERE quote_id = t.u(52)$q$);

-- ======================================================= §05 quote versions
SELECT t.no('V01', 'quote_version_price_whole_rupees',
  t.row('qv', '{"unit_price_minor": 250050, "total_minor": 600100}'));
SELECT t.no('V02', 'quote_version_total_recomputed',
  t.row('qv', '{"total_minor": 500000}'));
SELECT t.no('V03', 'quote_version_count_positive',
  t.row('qv', '{"hamper_count": 0, "total_minor": 100000}'));
SELECT t.no('V04', 'quote_version_fee_whole_rupees',
  t.row('qv', '{"service_fee_minor": 100001, "total_minor": 600001}'));
SELECT t.no('V05', 'quote_version_reviewer_is_not_preparer',
  t.row('qv', jsonb_build_object('approved_by', t.ref('user', 101))));
SELECT t.no('V06', 'quote_version_review_names_reviewer',
  t.row('qv', '{"approved_by": null}'));
SELECT t.no('V07', 'quote_version_auto_cites_ceiling',
  t.row('qv', '{"approval_mode": "auto_under_ceiling", "approved_by": null}'));
SELECT t.no('V09', 'quote_version_review_cites_no_ceiling',
  t.row('qv', '{"ceiling_minor": 900000}'));
SELECT t.no('V10', 'quote_version_revision_is_explained',
  t.row('qv', '{"version_no": 2}'));
SELECT t.no('V11', 'quote_version_first_stands_alone',
  t.row('qv', '{"revision_reason_code": "QUOTE.RESOURCED"}'));
SELECT t.no('V12', 'quote_version_definition_fk',
  t.row('qv', jsonb_build_object('hamper_definition_id', t.u(33))));
SELECT t.no('V13', 'KLK.DEFINITION_NOT_ACTIVE',
  t.row('qv', jsonb_build_object('hamper_definition_id', t.u(32))));
SELECT t.no('V14', 'quote_version_deadline_after_issue',
  t.row('qv', '{"required_by_date": "2026-10-05"}'));
SELECT t.no('V15', 'quote_version_validity_after_issue',
  t.row('qv', '{"valid_until_date": "2026-10-05"}'));
SELECT t.no('V16', 'KLK.QUOTE_VERSION_BIRTH',
  t.row('qv', jsonb_build_object('accepted_at', '2026-10-07 10:00+05:30',
        'accepted_by_contact_id', t.u(11))));
SELECT t.no('V17', 'KLK.QUOTE_NOT_OPEN',
  t.row('qv', jsonb_build_object('quote_id', t.u(53), 'version_no', 2,
    'supersedes_version_id', t.u(63), 'supersedes_version_no', 1,
    'revision_reason_code', 'QUOTE.RESOURCED')), NULL);
SELECT t.no('V18', 'quote_version_quote_fk',
  t.row('qv', jsonb_build_object('corporate_account_id', t.u(2),
        'hamper_definition_id', t.u(33))));
SELECT t.no('V19', 'quote_version_currency', t.row('qv', '{"currency_code": "USD"}'));
-- rule_version: this service's namespace only, and the one body it reads.
SELECT t.no('V20', 'rule_version_namespace', $q$INSERT INTO app.rule_version
  (rule_version_id, rule_set, version_no, effective_from, body, created_by)
  VALUES (t.u(1201), 'qc.checklist.kangra', 1, '2026-10-01',
          '{"ceiling_minor": "2500000"}', 'seed')$q$, NULL);
SELECT t.no('V21', 'rule_version_ceiling_body', $q$INSERT INTO app.rule_version
  (rule_version_id, rule_set, version_no, effective_from, body, created_by)
  VALUES (t.u(1201), 'corporate.self_serve_ceiling', 1, '2026-10-01',
          '{"ceiling_minor": 250000}', 'seed')$q$, NULL);
SELECT t.no('V22', 'rule_version_ceiling_body', $q$INSERT INTO app.rule_version
  (rule_version_id, rule_set, version_no, effective_from, body, created_by)
  VALUES (t.u(1201), 'corporate.self_serve_ceiling', 1, '2026-10-01',
          '{"ceiling_minor": "250050"}', 'seed')$q$, NULL);
SELECT t.no('V23', '42501', $q$INSERT INTO app.rule_version
  (rule_version_id, rule_set, version_no, effective_from, body, created_by)
  VALUES (t.u(1201), 'corporate.self_serve_ceiling', 1, '2026-10-01',
          '{"ceiling_minor": "2500000"}', 'app')$q$);

-- D-24 end to end: once an approved ceiling exists, a portal quote under it
-- auto-approves with no reviewer — and a ceiling that is not the one in
-- force, or a total above it, is refused.
INSERT INTO app.rule_version (rule_version_id, rule_set, version_no,
  effective_from, body, status, created_by, approved_by)
VALUES (t.u(1202), 'corporate.self_serve_ceiling', 1, '2026-10-01 00:00+05:30',
        '{"ceiling_minor": "1000000"}', 'active', t.ref('user', 104),
        t.ref('user', 105));
INSERT INTO t.base (name, tbl, r) SELECT 'qv_auto', 'quote_version', r
  || jsonb_build_object('quote_version_id', t.u(1072), 'quote_id', t.u(1061),
     'approval_mode', 'auto_under_ceiling', 'approved_by', NULL,
     'prepared_by', t.ref('user', 9011), 'ceiling_rule_version_id', t.u(1202),
     'ceiling_minor', 1000000) FROM t.base WHERE name = 'qv';
SELECT t.ok('V24', t.row('quote') || '; ' || t.row('qv_auto'));
SELECT t.no('V25', 'KLK.CEILING_MISMATCH', t.row('quote') || '; '
  || t.row('qv_auto', '{"ceiling_minor": 2000000}'));
SELECT t.no('V26', 'quote_version_within_ceiling', t.row('quote') || '; '
  || t.row('qv_auto', '{"hamper_count": 4, "total_minor": 1100000}'));
SELECT t.no('V08', 'quote_version_auto_has_no_reviewer', t.row('quote') || '; '
  || t.row('qv_auto', jsonb_build_object('approved_by', t.ref('user', 102))));
SELECT t.no('V27', 'KLK.CEILING_MISMATCH', t.row('quote') || '; '
  || t.row('qv_auto', '{"issued_at": "2026-09-30 10:00+05:30"}'));

-- ======================================================== purchase orders
SELECT t.no('P01', 'purchase_order_number_uq',
  t.row('po', '{"buyer_po_number": "PO/IPS/2026/0412"}'));
SELECT t.no('P02', 'purchase_order_number_as_written',
  t.row('po', '{"buyer_po_number": " PO/IPS/2026/0499"}'));
SELECT t.no('P03', '42501', $q$UPDATE app.purchase_order SET amount_minor = 1
  WHERE purchase_order_id = t.u(71)$q$);
SELECT t.ok('P04', t.row('po', jsonb_build_object('corporate_account_id', t.u(2),
  'buyer_po_number', 'PO/IPS/2026/0412')));

-- ================================================ §05 the main quote, revised
SET ROLE kalakar_corporate_app;
BEGIN;
INSERT INTO app.quote_version (quote_version_id, quote_id, corporate_account_id,
  version_no, hamper_definition_id, hamper_count, unit_price_minor,
  service_fee_minor, total_minor, currency_code, pricing_rule_ref, feasibility_ref,
  required_by_date, valid_until_date, approval_mode, prepared_by, approved_by,
  issued_at) VALUES
  (t.u(61), t.u(51), t.u(1), 1, t.u(31), 2, 260000, 100000, 620000, 'INR',
   t.ref('rule', 7001), t.u(9061), '2026-11-20', '2026-10-20', 'ops_reviewed',
   t.ref('user', 101), t.ref('user', 102), '2026-10-06 09:00+05:30');
UPDATE app.quote SET state = 'issued' WHERE quote_id = t.u(51);
INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic,
  envelope) VALUES (t.ev(901), 'quote', t.ref('quote', 51), 'QuoteApproved',
  'kalakar.demand.corporate.v1', '{"version_no": 1}');
COMMIT;
-- F-09 compensation: a sourcing shortfall re-quotes before committing.
BEGIN;
INSERT INTO app.quote_version (quote_version_id, quote_id, corporate_account_id,
  version_no, supersedes_version_id, supersedes_version_no, revision_reason_code,
  hamper_definition_id, hamper_count, unit_price_minor, service_fee_minor,
  total_minor, currency_code, pricing_rule_ref, feasibility_ref, required_by_date,
  valid_until_date, approval_mode, prepared_by, approved_by, issued_at) VALUES
  (t.u(62), t.u(51), t.u(1), 2, t.u(61), 1, 'QUOTE.RESOURCED', t.u(31), 2, 250000,
   100000, 600000, 'INR', t.ref('rule', 7002), t.u(9062), '2026-11-20',
   '2026-10-20', 'ops_reviewed', t.ref('user', 101), t.ref('user', 102),
   '2026-10-07 09:00+05:30');
COMMIT;
RESET ROLE;
SELECT t.pass('K02', (SELECT count(*) = 2 FROM app.quote_version
                       WHERE quote_id = t.u(51)));

INSERT INTO t.base (name, tbl, r) SELECT 'qv3', 'quote_version', r
  || jsonb_build_object('quote_version_id', t.u(1073), 'quote_id', t.u(51),
     'version_no', 3, 'supersedes_version_id', t.u(62), 'supersedes_version_no', 2,
     'revision_reason_code', 'QUOTE.RESOURCED', 'issued_at', '2026-10-07 10:00+05:30')
  FROM t.base WHERE name = 'qv';
SELECT t.ok('V28', t.row('qv3'));
SELECT t.no('V29', 'quote_version_previous_revision',
  t.row('qv3', jsonb_build_object('supersedes_version_id', t.u(61),
        'supersedes_version_no', 1)));
SELECT t.no('V30', 'quote_version_supersedes_fk',
  t.row('qv3', jsonb_build_object('supersedes_version_id', t.u(61))));
SELECT t.no('V31', 'KLK.QUOTE_VERSION_NOT_LATEST', $q$UPDATE app.quote_version
  SET accepted_at = '2026-10-07 12:00+05:30', accepted_by_contact_id = t.u(11)
  WHERE quote_version_id = t.u(61)$q$);
SELECT t.no('V32', '42501', $q$UPDATE app.quote_version SET unit_price_minor = 1
  WHERE quote_version_id = t.u(62)$q$);
SELECT t.no('V33', 'KLK.QUOTE_VERSION_FROZEN', $q$UPDATE app.quote_version
  SET unit_price_minor = 240000, total_minor = 580000
  WHERE quote_version_id = t.u(62)$q$, NULL);
SELECT t.no('V34', '42501', $q$DELETE FROM app.quote_version
  WHERE quote_version_id = t.u(61)$q$);
SELECT t.no('V35', 'KLK.QUOTE_VERSION_FROZEN', $q$DELETE FROM app.quote_version
  WHERE quote_version_id = t.u(61)$q$, NULL);
SELECT t.no('V36', 'quote_version_accepted_while_valid', $q$UPDATE app.quote_version
  SET accepted_at = '2026-10-21 10:00+05:30', accepted_by_contact_id = t.u(11)
  WHERE quote_version_id = t.u(62)$q$);
SELECT t.no('V37', 'quote_version_acceptor_has_time', $q$UPDATE app.quote_version
  SET accepted_by_contact_id = t.u(11) WHERE quote_version_id = t.u(62)$q$);
SELECT t.no('V38', 'quote_version_acceptor_fk', $q$UPDATE app.quote_version
  SET accepted_at = '2026-10-07 12:00+05:30', accepted_by_contact_id = t.u(12)
  WHERE quote_version_id = t.u(62)$q$);
SELECT t.no('V39', 'KLK.QUOTE_ACCEPTANCE_UNRECORDED', $q$UPDATE app.quote
  SET state = 'accepted', closed_at = now() WHERE quote_id = t.u(51)$q$);

SET ROLE kalakar_corporate_app;
BEGIN;
UPDATE app.quote_version SET accepted_at = '2026-10-07 12:00+05:30',
  accepted_by_contact_id = t.u(11) WHERE quote_version_id = t.u(62);
UPDATE app.quote SET state = 'accepted', closed_at = '2026-10-07 12:00+05:30'
 WHERE quote_id = t.u(51);
COMMIT;
RESET ROLE;
SELECT t.pass('K03', (SELECT state = 'accepted' FROM app.quote
                       WHERE quote_id = t.u(51)));
SELECT t.no('V40', 'KLK.QUOTE_VERSION_FROZEN', $q$UPDATE app.quote_version
  SET accepted_at = '2026-10-07 13:00+05:30' WHERE quote_version_id = t.u(62)$q$);
SELECT t.no('V41', 'KLK.QUOTE_NOT_OPEN', t.row('qv3'));

-- ============================================================ §06 the order
-- A second order is tried against Q3 through the bundle: one field wrong each.
SELECT t.no('O01', 'corporate_order_ref_format',
  t.bundle('{"corporate_order_ref": "order_01J00000000000000000001091"}'));
SELECT t.no('O02', 'corporate_order_advance_recomputed',
  t.bundle('{"advance_minor": 300001, "balance_minor": 299999}'));
SELECT t.no('O03', 'corporate_order_balance_recomputed',
  t.bundle('{"balance_minor": 299999}'));
SELECT t.no('O04', 'corporate_order_advance_bp',
  t.bundle('{"advance_bp": 0, "advance_minor": 0, "balance_minor": 600000}'));
SELECT t.no('O05', 'corporate_order_credit_terms_approved',
  t.bundle('{"balance_basis": "on_dispatch"}'));
SELECT t.no('O06', 'corporate_order_terms_second_person',
  t.bundle(jsonb_build_object('balance_basis', 'on_dispatch',
           'terms_approved_by', t.ref('user', 103))));
SELECT t.ok('O07', t.bundle(jsonb_build_object('balance_basis', 'on_dispatch',
  'terms_approved_by', t.ref('user', 104))));
SELECT t.no('O08', 'corporate_order_escalation_before_deadline',
  t.bundle('{"escalation_trigger_date": "2026-11-20"}'));
SELECT t.no('O09', 'corporate_order_version_fk',
  t.bundle('{"version_accepted_at": "2026-10-07 11:30+05:30"}'));
SELECT t.no('O10', 'corporate_order_version_fk',
  t.bundle('{"total_minor": 620000, "advance_minor": 310000,
             "balance_minor": 310000}'));
SELECT t.no('O11', 'corporate_order_billing_site_fk',
  t.bundle(jsonb_build_object('billing_site_id', t.u(22))));
SELECT t.no('O12', 'corporate_order_delivery_site_fk',
  t.bundle(jsonb_build_object('delivery_site_id', t.u(23))));
SELECT t.no('O13', 'KLK.CORPORATE_ORDER_BIRTH',
  t.bundle(jsonb_build_object('state', 'advance_received',
    'advance_payment_intent_id', t.u(9101), 'advance_capture_event_id', t.ev(1),
    'advance_received_at', '2026-10-09 10:00+05:30')));
SELECT t.no('O14', 'KLK.QUOTE_NOT_ACCEPTED', t.row('quote') || '; '
  || t.row('qv', jsonb_build_object('quote_id', t.u(1061))) || $q$;
  UPDATE app.quote SET state = 'issued' WHERE quote_id = t.u(1061);
  UPDATE app.quote_version SET accepted_at = '2026-10-07 11:00+05:30',
    accepted_by_contact_id = t.u(11) WHERE quote_version_id = t.u(1071); $q$
  || t.bundle(jsonb_build_object('quote_id', t.u(1061),
                                 'quote_version_id', t.u(1071))));
SELECT t.no('O15', 'KLK.UNITS_DISAGREE', t.row('order') || '; ' || t.row('unit1')
  || '; ' || t.row('plan1') || '; ' || t.row('plan2') || '; ' || t.row('plan3')
  || '; ' || t.row('supply'));
SELECT t.no('O16', 'KLK.PLAN_DISAGREES', t.bundle(p2 => '{"planned_units": 3}'));
SELECT t.no('O17', 'KLK.SUPPLY_UNCOMMITTED', t.bundle(s => '{"quantity": 1}'));
SELECT t.no('O18', 'hamper_unit_no_in_range', t.bundle(u2 => '{"unit_no": 3}'));
SELECT t.no('O19', 'hamper_unit_order_fk',
  t.bundle(u2 => '{"hamper_count": 3, "unit_no": 3}'));
SELECT t.no('O20', 'KLK.UNIT_BIRTH', t.bundle(u2 => jsonb_build_object(
  'is_assembled', true, 'assembled_at', '2026-10-08 10:00+05:30',
  'packing_record_id', t.u(501))));
-- the plan: blueprint §05's sources, per-artisan splits, one kind each
SELECT t.no('L01', 'plan_line_craft_from_pieces', t.bundle(p2 =>
  '{"source_kind": "supply_lot", "artisan_id": null, "commission_ref": null}'));
SELECT t.no('L02', 'plan_line_run_names_maker',
  t.bundle(p2 => '{"artisan_id": null}'));
SELECT t.no('L03', 'plan_line_maker_only_for_runs',
  t.bundle(p2 => '{"source_kind": "hub_stock"}'));
SELECT t.no('L04', 'plan_line_set_names_set', t.bundle(p2 =>
  '{"source_kind": "sibling_set", "artisan_id": null, "commission_ref": null}'));
SELECT t.no('L05', 'plan_line_set_only_for_sets',
  t.bundle(p2 => jsonb_build_object('sibling_set_id', t.u(902))));
SELECT t.no('L06', 'plan_line_units_positive',
  t.bundle(p2 => '{"planned_units": 0}'));
SELECT t.no('L07', 'plan_line_supply_from_lots', t.bundle(p2 =>
  jsonb_build_object('hamper_component_id', t.u(43), 'component_kind', 'supply')));
SELECT t.no('L08', 'plan_line_component_fk',
  t.bundle(p2 => jsonb_build_object('hamper_component_id', t.u(44))));
SELECT t.no('L09', 'plan_line_source_once_uq', t.bundle() || '; '
  || t.row('plan2', jsonb_build_object('plan_line_id', t.u(1114))));
SELECT t.ok('L10', t.bundle(p2 => '{"planned_units": 3}') || '; '
  || t.row('plan2', jsonb_build_object('plan_line_id', t.u(1114),
     'artisan_id', t.u(908), 'commission_ref', t.u(909), 'planned_units', 1)));
-- the lot earmark
SELECT t.no('M01', 'supply_commitment_outlives_deadline',
  t.bundle(s => '{"lot_expires_on": "2026-11-15"}'));
SELECT t.no('M02', 'supply_commitment_quantity_positive',
  t.bundle(s => '{"quantity": 0}'));
SELECT t.no('M03', 'supply_commitment_supply_only', t.bundle(s =>
  jsonb_build_object('plan_line_id', t.u(1111), 'hamper_component_id', t.u(41),
                     'component_kind', 'craft')));
SELECT t.no('M04', 'KLK.COMMITMENT_BIRTH', t.bundle(s => jsonb_build_object(
  'released_at', '2026-10-08 11:00+05:30', 'release_reason_code', 'CORP.RESOURCED')));
SELECT t.no('M05', 'supply_commitment_deadline_fk',
  t.bundle(s => '{"required_by_date": "2026-11-25"}'));

-- K04 · the order itself, as the app: confirmed, boxed, planned, earmarked.
SET ROLE kalakar_corporate_app;
BEGIN;
INSERT INTO app.corporate_order (corporate_order_id, corporate_order_ref,
  corporate_account_id, quote_id, quote_version_id, version_accepted_at,
  hamper_definition_id, hamper_count, total_minor, required_by_date, currency_code,
  purchase_order_id, billing_site_id, billing_gstin, delivery_site_id, advance_bp,
  advance_minor, balance_minor, balance_basis, terms_requested_by,
  escalation_trigger_date, state, confirmed_at) VALUES
  (t.u(81), t.ref('corpord', 81), t.u(1), t.u(51), t.u(62),
   '2026-10-07 12:00+05:30', t.u(31), 2, 600000, '2026-11-20', 'INR', t.u(71),
   t.u(21), t.gstin('07AABCK1234L1Z'), t.u(22), 5000, 300000, 300000,
   'before_dispatch', t.ref('user', 103), '2026-11-05', 'confirmed',
   '2026-10-08 10:00+05:30');
INSERT INTO app.hamper_unit (hamper_unit_id, corporate_order_id,
  hamper_definition_id, hamper_count, unit_no) VALUES
  (t.u(91), t.u(81), t.u(31), 2, 1), (t.u(92), t.u(81), t.u(31), 2, 2);
INSERT INTO app.plan_line (plan_line_id, corporate_order_id, hamper_definition_id,
  hamper_component_id, component_kind, source_kind, artisan_id, commission_ref,
  planned_units) VALUES
  (t.u(101), t.u(81), t.u(31), t.u(41), 'craft', 'hub_stock', NULL, NULL, 2),
  (t.u(102), t.u(81), t.u(31), t.u(42), 'craft', 'production_run', t.u(904),
   t.u(905), 4),
  (t.u(103), t.u(81), t.u(31), t.u(43), 'supply', 'supply_lot', NULL, NULL, 2);
INSERT INTO app.supply_commitment (supply_commitment_id, plan_line_id,
  corporate_order_id, hamper_component_id, hamper_definition_id, component_kind,
  required_by_date, supply_lot_id, lot_expires_on, quantity, committed_at,
  commit_movement_id) VALUES
  (t.u(111), t.u(103), t.u(81), t.u(43), t.u(31), 'supply', '2026-11-20',
   t.u(906), '2027-03-31', 2, '2026-10-08 10:00+05:30', t.u(112));
INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic,
  envelope) VALUES (t.ev(902), 'corporate_order', t.ref('corpord', 81),
  'CorporateOrderConfirmed', 'kalakar.demand.corporate.v1', '{"hampers": 2}');
COMMIT;
-- O2: a second order on Q3, kept to walk the cancellation path.
DO $$ BEGIN EXECUTE t.bundle(); END $$;
RESET ROLE;
SELECT t.pass('K04', (SELECT count(*) = 2 FROM app.corporate_order)
  AND (SELECT count(*) = 4 FROM app.hamper_unit));

SELECT t.no('O21', 'KLK.CORPORATE_ORDER_TRANSITION', $q$UPDATE app.corporate_order
  SET state = 'assembling' WHERE corporate_order_id = t.u(81)$q$);
SELECT t.no('O22', 'KLK.CORPORATE_ORDER_IMMUTABLE', $q$UPDATE app.corporate_order
  SET advance_bp = 4000, advance_minor = 240000, balance_minor = 360000
  WHERE corporate_order_id = t.u(81)$q$);
SELECT t.no('O23', 'corporate_order_advance_has_capture', $q$UPDATE
  app.corporate_order SET state = 'advance_received'
  WHERE corporate_order_id = t.u(81)$q$);
SELECT t.no('O24', 'corporate_order_advance_capture_complete', $q$UPDATE
  app.corporate_order SET state = 'advance_received',
  advance_capture_event_id = t.ev(1), advance_received_at = now()
  WHERE corporate_order_id = t.u(81)$q$);
SELECT t.no('O25', 'corporate_order_cancel_is_explained', $q$UPDATE
  app.corporate_order SET state = 'cancelled', cancelled_at = now()
  WHERE corporate_order_id = t.u(81)$q$);
SELECT t.no('O26', 'corporate_order_cancel_only_when_cancelled', $q$UPDATE
  app.corporate_order SET cancel_reason_code = 'CORP.ADVANCE_MISSED'
  WHERE corporate_order_id = t.u(81)$q$);
SELECT t.no('O27', '42501', $q$DELETE FROM app.corporate_order
  WHERE corporate_order_id = t.u(1091)$q$);
-- blueprint §05: supply lots are committed at confirmation, and stay so
SELECT t.no('M06', 'KLK.SUPPLY_UNCOMMITTED', $q$UPDATE app.supply_commitment
  SET released_at = now(), release_reason_code = 'CORP.RESOURCED',
  release_movement_id = t.u(1133) WHERE supply_commitment_id = t.u(1121)$q$);
SELECT t.no('M07', 'supply_commitment_release_is_explained', $q$UPDATE
  app.supply_commitment SET released_at = now()
  WHERE supply_commitment_id = t.u(1121)$q$);
SELECT t.no('M08', 'KLK.COMMITMENT_IMMUTABLE', $q$UPDATE app.supply_commitment
  SET quantity = 3 WHERE supply_commitment_id = t.u(1121)$q$);

-- K05 · the advance arrives; pieces may now be committed (F-09).
INSERT INTO t.base (name, tbl, r) VALUES
('alloc', 'corporate_allocation', jsonb_build_object('corporate_allocation_id',
  t.u(401), 'corporate_order_id', t.u(81), 'hamper_unit_id', t.u(91),
  'hamper_definition_id', t.u(31), 'hamper_component_id', t.u(41),
  'plan_line_id', t.u(101), 'component_kind', 'craft', 'piece_id', t.u(201),
  'reservation_id', t.u(301), 'intake_event_id', t.u(9201),
  'at_hub_since', '2026-10-10 10:00+05:30', 'committed_at', '2026-10-11 10:00+05:30',
  'state', 'awaiting_confirmation'));
SELECT t.no('X01', 'KLK.COMMIT_BEFORE_ADVANCE', t.row('alloc'));
SET ROLE kalakar_corporate_app;
UPDATE app.corporate_order SET state = 'advance_received',
  advance_payment_intent_id = t.u(9101), advance_capture_event_id = t.ev(1),
  advance_received_at = '2026-10-09 10:00+05:30' WHERE corporate_order_id = t.u(81);
RESET ROLE;
SELECT t.pass('K05', (SELECT state = 'advance_received' FROM app.corporate_order
                       WHERE corporate_order_id = t.u(81)));
SELECT t.no('O28', 'KLK.CORPORATE_ORDER_EVIDENCE_SET', $q$UPDATE app.corporate_order
  SET advance_capture_event_id = t.ev(2) WHERE corporate_order_id = t.u(81)$q$);
SELECT t.no('O29', 'KLK.UNIT_INCOMPLETE', $q$UPDATE app.corporate_order
  SET state = 'assembling' WHERE corporate_order_id = t.u(81)$q$);

-- ===================================================== §07 allocation
SELECT t.ok('B11', t.row('alloc'));
SELECT t.no('X02', 'corporate_allocation_pair_uq', t.row('alloc') || $q$;
  UPDATE app.corporate_allocation SET state = 'released', closed_at = now(),
    close_reason_code = 'ALLOC.REPLANNED' WHERE corporate_allocation_id = t.u(401);
  $q$ || t.row('alloc', jsonb_build_object('corporate_allocation_id', t.u(499),
    'hamper_unit_id', t.u(92))));
SELECT t.no('X03', 'corporate_allocation_piece_live_once', t.row('alloc') || '; '
  || t.row('alloc', jsonb_build_object('corporate_allocation_id', t.u(499),
     'hamper_unit_id', t.u(92), 'reservation_id', t.u(302))));
SELECT t.no('X04', 'corporate_allocation_at_hub_first',
  t.row('alloc', '{"at_hub_since": "2026-10-12 10:00+05:30"}'));
SELECT t.no('X05', 'corporate_allocation_craft_only',
  t.row('alloc', jsonb_build_object('hamper_component_id', t.u(43),
        'plan_line_id', t.u(103), 'component_kind', 'supply')));
SELECT t.no('X06', 'corporate_allocation_unit_fk',
  t.row('alloc', jsonb_build_object('hamper_unit_id', t.u(1101))));
SELECT t.no('X07', 'corporate_allocation_plan_fk',
  t.row('alloc', jsonb_build_object('plan_line_id', t.u(102))));
SELECT t.no('X08', 'corporate_allocation_confirmed_has_evidence',
  t.row('alloc', '{"state": "confirmed"}'));
SELECT t.no('X09', 'corporate_allocation_awaiting_has_no_evidence',
  t.row('alloc', jsonb_build_object('confirmation_event_id', t.ev(10))));
SELECT t.no('X10', 'KLK.ALLOCATION_BIRTH', t.row('alloc', jsonb_build_object(
  'state', 'superseded', 'closed_at', '2026-10-11 10:00+05:30',
  'close_reason_code', 'ALLOC.QC_SUBSTITUTED')));
SELECT t.no('X11', 'KLK.UNIT_OVERFILLED', t.row('alloc') || '; '
  || t.row('alloc', jsonb_build_object('corporate_allocation_id', t.u(499),
     'piece_id', t.u(299), 'reservation_id', t.u(399))));
SELECT t.no('X12', 'KLK.PLAN_LINE_OVERDRAWN', t.row('alloc') || '; '
  || t.row('alloc', jsonb_build_object('corporate_allocation_id', t.u(498),
     'hamper_unit_id', t.u(92), 'piece_id', t.u(298), 'reservation_id', t.u(398)))
  || '; ' || t.row('alloc', jsonb_build_object('corporate_allocation_id', t.u(497),
     'hamper_unit_id', t.u(92), 'piece_id', t.u(297), 'reservation_id', t.u(397))));
SELECT t.no('X13', 'corporate_allocation_closed_is_explained', t.row('alloc') || $q$;
  UPDATE app.corporate_allocation SET state = 'released', closed_at = now()
   WHERE corporate_allocation_id = t.u(401)$q$);
SELECT t.no('X14', 'corporate_allocation_replaced_piece_names_row',
  t.row('alloc', jsonb_build_object('replaced_piece_id', t.u(205))));

-- K06 · box 1 committed and confirmed by ReservationConfirmed.
SET ROLE kalakar_corporate_app;
BEGIN;
INSERT INTO app.corporate_allocation (corporate_allocation_id, corporate_order_id,
  hamper_unit_id, hamper_definition_id, hamper_component_id, plan_line_id,
  component_kind, piece_id, reservation_id, intake_event_id, at_hub_since,
  committed_at, state) VALUES
  (t.u(401), t.u(81), t.u(91), t.u(31), t.u(41), t.u(101), 'craft', t.u(201),
   t.u(301), t.u(9201), '2026-10-10 10:00+05:30', '2026-10-11 10:00+05:30',
   'awaiting_confirmation'),
  (t.u(402), t.u(81), t.u(91), t.u(31), t.u(42), t.u(102), 'craft', t.u(202),
   t.u(301), t.u(9202), '2026-10-10 10:00+05:30', '2026-10-11 10:00+05:30',
   'awaiting_confirmation'),
  (t.u(403), t.u(81), t.u(91), t.u(31), t.u(42), t.u(102), 'craft', t.u(203),
   t.u(301), t.u(9203), '2026-10-10 10:00+05:30', '2026-10-11 10:00+05:30',
   'awaiting_confirmation');
INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic,
  envelope) VALUES (t.ev(903), 'corporate_order', t.ref('corpord', 81),
  'ComponentsCommitted', 'kalakar.demand.corporate.v1', '{"pieces": 3}');
COMMIT;
UPDATE app.corporate_allocation SET state = 'confirmed',
  confirmation_event_id = t.ev(11), confirmed_at = '2026-10-11 10:01+05:30'
 WHERE corporate_allocation_id IN (t.u(401), t.u(402), t.u(403));
RESET ROLE;
SELECT t.pass('K06', (SELECT count(*) = 3 FROM app.corporate_allocation
                       WHERE state = 'confirmed'));
SELECT t.no('X15', 'KLK.ALLOCATION_IMMUTABLE', $q$UPDATE app.corporate_allocation
  SET piece_id = t.u(299) WHERE corporate_allocation_id = t.u(401)$q$);
SELECT t.no('X16', 'KLK.CORPORATE_ALLOCATION_TRANSITION', $q$UPDATE
  app.corporate_allocation SET state = 'awaiting_confirmation',
  confirmation_event_id = NULL, confirmed_at = NULL
  WHERE corporate_allocation_id = t.u(401)$q$);
SELECT t.no('X17', 'KLK.ALLOCATION_IMMUTABLE', $q$UPDATE app.corporate_allocation
  SET confirmation_event_id = t.ev(12) WHERE corporate_allocation_id = t.u(401)$q$);
-- The state CHECK, proved in the one state where it stands alone.
SELECT t.no('X18', 'corporate_allocation_state', $q$ALTER TABLE
  app.corporate_allocation DISABLE TRIGGER corporate_allocation_guard;
  UPDATE app.corporate_allocation SET state = 'sold'
   WHERE corporate_allocation_id = t.u(401)$q$, NULL);
SELECT t.no('U01', 'KLK.UNIT_INCOMPLETE', $q$UPDATE app.hamper_unit
  SET is_assembled = true, assembled_at = now(), packing_record_id = t.u(502)
  WHERE hamper_unit_id = t.u(92)$q$);

-- K07 · box 2, then F-03 at bulk QC: piece 205 fails and 207 replaces it.
SET ROLE kalakar_corporate_app;
BEGIN;
INSERT INTO app.corporate_allocation (corporate_allocation_id, corporate_order_id,
  hamper_unit_id, hamper_definition_id, hamper_component_id, plan_line_id,
  component_kind, piece_id, reservation_id, intake_event_id, at_hub_since,
  committed_at, state, confirmation_event_id, confirmed_at) VALUES
  (t.u(404), t.u(81), t.u(92), t.u(31), t.u(41), t.u(101), 'craft', t.u(204),
   t.u(302), t.u(9204), '2026-10-12 10:00+05:30', '2026-10-13 10:00+05:30',
   'confirmed', t.ev(14), '2026-10-13 10:01+05:30'),
  (t.u(405), t.u(81), t.u(92), t.u(31), t.u(42), t.u(102), 'craft', t.u(205),
   t.u(302), t.u(9205), '2026-10-12 10:00+05:30', '2026-10-13 10:00+05:30',
   'confirmed', t.ev(14), '2026-10-13 10:01+05:30'),
  (t.u(406), t.u(81), t.u(92), t.u(31), t.u(42), t.u(102), 'craft', t.u(206),
   t.u(302), t.u(9206), '2026-10-12 10:00+05:30', '2026-10-13 10:00+05:30',
   'confirmed', t.ev(14), '2026-10-13 10:01+05:30');
COMMIT;
BEGIN;
UPDATE app.corporate_allocation SET state = 'superseded',
  closed_at = '2026-10-20 10:00+05:30', close_reason_code = 'ALLOC.QC_SUBSTITUTED'
 WHERE corporate_allocation_id = t.u(405);
INSERT INTO app.corporate_allocation (corporate_allocation_id, corporate_order_id,
  hamper_unit_id, hamper_definition_id, hamper_component_id, plan_line_id,
  component_kind, piece_id, reservation_id, intake_event_id, at_hub_since,
  committed_at, state, confirmation_event_id, confirmed_at, replaces_allocation_id,
  replaced_piece_id) VALUES
  (t.u(407), t.u(81), t.u(92), t.u(31), t.u(42), t.u(102), 'craft', t.u(207),
   t.u(303), t.u(9207), '2026-10-18 10:00+05:30', '2026-10-20 10:00+05:30',
   'confirmed', t.ev(15), '2026-10-20 10:01+05:30', t.u(405), t.u(205));
COMMIT;
RESET ROLE;
-- The derived read after the sequence: two live objects in the slot, three rows.
SELECT t.pass('K07', (SELECT count(*) FILTER (WHERE state = 'confirmed') = 2
                         AND count(*) = 3 FROM app.corporate_allocation
                       WHERE hamper_unit_id = t.u(92)
                         AND hamper_component_id = t.u(42)));
INSERT INTO t.base (name, tbl, r) SELECT 'subst', 'corporate_allocation', r
  || jsonb_build_object('corporate_allocation_id', t.u(408), 'hamper_unit_id',
     t.u(92), 'hamper_component_id', t.u(42), 'plan_line_id', t.u(102),
     'piece_id', t.u(208), 'reservation_id', t.u(304), 'state', 'confirmed',
     'confirmation_event_id', t.ev(16), 'confirmed_at', '2026-10-20 10:02+05:30',
     'replaces_allocation_id', t.u(406), 'replaced_piece_id', t.u(206))
  FROM t.base WHERE name = 'alloc';
SELECT t.ok('X19', $q$UPDATE app.corporate_allocation SET state = 'superseded',
  closed_at = now(), close_reason_code = 'ALLOC.QC_SUBSTITUTED'
  WHERE corporate_allocation_id = t.u(406); $q$ || t.row('subst'));
SELECT t.no('X20', 'corporate_allocation_substitution_changes_piece',
  $q$UPDATE app.corporate_allocation SET state = 'superseded', closed_at = now(),
  close_reason_code = 'ALLOC.QC_SUBSTITUTED' WHERE corporate_allocation_id = t.u(406);
  $q$ || t.row('subst', jsonb_build_object('piece_id', t.u(206))));
SELECT t.no('X21', 'corporate_allocation_replaces_fk', t.row('subst',
  jsonb_build_object('replaced_piece_id', t.u(204))));
SELECT t.no('X22', 'corporate_allocation_replaced_once_uq', t.row('subst',
  jsonb_build_object('replaces_allocation_id', t.u(405), 'replaced_piece_id',
                     t.u(205))));
SELECT t.no('X23', 'corporate_allocation_replaces_fk', t.row('subst',
  jsonb_build_object('hamper_unit_id', t.u(91))));
SELECT t.no('X24', 'KLK.CORPORATE_ALLOCATION_TERMINAL', $q$UPDATE
  app.corporate_allocation SET state = 'confirmed', closed_at = NULL,
  close_reason_code = NULL WHERE corporate_allocation_id = t.u(405)$q$);
SELECT t.no('X25', 'KLK.UNIT_INCOMPLETE', $q$UPDATE app.corporate_allocation
  SET state = 'released', closed_at = now(), close_reason_code = 'ALLOC.REPLANNED'
  WHERE corporate_allocation_id = t.u(406);
  UPDATE app.corporate_order SET state = 'assembling'
  WHERE corporate_order_id = t.u(81)$q$);

-- K08 · every box full and confirmed: assembly begins.
SET ROLE kalakar_corporate_app;
UPDATE app.corporate_order SET state = 'assembling' WHERE corporate_order_id = t.u(81);
RESET ROLE;
SELECT t.pass('K08', (SELECT state = 'assembling' FROM app.corporate_order
                       WHERE corporate_order_id = t.u(81)));

-- ====================================================== §08 boxes and dispatch
INSERT INTO t.base (name, tbl, r) VALUES
('deliv', 'corporate_delivery', jsonb_build_object('corporate_delivery_id',
  t.u(601), 'corporate_order_id', t.u(81), 'corporate_site_id', t.u(22),
  'delivery_mode', 'freight', 'carrier_name', 'Gati', 'consignment_note_no',
  'LR-88213', 'state', 'preparing'));
SELECT t.no('U02', 'hamper_unit_assembled_is_packed', $q$UPDATE app.hamper_unit
  SET is_assembled = true, assembled_at = now() WHERE hamper_unit_id = t.u(91)$q$);
SELECT t.no('U03', 'hamper_unit_unassembled_is_unpacked', $q$UPDATE app.hamper_unit
  SET packing_record_id = t.u(501) WHERE hamper_unit_id = t.u(91)$q$);
SELECT t.no('U04', 'hamper_unit_packed_once_uq', $q$UPDATE app.hamper_unit
  SET is_assembled = true, assembled_at = now(), packing_record_id = t.u(501)
  WHERE hamper_unit_id IN (t.u(91), t.u(92))$q$);
SELECT t.no('D01', 'delivery_unit_unit_fk', t.row('deliv') || $q$;
  INSERT INTO app.delivery_unit (corporate_delivery_id, hamper_unit_id,
    corporate_order_id, delivery_state, unit_assembled)
  VALUES (t.u(601), t.u(91), t.u(81), 'preparing', true)$q$);
SELECT t.no('D02', 'delivery_unit_box_is_packed', t.row('deliv') || $q$;
  INSERT INTO app.delivery_unit (corporate_delivery_id, hamper_unit_id,
    corporate_order_id, delivery_state, unit_assembled)
  VALUES (t.u(601), t.u(91), t.u(81), 'preparing', false)$q$);
SET ROLE kalakar_corporate_app;
UPDATE app.hamper_unit SET is_assembled = true,
  assembled_at = '2026-10-25 10:00+05:30', packing_record_id = t.u(501)
 WHERE hamper_unit_id = t.u(91);
UPDATE app.hamper_unit SET is_assembled = true,
  assembled_at = '2026-10-25 11:00+05:30', packing_record_id = t.u(502)
 WHERE hamper_unit_id = t.u(92);
RESET ROLE;
SELECT t.pass('K09', (SELECT bool_and(is_assembled) FROM app.hamper_unit
                       WHERE corporate_order_id = t.u(81)));
SELECT t.no('U05', 'KLK.UNIT_IMMUTABLE', $q$UPDATE app.hamper_unit
  SET is_assembled = false, assembled_at = NULL, packing_record_id = NULL
  WHERE hamper_unit_id = t.u(91)$q$);
SELECT t.no('U06', 'KLK.ALLOCATION_IMMUTABLE', $q$UPDATE app.corporate_allocation
  SET hamper_unit_id = t.u(92) WHERE corporate_allocation_id = t.u(401)$q$);

SELECT t.ok('B12', t.row('deliv'));
SELECT t.no('D03', 'corporate_delivery_courier_names_awb', t.row('deliv',
  jsonb_build_object('delivery_mode', 'courier', 'carrier_name', NULL,
    'consignment_note_no', NULL, 'courier_id', t.u(9301))));
SELECT t.no('D04', 'corporate_delivery_awb_only_by_courier', t.row('deliv',
  jsonb_build_object('courier_id', t.u(9301), 'awb', 'BD12345678')));
SELECT t.no('D05', 'corporate_delivery_freight_names_note',
  t.row('deliv', '{"consignment_note_no": null}'));
SELECT t.no('D06', 'corporate_delivery_note_only_by_freight',
  t.row('deliv', '{"delivery_mode": "buyer_collection"}'));
SELECT t.no('D07', 'corporate_delivery_awb_shape', t.row('deliv',
  jsonb_build_object('delivery_mode', 'courier', 'carrier_name', NULL,
    'consignment_note_no', NULL, 'courier_id', t.u(9301), 'awb', 'bd 12')));
SELECT t.no('D08', 'corporate_delivery_v1_single_destination_fk',
  t.row('deliv', jsonb_build_object('corporate_site_id', t.u(21))));
SELECT t.no('D09', 'KLK.CORPORATE_DELIVERY_BIRTH', t.row('deliv',
  '{"state": "dispatched", "dispatched_at": "2026-11-01 10:00+05:30"}'));
SELECT t.no('D10', 'KLK.ORDER_NOT_SHIPPABLE',
  t.row('deliv', jsonb_build_object('corporate_order_id', t.u(1091),
        'corporate_site_id', t.u(22))));

-- K10 · one freight dispatch with both boxes.
SET ROLE kalakar_corporate_app;
BEGIN;
INSERT INTO app.corporate_delivery (corporate_delivery_id, corporate_order_id,
  corporate_site_id, delivery_mode, carrier_name, consignment_note_no, state)
VALUES (t.u(601), t.u(81), t.u(22), 'freight', 'Gati', 'LR-88213', 'preparing');
INSERT INTO app.delivery_unit (corporate_delivery_id, hamper_unit_id,
  corporate_order_id, delivery_state, unit_assembled) VALUES
  (t.u(601), t.u(91), t.u(81), 'preparing', true),
  (t.u(601), t.u(92), t.u(81), 'preparing', true);
COMMIT;
RESET ROLE;
SELECT t.pass('K10', (SELECT count(*) = 2 FROM app.delivery_unit));
SELECT t.no('D11', 'corporate_delivery_dispatched_has_time', $q$UPDATE
  app.corporate_delivery SET state = 'dispatched'
  WHERE corporate_delivery_id = t.u(601)$q$);
SELECT t.no('D12', 'delivery_unit_live_once', t.row('deliv', jsonb_build_object(
  'corporate_delivery_id', t.u(602))) || $q$;
  INSERT INTO app.delivery_unit (corporate_delivery_id, hamper_unit_id,
    corporate_order_id, delivery_state, unit_assembled)
  VALUES (t.u(602), t.u(91), t.u(81), 'preparing', true)$q$);
SELECT t.no('D13', 'KLK.CORPORATE_DELIVERY_IMMUTABLE', $q$UPDATE
  app.corporate_delivery SET carrier_name = 'Safexpress'
  WHERE corporate_delivery_id = t.u(601)$q$);
SET ROLE kalakar_corporate_app;
UPDATE app.corporate_delivery SET state = 'dispatched',
  dispatched_at = '2026-11-01 10:00+05:30' WHERE corporate_delivery_id = t.u(601);
RESET ROLE;
SELECT t.pass('K11', (SELECT bool_and(delivery_state = 'dispatched')
                        FROM app.delivery_unit));
SELECT t.no('D14', 'KLK.CORPORATE_DELIVERY_TRANSITION', $q$UPDATE
  app.corporate_delivery SET state = 'preparing', dispatched_at = NULL
  WHERE corporate_delivery_id = t.u(601)$q$);
SELECT t.no('D15', 'corporate_delivery_handover_cites_receipt', $q$UPDATE
  app.corporate_delivery SET state = 'delivered',
  delivered_at = '2026-11-03 15:00+05:30' WHERE corporate_delivery_id = t.u(601)$q$);
SELECT t.no('D16', 'corporate_delivery_delivered_after_dispatch', $q$UPDATE
  app.corporate_delivery SET state = 'delivered', receipt_asset_id = t.u(9601),
  delivered_at = '2026-10-31 15:00+05:30' WHERE corporate_delivery_id = t.u(601)$q$);
SELECT t.no('D17', 'corporate_delivery_delivered_has_time', $q$UPDATE
  app.corporate_delivery SET state = 'delivered', receipt_asset_id = t.u(9601)
  WHERE corporate_delivery_id = t.u(601)$q$);
SELECT t.no('D18', 'corporate_delivery_terminal_is_explained', $q$UPDATE
  app.corporate_delivery SET state = 'failed' WHERE corporate_delivery_id = t.u(601)$q$);
-- A lost dispatch frees its boxes, by cascade, to travel again.
SELECT t.ok('D19', $q$UPDATE app.corporate_delivery SET state = 'failed',
  closed_reason_code = 'SHIP.LOST' WHERE corporate_delivery_id = t.u(601); $q$
  || t.row('deliv', jsonb_build_object('corporate_delivery_id', t.u(602))) || $q$;
  INSERT INTO app.delivery_unit (corporate_delivery_id, hamper_unit_id,
    corporate_order_id, delivery_state, unit_assembled)
  VALUES (t.u(602), t.u(91), t.u(81), 'preparing', true)$q$, 'kalakar_corporate_app',
  $q$SELECT delivery_state = 'failed' FROM app.delivery_unit
     WHERE corporate_delivery_id = t.u(601) AND hamper_unit_id = t.u(91)$q$);
SELECT t.no('D20', 'corporate_order_dispatch_needs_balance', $q$UPDATE
  app.corporate_order SET state = 'dispatched', dispatched_at = '2026-11-01 10:00+05:30'
  WHERE corporate_order_id = t.u(81)$q$);
SELECT t.ok('D21', $q$UPDATE app.corporate_order SET balance_payment_intent_id =
  t.u(9102), balance_capture_event_id = t.ev(3),
  balance_received_at = '2026-10-31 10:00+05:30', state = 'dispatched',
  dispatched_at = '2026-11-01 10:00+05:30' WHERE corporate_order_id = t.u(81)$q$);
SELECT t.no('D22', 'KLK.ORDER_UNDELIVERED', $q$UPDATE app.corporate_order SET
  balance_payment_intent_id = t.u(9102), balance_capture_event_id = t.ev(3),
  balance_received_at = '2026-10-31 10:00+05:30', state = 'dispatched',
  dispatched_at = '2026-11-01 10:00+05:30' WHERE corporate_order_id = t.u(81);
  UPDATE app.corporate_order SET state = 'delivered',
  delivered_at = '2026-11-03 15:00+05:30' WHERE corporate_order_id = t.u(81)$q$);

-- K12 · balance, dispatch, delivery on a signed receipt, and the event.
SET ROLE kalakar_corporate_app;
BEGIN;
UPDATE app.corporate_order SET balance_payment_intent_id = t.u(9102),
  balance_capture_event_id = t.ev(3), balance_received_at = '2026-10-31 10:00+05:30',
  state = 'dispatched', dispatched_at = '2026-11-01 10:00+05:30'
 WHERE corporate_order_id = t.u(81);
COMMIT;
BEGIN;
UPDATE app.corporate_delivery SET state = 'delivered', receipt_asset_id = t.u(9601),
  delivered_at = '2026-11-03 15:00+05:30' WHERE corporate_delivery_id = t.u(601);
UPDATE app.corporate_order SET state = 'delivered',
  delivered_at = '2026-11-03 15:00+05:30' WHERE corporate_order_id = t.u(81);
INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic,
  envelope) VALUES (t.ev(904), 'corporate_order', t.ref('corpord', 81),
  'CorporateOrderDelivered', 'kalakar.demand.corporate.v1', '{"boxes": 2}');
COMMIT;
RESET ROLE;
SELECT t.pass('K12', (SELECT state = 'delivered' FROM app.corporate_order
                       WHERE corporate_order_id = t.u(81)));
SELECT t.no('D23', 'KLK.CORPORATE_DELIVERY_TERMINAL', $q$UPDATE
  app.corporate_delivery SET state = 'failed', closed_reason_code = 'SHIP.LOST'
  WHERE corporate_delivery_id = t.u(601)$q$);

-- ========================================================= §09 impact report
INSERT INTO t.base (name, tbl, r) VALUES
('impact', 'impact_report', jsonb_build_object('impact_report_id', t.u(701),
  'corporate_order_id', t.u(81), 'order_delivered_at', '2026-11-03 15:00+05:30',
  'report_no', 1, 'piece_count', 6, 'artisan_count', 3, 'village_count', 2,
  'craft_count', 2, 'artisan_paid_minor', 900000, 'currency_code', 'INR',
  'provenance_as_of', '2026-11-10 10:00+05:30', 'document_asset_id', t.u(9701),
  'issued_by', t.ref('user', 106), 'issued_at', '2026-11-11 10:00+05:30'));
SELECT t.ok('B13', t.row('impact'));
SELECT t.no('I01', 'impact_report_after_payout_due', t.row('impact',
  '{"issued_at": "2026-11-09 10:00+05:30", "provenance_as_of":
    "2026-11-09 09:00+05:30"}'));
SELECT t.no('I02', 'impact_report_makers_within_pieces',
  t.row('impact', '{"artisan_count": 7}'));
SELECT t.no('I03', 'impact_report_villages_within_makers',
  t.row('impact', '{"village_count": 4}'));
SELECT t.no('I04', 'impact_report_crafts_within_pieces',
  t.row('impact', '{"craft_count": 7}'));
SELECT t.no('I05', 'impact_report_paid_whole_rupees',
  t.row('impact', '{"artisan_paid_minor": 900050}'));
SELECT t.no('I06', 'KLK.IMPACT_COUNT_DISAGREES',
  t.row('impact', '{"piece_count": 5}'));
SELECT t.no('I07', 'impact_report_order_fk',
  t.row('impact', '{"order_delivered_at": "2026-11-02 15:00+05:30"}'));
SELECT t.no('I08', 'impact_report_read_after_delivery',
  t.row('impact', '{"provenance_as_of": "2026-11-02 10:00+05:30"}'));
SELECT t.no('I09', 'impact_report_correction_names_original',
  t.row('impact', '{"report_no": 2}'));

-- K13 · the report, from provenance, once the payout promise has fallen due.
SET ROLE kalakar_corporate_app;
BEGIN;
INSERT INTO app.impact_report (impact_report_id, corporate_order_id,
  order_delivered_at, report_no, piece_count, artisan_count, village_count,
  craft_count, artisan_paid_minor, currency_code, provenance_as_of,
  document_asset_id, issued_by, issued_at) VALUES
  (t.u(701), t.u(81), '2026-11-03 15:00+05:30', 1, 6, 3, 2, 2, 900000, 'INR',
   '2026-11-10 10:00+05:30', t.u(9701), t.ref('user', 106), '2026-11-11 10:00+05:30');
INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic,
  envelope) VALUES (t.ev(905), 'corporate_order', t.ref('corpord', 81),
  'ImpactReportGenerated', 'kalakar.demand.corporate.v1', '{"report_no": 1}');
COMMIT;
UPDATE app.corporate_order SET state = 'closed', closed_at = '2026-11-11 11:00+05:30'
 WHERE corporate_order_id = t.u(81);
RESET ROLE;
SELECT t.pass('K13', (SELECT state = 'closed' FROM app.corporate_order
                       WHERE corporate_order_id = t.u(81)));
INSERT INTO t.base (name, tbl, r) SELECT 'impact2', 'impact_report', r
  || jsonb_build_object('impact_report_id', t.u(702), 'report_no', 2,
     'supersedes_report_id', t.u(701), 'supersedes_report_no', 1,
     'artisan_count', 4, 'issued_at', '2026-11-12 10:00+05:30')
  FROM t.base WHERE name = 'impact';
SELECT t.no('I11', 'impact_report_one_standing', t.row('impact2'));
SELECT t.no('I12', '42501', $q$UPDATE app.impact_report SET piece_count = 7
  WHERE impact_report_id = t.u(701)$q$);
SELECT t.no('I13', 'KLK.IMPACT_REPORT_FROZEN', $q$UPDATE app.impact_report
  SET artisan_paid_minor = 1000000 WHERE impact_report_id = t.u(701)$q$, NULL);
SELECT t.no('I14', '42501', $q$DELETE FROM app.impact_report
  WHERE impact_report_id = t.u(701)$q$);
SELECT t.no('I15', 'KLK.IMPACT_REPORT_FROZEN', $q$DELETE FROM app.impact_report
  WHERE impact_report_id = t.u(701)$q$, NULL);
SELECT t.no('I16', 'impact_report_withdrawal_is_explained', $q$UPDATE
  app.impact_report SET withdrawn_at = now() WHERE impact_report_id = t.u(701)$q$);
SELECT t.ok('I17', $q$UPDATE app.impact_report SET withdrawn_at = now(),
  withdraw_reason_code = 'IMPACT.CORRECTED' WHERE impact_report_id = t.u(701);
  $q$ || t.row('impact2'));
SELECT t.no('O30', 'KLK.CORPORATE_ORDER_TERMINAL', $q$UPDATE app.corporate_order
  SET state = 'cancelled', cancelled_at = now(),
  cancel_reason_code = 'CORP.CUSTOMER_CANCELLED' WHERE corporate_order_id = t.u(81)$q$);

-- K14 · F-09 compensation: O2 is cancelled and its lots are released.
SET ROLE kalakar_corporate_app;
BEGIN;
UPDATE app.supply_commitment SET released_at = '2026-10-12 10:00+05:30',
  release_reason_code = 'CORP.ADVANCE_MISSED', release_movement_id = t.u(1132)
 WHERE supply_commitment_id = t.u(1121);
UPDATE app.corporate_order SET state = 'cancelled',
  cancelled_at = '2026-10-12 10:00+05:30', cancel_reason_code = 'CORP.ADVANCE_MISSED'
 WHERE corporate_order_id = t.u(1091);
INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic,
  envelope) VALUES (t.ev(906), 'corporate_order', t.ref('corpord', 1091),
  'CorporateOrderCancelled', 'kalakar.demand.corporate.v1', '{}');
COMMIT;
RESET ROLE;
SELECT t.pass('K14', (SELECT state = 'cancelled' FROM app.corporate_order
                       WHERE corporate_order_id = t.u(1091)));
SELECT t.no('M09', 'KLK.COMMITMENT_IMMUTABLE', $q$UPDATE app.supply_commitment
  SET released_at = NULL, release_reason_code = NULL
  WHERE supply_commitment_id = t.u(1121)$q$);
SELECT t.no('O31', 'KLK.CORPORATE_ORDER_TERMINAL', $q$UPDATE app.corporate_order
  SET state = 'confirmed', cancelled_at = NULL, cancel_reason_code = NULL
  WHERE corporate_order_id = t.u(1091)$q$);
SELECT t.no('O32', 'KLK.ORDER_NOT_SOURCING', t.row('supply',
  jsonb_build_object('supply_commitment_id', t.u(1122))));

-- ================================================================ §10 events
SELECT t.no('E01', 'outbox_topic', $q$INSERT INTO app.outbox (event_id,
  aggregate_type, aggregate_id, event_type, topic, envelope) VALUES (t.ev(910),
  'corporate_order', t.ref('corpord', 81), 'CorporateOrderDelivered',
  'kalakar.demand.order.v1', '{}')$q$);
SELECT t.no('E02', 'outbox_event_type', $q$INSERT INTO app.outbox (event_id,
  aggregate_type, aggregate_id, event_type, topic, envelope) VALUES (t.ev(910),
  'corporate_order', t.ref('corpord', 81), 'OrderPaid',
  'kalakar.demand.corporate.v1', '{}')$q$);
SELECT t.no('E03', 'outbox_quote_events_by_quote', $q$INSERT INTO app.outbox
  (event_id, aggregate_type, aggregate_id, event_type, topic, envelope) VALUES
  (t.ev(910), 'corporate_order', t.ref('corpord', 81), 'QuoteApproved',
  'kalakar.demand.corporate.v1', '{}')$q$);
SELECT t.no('E04', 'outbox_order_events_by_order', $q$INSERT INTO app.outbox
  (event_id, aggregate_type, aggregate_id, event_type, topic, envelope) VALUES
  (t.ev(910), 'quote', t.ref('quote', 51), 'CorporateOrderDelivered',
  'kalakar.demand.corporate.v1', '{}')$q$);
SELECT t.no('E05', 'outbox_aggregate_id_shape', $q$INSERT INTO app.outbox
  (event_id, aggregate_type, aggregate_id, event_type, topic, envelope) VALUES
  (t.ev(910), 'corporate_order', t.ref('order', 81), 'CorporateOrderDelivered',
  'kalakar.demand.corporate.v1', '{}')$q$);
SELECT t.no('E06', 'outbox_aggregate_type', $q$INSERT INTO app.outbox
  (event_id, aggregate_type, aggregate_id, event_type, topic, envelope) VALUES
  (t.ev(910), 'corporate_account', t.ref('corp', 1), 'QuoteRequested',
  'kalakar.demand.corporate.v1', '{}')$q$);
SELECT t.ok('E07', $q$UPDATE app.outbox SET status = 'sent', sent_at = now()
  WHERE event_id = t.ev(902)$q$);
SELECT t.no('E08', '42501', 'TRUNCATE app.outbox');
SELECT t.pass('E09', (SELECT count(*) = 6 FROM app.outbox));
SELECT t.no('N01', 'processed_event_2026_10_pk', $q$INSERT INTO app.processed_event
  (consumer_group, event_id, topic) VALUES ('corporate.reservation', t.ev(20),
  'kalakar.demand.availability.v1');
  INSERT INTO app.processed_event (consumer_group, event_id, topic)
  VALUES ('corporate.reservation', t.ev(20), 'kalakar.demand.availability.v1')$q$);
SELECT t.ok('N02', $q$INSERT INTO app.processed_event (consumer_group, event_id,
  topic) VALUES ('corporate.reservation', t.ev(21), 'kalakar.demand.availability.v1')
  ON CONFLICT DO NOTHING;
  INSERT INTO app.processed_event (consumer_group, event_id, topic)
  VALUES ('corporate.reservation', t.ev(21), 'kalakar.demand.availability.v1')
  ON CONFLICT DO NOTHING$q$, 'kalakar_corporate_app',
  $q$SELECT count(*) = 1 FROM app.processed_event WHERE event_id = t.ev(21)$q$);
SELECT t.ok('N03', $q$INSERT INTO app.processed_event (consumer_group, event_id,
  topic) VALUES ('corporate.reservation', t.ev(22), 'kalakar.demand.availability.v1'),
  ('corporate.payment', t.ev(22), 'kalakar.money.payment.v1')$q$);
SELECT t.no('N04', 'processed_event_uuidv7', $q$INSERT INTO app.processed_event
  (consumer_group, event_id, topic) VALUES ('corporate.payment',
  (substr(t.ev(30)::text, 1, 14) || '4000-8000-000000000001')::uuid,
  'kalakar.money.payment.v1')$q$);
SELECT t.no('N05', '23514', $q$INSERT INTO app.processed_event (consumer_group,
  event_id, topic) VALUES ('corporate.payment',
  (substr(app.uuidv7_floor('2025-06-15 00:00+05:30')::text, 1, 14)
   || '7000-8000-000000000001')::uuid, 'kalakar.money.payment.v1')$q$);
SELECT t.no('N06', '42501', $q$DELETE FROM app.processed_event$q$);

-- ================================================== §11 grants and CI gates
SELECT t.no('G01', '42501', $q$INSERT INTO app.corporate_transition
  (machine, from_state, to_state) VALUES ('quote', 'expired', 'issued')$q$);
SELECT t.no('G02', '42501', $q$UPDATE app.rule_version SET body =
  '{"ceiling_minor": "99999900"}' WHERE rule_version_id = t.u(1202)$q$);
SELECT t.no('G03', '42501', $q$DELETE FROM app.corporate_allocation
  WHERE corporate_allocation_id = t.u(405)$q$);
SELECT t.no('G04', '42501', $q$DELETE FROM app.supply_commitment$q$);
SELECT t.no('G05', '42501', 'TRUNCATE app.corporate_account');

-- Gate 4 (DM-00 §11): no constraint or index carries a name PostgreSQL chose.
CREATE VIEW t.gate4 AS
  SELECT c.conname AS offender FROM pg_constraint c
    JOIN pg_class r ON r.oid = c.conrelid
   WHERE r.relnamespace = 'app'::regnamespace AND c.contype IN ('c','u','p','f','x')
     AND c.conname ~ '(_check|_key|_pkey|_fkey)$'
  UNION ALL
  SELECT i.relname FROM pg_class i
   WHERE i.relnamespace = 'app'::regnamespace AND i.relkind IN ('i', 'I')
     AND i.relname ~ '(_idx|_key|_pkey)$';
SELECT t.pass('G06', (SELECT count(*) = 0 FROM t.gate4));
-- …and it can fail: a planted unnamed UNIQUE is named by the gate.
SELECT t.ok('G07', $q$ALTER TABLE app.sample_kit ADD UNIQUE (sample_kit_id,
  corporate_account_id)$q$, NULL,
  $q$SELECT 'sample_kit_sample_kit_id_corporate_account_id_key'
     IN (SELECT offender FROM t.gate4)$q$);

-- D-05's shape gate: a count lives only where this document says it may.
CREATE VIEW t.quantity_gate AS
  SELECT table_name || '.' || column_name AS offender
    FROM information_schema.columns
   WHERE table_schema = 'app'
     AND column_name ~ '(^|_)(qty|quantity|count|units|available|stock)(_|$)'
     AND table_name || '.' || column_name NOT IN (
       'hamper_component.units_per_hamper', 'quote_version.hamper_count',
       'corporate_order.hamper_count', 'hamper_unit.hamper_count',
       'plan_line.planned_units', 'supply_commitment.quantity',
       'impact_report.piece_count', 'impact_report.artisan_count',
       'impact_report.village_count', 'impact_report.craft_count',
       'outbox.attempt_count')
     AND table_name NOT LIKE 'processed_event%';
SELECT t.pass('G08', (SELECT count(*) = 0 FROM t.quantity_gate));
SELECT t.ok('G09', $q$ALTER TABLE app.corporate_allocation ADD COLUMN quantity
  integer$q$, NULL,
  $q$SELECT 'corporate_allocation.quantity' IN (SELECT offender
     FROM t.quantity_gate)$q$);
SELECT t.ok('G10', $q$ALTER TABLE app.hamper_definition ADD COLUMN available_count
  integer$q$, NULL,
  $q$SELECT 'hamper_definition.available_count' IN (SELECT offender
     FROM t.quantity_gate)$q$);

-- Types (DM-00 §05): no float, no varchar(n), no zoneless timestamp, no money.
SELECT t.pass('G11', NOT EXISTS (SELECT 1 FROM information_schema.columns
  WHERE table_schema = 'app' AND data_type IN ('real', 'double precision',
    'character varying', 'character', 'timestamp without time zone', 'money')));
-- Every guard and commit-time check is ENABLE ALWAYS: seventeen, all 'A'.
SELECT t.pass('G12', (SELECT count(*) = 17 AND bool_and(tgenabled = 'A')
  FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid
  WHERE c.relnamespace = 'app'::regnamespace AND NOT tg.tgisinternal));
-- Gate 2's premise: nothing here is owned by a role that can log in.
SELECT t.pass('G13', NOT EXISTS (SELECT 1 FROM pg_class c
  JOIN pg_roles r ON r.oid = c.relowner
  WHERE c.relnamespace = 'app'::regnamespace AND r.rolcanlogin));
-- Gate 1's premise: no login role holds TRUNCATE anywhere, or DELETE on the
-- six tables whose rows are evidence of what was offered, committed or claimed.
SELECT t.pass('G14', NOT EXISTS (SELECT 1 FROM information_schema.role_table_grants g
  JOIN pg_roles r ON r.rolname = g.grantee
  WHERE g.table_schema = 'app' AND r.rolcanlogin
    AND (g.privilege_type = 'TRUNCATE' OR (g.privilege_type = 'DELETE'
      AND g.table_name IN ('quote_version', 'corporate_order', 'corporate_allocation',
        'supply_commitment', 'impact_report', 'purchase_order')))));
-- No column outside a token or a blind index is named for a person's identity.
SELECT t.pass('G15', NOT EXISTS (SELECT 1 FROM information_schema.columns
  WHERE table_schema = 'app'
    AND column_name ~ '(email|phone|mobile|address|person_name|full_name)'
    AND column_name !~ '(_token|_bidx_v[0-9]+)$'));
-- The harness itself: a refusal answered by the wrong constraint fails.
SELECT t.no('Z_tmp', 'corporate_account_stage',
  t.row('acct', '{"entity_kind": "huf"}'));
SELECT t.pass('G16', (SELECT NOT passed AND got = 'corporate_account_entity_kind'
                        FROM t.result WHERE id = 'Z_tmp'));
DELETE FROM t.result WHERE id = 'Z_tmp';


-- =====================================================================
-- Revision 1.1 · the R-series that needs the lifecycle's rows, the
-- coverage series (U), and the harness shown a wrong answer (Z)
-- =====================================================================
RESET ROLE;
-- R08–R09 · processed_event to December 2027
SELECT t.ok('R08', $q$INSERT INTO app.processed_event (consumer_group, event_id,
  topic) VALUES
  ('corporate.payment', t.evat('2027-01-01 00:00+05:30', 1), 'kalakar.money.payment.v1'),
  ('corporate.delivery', t.evat('2027-12-31 23:59+05:30', 2), 'kalakar.supply.batch.v1')
  $q$);
SELECT t.ok('R09', 'SELECT 1', NULL,
  $q$SELECT count(*) = 15 FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
      WHERE i.inhparent = 'app.processed_event'::regclass
        AND c.relname ~ '^processed_event_20(26_1[0-2]|27_(0[1-9]|1[0-2]))$'$q$);
-- R10–R14 · the outbox carries AuditRecorded on the audit topic, and only it
SELECT t.ok('R10', $q$INSERT INTO app.outbox (event_id, aggregate_type,
  aggregate_id, event_type, topic, envelope) VALUES (t.ev(1301), 'audit_record',
  t.ref('audit', 1301), 'AuditRecorded', 'kalakar.platform.audit.v1', '{}')$q$);
SELECT t.sole('R11', 'outbox_topic', $q$INSERT INTO app.outbox (event_id,
  aggregate_type, aggregate_id, event_type, topic, envelope) VALUES (t.ev(1302),
  'quote', t.ref('quote', 51), 'QuoteRequested', 'kalakar.platform.audit.v1',
  '{}')$q$);
SELECT t.sole('R12', 'outbox_topic', $q$INSERT INTO app.outbox (event_id,
  aggregate_type, aggregate_id, event_type, topic, envelope) VALUES (t.ev(1303),
  'audit_record', 'audit_8' || repeat('0', 25), 'AuditRecorded',
  'kalakar.platform.audit.v1', '{}')$q$);
SELECT t.sole('R13', 'outbox_event_type', $q$INSERT INTO app.outbox (event_id,
  aggregate_type, aggregate_id, event_type, topic, envelope) VALUES (t.ev(1304),
  'corporate_order', t.ref('corpord', 81), 'AuditRecorded',
  'kalakar.demand.corporate.v1', '{}')$q$);
SELECT t.sole('R14', 'outbox_aggregate_id_shape', $q$INSERT INTO app.outbox
  (event_id, aggregate_type, aggregate_id, event_type, topic, envelope) VALUES
  (t.ev(1305), 'corporate_order', 'corpord_8' || repeat('0', 25),
  'ComponentsCommitted', 'kalakar.demand.corporate.v1', '{}')$q$);
-- R15–R16 · the other two display IDs decode
SELECT t.sole('R15', 'quote_ref_format',
  t.row('quote', jsonb_build_object('quote_ref', 'quote_8' || repeat('0', 25))));
SELECT t.sole('R16', 'corporate_account_ref_format',
  t.row('acct', jsonb_build_object('account_ref', 'corp_9' || repeat('0', 25))));
-- R17–R19 · a quote version pins the volume tiers it was priced under
SELECT t.ok('R17', t.row('qv',
  jsonb_build_object('volume_tier_rule_version_id', t.u(1311))));
SELECT t.sole('R18', 'quote_version_volume_tier_is_v7', t.row('qv',
  jsonb_build_object('volume_tier_rule_version_id', t.u4(1311))));
SELECT t.no('R19', 'KLK.QUOTE_VERSION_FROZEN', $q$UPDATE app.quote_version
  SET volume_tier_rule_version_id = t.u(1312) WHERE quote_version_id = t.u(61)$q$,
  NULL);
-- R20–R24 · an earmark's release cites the movement that gave the lot back.
-- Each fixture runs as the owner with the earmark's guard and its commit-time
-- check off inside the statement, so the row CHECK is the only rule asked.
SELECT t.ok('R20', 'SELECT 1', NULL,
  $q$SELECT release_movement_id IS NOT NULL AND released_at IS NOT NULL
       FROM app.supply_commitment WHERE supply_commitment_id = t.u(1121)$q$);
SELECT t.sole('R21', 'supply_commitment_released_cites_movement',
  'ALTER TABLE app.supply_commitment DISABLE TRIGGER supply_commitment_guard;'
  || 'ALTER TABLE app.supply_commitment DISABLE TRIGGER '
  || 'corporate_order_complete_on_supply; ' || t.row('supply', jsonb_build_object(
    'supply_commitment_id', t.u(1141), 'plan_line_id', t.u(103),
    'corporate_order_id', t.u(81), 'released_at', '2026-10-12 10:00+05:30',
    'release_reason_code', 'CORP.CUSTOMER_CANCELLED')), NULL);
SELECT t.sole('R22', 'supply_commitment_movement_only_when_released',
  'ALTER TABLE app.supply_commitment DISABLE TRIGGER supply_commitment_guard;'
  || 'ALTER TABLE app.supply_commitment DISABLE TRIGGER '
  || 'corporate_order_complete_on_supply; ' || t.row('supply', jsonb_build_object(
    'supply_commitment_id', t.u(1142), 'plan_line_id', t.u(103),
    'corporate_order_id', t.u(81), 'release_movement_id', t.u(1143))), NULL);
SELECT t.sole('R23', 'supply_commitment_release_is_another_movement',
  'ALTER TABLE app.supply_commitment DISABLE TRIGGER supply_commitment_guard;'
  || 'ALTER TABLE app.supply_commitment DISABLE TRIGGER '
  || 'corporate_order_complete_on_supply; ' || t.row('supply', jsonb_build_object(
    'supply_commitment_id', t.u(1144), 'plan_line_id', t.u(103),
    'corporate_order_id', t.u(81), 'released_at', '2026-10-12 10:00+05:30',
    'release_reason_code', 'CORP.CUSTOMER_CANCELLED',
    'release_movement_id', t.u(1131))), NULL);
SELECT t.no('R24', 'KLK.COMMITMENT_IMMUTABLE', $q$UPDATE app.supply_commitment
  SET commit_movement_id = t.u(1145) WHERE supply_commitment_id = t.u(111)$q$);
-- R25–R26 · Gate 4 widened (DM-00 2.3 §11): the numbered FK clone is a
-- generated name too. Shown a planted reference to a two-partition parent,
-- 1.0's pattern sees one name and 2.3's sees both.
SELECT t.pass('R25', NOT EXISTS (
  SELECT 1 FROM pg_constraint c JOIN pg_class r ON r.oid = c.conrelid
   WHERE r.relnamespace = 'app'::regnamespace
     AND c.conname ~ '(_check|_key|_pkey|_fkey)[0-9]*$'
  UNION ALL
  SELECT 1 FROM pg_class i WHERE i.relnamespace = 'app'::regnamespace
     AND i.relkind IN ('i', 'I') AND i.relname ~ '(_idx|_key|_pkey)[0-9]*$'));
SELECT t.ok('R26', $q$CREATE TABLE app.z_parent (k int, CONSTRAINT z_parent_pk
    PRIMARY KEY (k)) PARTITION BY RANGE (k);
  CREATE TABLE app.z_parent_a PARTITION OF app.z_parent FOR VALUES FROM (0) TO (10);
  CREATE TABLE app.z_parent_b PARTITION OF app.z_parent FOR VALUES FROM (10) TO (20);
  CREATE TABLE app.z_child (k int REFERENCES app.z_parent (k))$q$, NULL,
  $q$SELECT (SELECT count(*) FROM pg_constraint WHERE conrelid = 'app.z_child'::regclass
             AND conname ~ '(_check|_key|_pkey|_fkey)$') = 1
        AND (SELECT count(*) FROM pg_constraint WHERE conrelid = 'app.z_child'::regclass
             AND conname ~ '(_check|_key|_pkey|_fkey)[0-9]*$') >= 2$q$);
-- C16–C86 · the coverage check (every constraint, unique index and KLK.
-- code against this file) named these rules in no v1.0 assertion. Each is a
-- sole cause: t.sole drops it and the statement is then accepted.
-- Accounts, contacts, sites
SELECT t.sole('C16', 'corporate_account_ref_uq',
  t.row('acct', jsonb_build_object('account_ref', t.ref('corp', 1))));
SELECT t.sole('C17', 'corporate_contact_status', t.row('contact', '{"status": "gone"}'));
SELECT t.sole('C18', 'corporate_contact_account_fk',
  t.row('contact', jsonb_build_object('corporate_account_id', t.u(999))));
SELECT t.sole('C19', 'corporate_site_status', t.row('site', '{"status": "closed"}'));
SELECT t.sole('C20', 'corporate_site_account_fk',
  t.row('site', jsonb_build_object('corporate_account_id', t.u(999))));
-- Hamper definitions and components
SELECT t.sole('C21', 'hamper_definition_status',
  t.offs('hamper_definition') || t.row('defn', '{"status": "live"}'), NULL);
SELECT t.sole('C22', 'hamper_definition_title_present',
  t.row('defn', '{"title": "  "}'));
SELECT t.sole('C23', 'hamper_definition_not_self', t.offs('hamper_definition')
  || t.row('defn', jsonb_build_object('supersedes_definition_id', t.u(1031))), NULL);
SELECT t.sole('C24', 'hamper_definition_account_fk',
  t.row('defn', jsonb_build_object('corporate_account_id', t.u(999))));
SELECT t.sole('C25', 'hamper_component_kind',
  t.row('comp', '{"component_kind": "service", "craft_id": null}'));
SELECT t.sole('C26', 'hamper_component_no_positive', t.row('comp', '{"component_no": 0}'));
SELECT t.sole('C27', 'hamper_component_described', t.row('comp', '{"description": " "}'));
SELECT t.sole('C28', 'hamper_component_definition_fk', t.offs('hamper_component')
  || t.row('comp', jsonb_build_object('hamper_definition_id', t.u(999))), NULL);
SELECT t.sole('C29', 'hamper_component_no_uq', t.row('comp', '{"component_no": 1}'));
-- Sample kits
SELECT t.sole('C30', 'sample_kit_state',
  t.offs('sample_kit') || t.row('sample', '{"state": "lost"}'), NULL);
SELECT t.sole('C31', 'sample_kit_sent_has_time',
  t.offs('sample_kit') || t.row('sample', '{"state": "sent"}'), NULL);
SELECT t.sole('C32', 'sample_kit_open_is_unexplained', t.offs('sample_kit')
  || t.row('sample', '{"closed_at": "2026-10-15 10:00+05:30",
     "close_reason_code": "SAMPLE.RETURNED"}'), NULL);
SELECT t.sole('C33', 'sample_kit_reason_format', t.offs('sample_kit')
  || t.row('sample', '{"state": "cancelled", "closed_at": "2026-10-15 10:00+05:30",
     "close_reason_code": "SAMPLE.lost"}'), NULL);
-- Quotes
SELECT t.sole('C34', 'quote_state',
  t.offs('quote') || t.row('quote', '{"state": "open",
  "closed_at": "2026-10-09 10:00+05:30"}'), NULL);
SELECT t.sole('C35', 'quote_channel', t.row('quote', '{"channel": "email"}'));
SELECT t.sole('C36', 'quote_closed_has_time', t.offs('quote')
  || t.row('quote', '{"state": "declined", "close_reason_code": "QUOTE.LOST"}'), NULL);
SELECT t.sole('C37', 'quote_reason_format', t.offs('quote')
  || t.row('quote', '{"state": "declined", "closed_at": "2026-10-09 10:00+05:30",
     "close_reason_code": "QUOTE.lost"}'), NULL);
SELECT t.sole('C38', 'quote_reason_only_when_lost',
  t.row('quote', '{"close_reason_code": "QUOTE.LOST"}'));
SELECT t.sole('C39', 'quote_account_fk', t.row('quote', jsonb_build_object(
  'corporate_account_id', t.u(999), 'channel', 'sales',
  'requested_by_contact_id', NULL)));
SELECT t.sole('C40', 'quote_ref_uq', t.offs('quote')
  || $q$UPDATE app.quote SET quote_ref = t.ref('quote', 51)
       WHERE quote_id = t.u(52)$q$, NULL);
-- Quote versions
SELECT t.sole('C41', 'quote_version_approval_mode',
  t.row('qv', '{"approval_mode": "manual"}'));
SELECT t.sole('C42', 'quote_version_reason_format', t.offs('quote_version')
  || t.row('qv', jsonb_build_object('quote_id', t.u(51), 'version_no', 3,
     'supersedes_version_id', t.u(62), 'supersedes_version_no', 2,
     'revision_reason_code', 'QUOTE.resourced')), NULL);
SELECT t.sole('C43', 'quote_version_acceptance_names_contact', t.offs('quote_version')
  || t.row('qv', '{"accepted_at": "2026-10-07 11:00+05:30"}'), NULL);
SELECT t.sole('C44', 'quote_version_accepted_after_issue', t.offs('quote_version')
  || t.row('qv', jsonb_build_object('accepted_at', '2026-10-05 11:00+05:30',
     'accepted_by_contact_id', t.u(11))), NULL);
SELECT t.sole('C45', 'quote_version_ceiling_fk', t.offs('quote_version')
  || t.row('qv', jsonb_build_object('approval_mode', 'auto_under_ceiling',
     'approved_by', NULL, 'ceiling_rule_version_id', t.u(999),
     'ceiling_minor', 99999900)), NULL);
SELECT t.sole('C46', 'quote_version_no_uq', t.offs('quote_version')
  || t.row('qv', jsonb_build_object('quote_id', t.u(51))), NULL);
SELECT t.sole('C47', 'quote_version_accepted_once', t.offs('quote_version')
  || t.copy('quote_version', 'quote_version_id', t.u(62), jsonb_build_object(
     'quote_version_id', t.u(1072), 'version_no', 3, 'supersedes_version_id', t.u(62),
     'supersedes_version_no', 2)), NULL);
-- Purchase orders
SELECT t.sole('C48', 'purchase_order_status', t.row('po', '{"status": "open"}'));
SELECT t.sole('C49', 'purchase_order_amount_positive', t.row('po', '{"amount_minor": 0}'));
SELECT t.sole('C50', 'purchase_order_currency', t.row('po', '{"currency_code": "USD"}'));
SELECT t.sole('C51', 'purchase_order_account_fk',
  t.row('po', jsonb_build_object('corporate_account_id', t.u(999))));
-- The order, its boxes and its earmarks, after the lifecycle
SELECT t.sole('C52', 'corporate_order_one_per_quote_uq', t.offs('corporate_order')
  || t.row('order', jsonb_build_object('corporate_order_id', t.u(1095),
     'corporate_order_ref', t.ref('corpord', 1095))), NULL);
SELECT t.sole('C53', 'corporate_order_ref_uq', t.offs('corporate_order')
  || $q$UPDATE app.corporate_order SET corporate_order_ref = t.ref('corpord', 81)
       WHERE corporate_order_id = t.u(1091)$q$, NULL);
SELECT t.sole('C54', 'hamper_unit_no_uq', t.offs('hamper_unit')
  || $q$UPDATE app.hamper_unit SET unit_no = 1 WHERE hamper_unit_id = t.u(92)$q$, NULL);
SELECT t.sole('C55', 'supply_commitment_plan_fk', t.offs('supply_commitment')
  || t.row('supply', jsonb_build_object('supply_commitment_id', t.u(1146),
     'plan_line_id', t.u(999))), NULL);
SELECT t.sole('C56', 'supply_commitment_reason_format', t.offs('supply_commitment')
  || t.row('supply', jsonb_build_object('supply_commitment_id', t.u(1147),
     'released_at', '2026-10-12 10:00+05:30', 'release_reason_code', 'CORP.missed',
     'release_movement_id', t.u(1148))), NULL);
SELECT t.sole('C57', 'supply_commitment_reason_has_release', t.offs('supply_commitment')
  || t.row('supply', jsonb_build_object('supply_commitment_id', t.u(1149),
     'release_reason_code', 'CORP.RESOURCED')), NULL);
-- Allocations
SELECT t.sole('C58', 'corporate_allocation_live_is_unexplained',
  t.offs('corporate_allocation') || $q$UPDATE app.corporate_allocation SET
  closed_at = '2026-10-12 10:00+05:30', close_reason_code = 'ALLOC.RELEASED'
  WHERE corporate_allocation_id = t.u(401)$q$, NULL);
SELECT t.sole('C59', 'corporate_allocation_reason_format',
  t.offs('corporate_allocation') || $q$UPDATE app.corporate_allocation SET
  close_reason_code = 'ALLOC.substituted' WHERE corporate_allocation_id = t.u(405)$q$,
  NULL);
SELECT t.sole('C60', 'corporate_allocation_replacement_names_piece',
  t.offs('corporate_allocation') || $q$UPDATE app.corporate_allocation SET
  replaced_piece_id = NULL WHERE corporate_allocation_id = t.u(407)$q$, NULL);
-- Dispatches
SELECT t.sole('C61', 'corporate_delivery_courier_cites_scan',
  t.offs('corporate_delivery', 'delivery_unit') || $q$UPDATE app.corporate_delivery
  SET delivery_mode = 'courier', courier_id = t.u(9501), awb = 'BLR123456789',
  carrier_name = NULL, consignment_note_no = NULL, evidence_event_id = NULL
  WHERE corporate_delivery_id = t.u(601)$q$, NULL);
SELECT t.sole('C62', 'corporate_delivery_delivery_only_when_delivered',
  t.offs('corporate_delivery', 'delivery_unit') || $q$UPDATE app.corporate_delivery
  SET state = 'failed', closed_reason_code = 'SHIP.LOST'
  WHERE corporate_delivery_id = t.u(601)$q$, NULL);
SELECT t.sole('C63', 'corporate_delivery_mode',
  t.offs('corporate_delivery', 'delivery_unit') || $q$UPDATE app.corporate_delivery
  SET delivery_mode = 'drone', carrier_name = NULL, consignment_note_no = NULL
  WHERE corporate_delivery_id = t.u(601)$q$, NULL);
SELECT t.sole('C64', 'corporate_delivery_reason_format',
  t.offs('corporate_delivery', 'delivery_unit') || $q$UPDATE app.corporate_delivery
  SET state = 'failed', delivered_at = NULL, closed_reason_code = 'SHIP.lost'
  WHERE corporate_delivery_id = t.u(601)$q$, NULL);
SELECT t.sole('C65', 'corporate_delivery_reason_only_when_terminal',
  t.offs('corporate_delivery', 'delivery_unit') || $q$UPDATE app.corporate_delivery
  SET closed_reason_code = 'SHIP.LOST' WHERE corporate_delivery_id = t.u(601)$q$, NULL);
SELECT t.sole('C66', 'corporate_delivery_state',
  t.offs('corporate_delivery', 'delivery_unit') || $q$UPDATE app.corporate_delivery
  SET state = 'lost', delivered_at = NULL WHERE corporate_delivery_id = t.u(601)$q$,
  NULL);
SELECT t.sole('C67', 'delivery_unit_delivery_fk', t.offs('delivery_unit')
  || t.copy('delivery_unit', 'hamper_unit_id', t.u(91),
     jsonb_build_object('corporate_delivery_id', t.u(999),
     'delivery_state', 'failed')), NULL);
SELECT t.no('C68', 'KLK.ORDER_NOT_DISPATCHED', $q$ALTER TABLE app.corporate_delivery
  DISABLE TRIGGER corporate_delivery_guard; UPDATE app.corporate_delivery
  SET state = 'failed', delivered_at = NULL, closed_reason_code = 'SHIP.LOST'
  WHERE corporate_delivery_id = t.u(601)$q$, NULL);
-- Impact reports: a withdrawn second report, then one field changed
CREATE FUNCTION t.ir(o jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT t.offs('impact_report') || t.copy('impact_report', 'impact_report_id',
    t.u(701), jsonb_build_object('impact_report_id', t.u(702), 'report_no', 2,
    'supersedes_report_id', t.u(701), 'supersedes_report_no', 1,
    'withdrawn_at', '2026-11-01 10:00+05:30',
    'withdraw_reason_code', 'IMPACT.CORRECTED') || o) $$;
SELECT t.ok('C69', t.ir('{}'), NULL);
SELECT t.sole('C70', 'impact_report_currency', t.ir('{"currency_code": "USD"}'), NULL);
SELECT t.sole('C71', 'impact_report_previous_report',
  t.ir('{"report_no": 3}'), NULL);
SELECT t.sole('C72', 'impact_report_reason_format',
  t.ir('{"withdraw_reason_code": "IMPACT.corrected"}'), NULL);
SELECT t.sole('C73', 'impact_report_supersedes_fk',
  t.ir(jsonb_build_object('supersedes_report_id', t.u(999))), NULL);
SELECT t.sole('C74', 'impact_report_no_uq', t.ir('{"report_no": 1,
  "supersedes_report_id": null, "supersedes_report_no": null}'), NULL);
SELECT t.sole('C75', 'impact_report_reason_has_withdrawal', t.offs('impact_report')
  || $q$UPDATE app.impact_report SET withdraw_reason_code = 'IMPACT.CORRECTED'
       WHERE impact_report_id = t.u(701)$q$, NULL);
SELECT t.no('C76', 'KLK.IMPACT_REPORT_BIRTH', t.copy('impact_report',
  'impact_report_id', t.u(701), jsonb_build_object('impact_report_id', t.u(703),
  'report_no', 2, 'supersedes_report_id', t.u(701), 'supersedes_report_no', 1,
  'withdrawn_at', '2026-11-01 10:00+05:30',
  'withdraw_reason_code', 'IMPACT.CORRECTED')), NULL);
-- Reference data: the machines and the ceiling's primitive
SELECT t.sole('C77', 'corporate_transition_machine', $q$INSERT INTO
  app.corporate_transition (machine, from_state, to_state)
  VALUES ('order', 'placed', 'paid')$q$, NULL);
SELECT t.sole('C78', 'corporate_transition_not_a_loop', $q$INSERT INTO
  app.corporate_transition (machine, from_state, to_state)
  VALUES ('quote', 'issued', 'issued')$q$, NULL);
CREATE FUNCTION t.rv(o jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT t.copy('rule_version', 'rule_version_id', t.u(1202),
    jsonb_build_object('rule_version_id', t.u(1203), 'version_no', 2) || o) $$;
SELECT t.sole('C79', 'rule_version_status', t.rv('{"status": "retired",
  "effective_from": "2026-09-01 00:00+05:30",
  "effective_to": "2026-09-15 00:00+05:30"}'), NULL);
SELECT t.sole('C80', 'rule_version_approval', t.rv('{"approved_by": null,
  "effective_from": "2026-09-01 00:00+05:30",
  "effective_to": "2026-09-15 00:00+05:30"}'), NULL);
SELECT t.sole('C81', 'rule_version_window', t.rv('{"status": "draft",
  "effective_from": "2026-09-15 00:00+05:30",
  "effective_to": "2026-09-01 00:00+05:30"}'), NULL);
SELECT t.sole('C82', 'rule_version_no_uq',
  t.rv('{"status": "draft", "version_no": 1}'), NULL);
SELECT t.sole('C83', 'rule_version_no_overlap_ex', t.rv('{}'), NULL);
-- The outbox's own status pair
SELECT t.sole('C84', 'outbox_status', $q$INSERT INTO app.outbox (event_id,
  aggregate_type, aggregate_id, event_type, topic, envelope, status) VALUES
  (t.ev(1321), 'corporate_order', t.ref('corpord', 81), 'ComponentsCommitted',
  'kalakar.demand.corporate.v1', '{}', 'pending')$q$);
SELECT t.sole('C85', 'outbox_sent_at', $q$INSERT INTO app.outbox (event_id,
  aggregate_type, aggregate_id, event_type, topic, envelope, status) VALUES
  (t.ev(1322), 'corporate_order', t.ref('corpord', 81), 'ComponentsCommitted',
  'kalakar.demand.corporate.v1', '{}', 'sent')$q$);
SELECT t.sole('C86', 'outbox_event_uq', $q$INSERT INTO app.outbox (event_id,
  aggregate_type, aggregate_id, event_type, topic, envelope) VALUES
  (t.ev(902), 'corporate_order', t.ref('corpord', 81), 'ComponentsCommitted',
  'kalakar.demand.corporate.v1', '{}')$q$);
-- Z · the sole-cause audit shown a refusal with two causes must fail it.
SELECT t.sole('Z_tmp', 'corporate_account_entity_kind', t.row('acct',
  '{"entity_kind": "huf", "pipeline_stage": "prospect"}'));
SELECT t.pass('Z01', (SELECT NOT passed AND got LIKE
  'corporate_account_entity_kind · without it: corporate_account_stage'
  FROM t.result WHERE id = 'Z_tmp'));
DELETE FROM t.result WHERE id = 'Z_tmp';

-- ===================================================================== report
\o
SELECT id, kind, expect, got FROM t.result WHERE NOT passed ORDER BY n;
\copy (SELECT id, kind, expect, got FROM t.result ORDER BY n) TO '/tmp/audit13.tsv'
SELECT count(*) AS assertions,
       count(*) FILTER (WHERE passed) AS passing,
       count(*) FILTER (WHERE kind = 'refusal') AS refusals,
       count(DISTINCT expect) FILTER (WHERE kind = 'refusal') AS distinct_refusers,
       count(*) FILTER (WHERE kind = 'acceptance') AS acceptances
  FROM t.result;
