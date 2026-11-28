-- =====================================================================
-- DM-14 · behavioural tests · revision 1.2 · run as a superuser against a freshly built
-- kalakar_campaign. Every refusal passes only if the named constraint,
-- KLK. code or SQLSTATE is what fired; a neighbour answering is a failure.
-- =====================================================================
\set ON_ERROR_STOP 1
SET client_min_messages = warning;
\o /dev/null
CREATE EXTENSION IF NOT EXISTS dblink;
CREATE SCHEMA t;
GRANT USAGE ON SCHEMA t TO kalakar_campaign_app;
CREATE TABLE t.result (id text PRIMARY KEY, kind text, expect text, got text,
  pass boolean, seq serial);

-- ---------------------------------------------------------------- harness
CREATE FUNCTION t.u(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('01900000-0000-7000-8000-' || lpad(to_hex(n), 12, '0'))::uuid $$;
CREATE FUNCTION t.ref(p text, n int) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT p || '_01J' || lpad(n::text, 23, '0') $$;
-- Deterministic: the first IST midnight of the current month plus a day, so
-- t.ev(1) names the same event twice. (Its first version read clock_timestamp()
-- and minted a new ID per call, which made the dedup test fail for the fixture.)
CREATE FUNCTION t.ev(n int) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT (substr(app.uuidv7_floor((date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata')
            + interval '1 day') AT TIME ZONE 'Asia/Kolkata')::text, 1, 14)
          || '7000-8000-' || lpad(to_hex(n), 12, '0'))::uuid $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO kalakar_campaign_app;

-- An INSERT with an explicit column list built from the JSON keys.
CREATE FUNCTION t.ins(tbl text, r jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT format('INSERT INTO app.%I (%s) SELECT %s FROM jsonb_populate_record(NULL::app.%I, %L::jsonb)',
    tbl, c, c, tbl, r::text)
    FROM (SELECT string_agg(quote_ident(k), ', ') c FROM jsonb_object_keys(r) k) x $$;
CREATE FUNCTION t.upd(tbl text, keycol text, key uuid, r jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT format('UPDATE app.%I SET (%s) = (SELECT %s FROM jsonb_populate_record(NULL::app.%I, %L::jsonb)) WHERE %I = %L',
    tbl, c, c, tbl, r::text, keycol, key)
    FROM (SELECT string_agg(quote_ident(k), ', ') c FROM jsonb_object_keys(r) k) x $$;

CREATE FUNCTION t.no(p_id text, p_expect text, p_sql text,
                     p_role text DEFAULT 'kalakar_campaign_app')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE c text; m text; s text; got text;
BEGIN
  BEGIN
    IF p_role <> 'postgres' THEN EXECUTE format('SET LOCAL ROLE %I', p_role); END IF;
    EXECUTE p_sql;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION USING ERRCODE = 'TT001', MESSAGE = 'accepted';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS c = CONSTRAINT_NAME, m = MESSAGE_TEXT, s = RETURNED_SQLSTATE;
  END;
  got := CASE WHEN s = 'TT001' THEN 'accepted'
              WHEN m ~ '^KLK\.[A-Z_]+' THEN substring(m from '^(KLK\.[A-Z_]+)')
              WHEN coalesce(c, '') <> '' THEN c ELSE s END;
  INSERT INTO t.result (id, kind, expect, got, pass)
  VALUES (p_id, 'no', p_expect, got || ' | ' || left(m, 140), got = p_expect);
END $$;

CREATE FUNCTION t.ok(p_id text, p_sql text, p_role text DEFAULT 'kalakar_campaign_app')
RETURNS void LANGUAGE plpgsql AS $$
BEGIN PERFORM t.no(p_id, 'accepted', p_sql, p_role);
      UPDATE t.result SET kind = 'ok' WHERE id = p_id; END $$;

CREATE FUNCTION t.check(p_id text, p_sql text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE b boolean; m text;
BEGIN
  BEGIN EXECUTE 'SELECT (' || p_sql || ')' INTO b;
  EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS m = MESSAGE_TEXT; b := NULL; END;
  INSERT INTO t.result (id, kind, expect, got, pass)
  VALUES (p_id, 'check', 'true', coalesce(b::text, 'error: ' || m), coalesce(b, false));
END $$;

-- Time travel for a fixture: move a redemption's clock back. The guard is
-- off only for this statement's transaction, and is ENABLE ALWAYS again after.
CREATE FUNCTION t.age(rid uuid, iv interval) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  ALTER TABLE app.coupon_redemption DISABLE TRIGGER coupon_redemption_guard;
  UPDATE app.coupon_redemption SET reserved_at = reserved_at - iv,
         expires_at = expires_at - iv WHERE coupon_redemption_id = rid;
  ALTER TABLE app.coupon_redemption ENABLE ALWAYS TRIGGER coupon_redemption_guard;
END $$;

-- ---------------------------------------------------------------- fixtures
CREATE FUNCTION t.coupon_row(n int) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('coupon_id', t.u(1000 + n), 'coupon_ref', t.ref('coupon', n),
    'code', 'CPN' || lpad(n::text, 4, '0'), 'benefit_kind', 'percentage',
    'benefit_value', 1000, 'eligibility', 'open', 'is_auto_applied', false,
    'max_redemptions', 10, 'per_customer_limit', 2,
    'valid_from', clock_timestamp() - interval '1 day',
    'valid_to', clock_timestamp() + interval '30 days', 'created_by', 'user_ops_maker') $$;

CREATE FUNCTION t.sim_row(n int, cpn int, ver int) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('margin_simulation_id', t.u(5000 + n), 'subject_kind', 'coupon',
    'coupon_id', t.u(1000 + cpn), 'definition_version', ver,
    'pricing_rule_ref', 'pricing.bands@1', 'items_simulated', 42,
    'worst_item_ref', t.ref('listing', 77), 'worst_item_headroom_minor', 50000,
    'worst_item_discount_minor', 18500, 'verdict', 'pass',
    'simulated_by', 'user_ops_maker') $$;

CREATE FUNCTION t.publish_sql(n int, sim int) RETURNS text LANGUAGE sql AS $$
  SELECT t.upd('coupon', 'coupon_id', t.u(1000 + n), jsonb_build_object(
    'state', 'published', 'margin_simulation_id', t.u(5000 + sim),
    'margin_verdict', 'pass', 'published_by', 'user_ops_publisher',
    'published_at', clock_timestamp())) $$;

-- Make a coupon: draft, scoped, simulated at its current version, published.
CREATE FUNCTION t.coupon(n int, over jsonb, scopes text[], publish boolean)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE s text; i int := 0; v int;
BEGIN
  EXECUTE t.ins('coupon', t.coupon_row(n) || over);
  FOREACH s IN ARRAY scopes LOOP
    i := i + 1;
    EXECUTE t.ins('coupon_scope', jsonb_build_object('coupon_scope_id', t.u(2000 + n * 10 + i),
      'coupon_id', t.u(1000 + n), 'scope_kind', split_part(s, ':', 1),
      'target_id', CASE WHEN split_part(s, ':', 2) = '' THEN NULL
                        ELSE t.u(split_part(s, ':', 2)::int) END));
  END LOOP;
  IF publish THEN
    SELECT definition_version INTO v FROM app.coupon WHERE coupon_id = t.u(1000 + n);
    EXECUTE t.ins('margin_simulation', t.sim_row(n, n, v));
    EXECUTE t.publish_sql(n, n);
  END IF;
END $$;

CREATE FUNCTION t.reserve_sql(rid int, cpn int, buyer int, cart int,
                              over jsonb DEFAULT '{}') RETURNS text LANGUAGE sql AS $$
  SELECT t.ins('coupon_redemption', jsonb_build_object(
      'coupon_redemption_id', t.u(rid), 'coupon_id', c.coupon_id,
      'benefit_kind', c.benefit_kind, 'benefit_value', c.benefit_value,
      'eligibility', c.eligibility, 'scope_count', c.scope_count,
      'referrer_principal_id', c.referrer_principal_id,
      'buyer_principal_id', t.u(buyer), 'cart_id', t.u(cart),
      'origin', 'applied', 'state', 'reserved') || over)
    FROM app.coupon c WHERE c.coupon_id = t.u(1000 + cpn) $$;

CREATE FUNCTION t.bind_sql(rid int, ord int, total bigint, lines int, disc bigint,
                           over jsonb DEFAULT '{}') RETURNS text LANGUAGE sql AS $$
  SELECT t.upd('coupon_redemption', 'coupon_redemption_id', t.u(rid), jsonb_build_object(
    'order_id', t.u(ord), 'eligible_total_minor', total, 'eligible_line_count', lines,
    'discount_minor', disc, 'buyer_prior_order_count', 0,
    'bind_pricing_rule_ref', 'pricing.bands@1', 'bind_worst_headroom_minor', 1000000,
    'bind_worst_discount_minor', disc, 'expires_at', NULL) || over) $$;

CREATE FUNCTION t.confirm_sql(rid int, pay int) RETURNS text LANGUAGE sql AS $$
  SELECT format('UPDATE app.coupon_redemption SET state = %L, payment_intent_id = %L
                  WHERE coupon_redemption_id = %L', 'confirmed', t.u(pay), t.u(rid)) $$;

CREATE FUNCTION t.release_sql(rid int, reason text, cls text DEFAULT NULL)
RETURNS text LANGUAGE sql AS $$
  SELECT format('UPDATE app.coupon_redemption SET state = %L, release_reason_code = %L,
                  payment_failure_class = %L WHERE coupon_redemption_id = %L',
                'released', reason, cls, t.u(rid)) $$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO kalakar_campaign_app;

SET ROLE kalakar_campaign_app;
SELECT t.coupon(1, '{}', ARRAY['catalogue:'], true);                                    -- CP
SELECT t.coupon(2, '{"benefit_kind":"fixed_amount","benefit_value":20000,"eligibility":"first_order","max_redemptions":100,"per_customer_limit":1}', ARRAY['craft:301'], true); -- CF
SELECT t.coupon(3, '{"benefit_kind":"bundle_price","benefit_value":300000,"is_auto_applied":true,"max_redemptions":5,"per_customer_limit":1}', ARRAY['piece:401','piece:402'], true); -- CB
SELECT t.coupon(4, jsonb_build_object('benefit_kind','fixed_amount','benefit_value',10000,'eligibility','referral','referrer_principal_id',t.u(900),'max_redemptions',50,'per_customer_limit',1), ARRAY['catalogue:'], true); -- CR
SELECT t.coupon(5, '{"benefit_value":500}', ARRAY['catalogue:'], false);               -- CD draft
SELECT t.coupon(6, '{"benefit_value":500}', ARRAY['catalogue:'], true);                -- CE
UPDATE app.coupon SET state = 'ended', closed_at = clock_timestamp(),
       close_reason_code = 'CPN.ENDED_EARLY' WHERE coupon_id = t.u(1006);
SELECT t.coupon(7, '{"benefit_value":500,"max_redemptions":1,"per_customer_limit":1}', ARRAY['catalogue:'], true); -- race
SELECT t.coupon(8, jsonb_build_object('valid_from', clock_timestamp() + interval '1 day'), ARRAY['catalogue:'], true); -- future
SELECT t.coupon(9, '{}', ARRAY['catalogue:'], true);
SELECT t.coupon(10, jsonb_build_object('valid_from', clock_timestamp() - interval '10 days', 'valid_to', clock_timestamp() - interval '1 day'), ARRAY['catalogue:'], false);
SELECT t.coupon(11, '{"max_redemptions":2,"per_customer_limit":1}', ARRAY['catalogue:'], true); -- rebind
SELECT t.coupon(12, '{}', ARRAY['catalogue:'], false);                                 -- second draft

DO $$ BEGIN
  EXECUTE t.reserve_sql(1, 1, 101, 201);                                   -- r1 reserved
  EXECUTE t.reserve_sql(2, 1, 102, 202);
  EXECUTE t.bind_sql(2, 302, 400000, 2, 40000);                            -- r2 bound
  EXECUTE t.reserve_sql(3, 1, 103, 203);
  EXECUTE t.bind_sql(3, 303, 250000, 1, 25000);
  EXECUTE t.confirm_sql(3, 403);                                           -- r3 confirmed
  EXECUTE t.reserve_sql(4, 2, 104, 204);                                   -- r4 first order
  EXECUTE t.reserve_sql(5, 3, 105, 205);                                   -- r5 bundle
  EXECUTE t.reserve_sql(6, 1, 106, 206);                                   -- r6 to expire
  EXECUTE t.reserve_sql(8, 1, 101, 208);                                   -- buyer 101's second
  EXECUTE t.reserve_sql(9, 9, 109, 209);                                   -- r9
  EXECUTE t.reserve_sql(10, 11, 110, 210);
  EXECUTE t.bind_sql(10, 310, 200000, 1, 20000);
  EXECUTE t.release_sql(10, 'REDEEM.PAYMENT_FAILED', 'user_declined');     -- r10 released
  EXECUTE t.reserve_sql(11, 11, 111, 211);                                 -- r11 live on 11
  EXECUTE t.reserve_sql(12, 1, 113, 213);                                  -- r12 → expired
  EXECUTE t.reserve_sql(13, 4, 114, 214);                                  -- r13 referral
END $$;
RESET ROLE;
SELECT t.age(t.u(6), interval '20 minutes');
SELECT t.age(t.u(12), interval '20 minutes');
SET ROLE kalakar_campaign_app;
DO $$ BEGIN EXECUTE t.release_sql(12, 'REDEEM.EXPIRED'); END $$;
RESET ROLE;

-- ---------------------------------------------------------------- B · base rows
SELECT t.ok('B01', t.ins('coupon', t.coupon_row(50)));
SELECT t.ok('B02', t.ins('coupon_scope', jsonb_build_object('coupon_scope_id', t.u(2999),
  'coupon_id', t.u(1012), 'scope_kind', 'collection', 'target_id', t.u(601))));
SELECT t.ok('B03', t.ins('margin_simulation', t.sim_row(50, 12, 2)));
SELECT t.ok('B04', t.reserve_sql(60, 1, 160, 260));
SELECT t.ok('B05', t.bind_sql(1, 301, 400000, 2, 40000));
SELECT t.ok('B06', t.confirm_sql(2, 402));
SELECT t.ok('B07', t.ins('rule_version', jsonb_build_object('rule_version_id', t.u(7001),
  'rule_set', 'campaign.volume_tiers', 'version_no', 1, 'effective_from', clock_timestamp(),
  'body', '{"tiers":[{"min_units":50,"discount_bp":300},{"min_units":200,"discount_bp":600}]}'::jsonb,
  'created_by', 'user_ops_maker')));
SELECT t.check('B08', $$(SELECT count(*) FROM app.rule_version) = 0$$);
SELECT t.check('B09', $$(SELECT count(*) FROM app.coupon WHERE state = 'published') = 8$$);

-- ---------------------------------------------------------------- G · grants and gates
SELECT t.no('G01', '42501', $$INSERT INTO app.campaign_transition VALUES ('coupon','ended','published')$$);
SELECT t.no('G02', 'KLK.APPEND_ONLY_VIOLATION', $$INSERT INTO app.campaign_transition VALUES ('coupon','ended','published')$$, 'postgres');
SELECT t.no('G03', '42501', $$UPDATE app.coupon_counter SET active_count = 0$$);
SELECT t.no('G04', '42501', $$INSERT INTO app.coupon_customer_counter VALUES ('01900000-0000-7000-8000-000000000001','01900000-0000-7000-8000-000000000002',1,0)$$);
SELECT t.no('G05', '42501', $$UPDATE app.margin_simulation SET verdict = 'pass'$$);
SELECT t.no('G06', 'KLK.APPEND_ONLY_VIOLATION', $$UPDATE app.margin_simulation SET verdict = 'pass'$$, 'postgres');
SELECT t.no('G07', '42501', $$DELETE FROM app.coupon WHERE state = 'draft'$$);
SELECT t.no('G08', '42501', $$DELETE FROM app.coupon_redemption$$);
SELECT t.no('G09', '42501', $$INSERT INTO app.kill_switch (switch_key, is_engaged, changed_by) VALUES ('x', false, 'u')$$);
SELECT t.no('G10', '42501', $$DELETE FROM app.kill_switch$$);
SELECT t.no('G11', '42501', $$UPDATE app.kill_switch SET switch_key = 'consumer_coupons'$$);
SELECT t.no('G12', '42501', $$TRUNCATE app.margin_simulation$$);
SELECT t.no('G13', '42501', $$DELETE FROM app.margin_simulation$$);
SELECT t.no('G14', '42501', $$UPDATE app.processed_event SET topic = 'x'$$);

CREATE FUNCTION t.gate4() RETURNS text[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(x ORDER BY x), '{}') FROM (
    SELECT c.conname x FROM pg_constraint c JOIN pg_class tb ON tb.oid = c.conrelid
     WHERE tb.relnamespace = 'app'::regnamespace AND c.contype IN ('c','u','p','f','x')
       AND c.conname ~ '(_check|_key|_pkey|_fkey)$'
    UNION ALL
    SELECT i.relname FROM pg_class i WHERE i.relnamespace = 'app'::regnamespace
       AND i.relkind IN ('i','I') AND i.relname ~ '(_idx|_pkey|_key)$') q $$;
CREATE FUNCTION t.cols_matching(pat text) RETURNS text[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(table_name || '.' || column_name ORDER BY 1), '{}')
    FROM information_schema.columns
   WHERE table_schema = 'app' AND column_name ~ pat $$;
-- A planted offender, created and rolled back, must be named by its gate.
CREATE FUNCTION t.planted(ddl text, gate text) RETURNS text[] LANGUAGE plpgsql AS $$
DECLARE r text[];
BEGIN
  BEGIN
    EXECUTE ddl; EXECUTE 'SELECT ' || gate INTO r;
    RAISE EXCEPTION USING ERRCODE = 'TT002', MESSAGE = 'rollback';
  EXCEPTION WHEN SQLSTATE 'TT002' THEN NULL; END;
  RETURN r;
END $$;

SELECT t.check('G15', $$t.gate4() = '{}'$$);
SELECT t.check('G16', $$t.planted('CREATE TABLE app.planted (a int UNIQUE)', 't.gate4()') = '{planted_a_key,planted_a_key}'$$);
SELECT t.check('G17', $$NOT EXISTS (SELECT 1 FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid
   WHERE c.relnamespace = 'app'::regnamespace AND NOT tg.tgisinternal AND tg.tgenabled <> 'A')
   AND (SELECT count(*) FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid
   WHERE c.relnamespace = 'app'::regnamespace AND NOT tg.tgisinternal) = 15$$);
SELECT t.check('G18', $$NOT EXISTS (SELECT 1 FROM information_schema.role_table_grants g
   JOIN pg_roles r ON r.rolname = g.grantee WHERE g.table_schema = 'app'
   AND g.table_name IN ('margin_simulation', 'campaign_transition', 'coupon_counter',
   'coupon_customer_counter') AND g.privilege_type IN ('UPDATE','DELETE','TRUNCATE')
   AND r.rolcanlogin)$$);
SELECT t.check('G19', $$NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner
   WHERE c.relnamespace = 'app'::regnamespace AND r.rolcanlogin)$$);
-- D-22 as an absence: nothing here can name or hold an artisan's payout.
SELECT t.check('G20', $$t.cols_matching('(^|_)(payout|artisan|agreed)(_|$)') = '{}'$$);
SELECT t.check('G21', $$t.planted('ALTER TABLE app.coupon_redemption ADD COLUMN artisan_payout_minor bigint',
   't.cols_matching(''(^|_)(payout|artisan|agreed)(_|$)'')') = '{coupon_redemption.artisan_payout_minor}'$$);
-- DM-00 §12 rule 2: no availability or stock is ever stored here.
SELECT t.check('G22', $$t.cols_matching('(^|_)(available|availability|stock|on_hand|quantity)(_|$)') = '{}'$$);
SELECT t.check('G23', $$t.planted('ALTER TABLE app.banner ADD COLUMN only_available_count int',
   't.cols_matching(''(^|_)(available|availability|stock|on_hand|quantity)(_|$)'')') = '{banner.only_available_count}'$$);
SELECT t.check('G24', $$NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'app'
   AND data_type IN ('real','double precision','character varying','timestamp without time zone'))$$);
SELECT t.no('G25', 'processed_event_uuidv7', format($$INSERT INTO app.processed_event (consumer_group, event_id, topic)
   VALUES ('campaign.payment', %L, 'kalakar.money.payment.v1')$$, overlay(t.ev(2)::text placing '4' from 15 for 1)::uuid));
INSERT INTO app.processed_event (consumer_group, event_id, topic)
  VALUES ('campaign.payment', t.ev(1), 'kalakar.money.payment.v1') ON CONFLICT DO NOTHING;
INSERT INTO app.processed_event (consumer_group, event_id, topic)
  VALUES ('campaign.payment', t.ev(1), 'kalakar.money.payment.v1') ON CONFLICT DO NOTHING;
SELECT t.check('G26', $$(SELECT count(*) FROM app.processed_event WHERE event_id = t.ev(1)) = 1$$);
SELECT t.no('G27', 'processed_event_' || to_char(clock_timestamp() AT TIME ZONE 'Asia/Kolkata', 'YYYY_MM') || '_pk',
   format($$INSERT INTO app.processed_event (consumer_group, event_id, topic)
   VALUES ('campaign.payment', %L, 'kalakar.money.payment.v1')$$, t.ev(1)), 'postgres');

-- ---------------------------------------------------------------- K · kill-switch
SELECT t.no('K01', 'kill_switch_engaged_reason_present', $$UPDATE app.kill_switch SET changed_by = 'user_01JQ00000000000000000000K1', changed_at = clock_timestamp(), is_engaged = true$$);
SELECT t.no('K02', 'kill_switch_engaged_says_why', $$UPDATE app.kill_switch SET changed_by = 'user_01JQ00000000000000000000K1', changed_at = clock_timestamp(), is_engaged = true, engaged_reason = '   '$$);
SELECT t.no('K03', 'kill_switch_disengaged_is_silent', $$UPDATE app.kill_switch SET changed_by = 'user_01JQ00000000000000000000K1', changed_at = clock_timestamp(), engaged_reason = 'abuse'$$);
SELECT t.no('K04', 'KLK.COUPONS_SUSPENDED', $$UPDATE app.kill_switch SET changed_by = 'user_01JQ00000000000000000000K1', changed_at = clock_timestamp(), is_engaged = true, engaged_reason = 'referral abuse spike';$$
   || t.reserve_sql(61, 1, 161, 261));
SELECT t.no('K05', 'KLK.COUPONS_SUSPENDED', $$UPDATE app.kill_switch SET changed_by = 'user_01JQ00000000000000000000K1', changed_at = clock_timestamp(), is_engaged = true, engaged_reason = 'referral abuse spike';$$
   || t.bind_sql(1, 301, 400000, 2, 40000));
SELECT t.ok('K06', $$UPDATE app.kill_switch SET changed_by = 'user_01JQ00000000000000000000K1', changed_at = clock_timestamp(), is_engaged = true, engaged_reason = 'referral abuse spike';$$ || t.confirm_sql(2, 402));
SELECT t.ok('K07', $$UPDATE app.kill_switch SET changed_by = 'user_01JQ00000000000000000000K1', changed_at = clock_timestamp(), is_engaged = true, engaged_reason = 'referral abuse spike';$$ || t.release_sql(1, 'REDEEM.REMOVED_FROM_CART'));
SELECT t.no('K08', 'KLK.COUPONS_SUSPENDED', $$DELETE FROM app.kill_switch; SET LOCAL ROLE kalakar_campaign_app;$$
   || t.reserve_sql(61, 1, 161, 261), 'postgres');
SELECT t.no('K09', 'kill_switch_known', $$INSERT INTO app.kill_switch (switch_key, is_engaged, changed_by) VALUES ('custom_builds', false, 'seed:DM-14')$$, 'postgres');

-- ---------------------------------------------------------------- C · coupon definition
SELECT t.no('C01', 'coupon_ref_format', t.ins('coupon', t.coupon_row(51) || '{"coupon_ref":"coupon_01jlowercase0000000000000"}'));
SELECT t.no('C02', 'coupon_code_format', t.ins('coupon', t.coupon_row(51) || '{"code":"diwali10"}'));
SELECT t.no('C03', 'coupon_code_uq', t.ins('coupon', t.coupon_row(51) || '{"code":"CPN0001"}'));
SELECT t.no('C04', 'coupon_benefit_kind', t.ins('coupon', t.coupon_row(51) || '{"benefit_kind":"cashback"}'));
SELECT t.no('C05', 'coupon_v1_no_free_shipping', t.ins('coupon', t.coupon_row(51) || '{"benefit_kind":"free_shipping","benefit_value":1}'));
SELECT t.no('C06', 'coupon_percentage_range', t.ins('coupon', t.coupon_row(51) || '{"benefit_value":10000}'));
SELECT t.no('C07', 'coupon_percentage_range', t.ins('coupon', t.coupon_row(51) || '{"benefit_value":0}'));
SELECT t.no('C08', 'coupon_amount_whole_rupees', t.ins('coupon', t.coupon_row(51) || '{"benefit_kind":"fixed_amount","benefit_value":15050}'));
SELECT t.no('C09', 'coupon_amount_whole_rupees', t.ins('coupon', t.coupon_row(51) || '{"benefit_kind":"bundle_price","benefit_value":0}'));
SELECT t.no('C10', 'coupon_eligibility', t.ins('coupon', t.coupon_row(51) || '{"eligibility":"loyalty"}'));
SELECT t.no('C11', 'coupon_referral_names_referrer', t.ins('coupon', t.coupon_row(51) || '{"eligibility":"referral"}'));
SELECT t.no('C12', 'coupon_referrer_only_on_referral', t.ins('coupon', t.coupon_row(51) || jsonb_build_object('referrer_principal_id', t.u(900))));
SELECT t.no('C13', 'coupon_referral_is_typed', t.ins('coupon', t.coupon_row(51) || jsonb_build_object('eligibility','referral','referrer_principal_id', t.u(900),'is_auto_applied',true)));
SELECT t.no('C14', 'coupon_limits_positive', t.ins('coupon', t.coupon_row(51) || '{"max_redemptions":0,"per_customer_limit":0}'));
SELECT t.no('C15', 'coupon_customer_within_coupon', t.ins('coupon', t.coupon_row(51) || '{"max_redemptions":3,"per_customer_limit":4}'));
SELECT t.no('C16', 'coupon_first_order_once', t.ins('coupon', t.coupon_row(51) || '{"eligibility":"first_order"}'));
SELECT t.no('C17', 'coupon_window', t.ins('coupon', t.coupon_row(51) || jsonb_build_object('valid_to', clock_timestamp() - interval '2 days')));
SELECT t.no('C18', 'KLK.COUPON_BORN_PUBLISHED', t.ins('coupon', t.coupon_row(51) || '{"state":"published"}'));
SELECT t.no('C19', 'coupon_currency', t.ins('coupon', t.coupon_row(51) || '{"currency_code":"USD"}'));
SELECT t.no('C20', 'coupon_close_reason_format', $$UPDATE app.coupon SET state = 'discarded', closed_at = clock_timestamp(), close_reason_code = 'DISCARDED' WHERE code = 'CPN0005'$$);
SELECT t.no('C21', 'coupon_closed_says_why', $$UPDATE app.coupon SET state = 'discarded' WHERE code = 'CPN0005'$$);
SELECT t.ok('C22', $$UPDATE app.coupon SET state = 'discarded', closed_at = clock_timestamp(), close_reason_code = 'CPN.DRAFT_DISCARDED' WHERE code = 'CPN0005'$$);
SELECT t.no('C23', 'KLK.COUPON_TRANSITION', $$UPDATE app.coupon SET state = 'draft' WHERE code = 'CPN0001'$$);
SELECT t.no('C24', 'KLK.COUPON_TERMINAL', $$UPDATE app.coupon SET state = 'published', closed_at = NULL, close_reason_code = NULL WHERE code = 'CPN0006'$$);
SELECT t.no('C25', 'KLK.COUPON_FROZEN', $$UPDATE app.coupon SET benefit_value = 2000 WHERE code = 'CPN0001'$$);
SELECT t.no('C26', 'KLK.COUPON_FROZEN', $$UPDATE app.coupon SET max_redemptions = 1000 WHERE code = 'CPN0001'$$);
SELECT t.no('C27', 'KLK.COUPON_IMMUTABLE', $$UPDATE app.coupon SET coupon_ref = 'coupon_01J00000000000000000000099' WHERE code = 'CPN0005'$$);
SELECT t.no('C28', 'KLK.COUPON_VERSION_DERIVED', $$UPDATE app.coupon SET definition_version = 9 WHERE code = 'CPN0012'$$);
SELECT t.no('C29', 'KLK.COUPON_FROZEN', $$UPDATE app.coupon SET published_by = 'user_someone_else' WHERE code = 'CPN0001'$$);
SELECT t.no('C30', 'KLK.COUPON_TERMINAL', $$UPDATE app.coupon SET state = 'discarded', closed_at = clock_timestamp(), close_reason_code = 'CPN.DRAFT_DISCARDED' WHERE code = 'CPN0005';
   UPDATE app.coupon SET state = 'draft', closed_at = NULL, close_reason_code = NULL WHERE code = 'CPN0005'$$);
-- Acceptances that read a derived value after a sequence of writes.
SET ROLE kalakar_campaign_app;
DO $$ BEGIN
  EXECUTE t.ins('margin_simulation', t.sim_row(60, 12, 2));
  UPDATE app.coupon SET margin_simulation_id = t.u(5060), margin_verdict = 'pass' WHERE code = 'CPN0012';
  UPDATE app.coupon SET benefit_value = 1500 WHERE code = 'CPN0012';       -- an edit
  EXECUTE t.ins('coupon_scope', jsonb_build_object('coupon_scope_id', t.u(2990),
    'coupon_id', t.u(1012), 'scope_kind', 'craft', 'target_id', t.u(305)));
  DELETE FROM app.coupon_scope WHERE coupon_scope_id = t.u(2990);
  UPDATE app.coupon SET scope_count = 7 WHERE code = 'CPN0012';           -- a lie
END $$;
RESET ROLE;
SELECT t.check('C31', $$(SELECT definition_version = 5 AND margin_simulation_id IS NULL AND scope_count = 1
   FROM app.coupon WHERE code = 'CPN0012')$$);
SELECT t.check('C32', $$(SELECT scope_count = (SELECT count(*) FROM app.coupon_scope s WHERE s.coupon_id = c.coupon_id)
   FROM app.coupon c WHERE code = 'CPN0012')$$);

-- ---------------------------------------------------------------- S · scope
SELECT t.no('S01', 'coupon_scope_kind', t.ins('coupon_scope', jsonb_build_object('coupon_scope_id', t.u(2998), 'coupon_id', t.u(1012), 'scope_kind', 'region', 'target_id', t.u(1))));
SELECT t.no('S02', 'coupon_scope_names_target', t.ins('coupon_scope', jsonb_build_object('coupon_scope_id', t.u(2998), 'coupon_id', t.u(1012), 'scope_kind', 'craft')));
SELECT t.no('S03', 'coupon_scope_catalogue_has_no_target', t.ins('coupon_scope', jsonb_build_object('coupon_scope_id', t.u(2998), 'coupon_id', t.u(1012), 'scope_kind', 'catalogue', 'target_id', t.u(1))));
SELECT t.no('S04', 'coupon_scope_once_uq', t.ins('coupon_scope', jsonb_build_object('coupon_scope_id', t.u(2998), 'coupon_id', t.u(1012), 'scope_kind', 'catalogue')));
SELECT t.no('S05', 'KLK.COUPON_FROZEN', t.ins('coupon_scope', jsonb_build_object('coupon_scope_id', t.u(2998), 'coupon_id', t.u(1001), 'scope_kind', 'craft', 'target_id', t.u(1))));
SELECT t.no('S06', 'KLK.COUPON_FROZEN', $$DELETE FROM app.coupon_scope WHERE coupon_id = '01900000-0000-7000-8000-0000000003e9'$$);
SELECT t.no('S07', '42501', $$UPDATE app.coupon_scope SET target_id = NULL$$);
SELECT t.no('S08', 'KLK.SCOPE_IMMUTABLE', $$UPDATE app.coupon_scope SET target_id = target_id$$, 'postgres');
SELECT t.no('S09', 'coupon_scope_coupon_fk', t.ins('coupon_scope', jsonb_build_object('coupon_scope_id', t.u(2998), 'coupon_id', t.u(1777), 'scope_kind', 'catalogue')), 'postgres');

-- ---------------------------------------------------------------- M · margin evidence
SELECT t.no('M01', 'margin_simulation_pass_is_within_headroom', t.ins('margin_simulation', t.sim_row(70, 12, 5) || '{"worst_item_discount_minor":50001}'));
SELECT t.no('M02', 'margin_simulation_fail_is_beyond_headroom', t.ins('margin_simulation', t.sim_row(70, 12, 5) || '{"verdict":"fail"}'));
SELECT t.no('M03', 'margin_simulation_headroom_nonnegative', t.ins('margin_simulation', t.sim_row(70, 12, 5) || '{"worst_item_headroom_minor":-1,"verdict":"fail"}'));
SELECT t.no('M04', 'margin_simulation_discount_positive', t.ins('margin_simulation', t.sim_row(70, 12, 5) || '{"worst_item_discount_minor":0}'));
SELECT t.no('M05', 'margin_simulation_covers_items', t.ins('margin_simulation', t.sim_row(70, 12, 5) || '{"items_simulated":0}'));
SELECT t.no('M06', 'margin_simulation_rule_ref_format', t.ins('margin_simulation', t.sim_row(70, 12, 5) || '{"pricing_rule_ref":"latest"}'));
SELECT t.no('M07', 'margin_simulation_worst_item_format', t.ins('margin_simulation', t.sim_row(70, 12, 5) || '{"worst_item_ref":"order_01J00000000000000000000001"}'));
SELECT t.no('M08', 'margin_simulation_coupon_subject', t.ins('margin_simulation', t.sim_row(70, 12, 5) || '{"definition_version":null}'));
SELECT t.no('M09', 'margin_simulation_tiers_subject', t.ins('margin_simulation', t.sim_row(70, 12, 5) || jsonb_build_object('subject_kind','volume_tiers','rule_version_id', t.u(7001), 'definition_version', NULL)));
SELECT t.no('M10', 'margin_simulation_verdict', t.ins('margin_simulation', t.sim_row(70, 12, 5) || '{"verdict":"advisory"}'));
SELECT t.no('M11', 'margin_simulation_coupon_fk', t.ins('margin_simulation', t.sim_row(70, 55, 1)));
SELECT t.no('M12', 'margin_simulation_subject_kind', t.ins('margin_simulation', t.sim_row(70, 12, 5) || '{"subject_kind":"banner"}'));
SELECT t.no('M13', 'margin_simulation_rule_version_fk', t.ins('margin_simulation', t.sim_row(70, 12, 5) || jsonb_build_object('subject_kind','volume_tiers','rule_version_id', t.u(7999), 'coupon_id', NULL, 'definition_version', NULL)));

-- ---------------------------------------------------------------- P · publication
SELECT t.no('P01', 'coupon_published_cites_simulation', $$UPDATE app.coupon SET state = 'published', published_by = 'user_ops_publisher', published_at = clock_timestamp() WHERE code = 'CPN0012'$$);
SELECT t.no('P02', 'coupon_verdict_is_pass', t.ins('margin_simulation', t.sim_row(71, 12, 5) || '{"verdict":"fail","worst_item_discount_minor":60000}') || ';'
   || $$UPDATE app.coupon SET state = 'published', margin_simulation_id = '01900000-0000-7000-8000-0000000013cf', margin_verdict = 'fail', published_by = 'user_ops_publisher', published_at = clock_timestamp() WHERE code = 'CPN0012'$$);
SELECT t.no('P03', 'coupon_simulation_fk', t.ins('margin_simulation', t.sim_row(71, 12, 4)) || ';' || t.publish_sql(12, 71));
SELECT t.no('P04', 'coupon_simulation_fk', t.publish_sql(12, 1));
SELECT t.no('P05', 'coupon_published_names_publisher', t.ins('margin_simulation', t.sim_row(71, 12, 5)) || ';'
   || $$UPDATE app.coupon SET state = 'published', margin_simulation_id = '01900000-0000-7000-8000-0000000013cf', margin_verdict = 'pass' WHERE code = 'CPN0012'$$);
SELECT t.no('P06', 'coupon_simulation_has_verdict', t.ins('margin_simulation', t.sim_row(71, 12, 5)) || ';'
   || $$UPDATE app.coupon SET margin_simulation_id = '01900000-0000-7000-8000-0000000013cf' WHERE code = 'CPN0012'$$);
SELECT t.no('P07', 'coupon_verdict_has_simulation', $$UPDATE app.coupon SET margin_verdict = 'pass' WHERE code = 'CPN0012'$$);
SELECT t.no('P08', 'KLK.COUPON_UNSCOPED', t.ins('coupon', t.coupon_row(52)) || ';' || t.ins('margin_simulation', t.sim_row(72, 52, 1)) || ';' || t.publish_sql(52, 72));
SELECT t.no('P09', 'KLK.COUPON_WINDOW_PASSED', t.ins('margin_simulation', t.sim_row(73, 10, 2)) || ';' || t.publish_sql(10, 73));
SELECT t.no('P10', 'KLK.BUNDLE_SHAPE', $$SELECT t.coupon(53, '{"benefit_kind":"bundle_price","benefit_value":300000}', ARRAY['piece:401'], true)$$);
SELECT t.no('P11', 'KLK.BUNDLE_SHAPE', $$SELECT t.coupon(53, '{"benefit_kind":"bundle_price","benefit_value":300000}', ARRAY['piece:401','craft:301'], true)$$);
SELECT t.no('P12', 'KLK.SCOPE_CATALOGUE_NOT_ALONE', $$SELECT t.coupon(53, '{}', ARRAY['catalogue:','craft:301'], true)$$);
SELECT t.ok('P13', $$SELECT t.coupon(53, '{}', ARRAY['craft:301','cluster:310','collection:601'], true)$$);
SELECT t.no('P14', 'coupon_draft_is_unpublished', $$UPDATE app.coupon SET published_by = 'user_ops_publisher' WHERE code = 'CPN0012'$$);

-- ---------------------------------------------------------------- R · the redemption machine
SELECT t.no('R01', 'KLK.COUPON_NOT_REDEEMABLE', t.reserve_sql(61, 12, 161, 261));
SELECT t.no('R02', 'KLK.COUPON_NOT_REDEEMABLE', t.reserve_sql(61, 6, 161, 261));
SELECT t.no('R03', 'KLK.COUPON_OUT_OF_WINDOW', t.reserve_sql(61, 8, 161, 261));
SELECT t.no('R04', 'KLK.REDEMPTION_BORN_RESERVED', t.reserve_sql(61, 1, 161, 261, '{"state":"confirmed"}'));
SELECT t.no('R05', 'coupon_redemption_terms_fk', t.reserve_sql(61, 1, 161, 261, '{"benefit_value":5000}'));
SELECT t.no('R06', 'coupon_redemption_referral_pinned', t.reserve_sql(61, 4, 161, 261, '{"referrer_principal_id":null}'));
SELECT t.no('R07', 'coupon_redemption_referrer_fk', t.reserve_sql(61, 4, 161, 261, jsonb_build_object('referrer_principal_id', t.u(901))));
SELECT t.no('R08', 'coupon_redemption_referrer_is_not_buyer', t.reserve_sql(61, 4, 900, 261));
SELECT t.no('R09', 'coupon_redemption_one_live_per_cart', t.reserve_sql(61, 9, 161, 201));
SELECT t.no('R10', 'coupon_redemption_origin', t.reserve_sql(61, 1, 161, 261, '{"origin":"gift"}'));
SELECT t.no('R11', 'coupon_redemption_state', $$ALTER TABLE app.coupon_redemption DISABLE TRIGGER coupon_redemption_guard;$$
   || t.reserve_sql(61, 1, 161, 261, jsonb_build_object('state','held','reserved_at',clock_timestamp(),'expires_at',clock_timestamp() + interval '15 minutes')), 'postgres');
SELECT t.no('R12', 'coupon_redemption_ttl', $$ALTER TABLE app.coupon_redemption DISABLE TRIGGER coupon_redemption_guard;$$
   || t.reserve_sql(61, 1, 161, 261, jsonb_build_object('reserved_at',clock_timestamp(),'expires_at',clock_timestamp() + interval '1 hour')), 'postgres');
SELECT t.no('R13', 'coupon_redemption_unbound_expires', $$ALTER TABLE app.coupon_redemption DISABLE TRIGGER coupon_redemption_guard;$$
   || t.reserve_sql(61, 1, 161, 261, jsonb_build_object('reserved_at',clock_timestamp())), 'postgres');
SELECT t.no('R14', 'coupon_redemption_bound_has_no_timer', t.bind_sql(1, 301, 400000, 2, 40000,
   jsonb_build_object('expires_at', (SELECT expires_at FROM app.coupon_redemption WHERE coupon_redemption_id = t.u(1)))));
SELECT t.no('R15', 'coupon_redemption_bound_is_complete', t.bind_sql(1, 301, 400000, 2, 40000, '{"buyer_prior_order_count":null}'));
SELECT t.no('R16', 'coupon_redemption_percentage_recomputed', t.bind_sql(1, 301, 400000, 2, 40001));
SELECT t.no('R17', 'coupon_redemption_fixed_recomputed', t.bind_sql(4, 304, 150000, 1, 19900));
SELECT t.no('R18', 'coupon_redemption_bundle_recomputed', t.bind_sql(5, 305, 340000, 2, 30000));
SELECT t.no('R19', 'coupon_redemption_bundle_complete', t.bind_sql(5, 305, 340000, 1, 40000));
SELECT t.no('R20', 'coupon_redemption_discount_within_eligible', t.bind_sql(4, 304, 15000, 1, 20000, '{"bind_worst_discount_minor":100}'));
SELECT t.no('R21', 'coupon_redemption_discount_positive', t.bind_sql(1, 301, 9, 1, 0, '{"bind_worst_discount_minor":1}'));
SELECT t.no('R22', 'coupon_redemption_first_order_attested', t.bind_sql(4, 304, 150000, 1, 20000, '{"buyer_prior_order_count":3}'));
SELECT t.no('R23', 'coupon_redemption_prior_count_nonnegative', t.bind_sql(1, 301, 400000, 2, 40000, '{"buyer_prior_order_count":-1}'));
SELECT t.no('R24', 'coupon_redemption_margin_holds_at_bind', t.bind_sql(1, 301, 400000, 2, 40000, '{"bind_worst_headroom_minor":25000,"bind_worst_discount_minor":26000}'));
SELECT t.no('R25', 'coupon_redemption_worst_line_within_discount', t.bind_sql(1, 301, 400000, 2, 40000, '{"bind_worst_discount_minor":40001}'));
SELECT t.no('R26', 'coupon_redemption_bind_rule_ref_format', t.bind_sql(1, 301, 400000, 2, 40000, '{"bind_pricing_rule_ref":"bands-v1"}'));
SELECT t.no('R27', 'KLK.REDEMPTION_EXPIRED', t.bind_sql(6, 306, 400000, 2, 40000));
SELECT t.no('R28', 'KLK.COUPON_NOT_REDEEMABLE', $$UPDATE app.coupon SET state = 'ended', closed_at = clock_timestamp(), close_reason_code = 'CPN.ENDED_EARLY' WHERE code = 'CPN0009';$$
   || t.bind_sql(9, 309, 400000, 2, 40000));
SELECT t.no('R29', 'KLK.BIND_NOT_ALONE', t.bind_sql(1, 301, 400000, 2, 40000, jsonb_build_object('state','confirmed','payment_intent_id',t.u(401))));
SELECT t.no('R30', 'KLK.REDEMPTION_UNBOUND', t.confirm_sql(1, 401));
SELECT t.no('R31', 'coupon_redemption_confirmed_is_bound', $$UPDATE app.coupon_redemption SET state = 'confirmed' WHERE coupon_redemption_id = '01900000-0000-7000-8000-000000000002'$$);
SELECT t.no('R32', 'KLK.REDEMPTION_IMMUTABLE', $$UPDATE app.coupon_redemption SET order_id = '01900000-0000-7000-8000-000000000999' WHERE coupon_redemption_id = '01900000-0000-7000-8000-000000000002'$$);
SELECT t.no('R33', 'KLK.REDEMPTION_IMMUTABLE', $$UPDATE app.coupon_redemption SET buyer_principal_id = '01900000-0000-7000-8000-000000000999' WHERE coupon_redemption_id = '01900000-0000-7000-8000-000000000001'$$);
SELECT t.no('R34', 'KLK.REDEMPTION_IMMUTABLE', $$UPDATE app.coupon_redemption SET expires_at = expires_at + interval '15 minutes', reserved_at = reserved_at WHERE coupon_redemption_id = '01900000-0000-7000-8000-000000000001'$$);
SELECT t.no('R35', 'KLK.REDEMPTION_IMMUTABLE', $$UPDATE app.coupon_redemption SET payment_intent_id = '01900000-0000-7000-8000-000000000999' WHERE coupon_redemption_id = '01900000-0000-7000-8000-000000000003'$$);
SELECT t.no('R36', 'KLK.COUPON_REDEMPTION_TERMINAL', $$UPDATE app.coupon_redemption SET state = 'reserved', released_at = NULL, release_reason_code = NULL, payment_failure_class = NULL WHERE coupon_redemption_id = '01900000-0000-7000-8000-00000000000a'$$);
SELECT t.no('R37', 'KLK.COUPON_REDEMPTION_TRANSITION', $$UPDATE app.coupon_redemption SET state = 'reserved' WHERE coupon_redemption_id = '01900000-0000-7000-8000-000000000003'$$);
SELECT t.no('R38', 'coupon_redemption_released_says_why', t.release_sql(1, NULL));
SELECT t.no('R39', 'coupon_redemption_reason_vocabulary', t.release_sql(1, 'REDEEM.CHANGED_MIND'));
SELECT t.no('R40', 'KLK.REDEMPTION_NOT_EXPIRED', t.release_sql(1, 'REDEEM.EXPIRED'));
SELECT t.no('R41', 'coupon_redemption_expiry_is_unbound', t.release_sql(2, 'REDEEM.EXPIRED'));
SELECT t.no('R42', 'coupon_redemption_removal_is_unbound', t.release_sql(2, 'REDEEM.REMOVED_FROM_CART'));
SELECT t.no('R43', 'coupon_redemption_payment_failure_is_bound_uncaptured', t.release_sql(1, 'REDEEM.PAYMENT_FAILED', 'user_declined'));
SELECT t.no('R44', 'coupon_redemption_payment_failure_is_bound_uncaptured', t.release_sql(3, 'REDEEM.PAYMENT_FAILED', 'user_declined'));
SELECT t.no('R45', 'coupon_redemption_payment_failure_cites_class', t.release_sql(2, 'REDEEM.PAYMENT_FAILED'));
SELECT t.no('R46', 'coupon_redemption_class_only_on_payment_failure', t.release_sql(2, 'REDEEM.ORDER_CANCELLED', 'user_declined'));
SELECT t.no('R47', 'coupon_redemption_failure_class_vocabulary', t.release_sql(2, 'REDEEM.PAYMENT_FAILED', 'bank_said_no'));
SELECT t.no('R48', 'coupon_redemption_timeout_never_releases', t.release_sql(2, 'REDEEM.PAYMENT_FAILED', 'gateway_timeout'));
SELECT t.no('R49', 'coupon_redemption_cancellation_is_bound', t.release_sql(1, 'REDEEM.ORDER_CANCELLED'));
SELECT t.no('R50', 'coupon_redemption_live_is_unreleased', $$UPDATE app.coupon_redemption SET release_reason_code = 'REDEEM.EXPIRED' WHERE coupon_redemption_id = '01900000-0000-7000-8000-000000000001'$$);
SELECT t.ok('R51', t.release_sql(3, 'REDEEM.ORDER_CANCELLED'));
SELECT t.ok('R52', t.release_sql(6, 'REDEEM.EXPIRED'));
SELECT t.ok('R53', t.release_sql(2, 'REDEEM.PAYMENT_FAILED', 'user_declined'));
SELECT t.ok('R54', t.bind_sql(4, 304, 15000, 1, 15000, '{"bind_worst_discount_minor":15000}'));
SELECT t.ok('R55', t.bind_sql(5, 305, 340000, 2, 40000));
SELECT t.no('R56', 'coupon_redemption_time_order', $$ALTER TABLE app.coupon_redemption DISABLE TRIGGER coupon_redemption_guard;$$
   || t.bind_sql(1, 301, 400000, 2, 40000, jsonb_build_object('bound_at', clock_timestamp() - interval '1 day')), 'postgres');
SELECT t.no('R57', 'coupon_redemption_currency', t.reserve_sql(61, 1, 161, 261, '{"currency_code":"EUR"}'));
SELECT t.no('R58', 'coupon_redemption_lines_positive', t.bind_sql(1, 301, 400000, 0, 40000));
SELECT t.no('R59', 'coupon_redemption_time_has_capture', $$ALTER TABLE app.coupon_redemption DISABLE TRIGGER coupon_redemption_guard;
   UPDATE app.coupon_redemption SET confirmed_at = clock_timestamp() WHERE coupon_redemption_id = '01900000-0000-7000-8000-000000000002'$$, 'postgres');
SELECT t.no('R60', 'coupon_redemption_unbound_is_empty', $$ALTER TABLE app.coupon_redemption DISABLE TRIGGER coupon_redemption_guard;
   UPDATE app.coupon_redemption SET discount_minor = 100 WHERE coupon_redemption_id = '01900000-0000-7000-8000-000000000001'$$, 'postgres');
SELECT t.no('R61', 'coupon_redemption_capture_has_time', $$ALTER TABLE app.coupon_redemption DISABLE TRIGGER coupon_redemption_guard;
   UPDATE app.coupon_redemption SET payment_intent_id = '01900000-0000-7000-8000-000000000999' WHERE coupon_redemption_id = '01900000-0000-7000-8000-000000000002'$$, 'postgres');
SELECT t.check('R62', $$(SELECT bool_and(tgenabled = 'A') FROM pg_trigger WHERE tgname = 'coupon_redemption_guard')$$);

-- ---------------------------------------------------------------- L · limits under race
SELECT t.no('L01', 'coupon_customer_counter_within_limit', t.reserve_sql(61, 1, 101, 261));
SELECT t.no('L02', 'coupon_counter_within_limit', t.reserve_sql(61, 7, 161, 261) || ';' || t.reserve_sql(62, 7, 162, 262));
SELECT t.ok('L03', t.release_sql(8, 'REDEEM.REMOVED_FROM_CART') || ';' || t.reserve_sql(61, 1, 101, 261));
SELECT t.no('L04', 'coupon_customer_counter_within_limit', t.bind_sql(4, 304, 150000, 1, 20000) || ';' || t.confirm_sql(4, 404) || ';'
   || t.reserve_sql(61, 2, 104, 261));
SELECT t.no('L05', 'KLK.COUNTER_MISSING', $$DELETE FROM app.coupon_customer_counter WHERE buyer_principal_id = '01900000-0000-7000-8000-000000000065';
   SET LOCAL ROLE kalakar_campaign_app;$$ || t.release_sql(1, 'REDEEM.REMOVED_FROM_CART'), 'postgres');
SELECT t.no('L06', 'coupon_counter_not_negative', $$UPDATE app.coupon_counter SET active_count = -1$$, 'postgres');
SELECT t.no('L07', 'coupon_customer_counter_not_negative', $$UPDATE app.coupon_customer_counter SET active_count = -1$$, 'postgres');
SET ROLE kalakar_campaign_app;
UPDATE app.coupon SET max_redemptions = 40, per_customer_limit = 3 WHERE code = 'CPN0012';
RESET ROLE;
SELECT t.check('L08', $$(SELECT max_redemptions = 40 FROM app.coupon_counter WHERE coupon_id = t.u(1012))$$);
SELECT t.no('L09', 'coupon_counter_coupon_fk', $$UPDATE app.coupon_counter SET max_redemptions = 99 WHERE coupon_id = '01900000-0000-7000-8000-0000000003f1'$$, 'postgres');

-- Two real sessions racing the last use of coupon 7, at both isolation levels.
CREATE FUNCTION t.race(p_id text, iso text, ra int, rb int) RETURNS void LANGUAGE plpgsql AS $$
DECLARE cs text := 'dbname=kalakar_campaign host=/tmp port=5433 user=kalakar_campaign_app';
        e text; got text;
BEGIN
  PERFORM dblink_connect('a', cs); PERFORM dblink_connect('b', cs);
  PERFORM dblink_exec('a', 'BEGIN ISOLATION LEVEL ' || iso);
  PERFORM dblink_exec('b', 'BEGIN ISOLATION LEVEL ' || iso);
  PERFORM * FROM dblink('b', 'SELECT 1') AS r(x int);         -- take b's snapshot first
  PERFORM dblink_exec('a', t.reserve_sql(ra, 7, ra, ra + 100));
  PERFORM dblink_send_query('b', t.reserve_sql(rb, 7, rb, rb + 100));
  PERFORM pg_sleep(0.3);
  PERFORM dblink_exec('a', 'COMMIT');
  WHILE dblink_is_busy('b') = 1 LOOP PERFORM pg_sleep(0.05); END LOOP;
  PERFORM * FROM dblink_get_result('b', false) AS r(x text);
  e := dblink_error_message('b');
  PERFORM * FROM dblink_get_result('b', false) AS r(x text);   -- drain: the end of results
  PERFORM dblink_exec('b', 'ROLLBACK');
  PERFORM dblink_disconnect('a'); PERFORM dblink_disconnect('b');
  got := CASE WHEN e ~ 'coupon_counter_within_limit' THEN 'coupon_counter_within_limit'
              WHEN e ~ 'could not serialize' THEN '40001' ELSE e END;
  INSERT INTO t.result (id, kind, expect, got, pass)
  VALUES (p_id, 'race', CASE WHEN iso = 'SERIALIZABLE' THEN '40001'
                             ELSE 'coupon_counter_within_limit' END, got,
          got = CASE WHEN iso = 'SERIALIZABLE' THEN '40001'
                     ELSE 'coupon_counter_within_limit' END);
END $$;

SELECT t.race('L10', 'READ COMMITTED', 700, 701);
SELECT t.check('L11', $$(SELECT active_count = 1 FROM app.coupon_counter WHERE coupon_id = t.u(1007))
   AND (SELECT count(*) = 1 FROM app.coupon_redemption WHERE coupon_id = t.u(1007) AND state <> 'released')$$);
SET ROLE kalakar_campaign_app;
DO $$ BEGIN EXECUTE t.release_sql(700, 'REDEEM.REMOVED_FROM_CART'); END $$;   -- reset by the app's own path
RESET ROLE;
SELECT t.race('L12', 'SERIALIZABLE', 702, 703);
SELECT t.check('L13', $$(SELECT active_count = 1 FROM app.coupon_counter WHERE coupon_id = t.u(1007))
   AND (SELECT count(*) = 1 FROM app.coupon_redemption WHERE coupon_id = t.u(1007) AND state <> 'released')$$);

-- ---------------------------------------------------------------- F · late capture (F-16)
CREATE FUNCTION t.rebind_sql(rid int, orig int, over jsonb DEFAULT '{}') RETURNS text LANGUAGE sql AS $$
  SELECT t.ins('coupon_redemption', jsonb_build_object(
    'coupon_redemption_id', t.u(rid), 'coupon_id', o.coupon_id, 'benefit_kind', o.benefit_kind,
    'benefit_value', o.benefit_value, 'eligibility', o.eligibility, 'scope_count', o.scope_count,
    'referrer_principal_id', o.referrer_principal_id, 'buyer_principal_id', o.buyer_principal_id,
    'cart_id', o.cart_id, 'origin', 'late_capture_rebind', 'rebinds_redemption_id', o.coupon_redemption_id,
    'state', 'confirmed', 'order_id', o.order_id, 'eligible_total_minor', o.eligible_total_minor,
    'eligible_line_count', o.eligible_line_count, 'discount_minor', o.discount_minor,
    'buyer_prior_order_count', o.buyer_prior_order_count,
    'bind_pricing_rule_ref', o.bind_pricing_rule_ref,
    'bind_worst_headroom_minor', o.bind_worst_headroom_minor,
    'bind_worst_discount_minor', o.bind_worst_discount_minor,
    'payment_intent_id', t.u(410)) || over)
    FROM app.coupon_redemption o WHERE o.coupon_redemption_id = t.u(orig) $$;
GRANT EXECUTE ON FUNCTION t.rebind_sql(int, int, jsonb) TO kalakar_campaign_app;

SELECT t.ok('F01', t.rebind_sql(80, 10));
SELECT t.no('F02', 'KLK.REBIND_MISMATCH', t.rebind_sql(80, 12, jsonb_build_object('order_id', t.u(313), 'eligible_total_minor', 10000,
   'eligible_line_count', 1, 'discount_minor', 1000, 'buyer_prior_order_count', 0, 'bind_pricing_rule_ref', 'pricing.bands@1',
   'bind_worst_headroom_minor', 5000, 'bind_worst_discount_minor', 1000)));
SELECT t.no('F03', 'KLK.REBIND_MISMATCH', t.rebind_sql(80, 10, jsonb_build_object('order_id', t.u(399))));
SELECT t.no('F04', 'coupon_redemption_rebound_once', t.rebind_sql(80, 10) || ';' || t.release_sql(80, 'REDEEM.ORDER_CANCELLED')
   || ';' || t.rebind_sql(81, 10));
SELECT t.no('F05', 'KLK.REDEMPTION_BORN_CONFIRMED', t.rebind_sql(80, 10, '{"state":"reserved"}'));
SELECT t.no('F06', 'coupon_counter_within_limit', t.reserve_sql(82, 11, 182, 282) || ';' || t.rebind_sql(80, 10));
SELECT t.no('F07', 'KLK.REBIND_MISMATCH', t.rebind_sql(80, 10, '{"rebinds_redemption_id":null}'));
SELECT t.no('F08', 'coupon_redemption_rebind_names_original', $$ALTER TABLE app.coupon_redemption DISABLE TRIGGER coupon_redemption_guard;$$
   || t.rebind_sql(80, 10, jsonb_build_object('rebinds_redemption_id', NULL, 'reserved_at', clock_timestamp(), 'bound_at', clock_timestamp(), 'confirmed_at', clock_timestamp())), 'postgres');
SELECT t.no('F09', 'coupon_redemption_applied_names_none', $$ALTER TABLE app.coupon_redemption DISABLE TRIGGER coupon_redemption_guard;$$
   || t.rebind_sql(80, 10, jsonb_build_object('origin', 'applied', 'reserved_at', clock_timestamp(), 'bound_at', clock_timestamp(), 'confirmed_at', clock_timestamp())), 'postgres');
SELECT t.no('F10', 'coupon_redemption_rebind_not_self', $$ALTER TABLE app.coupon_redemption DISABLE TRIGGER coupon_redemption_guard;$$
   || t.rebind_sql(80, 10, jsonb_build_object('coupon_redemption_id', t.u(10), 'reserved_at', clock_timestamp(), 'bound_at', clock_timestamp(), 'confirmed_at', clock_timestamp())), 'postgres');

-- ---------------------------------------------------------------- V · volume tiers
CREATE FUNCTION t.rv(n int, body jsonb, over jsonb DEFAULT '{}') RETURNS text LANGUAGE sql AS $$
  SELECT t.ins('rule_version', jsonb_build_object('rule_version_id', t.u(7000 + n),
    'rule_set', 'campaign.volume_tiers', 'version_no', n, 'effective_from', clock_timestamp(),
    'body', body, 'created_by', 'user_ops_maker') || over) $$;
GRANT EXECUTE ON FUNCTION t.rv(int, jsonb, jsonb) TO kalakar_campaign_app;
SET ROLE kalakar_campaign_app;
DO $$ BEGIN EXECUTE t.rv(1, '{"tiers":[{"min_units":50,"discount_bp":300},{"min_units":200,"discount_bp":600}]}');
  EXECUTE t.ins('margin_simulation', jsonb_build_object('margin_simulation_id', t.u(5090), 'subject_kind', 'volume_tiers',
    'rule_version_id', t.u(7001), 'pricing_rule_ref', 'pricing.bands@1', 'items_simulated', 9,
    'worst_item_ref', t.ref('listing', 5), 'worst_item_headroom_minor', 9000, 'worst_item_discount_minor', 9500,
    'verdict', 'fail', 'simulated_by', 'user_ops_maker'));
END $$;
RESET ROLE;
SELECT t.no('V01', 'rule_version_campaign_namespace', t.rv(2, '{"tiers":[{"min_units":50,"discount_bp":300}]}', '{"rule_set":"pricing.bands"}'));
SELECT t.no('V02', 'rule_version_approver_is_not_author', t.rv(2, '{"tiers":[{"min_units":50,"discount_bp":300}]}', '{"approved_by":"user_ops_maker"}'));
SELECT t.no('V03', 'rule_version_tiers_shape', t.rv(2, '{"tiers":[{"min_units":50,"discount_bp":600},{"min_units":200,"discount_bp":300}]}'));
SELECT t.no('V04', 'rule_version_tiers_shape', t.rv(2, '{"tiers":[{"min_units":50,"discount_bp":300,"note":"x"}]}'));
SELECT t.no('V05', 'rule_version_tiers_shape', t.rv(2, '{"tiers":[{"min_units":1,"discount_bp":300}]}'));
SELECT t.no('V06', 'rule_version_tiers_shape', t.rv(2, '{"tiers":[{"min_units":50,"discount_bp":10000}]}'));
SELECT t.no('V07', 'rule_version_tiers_shape', t.rv(2, '{"tiers":[]}'));
SELECT t.no('V08', 'rule_version_tiers_shape', t.rv(2, '{"tiers":[{"min_units":50.5,"discount_bp":300}]}'));
SELECT t.no('V09', 'KLK.TIERS_UNSIMULATED', $$UPDATE app.rule_version SET status = 'active', approved_by = 'user_ops_checker' WHERE version_no = 1$$);
SELECT t.no('V10', 'KLK.TIERS_UNSIMULATED', t.rv(2, '{"tiers":[{"min_units":50,"discount_bp":300}]}') || $$;
   UPDATE app.rule_version SET status = 'active', approved_by = 'user_ops_checker' WHERE version_no = 2$$);
SELECT t.ok('V11', t.ins('margin_simulation', jsonb_build_object('margin_simulation_id', t.u(5091), 'subject_kind', 'volume_tiers',
    'rule_version_id', t.u(7001), 'pricing_rule_ref', 'pricing.bands@1', 'items_simulated', 9,
    'worst_item_ref', t.ref('listing', 5), 'worst_item_headroom_minor', 9000, 'worst_item_discount_minor', 4500,
    'verdict', 'pass', 'simulated_by', 'user_ops_maker'))
   || $$; UPDATE app.rule_version SET status = 'active', approved_by = 'user_ops_checker' WHERE version_no = 1$$);
SELECT t.no('V12', 'KLK.RULE_BORN_ACTIVE', t.rv(2, '{"tiers":[{"min_units":50,"discount_bp":300}]}', '{"status":"active","approved_by":"user_ops_checker"}'));
SELECT t.no('V13', 'rule_version_approval', t.ins('margin_simulation', jsonb_build_object('margin_simulation_id', t.u(5091), 'subject_kind', 'volume_tiers',
    'rule_version_id', t.u(7001), 'pricing_rule_ref', 'pricing.bands@1', 'items_simulated', 9,
    'worst_item_ref', t.ref('listing', 5), 'worst_item_headroom_minor', 9000, 'worst_item_discount_minor', 4500,
    'verdict', 'pass', 'simulated_by', 'user_ops_maker'))
   || $$; UPDATE app.rule_version SET status = 'active' WHERE version_no = 1$$);
SET ROLE kalakar_campaign_app;
DO $$ BEGIN
  EXECUTE t.ins('margin_simulation', jsonb_build_object('margin_simulation_id', t.u(5092), 'subject_kind', 'volume_tiers',
    'rule_version_id', t.u(7001), 'pricing_rule_ref', 'pricing.bands@1', 'items_simulated', 9,
    'worst_item_ref', t.ref('listing', 5), 'worst_item_headroom_minor', 9000, 'worst_item_discount_minor', 4500,
    'verdict', 'pass', 'simulated_by', 'user_ops_maker'));
  UPDATE app.rule_version SET status = 'active', approved_by = 'user_ops_checker' WHERE version_no = 1;
END $$;
RESET ROLE;
SELECT t.no('V14', 'KLK.RULE_FROZEN', $$UPDATE app.rule_version SET body = '{"tiers":[{"min_units":20,"discount_bp":900}]}' WHERE version_no = 1$$);
SELECT t.no('V15', 'rule_version_no_overlap_ex', t.rv(3, '{"tiers":[{"min_units":50,"discount_bp":300}]}') || ';'
   || t.ins('margin_simulation', jsonb_build_object('margin_simulation_id', t.u(5093), 'subject_kind', 'volume_tiers',
    'rule_version_id', t.u(7003), 'pricing_rule_ref', 'pricing.bands@1', 'items_simulated', 9,
    'worst_item_ref', t.ref('listing', 5), 'worst_item_headroom_minor', 9000, 'worst_item_discount_minor', 4500,
    'verdict', 'pass', 'simulated_by', 'user_ops_maker'))
   || $$; UPDATE app.rule_version SET status = 'active', approved_by = 'user_ops_checker' WHERE version_no = 3$$);
SELECT t.no('V16', 'KLK.RULE_FROZEN', $$UPDATE app.rule_version SET status = 'draft' WHERE version_no = 1$$);

-- ---------------------------------------------------------------- T · themes
CREATE FUNCTION t.theme_row(n int) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('theme_id', t.u(8000 + n), 'theme_ref', t.ref('theme', n),
    'name', 'Diwali 2026', 'tokens', '{"color":{"accent":"#a6431f","ground":"#201a14"},"space":{"unit":"4px"},"type":{"display":"Playfair Display"}}'::jsonb,
    'tokens_schema_version', 1, 'created_by', 'user_ops_maker') $$;
GRANT EXECUTE ON FUNCTION t.theme_row(int) TO kalakar_campaign_app;
SET ROLE kalakar_campaign_app;
DO $$ BEGIN
  EXECUTE t.ins('theme', t.theme_row(1));
  UPDATE app.theme SET state = 'ready', readied_by = 'user_ops_checker', readied_at = clock_timestamp() WHERE theme_id = t.u(8001);
  EXECUTE t.ins('theme', t.theme_row(2));                                          -- stays draft
END $$;
RESET ROLE;
SELECT t.ok('T01', t.ins('theme', t.theme_row(3)));
SELECT t.no('T02', 'theme_ref_format', t.ins('theme', t.theme_row(3) || '{"theme_ref":"diwali"}'));
SELECT t.no('T03', 'theme_tokens_inert', t.ins('theme', t.theme_row(3) || '{"tokens":{"banner":{"html":"<script>alert(1)</script>"}}}'));
SELECT t.no('T04', 'theme_tokens_inert', t.ins('theme', t.theme_row(3) || '{"tokens":{"ground":{"image":"url(https://x.example/a.png)"}}}'));
SELECT t.no('T05', 'theme_tokens_inert', t.ins('theme', t.theme_row(3) || '{"tokens":{"motion":[true]}}'));
SELECT t.no('T06', 'theme_tokens_nonempty', t.ins('theme', t.theme_row(3) || '{"tokens":{}}'));
SELECT t.no('T07', 'theme_ready_names_approver', $$UPDATE app.theme SET state = 'ready' WHERE theme_id = '01900000-0000-7000-8000-000000001f42'$$);
SELECT t.no('T08', 'KLK.THEME_FROZEN', $$UPDATE app.theme SET tokens = '{"color":{"accent":"#000000"}}' WHERE theme_id = '01900000-0000-7000-8000-000000001f41'$$);
SELECT t.no('T09', 'KLK.THEME_TERMINAL', $$UPDATE app.theme SET state = 'draft' WHERE theme_id = '01900000-0000-7000-8000-000000001f41'$$);
SELECT t.no('T10', 'KLK.THEME_BORN_READY', t.ins('theme', t.theme_row(3) || jsonb_build_object('state','ready','readied_by','user_x','readied_at',clock_timestamp())));
SELECT t.no('T11', 'theme_draft_is_unapproved', $$UPDATE app.theme SET readied_by = 'user_ops_checker' WHERE theme_id = '01900000-0000-7000-8000-000000001f42'$$);
SELECT t.no('T12', 'theme_tokens_inert', t.ins('theme', t.theme_row(3) || '{"tokens":{"ground":{"filter":"expression(alert)"}}}'));

-- ---------------------------------------------------------------- H · theme schedules
CREATE FUNCTION t.sched_row(n int, theme int, starts interval, ends interval) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('theme_schedule_id', t.u(8100 + n), 'theme_id', t.u(8000 + theme),
    'theme_state', 'ready', 'surface', 'storefront', 'starts_at', clock_timestamp() + starts,
    'ends_at', clock_timestamp() + ends, 'scheduled_by', 'user_ops_maker') $$;
GRANT EXECUTE ON FUNCTION t.sched_row(int, int, interval, interval) TO kalakar_campaign_app;
SET ROLE kalakar_campaign_app;
DO $$ BEGIN
  EXECUTE t.ins('theme_schedule', t.sched_row(1, 1, interval '-1 minute', interval '5 days'));   -- due now
  EXECUTE t.ins('theme_schedule', t.sched_row(2, 1, interval '10 days', interval '15 days'));    -- future
END $$;
RESET ROLE;
SELECT t.ok('H01', t.ins('theme_schedule', t.sched_row(3, 1, interval '20 days', interval '25 days')));
SELECT t.no('H02', 'theme_schedule_theme_fk', t.ins('theme_schedule', t.sched_row(3, 2, interval '20 days', interval '25 days')));
SELECT t.no('H03', 'theme_schedule_theme_is_ready', t.ins('theme_schedule', t.sched_row(3, 2, interval '20 days', interval '25 days') || '{"theme_state":"draft"}'));
SELECT t.no('H04', 'theme_schedule_no_overlap_ex', t.ins('theme_schedule', t.sched_row(3, 1, interval '12 days', interval '13 days')));
SELECT t.ok('H05', t.ins('theme_schedule', t.sched_row(3, 1, interval '12 days', interval '13 days') || '{"surface":"corporate_portal"}'));
SELECT t.ok('H06', $$UPDATE app.theme_schedule SET state = 'cancelled', cancelled_by = 'user_ops', cancelled_at = clock_timestamp(), cancel_reason_code = 'SCHED.PULLED' WHERE theme_schedule_id = '01900000-0000-7000-8000-000000001fa6';$$
   || t.ins('theme_schedule', t.sched_row(3, 1, interval '12 days', interval '13 days')));
SELECT t.no('H07', 'theme_schedule_activator_is_system', $$UPDATE app.theme_schedule SET state = 'active', activated_by = 'user_ops_maker', activated_at = clock_timestamp() WHERE theme_schedule_id = '01900000-0000-7000-8000-000000001fa5'$$);
SELECT t.no('H08', 'KLK.SCHEDULE_NOT_DUE', $$UPDATE app.theme_schedule SET state = 'active', activated_by = 'system:campaign.theme_activator', activated_at = clock_timestamp() WHERE theme_schedule_id = '01900000-0000-7000-8000-000000001fa6'$$);
SELECT t.ok('H09', $$UPDATE app.theme_schedule SET state = 'active', activated_by = 'system:campaign.theme_activator', activated_at = clock_timestamp() WHERE theme_schedule_id = '01900000-0000-7000-8000-000000001fa5'$$);
SELECT t.no('H10', 'theme_schedule_cancel_says_why', $$UPDATE app.theme_schedule SET state = 'cancelled', cancelled_by = 'user_ops', cancelled_at = clock_timestamp() WHERE theme_schedule_id = '01900000-0000-7000-8000-000000001fa6'$$);
SELECT t.no('H11', 'KLK.SCHEDULE_IMMUTABLE', $$UPDATE app.theme_schedule SET ends_at = ends_at + interval '1 day' WHERE theme_schedule_id = '01900000-0000-7000-8000-000000001fa6'$$);
SELECT t.no('H12', 'KLK.SCHEDULE_IN_PAST', t.ins('theme_schedule', t.sched_row(3, 1, interval '-3 days', interval '-1 day')));
SELECT t.no('H13', 'KLK.THEME_SCHEDULE_TRANSITION', $$UPDATE app.theme_schedule SET state = 'active', activated_by = 'system:campaign.theme_activator', activated_at = clock_timestamp() WHERE theme_schedule_id = '01900000-0000-7000-8000-000000001fa5';
   UPDATE app.theme_schedule SET state = 'scheduled', activated_by = NULL, activated_at = NULL WHERE theme_schedule_id = '01900000-0000-7000-8000-000000001fa5'$$);
SELECT t.no('H14', 'theme_schedule_surface', t.ins('theme_schedule', t.sched_row(3, 1, interval '30 days', interval '31 days') || '{"surface":"email"}'));
SELECT t.no('H15', 'theme_schedule_window', t.ins('theme_schedule', t.sched_row(3, 1, interval '31 days', interval '30 days')));
SELECT t.no('H16', 'theme_schedule_reason_format', $$UPDATE app.theme_schedule SET state = 'cancelled', cancelled_by = 'user_ops', cancelled_at = clock_timestamp(), cancel_reason_code = 'pulled' WHERE theme_schedule_id = '01900000-0000-7000-8000-000000001fa6'$$);
SELECT t.no('H17', 'theme_schedule_activated_in_window', $$ALTER TABLE app.theme_schedule DISABLE TRIGGER theme_schedule_guard;
   UPDATE app.theme_schedule SET state = 'active', activated_by = 'system:campaign.theme_activator', activated_at = clock_timestamp() WHERE theme_schedule_id = '01900000-0000-7000-8000-000000001fa6'$$, 'postgres');
SELECT t.no('H18', 'theme_schedule_active_was_activated', $$UPDATE app.theme_schedule SET state = 'active' WHERE theme_schedule_id = '01900000-0000-7000-8000-000000001fa5'$$);

-- ---------------------------------------------------------------- N · banners
CREATE FUNCTION t.banner_row(n int, starts interval, ends interval) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('banner_id', t.u(8200 + n), 'slot', 'home_hero', 'locale', 'en',
    'headline', 'Made in Chamba, signed by its maker', 'link_kind', 'collection',
    'link_target_id', t.u(601), 'starts_at', clock_timestamp() + starts,
    'ends_at', clock_timestamp() + ends, 'created_by', 'user_ops_maker') $$;
GRANT EXECUTE ON FUNCTION t.banner_row(int, interval, interval) TO kalakar_campaign_app;
SET ROLE kalakar_campaign_app;
DO $$ BEGIN
  EXECUTE t.ins('banner', t.banner_row(1, interval '1 day', interval '5 days'));
  UPDATE app.banner SET state = 'scheduled', scheduled_by = 'user_ops_publisher', scheduled_at = clock_timestamp() WHERE banner_id = t.u(8201);
  EXECUTE t.ins('banner', t.banner_row(2, interval '2 days', interval '3 days'));  -- overlapping draft
END $$;
RESET ROLE;
SELECT t.ok('N01', t.ins('banner', t.banner_row(3, interval '1 day', interval '2 days')));
SELECT t.no('N02', 'banner_slot_format', t.ins('banner', t.banner_row(3, interval '1 day', interval '2 days') || '{"slot":"Home Hero"}'));
SELECT t.no('N03', 'banner_locale_format', t.ins('banner', t.banner_row(3, interval '1 day', interval '2 days') || '{"locale":"english"}'));
SELECT t.no('N04', 'banner_headline_present', t.ins('banner', t.banner_row(3, interval '1 day', interval '2 days') || '{"headline":"  "}'));
SELECT t.no('N05', 'banner_link_kind', t.ins('banner', t.banner_row(3, interval '1 day', interval '2 days') || '{"link_kind":"url"}'));
SELECT t.no('N06', 'banner_no_overlap_ex', $$UPDATE app.banner SET state = 'scheduled', scheduled_by = 'user_ops_publisher', scheduled_at = clock_timestamp() WHERE banner_id = '01900000-0000-7000-8000-00000000200a'$$);
SELECT t.ok('N07', $$UPDATE app.banner SET locale = 'hi-IN' WHERE banner_id = '01900000-0000-7000-8000-00000000200a';
   UPDATE app.banner SET state = 'scheduled', scheduled_by = 'user_ops_publisher', scheduled_at = clock_timestamp() WHERE banner_id = '01900000-0000-7000-8000-00000000200a'$$);
SELECT t.no('N08', 'KLK.SCHEDULE_IMMUTABLE', $$UPDATE app.banner SET headline = 'Sale!' WHERE banner_id = '01900000-0000-7000-8000-000000002009'$$);
SELECT t.no('N09', 'banner_scheduled_names_publisher', $$UPDATE app.banner SET state = 'scheduled' WHERE banner_id = '01900000-0000-7000-8000-00000000200a'$$);
SELECT t.no('N10', 'KLK.BANNER_TERMINAL', $$UPDATE app.banner SET state = 'cancelled', cancelled_by = 'user_ops', cancelled_at = clock_timestamp(), cancel_reason_code = 'SCHED.PULLED' WHERE banner_id = '01900000-0000-7000-8000-000000002009';
   UPDATE app.banner SET state = 'scheduled', cancelled_by = NULL, cancelled_at = NULL, cancel_reason_code = NULL WHERE banner_id = '01900000-0000-7000-8000-000000002009'$$);
SELECT t.no('N11', 'banner_reason_format', $$UPDATE app.banner SET state = 'cancelled', cancelled_by = 'user_ops', cancelled_at = clock_timestamp(), cancel_reason_code = 'oops' WHERE banner_id = '01900000-0000-7000-8000-000000002009'$$);
SELECT t.no('N12', 'banner_body_present', t.ins('banner', t.banner_row(3, interval '1 day', interval '2 days') || '{"body":""}'));

-- ---------------------------------------------------------------- Q · collection featuring
CREATE FUNCTION t.feat_row(n int, coll int, pos int) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('collection_feature_id', t.u(8300 + n), 'collection_id', t.u(600 + coll),
    'slot', 'home_collections', 'position', pos, 'starts_at', clock_timestamp() + interval '1 day',
    'ends_at', clock_timestamp() + interval '8 days', 'scheduled_by', 'user_ops_maker') $$;
GRANT EXECUTE ON FUNCTION t.feat_row(int, int, int) TO kalakar_campaign_app;
SET ROLE kalakar_campaign_app;
DO $$ BEGIN EXECUTE t.ins('collection_feature', t.feat_row(1, 1, 1)); END $$;
RESET ROLE;
SELECT t.ok('Q01', t.ins('collection_feature', t.feat_row(2, 2, 2)));
SELECT t.no('Q02', 'collection_feature_position_positive', t.ins('collection_feature', t.feat_row(2, 2, 0)));
SELECT t.no('Q03', 'collection_feature_position_ex', t.ins('collection_feature', t.feat_row(2, 2, 1)));
SELECT t.no('Q04', 'collection_feature_once_ex', t.ins('collection_feature', t.feat_row(2, 1, 2)));
SELECT t.ok('Q05', $$UPDATE app.collection_feature SET state = 'cancelled', cancelled_by = 'user_ops', cancelled_at = clock_timestamp(), cancel_reason_code = 'SCHED.REPLACED' WHERE position = 1;$$
   || t.ins('collection_feature', t.feat_row(2, 2, 1)));
SELECT t.no('Q06', 'KLK.SCHEDULE_IMMUTABLE', $$UPDATE app.collection_feature SET position = 3$$);
SELECT t.no('Q07', 'KLK.SCHEDULE_BORN', t.ins('collection_feature', t.feat_row(2, 2, 2) || '{"state":"cancelled"}'));

-- ---------------------------------------------------------------- E · outbox
CREATE FUNCTION t.out_row(ev text, agg text, id text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('event_id', t.ev(900), 'aggregate_type', agg, 'aggregate_id', id,
    'event_type', ev, 'topic', 'kalakar.demand.campaign.v1', 'envelope', '{}'::jsonb) $$;
GRANT EXECUTE ON FUNCTION t.out_row(text, text, text) TO kalakar_campaign_app;
SELECT t.ok('E01', t.ins('outbox', t.out_row('CouponPublished', 'coupon', t.ref('coupon', 1))));
SELECT t.ok('E02', t.ins('outbox', t.out_row('ThemeActivated', 'theme', t.ref('theme', 1))));
SELECT t.no('E03', 'outbox_campaign_topic', t.ins('outbox', t.out_row('CouponPublished', 'coupon', t.ref('coupon', 1)) || '{"topic":"kalakar.demand.order.v1"}'));
SELECT t.no('E04', 'outbox_event_vocabulary', t.ins('outbox', t.out_row('CouponCreated', 'coupon', t.ref('coupon', 1))));
SELECT t.no('E05', 'outbox_coupon_events_keyed_by_coupon', t.ins('outbox', t.out_row('RedemptionReserved', 'cart', t.ref('resv', 1))));
SELECT t.no('E06', 'outbox_theme_events_keyed_by_theme', t.ins('outbox', t.out_row('ThemeActivated', 'coupon', t.ref('coupon', 1))));

-- ---------------------------------------------------------------- Z · derived values agree
SELECT t.check('Z01', $$NOT EXISTS (SELECT 1 FROM app.coupon_counter k WHERE k.active_count <>
   (SELECT count(*) FROM app.coupon_redemption r WHERE r.coupon_id = k.coupon_id AND r.state <> 'released'))$$);
SELECT t.check('Z02', $$NOT EXISTS (SELECT 1 FROM app.coupon_customer_counter k WHERE k.active_count <>
   (SELECT count(*) FROM app.coupon_redemption r WHERE r.coupon_id = k.coupon_id
     AND r.buyer_principal_id = k.buyer_principal_id AND r.state <> 'released'))$$);
SELECT t.check('Z03', $$(SELECT count(*) FROM app.coupon) = (SELECT count(*) FROM app.coupon_counter)$$);
SELECT t.check('Z04', $$NOT EXISTS (SELECT 1 FROM app.coupon c WHERE c.scope_count <>
   (SELECT count(*) FROM app.coupon_scope s WHERE s.coupon_id = c.coupon_id))$$);


-- =====================================================================
-- Revision 1.1 · harness additions, the R-series (one or more assertions
-- per erratum), and the coverage series (C). Every helper is plpgsql or
-- reads only the catalogue, and every setup block tolerates a missing
-- table, so these blocks also load against revision 1.0's schema, where
-- each R assertion that tests a change fails.
-- t.sole runs the refusal through t.no, then drops the constraint or unique
-- index it names and runs the same statement again: it must now be
-- accepted, deferred checks included, or the assertion fails.
-- =====================================================================
RESET ROLE;
CREATE FUNCTION t.sole(tid text, expect text, q text,
                       as_role text DEFAULT 'kalakar_campaign_app') RETURNS void
LANGUAGE plpgsql AS $$
DECLARE msg text; con text; rel regclass;
BEGIN
  PERFORM t.no(tid, expect, q, coalesce(as_role, 'postgres'));
  IF NOT (SELECT pass FROM t.result WHERE id = tid) THEN RETURN; END IF;
  SELECT c.conrelid::regclass INTO rel FROM pg_constraint c
   WHERE c.conname = expect AND c.connamespace = 'app'::regnamespace
   ORDER BY c.coninhcount, c.conrelid LIMIT 1;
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
    UPDATE t.result SET pass = false,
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
-- A row CHECK that a guard answers first is asked with the table's user
-- triggers off, as the owner, inside the statement, so the sole-cause rerun
-- turns them off again (DM-12 and DM-13 v1.1's precedent).
CREATE FUNCTION t.offs(VARIADIC tbls text[]) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(format('ALTER TABLE app.%I DISABLE TRIGGER USER; ', x), '')
    FROM unnest(tbls) x $$;
-- A copy of an existing row with some fields changed, as one INSERT.
CREATE FUNCTION t.copy(tbl text, idcol text, id uuid, over jsonb) RETURNS text
LANGUAGE sql AS $$
  SELECT format('INSERT INTO app.%I SELECT (jsonb_populate_record(NULL::app.%I, '
                'to_jsonb(x) || %L::jsonb)).* FROM app.%I x WHERE %I = %L',
                tbl, tbl, over::text, tbl, idcol, id) $$;
-- DM-00 2.3's Gate 4: a generated name may carry PostgreSQL's numbering.
CREATE FUNCTION t.gate4w() RETURNS text[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(x ORDER BY x), '{}') FROM (
    SELECT c.conname x FROM pg_constraint c JOIN pg_class tb ON tb.oid = c.conrelid
     WHERE tb.relnamespace = 'app'::regnamespace AND c.contype IN ('c','u','p','f','x')
       AND c.conname ~ '(_check|_key|_pkey|_fkey)[0-9]*$'
    UNION ALL
    SELECT i.relname FROM pg_class i WHERE i.relnamespace = 'app'::regnamespace
       AND i.relkind IN ('i','I') AND i.relname ~ '(_idx|_pkey|_key)[0-9]*$') q $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO kalakar_campaign_app;

-- A01–A04 · processed_event to December 2027, naming the topics it consumes
SELECT t.ok('A01', $q$INSERT INTO app.processed_event (consumer_group, event_id,
  topic) VALUES
  ('campaign.payment', t.evat('2027-07-01 00:00+05:30', 1), 'kalakar.money.payment.v1'),
  ('campaign.order', t.evat('2027-12-31 23:59+05:30', 2), 'kalakar.demand.order.v1')
  $q$);
SELECT t.check('A02', $q$(SELECT count(*) FROM pg_inherits i
   JOIN pg_class c ON c.oid = i.inhrelid
  WHERE i.inhparent = 'app.processed_event'::regclass
    AND c.relname ~ '^processed_event_20(26_(0[7-9]|1[0-2])|27_(0[1-9]|1[0-2]))$') = 18$q$);
SELECT t.sole('A03', 'processed_event_topic_consumed', $q$INSERT INTO
  app.processed_event (consumer_group, event_id, topic) VALUES
  ('campaign.media', t.ev(1301), 'kalakar.supply.hub.v1')$q$);
SELECT t.ok('A04', $q$INSERT INTO app.processed_event (consumer_group, event_id,
  topic) VALUES ('campaign.media', t.ev(1302), 'kalakar.platform.media.v1')$q$);

-- A05–A10 · the outbox carries AuditRecorded on the audit topic, and only it;
-- every key it checks decodes to a UUID
SELECT t.ok('A05', $q$INSERT INTO app.outbox (event_id, aggregate_type,
  aggregate_id, event_type, topic, envelope) VALUES (t.ev(1311), 'audit_record',
  t.ref('audit', 1311), 'AuditRecorded', 'kalakar.platform.audit.v1', '{}')$q$);
SELECT t.sole('A06', 'outbox_campaign_topic', $q$INSERT INTO app.outbox (event_id,
  aggregate_type, aggregate_id, event_type, topic, envelope) VALUES (t.ev(1312),
  'coupon', t.ref('coupon', 1), 'CouponPublished', 'kalakar.platform.audit.v1',
  '{}')$q$);
SELECT t.sole('A07', 'outbox_campaign_topic', $q$INSERT INTO app.outbox (event_id,
  aggregate_type, aggregate_id, event_type, topic, envelope) VALUES (t.ev(1313),
  'audit_record', 'audit_8' || repeat('0', 25), 'AuditRecorded',
  'kalakar.platform.audit.v1', '{}')$q$);
SELECT t.sole('A08', 'outbox_event_vocabulary', $q$INSERT INTO app.outbox (event_id,
  aggregate_type, aggregate_id, event_type, topic, envelope) VALUES (t.ev(1314),
  'coupon', t.ref('coupon', 1), 'AuditRecorded', 'kalakar.demand.campaign.v1',
  '{}')$q$);
SELECT t.sole('A09', 'outbox_coupon_events_keyed_by_coupon', $q$INSERT INTO
  app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic, envelope)
  VALUES (t.ev(1315), 'coupon', 'coupon_8' || repeat('0', 25), 'CouponPublished',
  'kalakar.demand.campaign.v1', '{}')$q$);
SELECT t.sole('A10', 'outbox_theme_events_keyed_by_theme', $q$INSERT INTO
  app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic, envelope)
  VALUES (t.ev(1316), 'theme', 'theme_9' || repeat('0', 25), 'ThemeActivated',
  'kalakar.demand.campaign.v1', '{}')$q$);

-- A11–A13 · the three display IDs this service checks decode to a UUID
SELECT t.sole('A11', 'coupon_ref_format', t.ins('coupon', t.coupon_row(91)
  || jsonb_build_object('coupon_ref', 'coupon_8' || repeat('0', 25))));
SELECT t.sole('A12', 'theme_ref_format', t.ins('theme', t.theme_row(91)
  || jsonb_build_object('theme_ref', 'theme_8' || repeat('0', 25))));
SELECT t.sole('A13', 'margin_simulation_worst_item_format',
  t.ins('margin_simulation', t.sim_row(91, 12, 2)
  || jsonb_build_object('worst_item_ref', 'listing_8' || repeat('0', 25))));

-- A14–A15 · Gate 4 with DM-00 2.3's pattern
SELECT t.check('A14', $$t.gate4w() = '{}'$$);
SELECT t.check('A15', $q$(SELECT bool_or(x ~ '_fkey1$') FROM unnest(t.planted(
   'CREATE TABLE app.pp (a int PRIMARY KEY) PARTITION BY RANGE (a);
    CREATE TABLE app.pp_lo PARTITION OF app.pp FOR VALUES FROM (0) TO (10);
    CREATE TABLE app.pp_hi PARTITION OF app.pp FOR VALUES FROM (10) TO (20);
    CREATE TABLE app.pc (a int REFERENCES app.pp)', 't.gate4w()')) x)
  AND NOT (SELECT coalesce(bool_or(x ~ '_fkey1$'), false) FROM unnest(t.planted(
   'CREATE TABLE app.pp (a int PRIMARY KEY) PARTITION BY RANGE (a);
    CREATE TABLE app.pp_lo PARTITION OF app.pp FOR VALUES FROM (0) TO (10);
    CREATE TABLE app.pp_hi PARTITION OF app.pp FOR VALUES FROM (10) TO (20);
    CREATE TABLE app.pc (a int REFERENCES app.pp)', 't.gate4()')) x)$q$);

-- A16–A40 · a banner's image is Media's approved asset (DM-15 §11, DM-18 §13)
SET ROLE kalakar_campaign_app;
DO $$ BEGIN
  EXECUTE t.ins('banner', t.banner_row(20, interval '1 day', interval '2 days')
    || '{"slot": "promo_a"}');
  EXECUTE t.ins('banner', t.banner_row(21, interval '1 day', interval '2 days')
    || '{"slot": "promo_b"}');
  EXECUTE t.ins('banner', t.banner_row(22, interval '1 day', interval '2 days')
    || '{"slot": "promo_c"}');
  INSERT INTO app.banner_asset (asset_id, banner_id, approved_event_id, approved_at)
  VALUES (t.u(9104), t.u(8222), t.ev(1404), clock_timestamp()),
         (t.u(9105), t.u(8221), t.ev(1405), clock_timestamp());
EXCEPTION WHEN undefined_table THEN NULL; END $$;
RESET ROLE;
SELECT t.check('A16', $q$EXISTS (SELECT 1 FROM pg_trigger
   WHERE tgname = 'banner_asset_guard' AND tgenabled = 'A')$q$);
SELECT t.ok('A17', $q$INSERT INTO app.banner_asset (asset_id, banner_id,
  approved_event_id, approved_at) VALUES (t.u(9101), t.u(8220), t.ev(1401),
  clock_timestamp())$q$);
SET ROLE kalakar_campaign_app;
DO $$ BEGIN
  INSERT INTO app.banner_asset (asset_id, banner_id, approved_event_id, approved_at)
  VALUES (t.u(9101), t.u(8220), t.ev(1401), clock_timestamp());
EXCEPTION WHEN undefined_table THEN NULL; END $$;
RESET ROLE;
SELECT t.no('A18', 'KLK.BANNER_ASSET_BORN', $q$INSERT INTO app.banner_asset
  (asset_id, banner_id, state, approved_event_id, approved_at, withdrawn_event_id,
  withdrawn_at) VALUES (t.u(9109), t.u(8220), 'withdrawn', t.ev(1409),
  clock_timestamp(), t.ev(1419), clock_timestamp())$q$);
SELECT t.sole('A19', 'banner_asset_banner_fk', $q$INSERT INTO app.banner_asset
  (asset_id, banner_id, approved_event_id, approved_at) VALUES (t.u(9102),
  t.u(9999), t.ev(1402), clock_timestamp())$q$);
SELECT t.sole('A20', 'banner_asset_events_are_v7', $q$INSERT INTO app.banner_asset
  (asset_id, banner_id, approved_event_id, approved_at) VALUES (t.u(9103),
  t.u(8220), t.u4(1403), clock_timestamp())$q$);
SELECT t.no('A21', 'KLK.BANNER_IMAGE_NOT_APPROVED', $q$UPDATE app.banner
  SET image_asset_id = t.u(9101), state = 'scheduled', scheduled_by =
  'user_ops_publisher', scheduled_at = clock_timestamp()
  WHERE banner_id = t.u(8221)$q$);
SELECT t.no('A22', 'KLK.BANNER_IMAGE_NOT_APPROVED', $q$UPDATE app.banner
  SET image_asset_id = t.u(9199), state = 'scheduled', scheduled_by =
  'user_ops_publisher', scheduled_at = clock_timestamp()
  WHERE banner_id = t.u(8221)$q$);
SELECT t.ok('A23', $q$UPDATE app.banner SET image_asset_id = t.u(9101),
  state = 'scheduled', scheduled_by = 'user_ops_publisher',
  scheduled_at = clock_timestamp() WHERE banner_id = t.u(8220)$q$);
SELECT t.ok('A24', $q$UPDATE app.banner_asset SET state = 'withdrawn',
  withdrawn_event_id = t.ev(1411), withdrawn_at = clock_timestamp()
  WHERE asset_id = t.u(9101)$q$);
SET ROLE kalakar_campaign_app;
DO $$ BEGIN
  UPDATE app.banner SET image_asset_id = t.u(9101), state = 'scheduled',
    scheduled_by = 'user_ops_publisher', scheduled_at = clock_timestamp()
   WHERE banner_id = t.u(8220);
  UPDATE app.banner_asset SET state = 'withdrawn', withdrawn_event_id = t.ev(1411),
    withdrawn_at = clock_timestamp() WHERE asset_id = t.u(9101);
  UPDATE app.banner_asset SET state = 'withdrawn', withdrawn_event_id = t.ev(1414),
    withdrawn_at = clock_timestamp() WHERE asset_id = t.u(9104);
EXCEPTION WHEN undefined_table THEN NULL; END $$;
RESET ROLE;
SELECT t.no('A25', 'KLK.BANNER_IMAGE_NOT_APPROVED', $q$UPDATE app.banner
  SET image_asset_id = t.u(9104), state = 'scheduled', scheduled_by =
  'user_ops_publisher', scheduled_at = clock_timestamp()
  WHERE banner_id = t.u(8222)$q$);
SELECT t.no('A26', 'KLK.BANNER_ASSET_TRANSITION', $q$UPDATE app.banner_asset
  SET state = 'approved' WHERE asset_id = t.u(9104)$q$);
SELECT t.ok('A27', $q$UPDATE app.banner_asset SET state = 'erased',
  erased_event_id = t.ev(1424), erased_at = clock_timestamp()
  WHERE asset_id = t.u(9104)$q$);
SET ROLE kalakar_campaign_app;
DO $$ BEGIN
  UPDATE app.banner_asset SET state = 'erased', erased_event_id = t.ev(1424),
    erased_at = clock_timestamp() WHERE asset_id = t.u(9104);
EXCEPTION WHEN undefined_table THEN NULL; END $$;
RESET ROLE;
SELECT t.no('A28', 'KLK.BANNER_ASSET_TERMINAL', $q$UPDATE app.banner_asset
  SET state = 'withdrawn' WHERE asset_id = t.u(9104)$q$);
SELECT t.no('A29', 'KLK.BANNER_ASSET_IMMUTABLE', $q$UPDATE app.banner_asset
  SET banner_id = t.u(8221) WHERE asset_id = t.u(9101)$q$);
SELECT t.check('A30', $q$(SELECT b.state = 'scheduled' AND a.state = 'withdrawn'
   FROM app.banner b JOIN app.banner_asset a ON a.asset_id = b.image_asset_id
  WHERE b.banner_id = t.u(8220))$q$);
SELECT t.no('A31', '42501', $q$DELETE FROM app.banner_asset$q$);
SELECT t.sole('A32', 'banner_asset_withdrawn_cites_event', $q$UPDATE
  app.banner_asset SET state = 'withdrawn' WHERE asset_id = t.u(9105)$q$);
SELECT t.sole('A33', 'banner_asset_erased_cites_event', $q$UPDATE
  app.banner_asset SET state = 'erased' WHERE asset_id = t.u(9105)$q$);
SELECT t.sole('A34', 'banner_asset_erasure_only_when_erased', $q$UPDATE
  app.banner_asset SET state = 'withdrawn', withdrawn_event_id = t.ev(1431),
  withdrawn_at = clock_timestamp(), erased_event_id = t.ev(1432),
  erased_at = clock_timestamp() WHERE asset_id = t.u(9105)$q$);
SELECT t.sole('A35', 'banner_asset_withdrawal_has_time', $q$UPDATE
  app.banner_asset SET state = 'withdrawn', withdrawn_event_id = t.ev(1433)
  WHERE asset_id = t.u(9105)$q$);
SELECT t.sole('A36', 'banner_asset_erasure_has_time', $q$UPDATE
  app.banner_asset SET state = 'erased', erased_event_id = t.ev(1434)
  WHERE asset_id = t.u(9105)$q$);
SELECT t.sole('A37', 'banner_asset_approved_is_bare', $q$INSERT INTO
  app.banner_asset (asset_id, banner_id, approved_event_id, approved_at,
  withdrawn_event_id, withdrawn_at) VALUES (t.u(9106), t.u(8221), t.ev(1406),
  clock_timestamp(), t.ev(1416), clock_timestamp())$q$);
SELECT t.sole('A38', 'banner_asset_state', t.offs('banner_asset')
  || $q$UPDATE app.banner_asset SET state = 'gone' WHERE asset_id = t.u(9105)$q$,
  NULL);
SELECT t.sole('A39', 'banner_asset_pk', $q$INSERT INTO app.banner_asset
  (asset_id, banner_id, approved_event_id, approved_at) VALUES (t.u(9105),
  t.u(8221), t.ev(1407), clock_timestamp())$q$);
SELECT t.ok('A40', $q$UPDATE app.banner SET image_asset_id = t.u(9105),
  state = 'scheduled', scheduled_by = 'user_ops_publisher',
  scheduled_at = clock_timestamp() WHERE banner_id = t.u(8221)$q$);
-- U01–U32 · the coverage check (every constraint, unique index and KLK.
-- code against this file) named these rules in no v1.0 assertion. Each is a
-- sole cause: t.sole drops it and the statement is then accepted. Rules a
-- guard answers first are asked as the owner with the table's triggers off.
SET ROLE kalakar_campaign_app;
DO $$ BEGIN
  INSERT INTO app.outbox (event_id, aggregate_type, aggregate_id, event_type, topic,
    envelope) VALUES (t.ev(1510), 'coupon', t.ref('coupon', 1), 'CouponPublished',
    'kalakar.demand.campaign.v1', '{}');
END $$;
RESET ROLE;
-- Banners
SELECT t.sole('U01', 'banner_cancel_says_why', t.offs('banner') || $q$UPDATE app.banner
  SET state = 'cancelled' WHERE banner_id = t.u(8201)$q$, NULL);
SELECT t.sole('U02', 'banner_draft_is_unscheduled', t.offs('banner') || $q$UPDATE
  app.banner SET state = 'draft' WHERE banner_id = t.u(8201)$q$, NULL);
SELECT t.sole('U03', 'banner_live_is_uncancelled', t.offs('banner') || $q$UPDATE
  app.banner SET cancelled_by = 'user_ops' WHERE banner_id = t.u(8202)$q$, NULL);
SELECT t.sole('U04', 'banner_state', t.offs('banner') || $q$UPDATE app.banner
  SET state = 'live' WHERE banner_id = t.u(8202)$q$, NULL);
SELECT t.sole('U05', 'banner_window', t.offs('banner') || $q$UPDATE app.banner
  SET ends_at = starts_at WHERE banner_id = t.u(8202)$q$, NULL);
-- Machines as data
SELECT t.sole('U06', 'campaign_transition_machine', t.offs('campaign_transition')
  || $q$INSERT INTO app.campaign_transition VALUES ('shipment', 'a', 'b')$q$, NULL);
SELECT t.sole('U07', 'campaign_transition_not_a_loop', t.offs('campaign_transition')
  || $q$INSERT INTO app.campaign_transition VALUES ('coupon', 'draft', 'draft')$q$,
  NULL);
-- Collection featuring
SELECT t.sole('U08', 'collection_feature_cancel_says_why', t.offs('collection_feature')
  || $q$UPDATE app.collection_feature SET state = 'cancelled'
  WHERE collection_feature_id = t.u(8301)$q$, NULL);
SELECT t.sole('U09', 'collection_feature_live_is_uncancelled',
  t.offs('collection_feature') || $q$UPDATE app.collection_feature
  SET cancelled_by = 'user_ops' WHERE collection_feature_id = t.u(8301)$q$, NULL);
SELECT t.sole('U10', 'collection_feature_reason_format', t.offs('collection_feature')
  || $q$UPDATE app.collection_feature SET state = 'cancelled', cancelled_by =
  'user_ops', cancelled_at = clock_timestamp(), cancel_reason_code = 'pulled'
  WHERE collection_feature_id = t.u(8301)$q$, NULL);
SELECT t.sole('U11', 'collection_feature_slot_format', t.ins('collection_feature',
  t.feat_row(9, 9, 9) || '{"slot": "Bad Slot"}'));
SELECT t.sole('U12', 'collection_feature_state', t.offs('collection_feature')
  || $q$UPDATE app.collection_feature SET state = 'paused'
  WHERE collection_feature_id = t.u(8301)$q$, NULL);
SELECT t.sole('U13', 'collection_feature_window', t.offs('collection_feature')
  || $q$UPDATE app.collection_feature SET ends_at = starts_at
  WHERE collection_feature_id = t.u(8301)$q$, NULL);
-- Coupons
SELECT t.sole('U14', 'coupon_counts_nonnegative', t.offs('coupon') || $q$UPDATE
  app.coupon SET scope_count = -1 WHERE coupon_id = t.u(1005)$q$, NULL);
SELECT t.sole('U15', 'coupon_open_is_not_closed', t.offs('coupon') || $q$UPDATE
  app.coupon SET closed_at = clock_timestamp() WHERE coupon_id = t.u(1005)$q$, NULL);
SELECT t.sole('U16', 'coupon_state', t.offs('coupon') || $q$UPDATE app.coupon
  SET state = 'archived' WHERE coupon_id = t.u(1005)$q$, NULL);
SELECT t.sole('U17', 'coupon_ref_uq', t.ins('coupon', t.coupon_row(94)
  || jsonb_build_object('coupon_ref', t.ref('coupon', 1))));
-- The outbox
SELECT t.sole('U18', 'outbox_sent_at', $q$INSERT INTO app.outbox (event_id,
  aggregate_type, aggregate_id, event_type, topic, envelope, status) VALUES
  (t.ev(1511), 'coupon', t.ref('coupon', 1), 'CouponPublished',
  'kalakar.demand.campaign.v1', '{}', 'sent')$q$);
SELECT t.sole('U19', 'outbox_status', $q$INSERT INTO app.outbox (event_id,
  aggregate_type, aggregate_id, event_type, topic, envelope, status) VALUES
  (t.ev(1512), 'coupon', t.ref('coupon', 1), 'CouponPublished',
  'kalakar.demand.campaign.v1', '{}', 'lost')$q$);
SELECT t.sole('U20', 'outbox_event_uq', $q$INSERT INTO app.outbox (event_id,
  aggregate_type, aggregate_id, event_type, topic, envelope) VALUES
  (t.ev(1510), 'coupon', t.ref('coupon', 2), 'CouponPublished',
  'kalakar.demand.campaign.v1', '{}')$q$);
-- Volume tiers
SELECT t.sole('U21', 'rule_version_status', t.offs('rule_version') || $q$UPDATE
  app.rule_version SET status = 'retired' WHERE rule_version_id = t.u(7001)$q$, NULL);
SELECT t.sole('U22', 'rule_version_window', t.offs('rule_version') || $q$UPDATE
  app.rule_version SET effective_to = effective_from
  WHERE rule_version_id = t.u(7001)$q$, NULL);
SELECT t.sole('U23', 'rule_version_no_uq', t.offs('rule_version')
  || t.copy('rule_version', 'rule_version_id', t.u(7001), jsonb_build_object(
  'rule_version_id', t.u(7099), 'status', 'draft')), NULL);
-- Themes and schedules
SELECT t.sole('U24', 'theme_name_present', t.ins('theme', t.theme_row(92)
  || '{"name": "  "}'));
SELECT t.sole('U25', 'theme_tokens_schema_positive', t.ins('theme', t.theme_row(93)
  || '{"tokens_schema_version": 0}'));
SELECT t.sole('U26', 'theme_ref_uq', t.ins('theme', t.theme_row(94)
  || jsonb_build_object('theme_ref', t.ref('theme', 1))));
SELECT t.sole('U27', 'theme_schedule_live_is_uncancelled', t.offs('theme_schedule')
  || $q$UPDATE app.theme_schedule SET cancelled_by = 'user_ops'
  WHERE theme_schedule_id = t.u(8101)$q$, NULL);
SELECT t.sole('U28', 'theme_schedule_scheduled_is_unactivated',
  t.offs('theme_schedule') || $q$UPDATE app.theme_schedule
  SET activated_by = 'system:campaign.theme_activator'
  WHERE theme_schedule_id = t.u(8101)$q$, NULL);
SELECT t.sole('U29', 'theme_schedule_state', t.offs('theme_schedule')
  || $q$UPDATE app.theme_schedule SET state = 'paused'
  WHERE theme_schedule_id = t.u(8101)$q$, NULL);
-- Counters and redemptions
SELECT t.sole('U30', 'coupon_customer_counter_coupon_fk', $q$INSERT INTO
  app.coupon_customer_counter (coupon_id, buyer_principal_id, per_customer_limit,
  active_count) VALUES (t.u(9998), t.u(9999), 1, 0)$q$, NULL);
SELECT t.sole('U31', 'coupon_redemption_rebinds_fk', t.offs('coupon_redemption')
  || t.copy('coupon_redemption', 'coupon_redemption_id', t.u(3), jsonb_build_object(
  'coupon_redemption_id', t.u(9601), 'cart_id', t.u(9602), 'order_id', t.u(9603),
  'payment_intent_id', t.u(9604), 'origin', 'late_capture_rebind',
  'rebinds_redemption_id', t.u(9997))), NULL);
SELECT t.sole('U32', 'coupon_redemption_one_live_per_order', t.offs('coupon_redemption')
  || t.copy('coupon_redemption', 'coupon_redemption_id', t.u(2), jsonb_build_object(
  'coupon_redemption_id', t.u(9611), 'cart_id', t.u(9612))), NULL);

-- ---------------------------------------------------------------- W · the switch, DM-00 2.5 §19
-- Revision 1.2: the primitive's rules, each refusal by name. A change is a
-- person's (user_ display ID) and moves the clock; a seed never undoes a person.
SELECT t.check('W01', $$NOT app.coupons_suspended() AND (SELECT changed_by FROM app.kill_switch
   WHERE switch_key = 'consumer_coupons') = 'seed:DM-14'$$);
SELECT t.ok('W02', $$UPDATE app.kill_switch SET is_engaged = true,
   engaged_reason = 'referral abuse spike', changed_by = 'user_01JQ00000000000000000000W2',
   changed_at = clock_timestamp()$$);
SELECT t.no('W03', 'kill_switch_engaged_reason_present', $$UPDATE app.kill_switch
   SET is_engaged = true, changed_by = 'user_01JQ00000000000000000000W3',
   changed_at = clock_timestamp()$$);
SELECT t.no('W04', 'kill_switch_engaged_says_why', $$UPDATE app.kill_switch
   SET is_engaged = true, engaged_reason = ' ', changed_by = 'user_01JQ00000000000000000000W4',
   changed_at = clock_timestamp()$$);
SELECT t.no('W05', 'kill_switch_disengaged_is_silent', $$UPDATE app.kill_switch
   SET engaged_reason = 'abuse', changed_by = 'user_01JQ00000000000000000000W5',
   changed_at = clock_timestamp()$$);
SELECT t.no('W06', 'KLK.SWITCH_CHANGE_UNATTRIBUTED', $$UPDATE app.kill_switch
   SET is_engaged = true, engaged_reason = 'abuse', changed_by = 'seed:DM-14',
   changed_at = clock_timestamp()$$);
SELECT t.no('W07', 'KLK.SWITCH_CHANGE_UNATTRIBUTED', $$UPDATE app.kill_switch
   SET is_engaged = true, engaged_reason = 'abuse', changed_by = 'user_01JQ00000000000000000000W7'$$);
SELECT t.no('W08', 'kill_switch_changer_format', $$UPDATE app.kill_switch
   SET is_engaged = true, engaged_reason = 'abuse', changed_by = 'user_ops',
   changed_at = clock_timestamp()$$);
SELECT t.no('W09', 'kill_switch_changer_format', $$DELETE FROM app.kill_switch;
   INSERT INTO app.kill_switch (switch_key, is_engaged, changed_by)
   VALUES ('consumer_coupons', false, 'system:migration')$$, 'kalakar_campaign_owner');
SELECT t.no('W10', 'kill_switch_known', $$INSERT INTO app.kill_switch (switch_key, is_engaged,
   changed_by) VALUES ('support_assistant', false, 'seed:DM-14')$$, 'kalakar_campaign_owner');
SELECT t.no('W11', 'KLK.SWITCH_RENAMED', $$UPDATE app.kill_switch SET switch_key = 'coupons',
   changed_by = 'user_01JQ00000000000000000000WB', changed_at = clock_timestamp()$$,
   'kalakar_campaign_owner');
SELECT t.ok('W12', $q$UPDATE app.kill_switch SET is_engaged = true,
   engaged_reason = 'referral abuse spike', changed_by = 'user_01JQ00000000000000000000WC',
   changed_at = clock_timestamp();
   INSERT INTO app.kill_switch (switch_key, is_engaged, engaged_reason, changed_by)
   VALUES ('consumer_coupons', false, NULL, 'seed:DM-14') ON CONFLICT (switch_key) DO NOTHING;
   DO $d$ BEGIN IF NOT app.coupons_suspended() THEN RAISE EXCEPTION 'the seed undid a person'; END IF; END $d$$q$,
   'kalakar_campaign_owner');
SELECT t.ok('W13', $$UPDATE app.kill_switch SET is_engaged = true,
   engaged_reason = 'referral abuse spike', changed_by = 'user_01JQ00000000000000000000WD',
   changed_at = clock_timestamp();
   UPDATE app.kill_switch SET is_engaged = false, engaged_reason = NULL,
   changed_by = 'user_01JQ00000000000000000000WD', changed_at = clock_timestamp()$$);
SELECT t.no('W14', 'KLK.SWITCH_CHANGE_UNATTRIBUTED', $$UPDATE app.kill_switch SET is_engaged = true,
   engaged_reason = 'referral abuse spike', changed_by = 'user_01JQ00000000000000000000WE',
   changed_at = now();
   UPDATE app.kill_switch SET is_engaged = false, engaged_reason = NULL,
   changed_by = 'user_01JQ00000000000000000000WE', changed_at = now()$$);
SELECT t.no('W15', 'KLK.SWITCH_CHANGE_UNATTRIBUTED', $$SET LOCAL session_replication_role = replica;
   UPDATE app.kill_switch SET is_engaged = true, engaged_reason = 'abuse',
   changed_by = 'seed:DM-14', changed_at = clock_timestamp()$$, 'postgres');
SELECT t.check('W16', $$(SELECT tgenabled FROM pg_trigger
   WHERE tgrelid = 'app.kill_switch'::regclass AND tgname = 'kill_switch_guard') = 'A'
   AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kill_switch_known_switch')$$);

-- ---------------------------------------------------------------- report
\o
SELECT id, expect, got FROM t.result WHERE NOT pass ORDER BY seq;
SELECT count(*) AS assertions, count(*) FILTER (WHERE pass) AS passing,
       count(*) FILTER (WHERE NOT pass) AS failing FROM t.result;
