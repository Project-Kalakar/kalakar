-- ============================================================
-- DM-04 · BEHAVIOURAL TESTS
-- Revision 1.2: groups 1–9 are revision 1.1's, unchanged; group 10 proves the
-- webhook log's months (H01–H09).
-- Revision 1.1: groups 1–8 are revision 1.0's, unchanged. Group 9 proves the
-- errata; each of its refusals names the rule that must refuse.
-- ============================================================
\set ON_ERROR_STOP off
SET ROLE kalakar_payment_owner;

CREATE OR REPLACE FUNCTION app.must_fail(sql text, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE sql;
    RAISE WARNING 'FAIL  % — ACCEPTED and should not have been', label;
  EXCEPTION WHEN others THEN RAISE NOTICE 'pass  % [%]', label, left(SQLERRM, 50);
  END;
END $$;

CREATE OR REPLACE FUNCTION app.must_fail_by(sql text, rule text, label text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE sql;
    RAISE WARNING 'FAIL  % — ACCEPTED and should not have been', label;
  EXCEPTION WHEN others THEN
    IF strpos(SQLERRM, rule) > 0 THEN
      RAISE NOTICE 'pass  % [%]', label, left(SQLERRM, 60);
    ELSE
      RAISE WARNING 'FAIL  % — refused, but not by % [%]', label, rule,
        left(SQLERRM, 60);
    END IF;
  END;
END $$;

CREATE OR REPLACE FUNCTION app.must_pass(sql text, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE sql; RAISE NOTICE 'pass  % [accepted]', label;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'FAIL  % — REJECTED but should have been accepted [%]', label, left(SQLERRM, 50);
  END;
END $$;

INSERT INTO app.hsn_rate VALUES
 ('019caa00-0000-7000-8000-000000000001','6913','Decorative ceramic',500,0,
  '2026-04-01',NULL,true,DEFAULT),
 ('019caa00-0000-7000-8000-000000000002','7418','Metalware',1200,0,
  '2026-04-01',NULL,true,DEFAULT);

INSERT INTO app.series_counter VALUES ('B2C','26-27',1,DEFAULT),
                                      ('B2B','26-27',1,DEFAULT),
                                      ('CN_B2C','26-27',1,DEFAULT);

INSERT INTO app.payment_intent VALUES
 ('019cbb00-0000-7000-8000-000000000001','pay_01J8BT9A62Y33FW0MFWTX1M0SM',
  '019ccc00-0000-7000-8000-000000000001',NULL,200000,'INR','captured',NULL,NULL,
  'razorpay','rzp_int_1','upi','order:019ccc00...:1',200000,0,
  now(),now(),false,DEFAULT);

\echo ''
\echo '=== GROUP 1 · GST rates are effective-dated and cannot overlap ==='

SELECT app.must_fail($q$
  INSERT INTO app.hsn_rate VALUES
   ('019caa00-0000-7000-8000-000000000003','6913','Overlapping rate',1200,0,
    '2026-06-01',NULL,true,DEFAULT)
$q$, 'a second overlapping rate for one HSN is refused');

SELECT app.must_pass($q$
  UPDATE app.hsn_rate SET effective_to = '2026-09-01'
  WHERE hsn_rate_id = '019caa00-0000-7000-8000-000000000001'
$q$, 'closing the first window is accepted');

SELECT app.must_pass($q$
  INSERT INTO app.hsn_rate VALUES
   ('019caa00-0000-7000-8000-000000000003','6913','Successor rate',1200,0,
    '2026-09-01',NULL,true,DEFAULT)
$q$, 'a successor rate starting where the first ends is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.hsn_rate VALUES
   ('019caa00-0000-7000-8000-000000000004','6913','Rate over 100%',10001,0,
    '2027-01-01',NULL,true,DEFAULT)
$q$, 'a rate above 100% in basis points is refused');

\echo ''
\echo '=== GROUP 2 · Capture arithmetic — the double-capture guard ==='

SELECT app.must_fail($q$
  UPDATE app.payment_intent SET captured_amount_minor = 400000
  WHERE payment_intent_id = '019cbb00-0000-7000-8000-000000000001'
$q$, 'DOUBLE CAPTURE BLOCKED: capturing more than authorised is refused');

SELECT app.must_fail($q$
  UPDATE app.payment_intent SET refunded_amount_minor = 300000
  WHERE payment_intent_id = '019cbb00-0000-7000-8000-000000000001'
$q$, 'refunding more than was captured is refused');

SELECT app.must_fail($q$
  INSERT INTO app.payment_intent VALUES
   ('019cbb00-0000-7000-8000-000000000002','pay_01J8BT9A62Y33FW0MFWTX1M0SN',
    '019ccc00-0000-7000-8000-000000000002',NULL,150000,'INR','failed',NULL,NULL,
    'razorpay',NULL,'card','order:019ccc00...:2',0,0,now(),NULL,false,DEFAULT)
$q$, 'a failed intent with no failure classification is refused');

SELECT app.must_pass($q$
  INSERT INTO app.payment_intent VALUES
   ('019cbb00-0000-7000-8000-000000000002','pay_01J8BT9A62Y33FW0MFWTX1M0SN',
    '019ccc00-0000-7000-8000-000000000002',NULL,150000,'INR','failed',NULL,
    'gateway_timeout','razorpay',NULL,'card','order:019ccc00...:2',0,0,
    now(),NULL,false,DEFAULT)
$q$, 'a classified failure is accepted — user error and gateway error are separable');

\echo ''
\echo '=== GROUP 3 · Webhooks — signature and replay window ==='

SELECT app.must_fail($q$
  INSERT INTO app.gateway_event VALUES
   ('2026-08-07T10:00:00Z','019cdd00-0000-7000-8000-000000000001','razorpay','evt_1',
    'payment.captured','019cbb00-0000-7000-8000-000000000001',false,true,'applied',NULL,
    now(),'\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f01'::bytea,false)
$q$, 'an UNSIGNED webhook cannot be recorded as applied');

SELECT app.must_fail($q$
  INSERT INTO app.gateway_event VALUES
   ('2026-08-07T10:00:00Z','019cdd00-0000-7000-8000-000000000002','razorpay','evt_2',
    'payment.captured','019cbb00-0000-7000-8000-000000000001',true,false,'applied',NULL,
    now(),'\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f02'::bytea,false)
$q$, 'a REPLAYED webhook outside the window cannot be recorded as applied');

SELECT app.must_pass($q$
  INSERT INTO app.gateway_event VALUES
   ('2026-08-07T10:00:00Z','019cdd00-0000-7000-8000-000000000003','razorpay','evt_3',
    'payment.captured','019cbb00-0000-7000-8000-000000000001',true,true,'applied',NULL,
    now(),'\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f03'::bytea,false)
$q$, 'a signed, fresh webhook is applied');

SELECT app.must_pass($q$
  INSERT INTO app.gateway_event_seen VALUES ('razorpay','evt_3',now(),1)
$q$, 'the dedup key is recorded');

SELECT app.must_fail($q$
  INSERT INTO app.gateway_event_seen VALUES ('razorpay','evt_3',now(),1)
$q$, 'DOUBLE CAPTURE BLOCKED: the same provider event cannot be processed twice');

SELECT app.must_fail($q$
  UPDATE app.gateway_event SET processing_outcome = 'applied'
$q$, 'the webhook log cannot be rewritten');

\echo ''
\echo '=== GROUP 4 · The gapless invoice register ==='

-- Blueprint §15 worked example: ₹2,000 gross at 5%
-- tax = round_half_up(200000 * 500 / 10500) = 9524 paise; net = 190476
SELECT app.must_pass($q$
  INSERT INTO app.invoice_register VALUES
   ('019cee00-0000-7000-8000-000000000001','KLK/B2C/26-27/1','B2C','26-27',1,
    '019ccc00-0000-7000-8000-000000000001','019cbb00-0000-7000-8000-000000000001',
    'consumer',NULL,NULL,'HP',200000,9524,190476,0,'INR',
    '019caa00-0000-7000-8000-000000000001',500,NULL,NULL,NULL,now(),false,DEFAULT)
$q$, 'the worked example invoice: 200000 = 9524 tax + 190476 net');

SELECT app.must_fail($q$
  INSERT INTO app.invoice_register VALUES
   ('019cee00-0000-7000-8000-000000000002','KLK/B2C/26-27/2','B2C','26-27',2,
    '019ccc00-0000-7000-8000-000000000002',NULL,'consumer',NULL,NULL,'HP',
    200000,9500,190500,0,'INR','019caa00-0000-7000-8000-000000000001',500,
    NULL,NULL,NULL,now(),false,DEFAULT)
$q$, 'the eyeballed 9500/190500 split is refused — the formula gives 9524');

SELECT app.must_fail($q$
  INSERT INTO app.invoice_register VALUES
   ('019cee00-0000-7000-8000-000000000003','KLK/B2C/26-27/3','B2C','26-27',1,
    '019ccc00-0000-7000-8000-000000000003',NULL,'consumer',NULL,NULL,'HP',
    100000,4762,95238,0,'INR','019caa00-0000-7000-8000-000000000001',500,
    NULL,NULL,NULL,now(),false,DEFAULT)
$q$, 'GAPLESS: a duplicate serial within the series and year is refused');

SELECT app.must_fail($q$
  INSERT INTO app.invoice_register VALUES
   ('019cee00-0000-7000-8000-000000000004','KLK/B2C/26-27/0000000004','B2C','26-27',4,
    '019ccc00-0000-7000-8000-000000000004',NULL,'consumer',NULL,NULL,'HP',
    100000,4762,95238,0,'INR','019caa00-0000-7000-8000-000000000001',500,
    NULL,NULL,NULL,now(),false,DEFAULT)
$q$, 'Rule 46: an invoice number over sixteen characters is refused');

SELECT app.must_fail($q$
  INSERT INTO app.invoice_register VALUES
   ('019cee00-0000-7000-8000-000000000005','KLK/B2B/26-27/1','B2B','26-27',1,
    '019ccc00-0000-7000-8000-000000000005',NULL,'corporate',NULL,'PO-99','HP',
    500000,23810,476190,0,'INR','019caa00-0000-7000-8000-000000000001',500,
    NULL,NULL,NULL,now(),false,DEFAULT)
$q$, 'a B2B invoice with no GSTIN is refused');

SELECT app.must_pass($q$
  INSERT INTO app.invoice_register VALUES
   ('019cee00-0000-7000-8000-000000000005','KLK/B2B/26-27/1','B2B','26-27',1,
    '019ccc00-0000-7000-8000-000000000005',NULL,'corporate','02AABCU9603R1ZM','PO-99','HP',
    500000,23810,476190,0,'INR','019caa00-0000-7000-8000-000000000001',500,
    NULL,NULL,NULL,now(),false,DEFAULT)
$q$, 'a B2B invoice with a valid GSTIN is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.invoice_register VALUES
   ('019cee00-0000-7000-8000-000000000006','KLK/B2C/26-27/9','B2C','26-27',9,
    '019ccc00-0000-7000-8000-000000000006',NULL,'consumer','02AABCU9603R1ZM',NULL,'HP',
    100000,4762,95238,0,'INR','019caa00-0000-7000-8000-000000000001',500,
    NULL,NULL,NULL,now(),false,DEFAULT)
$q$, 'a B2C invoice carrying a GSTIN is refused — wrong series');

SELECT app.must_fail($q$
  UPDATE app.invoice_register SET tax_minor = 0
$q$, 'an issued invoice cannot be edited — corrections are credit notes');

\echo ''
\echo '=== GROUP 5 · Credit notes ==='

SELECT app.must_fail($q$
  INSERT INTO app.invoice_register VALUES
   ('019cff00-0000-7000-8000-000000000001','KLK/CN/26-27/1','CN_B2C','26-27',1,
    '019ccc00-0000-7000-8000-000000000001',NULL,'consumer',NULL,NULL,'HP',
    200000,9524,190476,0,'INR','019caa00-0000-7000-8000-000000000001',500,
    NULL,NULL,NULL,now(),false,DEFAULT)
$q$, 'a credit note that reverses nothing is refused');

SELECT app.must_fail($q$
  INSERT INTO app.invoice_register VALUES
   ('019cff00-0000-7000-8000-000000000001','KLK/CN/26-27/1','CN_B2C','26-27',1,
    '019ccc00-0000-7000-8000-000000000001',NULL,'consumer',NULL,NULL,'HP',
    200000,9524,190476,0,'INR','019caa00-0000-7000-8000-000000000001',500,
    NULL,NULL,'019cee00-0000-7000-8000-000000000001',now(),false,DEFAULT)
$q$, 'a credit note with positive amounts is refused — it must credit');

SELECT app.must_pass($q$
  INSERT INTO app.invoice_register VALUES
   ('019cff00-0000-7000-8000-000000000001','KLK/CN/26-27/1','CN_B2C','26-27',1,
    '019ccc00-0000-7000-8000-000000000001',NULL,'consumer',NULL,NULL,'HP',
    -200000,-9524,-190476,0,'INR','019caa00-0000-7000-8000-000000000001',500,
    NULL,NULL,'019cee00-0000-7000-8000-000000000001',now(),false,DEFAULT)
$q$, 'a negative credit note referencing its invoice is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.invoice_register VALUES
   ('019cff00-0000-7000-8000-000000000002','KLK/CN/26-27/2','CN_B2C','26-27',2,
    '019ccc00-0000-7000-8000-000000000001',NULL,'consumer',NULL,NULL,'HP',
    -200000,-9524,-190476,0,'INR','019caa00-0000-7000-8000-000000000001',500,
    NULL,NULL,'019cee00-0000-7000-8000-000000000001',now(),false,DEFAULT)
$q$, 'crediting the same invoice twice is refused');

\echo ''
\echo '=== GROUP 6 · Refunds and settlement ==='

SELECT app.must_fail($q$
  INSERT INTO app.refund VALUES
   ('019daa00-0000-7000-8000-000000000001','019cbb00-0000-7000-8000-000000000001',
    NULL,200000,'INR','REFUND.BUYER_RETURN','completed',NULL,'refund:1',NULL,NULL,
    now(),now(),false,DEFAULT)
$q$, 'a completed refund with no credit note is refused');

SELECT app.must_pass($q$
  INSERT INTO app.refund VALUES
   ('019daa00-0000-7000-8000-000000000001','019cbb00-0000-7000-8000-000000000001',
    '019cff00-0000-7000-8000-000000000001',200000,'INR','REFUND.BUYER_RETURN',
    'completed',NULL,'refund:1',NULL,NULL,now(),now(),false,DEFAULT)
$q$, 'a completed refund carrying its credit note is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.settlement VALUES
   ('019dbb00-0000-7000-8000-000000000001','razorpay','stl_1',200000,4800,0,199000,
    'INR','reported',0,'2026-08-09',NULL,DEFAULT)
$q$, 'a settlement whose net is not gross minus fees is refused');

SELECT app.must_pass($q$
  INSERT INTO app.settlement VALUES
   ('019dbb00-0000-7000-8000-000000000001','razorpay','stl_1',200000,4800,0,195200,
    'INR','reported',0,'2026-08-09',NULL,DEFAULT)
$q$, 'the worked example settlement: 200000 gross, 4800 fee, 195200 net');

SELECT app.must_fail($q$
  UPDATE app.settlement SET state = 'reconciled', variance_minor = 500,
    reconciled_at = now() WHERE settlement_id = '019dbb00-0000-7000-8000-000000000001'
$q$, 'a settlement reconciled with an unexplained variance is refused');

SELECT app.must_pass($q$
  UPDATE app.settlement SET state = 'reconciled', reconciled_at = now()
  WHERE settlement_id = '019dbb00-0000-7000-8000-000000000001'
$q$, 'a clean reconciliation is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.settlement_line VALUES
   ('019dcc00-0000-7000-8000-000000000001','019dbb00-0000-7000-8000-000000000001',
    '019cbb00-0000-7000-8000-000000000001','019daa00-0000-7000-8000-000000000001',
    200000,4800,true,NULL,DEFAULT)
$q$, 'a settlement line that is both a capture and a refund is refused');

SELECT app.must_fail($q$
  INSERT INTO app.settlement_line VALUES
   ('019dcc00-0000-7000-8000-000000000002','019dbb00-0000-7000-8000-000000000001',
    NULL,NULL,200000,4800,true,NULL,DEFAULT)
$q$, 'an unattributed settlement line is refused');

SELECT app.must_fail($q$
  INSERT INTO app.settlement_line VALUES
   ('019dcc00-0000-7000-8000-000000000003','019dbb00-0000-7000-8000-000000000001',
    '019cbb00-0000-7000-8000-000000000001',NULL,199000,4800,false,NULL,DEFAULT)
$q$, 'an unmatched line with no mismatch reason is refused');

\echo ''
\echo '=== GROUP 7 · Gapless allocation under concurrency ==='
\echo '(DM-00 §21: the counter is read FOR UPDATE inside the invoice transaction)'
RESET ROLE;
SET ROLE kalakar_payment_owner;

-- A rollback must take the number back with it. That is the entire point.
BEGIN;
  SELECT next_value FROM app.series_counter
   WHERE series='B2C' AND financial_year='26-27' FOR UPDATE;
  UPDATE app.series_counter SET next_value = next_value + 1
   WHERE series='B2C' AND financial_year='26-27';
ROLLBACK;

SELECT CASE WHEN next_value = 1
  THEN 'pass  a rolled-back allocation leaves no hole: counter still at ' || next_value
  ELSE 'FAIL  counter advanced to ' || next_value || ' despite rollback' END
FROM app.series_counter WHERE series='B2C' AND financial_year='26-27';

\echo ''
\echo '=== GROUP 8 · Grants and structure ==='
RESET ROLE;
SET ROLE kalakar_payment_app;
SELECT app.must_fail($q$ DELETE FROM app.invoice_register $q$,
  'the app role cannot delete an invoice');
SELECT app.must_fail($q$ UPDATE app.hsn_rate SET rate_bp = 0 $q$,
  'the app role cannot rewrite a GST rate');
SELECT app.must_pass($q$ DELETE FROM app.outbox WHERE status = 'sent' $q$,
  'the app role can purge the outbox');
RESET ROLE;

SELECT CASE WHEN count(*)=0 THEN 'pass  every app table owned by kalakar_payment_owner'
  ELSE 'FAIL  '||count(*)||' wrongly owned' END
FROM pg_tables WHERE schemaname='app' AND tableowner<>'kalakar_payment_owner';

SELECT CASE WHEN count(*)=0
  THEN 'pass  every append-only relation, parents included, carries ENABLE ALWAYS'
  ELSE 'FAIL  '||count(*)||' missing: '||string_agg(relname,', ') END
FROM (
  SELECT c.relname, c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='app' AND (
    c.relname IN ('invoice_register','invoice_line','gateway_event','processed_event')
    OR c.oid IN (SELECT i.inhrelid FROM pg_inherits i JOIN pg_class pp ON pp.oid=i.inhparent
                 WHERE pp.relname IN ('gateway_event','processed_event')))
) f
WHERE NOT EXISTS (SELECT 1 FROM pg_trigger t
                  WHERE t.tgrelid=f.oid AND t.tgenabled='A' AND NOT t.tgisinternal);

\echo ''
\echo '=== GROUP 9 · Revision 1.1 — the errata ==='
SET ROLE kalakar_payment_owner;

SELECT app.must_pass($q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic)
    VALUES ('payment.order','01a15792-c940-7000-8000-0000000ee101',
      'OrderCancelled','kalakar.demand.order.v1') ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic)
    VALUES ('payment.order','01a15792-c940-7000-8000-0000000ee101',
      'OrderCancelled','kalakar.demand.order.v1') ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $$
$q$, 'R01 a redelivered event is suppressed, with no processed_at');

SELECT app.must_pass($q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic, processed_at)
    VALUES ('payment.order','01a15792-c940-7000-8000-0000000ee102',
      'OrderCancelled','kalakar.demand.order.v1','2026-10-20 10:00:00+05:30')
    ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic, processed_at)
    VALUES ('payment.order','01a15792-c940-7000-8000-0000000ee102',
      'OrderCancelled','kalakar.demand.order.v1','2026-10-20 10:00:07+05:30')
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $$
$q$, 'R02 a redelivery stamped seven seconds later still conflicts');

SELECT app.must_fail_by($q$
  INSERT INTO app.processed_event (consumer_group, event_id, event_type,
    source_topic)
  VALUES ('payment.order','01a15792-c940-4000-8000-0000000ee103',
    'OrderCancelled','kalakar.demand.order.v1')
$q$, 'processed_event_uuidv7', 'R03 an event id that is not UUIDv7 is refused');

SELECT app.must_fail_by($q$
  UPDATE app.processed_event_2026_10 SET event_type = 'x'
$q$, 'KLK.APPEND_ONLY_VIOLATION', 'R04 a dedup row cannot be edited through its partition');

SELECT app.must_pass($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('audit_record','audit_01JQ8Z9K2M3N4P5Q6R7S8T9V01',
    '01920000-0000-7000-8000-00000000dd10','AuditRecorded',
    'kalakar.platform.audit.v1','{"schema_version":1}'::jsonb)
$q$, 'R05 the outbox admits AuditRecorded on the audit topic');

SELECT app.must_fail_by($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('payment','pay_01J8BT9A62Y33FW0MFWTX1M0SM',
    '01920000-0000-7000-8000-00000000dd11','PaymentCaptured',
    'kalakar.platform.audit.v1','{}'::jsonb)
$q$, 'outbox_topic', 'R06 a payment event on the audit topic is refused');

SELECT app.must_fail_by($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('audit_record','audit_01JQ8Z9K2M3N4P5Q6R7S8T9V02',
    '01920000-0000-7000-8000-00000000dd12','AuditRecorded',
    'kalakar.money.payment.v1','{}'::jsonb)
$q$, 'outbox_event_type', 'R07 AuditRecorded on the payment topic is refused');

SELECT app.must_fail_by($q$
  INSERT INTO app.invoice_register VALUES
   ('019cee00-0000-7000-8000-000000000020','KLK/B2B/26-27/2','B2B','26-27',2,
    '019ccc00-0000-7000-8000-000000000020',NULL,'corporate','02AABCU9603R1ZM',NULL,'HP',
    500000,23810,476190,0,'INR','019caa00-0000-7000-8000-000000000001',500,
    NULL,NULL,NULL,now(),false,DEFAULT)
$q$, 'invoice_register_po_follows_kind', 'R08 a B2B invoice with no buyer PO is refused');

SELECT app.must_pass($q$
  INSERT INTO app.invoice_register VALUES
   ('019cee00-0000-7000-8000-000000000021','KLK/B2B/26-27/2','B2B','26-27',2,
    '019ccc00-0000-7000-8000-000000000020',NULL,'corporate','02AABCU9603R1ZM','4500012345','HP',
    500000,23810,476190,0,'INR','019caa00-0000-7000-8000-000000000001',500,
    NULL,NULL,NULL,now(),false,DEFAULT)
$q$, 'R09 a B2B invoice quoting the buyer''s PO is accepted');

SELECT app.must_fail_by($q$
  INSERT INTO app.invoice_register VALUES
   ('019cee00-0000-7000-8000-000000000022','KLK/B2C/26-27/2','B2C','26-27',2,
    '019ccc00-0000-7000-8000-000000000022',NULL,'consumer',NULL,'PO-7','HP',
    100000,4762,95238,0,'INR','019caa00-0000-7000-8000-000000000001',500,
    NULL,NULL,NULL,now(),false,DEFAULT)
$q$, 'invoice_register_po_follows_kind', 'R10 a consumer invoice carrying a PO is refused');

SELECT CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                          WHERE table_schema='app' AND table_name='invoice_register'
                            AND column_name='buyer_po_reference')
  THEN 'pass  R11 the column is buyer_po_reference, not po_ (Payout''s prefix)'
  ELSE 'FAIL  R11 no buyer_po_reference column' END;
RESET ROLE;

SET ROLE kalakar_payment_app;
SELECT app.must_pass($q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic)
    VALUES ('payment.order','01a15792-c940-7000-8000-0000000ee201',
      'ReturnReceived','kalakar.demand.order.v1') ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic)
    VALUES ('payment.order','01a15792-c940-7000-8000-0000000ee201',
      'ReturnReceived','kalakar.demand.order.v1') ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $$
$q$, 'R12 the app role dedups a redelivered ReturnReceived');
RESET ROLE;

SELECT CASE WHEN bad IS NULL
  THEN 'pass  R13 Gate 4 · no generated constraint or index name'
  ELSE 'FAIL  R13 Gate 4 · generated: ' || bad END
FROM (SELECT string_agg(n, ', ' ORDER BY n) AS bad FROM (
  SELECT c.conname AS n FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace ns ON ns.oid = t.relnamespace
   WHERE ns.nspname = 'app' AND c.contype IN ('c','u','p','f','x')
     AND c.conname ~ '(_check|_key|_pkey|_fkey)[0-9]*$'
  UNION ALL
  SELECT i.relname FROM pg_class i JOIN pg_namespace ns ON ns.oid = i.relnamespace
   WHERE ns.nspname = 'app' AND i.relkind IN ('i','I')
     AND i.relname ~ '(_idx|_key|_pkey)[0-9]*$') g) x;

SELECT CASE WHEN count(*) = 17
  THEN 'pass  R14 seventeen monthly dedup partitions, August 2026 to December 2027'
  ELSE 'FAIL  R14 ' || count(*) || ' dedup partitions' END
FROM pg_inherits WHERE inhparent = 'app.processed_event'::regclass;

\echo ''
\echo '=== GROUP 10 · Revision 1.2 — the webhook log has months to December 2027 ==='
SET ROLE kalakar_payment_owner;
SELECT app.must_pass($q$
  INSERT INTO app.gateway_event VALUES
   ('2026-11-19T10:00:00+05:30','019cdd00-0000-7000-8000-000000000041','razorpay','evt_h65',
    'payment.captured','019cbb00-0000-7000-8000-000000000001',true,true,'applied',NULL,
    '2026-11-19T10:00:00+05:30','\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f41'::bytea,false)
$q$, 'H01 a webhook arriving today is recorded — v1.1''s last month ended in September');
SELECT app.must_pass($q$
  INSERT INTO app.gateway_event VALUES
   ('2027-12-31T23:59:00+05:30','019cdd00-0000-7000-8000-000000000042','razorpay','evt_h66',
    'payment.captured','019cbb00-0000-7000-8000-000000000001',true,true,'applied',NULL,
    '2027-12-31T23:59:00+05:30','\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f42'::bytea,false)
$q$, 'H02 December 2027, the factory''s last month, records a webhook');
SELECT app.must_fail_by($q$
  INSERT INTO app.gateway_event VALUES
   ('2028-01-05T10:00:00+05:30','019cdd00-0000-7000-8000-000000000043','razorpay','evt_h67',
    'payment.captured','019cbb00-0000-7000-8000-000000000001',true,true,'applied',NULL,
    '2028-01-05T10:00:00+05:30','\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f43'::bytea,false)
$q$, 'no partition of relation "gateway_event" found for row',
  'H03 January 2028 does not exist until the scheduled job makes it');
SELECT app.must_fail_by($q$ SELECT app.add_gateway_event_month('2028-01-15') $q$,
  'KLK.PARTITION_NOT_A_MONTH', 'H04 the job is given a month, never a day');
RESET ROLE;
SET ROLE kalakar_payment_app;
SELECT app.must_fail_by($q$ SELECT app.add_gateway_event_month('2028-01-01') $q$,
  'permission denied for function add_gateway_event_month',
  'H05 the application cannot add a month');
RESET ROLE;
SELECT app.must_pass($q$ SELECT app.add_gateway_event_month('2028-01-01') $q$,
  'H06 the job, run as the superuser, adds January 2028');
SET ROLE kalakar_payment_app;
SELECT app.must_pass($q$
  INSERT INTO app.gateway_event VALUES
   ('2028-01-05T10:00:00+05:30','019cdd00-0000-7000-8000-000000000043','razorpay','evt_h67',
    'payment.captured','019cbb00-0000-7000-8000-000000000001',true,true,'applied',NULL,
    '2028-01-05T10:00:00+05:30','\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f43'::bytea,false)
$q$, 'H07 the application records a webhook in the job''s month: the grant came with it');
RESET ROLE;
SET ROLE kalakar_payment_owner;
SELECT app.must_fail_by($q$ DELETE FROM app.gateway_event_2028m01 $q$,
  'KLK.APPEND_ONLY_VIOLATION', 'H08 nor can its owner delete from it: the guard came with the month');
RESET ROLE;
SELECT CASE WHEN n = 18 AND gaps = 0 AND bad = 0
  THEN 'pass  H09 eighteen contiguous months, Aug 2026 to Jan 2028, each owned, guarded and granted'
  ELSE 'FAIL  H09 ' || n || ' months, ' || gaps || ' gaps, ' || bad || ' wrongly kept' END
FROM (SELECT count(*) n,
        count(*) FILTER (WHERE nxt IS NOT NULL AND nxt <> hi) gaps,
        count(*) FILTER (WHERE NOT ok) bad
      FROM (SELECT lo, hi, lead(lo) OVER (ORDER BY lo) nxt, ok FROM (
        SELECT (regexp_match(pg_get_expr(c.relpartbound, c.oid),
                  'FROM \(''([^'']+)''\) TO \(''([^'']+)''\)'))[1]::timestamptz lo,
               (regexp_match(pg_get_expr(c.relpartbound, c.oid),
                  'FROM \(''([^'']+)''\) TO \(''([^'']+)''\)'))[2]::timestamptz hi,
               (c.relowner::regrole::text = 'kalakar_payment_owner'
                AND EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = c.oid
                             AND t.tgname LIKE '%\_ao' AND t.tgenabled = 'A')
                AND has_table_privilege('kalakar_payment_app', c.oid, 'INSERT')
                AND NOT has_table_privilege('kalakar_payment_app', c.oid, 'UPDATE')) ok
          FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
         WHERE i.inhparent = 'app.gateway_event'::regclass) x) y) z;
