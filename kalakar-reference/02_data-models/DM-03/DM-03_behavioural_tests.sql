-- ============================================================
-- DM-03 · BEHAVIOURAL TESTS
-- Revision 1.1: groups 1–9 are revision 1.0's, unchanged. Group 10 proves the
-- errata; each of its refusals names the rule that must refuse.
-- ============================================================
\set ON_ERROR_STOP off
SET ROLE kalakar_ledger_owner;

CREATE OR REPLACE FUNCTION app.must_fail(sql text, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE sql;
    RAISE WARNING 'FAIL  % — ACCEPTED and should not have been', label;
  EXCEPTION WHEN others THEN RAISE NOTICE 'pass  % [%]', label, left(SQLERRM, 50);
  END;
END $$;

-- Revision 1.1: a refusal counts only if the named rule is the one that
-- refused, so a refusal for a missing column or partition does not pass.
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

-- ---------- chart of accounts (blueprint §15) ----------
INSERT INTO app.account VALUES
 ('1000','Operating bank','asset','debit',false,true,true,DEFAULT),
 ('1010','Payout reserve','asset','debit',true,true,true,DEFAULT),
 ('1100','Gateway settlement receivable','asset','debit',false,false,true,DEFAULT),
 ('1200','Advances to artisans','asset','debit',false,false,true,DEFAULT),
 ('2000','Artisan payables','liability','credit',false,false,true,DEFAULT),
 ('2200','GST output payable','liability','credit',false,false,true,DEFAULT),
 ('2400','Deferred revenue — contract liability','liability','credit',false,false,true,DEFAULT),
 ('4000','Product revenue — consumer','revenue','credit',false,false,true,DEFAULT),
 ('5000','Artisan cost of goods','expense','debit',false,false,true,DEFAULT),
 ('6200','Gateway fees','expense','debit',false,false,true,DEFAULT),
 ('6600','Rounding adjustment','expense','debit',false,false,true,DEFAULT);

INSERT INTO app.reserve_balance VALUES ('INR', 0, 0, DEFAULT);

INSERT INTO app.artisan_account VALUES
 ('0196aa00-0000-7000-8000-000000000001','0196bb00-0000-7000-8000-000000000001',
  'INR',0,0,0,'active',NULL,'2026-08-01T00:00:00Z',false,DEFAULT);

\echo ''
\echo '=== GROUP 1 · The chart of accounts ==='

SELECT app.must_fail($q$
  INSERT INTO app.account VALUES
   ('1500','Bad asset','asset','credit',false,false,true,DEFAULT)
$q$, 'an asset with a natural credit balance is refused');

SELECT app.must_fail($q$
  INSERT INTO app.account VALUES
   ('9999x','Malformed','asset','debit',false,false,true,DEFAULT)
$q$, 'a non-four-digit account code is refused');

\echo ''
\echo '=== GROUP 2 · Every posting balances ==='

-- Capture: Dr 1100 2,000.00 · Cr 2400 2,000.00 (blueprint §15 worked example)
SELECT app.must_pass($q$
  INSERT INTO app.posting VALUES
   ('0196cc00-0000-7000-8000-000000000001',1,'0196dd00-0000-7000-8000-000000000001',
    'PaymentCaptured','SVC-10','Capture for order KLK-1',NULL,NULL,'2026-08-07','INR',
    200000,200000,NULL,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f01'::bytea,
    false,now(),DEFAULT)
$q$, 'a balanced posting header is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.posting VALUES
   ('0196cc00-0000-7000-8000-000000000002',2,'0196dd00-0000-7000-8000-000000000002',
    'PaymentCaptured','SVC-10','Unbalanced',NULL,NULL,'2026-08-07','INR',
    200000,199999,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f01'::bytea,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f02'::bytea,
    false,now(),DEFAULT)
$q$, 'a posting whose header does not balance is refused outright');

SELECT app.must_fail($q$
  INSERT INTO app.posting VALUES
   ('0196cc00-0000-7000-8000-000000000003',3,'0196dd00-0000-7000-8000-000000000001',
    'PaymentCaptured','SVC-10','Replay of the same event',NULL,NULL,'2026-08-07','INR',
    200000,200000,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f01'::bytea,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f03'::bytea,
    false,now(),DEFAULT)
$q$, 'D-31 idempotency: the same event_id cannot post twice');

-- Lines: the deferred constraint trigger fires at COMMIT.
SELECT app.must_pass($q$
  INSERT INTO app.posting_line VALUES
   ('0196ee00-0000-7000-8000-000000000001','0196cc00-0000-7000-8000-000000000001',
    1,'1100','asset','debit','debit',200000,'INR',NULL,NULL,DEFAULT),
   ('0196ee00-0000-7000-8000-000000000002','0196cc00-0000-7000-8000-000000000001',
    2,'2400','liability','credit','credit',200000,'INR',NULL,NULL,DEFAULT)
$q$, 'balanced lines summing to the header are accepted');

-- A DEFERRABLE INITIALLY DEFERRED constraint trigger fires at the COMMIT of the
-- OUTER transaction, so a plpgsql exception handler inside a subtransaction can
-- never observe it: must_fail() returns before the trigger has run. The test is
-- therefore written at the transaction level, and asserts on the outcome.
-- This is not a testing quirk to work around — it is the behaviour application
-- code must also expect. An imbalance surfaces at COMMIT, in the outermost
-- frame, and a try/catch around the INSERT will not see it.
BEGIN;
  INSERT INTO app.posting_line VALUES
   ('0196ee00-0000-7000-8000-000000000003','0196cc00-0000-7000-8000-000000000001',
    3,'6600','expense','debit','debit',1,'INR',NULL,NULL,DEFAULT);
COMMIT;  -- expected: KLK.POSTING_UNBALANCED, and the whole transaction rolls back

SELECT CASE WHEN count(*) = 2
  THEN 'pass  a line that unbalances a posting is refused at COMMIT'
  ELSE 'FAIL  the unbalancing line survived — deferred trigger did not fire' END
FROM app.posting_line WHERE posting_id = '0196cc00-0000-7000-8000-000000000001';

SELECT app.must_fail($q$
  INSERT INTO app.posting_line VALUES
   ('0196ee00-0000-7000-8000-000000000004','0196cc00-0000-7000-8000-000000000001',
    4,'1100','liability','credit','credit',100,'INR',NULL,NULL,DEFAULT)
$q$, 'a line claiming the wrong type for its account is refused by the composite key');

SELECT app.must_fail($q$
  INSERT INTO app.posting_line VALUES
   ('0196ee00-0000-7000-8000-000000000005','0196cc00-0000-7000-8000-000000000001',
    5,'1100','asset','debit','debit',0,'INR',NULL,NULL,DEFAULT)
$q$, 'a zero-amount line is refused');

SELECT app.must_fail($q$
  UPDATE app.posting SET narrative = 'edited after the fact'
$q$, 'a posted entry cannot be edited — corrections are reversing entries');

SELECT app.must_fail($q$
  DELETE FROM app.posting_line
$q$, 'nor can a line be deleted');

\echo ''
\echo '=== GROUP 3 · Reversals ==='

SELECT app.must_fail($q$
  INSERT INTO app.posting VALUES
   ('0196cc00-0000-7000-8000-000000000010',10,'0196dd00-0000-7000-8000-000000000010',
    'PaymentCaptured','SVC-10','Reversal with no reason',
    '0196cc00-0000-7000-8000-000000000001',NULL,'2026-08-07','INR',200000,200000,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f01'::bytea,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f10'::bytea,
    false,now(),DEFAULT)
$q$, 'a reversal carrying no reason code is refused');

SELECT app.must_pass($q$
  INSERT INTO app.posting VALUES
   ('0196cc00-0000-7000-8000-000000000010',10,'0196dd00-0000-7000-8000-000000000010',
    'PaymentCaptured','SVC-10','Reversal of the capture',
    '0196cc00-0000-7000-8000-000000000001','LEDGER.CAPTURE_REVERSED','2026-08-07','INR',
    200000,200000,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f01'::bytea,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f10'::bytea,
    false,now(),DEFAULT)
$q$, 'a reasoned reversal is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.posting VALUES
   ('0196cc00-0000-7000-8000-000000000011',11,'0196dd00-0000-7000-8000-000000000011',
    'PaymentCaptured','SVC-10','Second reversal of the same posting',
    '0196cc00-0000-7000-8000-000000000001','LEDGER.CAPTURE_REVERSED','2026-08-07','INR',
    200000,200000,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f10'::bytea,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f11'::bytea,
    false,now(),DEFAULT)
$q$, 'reversing the same posting twice is refused');

\echo ''
\echo '=== GROUP 4 · The payout, and the promise ==='

SELECT app.must_fail($q$
  INSERT INTO app.payout VALUES
   ('0197aa00-0000-7000-8000-000000000001','po_01J8BT9A62Y33FW0MFWTX1M0SM',
    '0196aa00-0000-7000-8000-000000000001','0196bb00-0000-7000-8000-000000000001',
    110500,0,110500,'INR','scheduled',NULL,'2026-08-01','2026-08-07T00:00:00Z',
    NULL,NULL,NULL,NULL,false,DEFAULT)
$q$, 'a payout scheduled before delivery confirmation is refused');

SELECT app.must_pass($q$
  INSERT INTO app.payout VALUES
   ('0197aa00-0000-7000-8000-000000000001','po_01J8BT9A62Y33FW0MFWTX1M0SM',
    '0196aa00-0000-7000-8000-000000000001','0196bb00-0000-7000-8000-000000000001',
    110500,0,110500,'INR','scheduled',NULL,'2026-08-14','2026-08-07T00:00:00Z',
    NULL,NULL,NULL,NULL,false,DEFAULT)
$q$, 'delivery + 7 is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.payout VALUES
   ('0197aa00-0000-7000-8000-000000000002','po_01J8BT9A62Y33FW0MFWTX1M0SN',
    '0196aa00-0000-7000-8000-000000000001','0196bb00-0000-7000-8000-000000000001',
    110500,20000,99999,'INR','scheduled',NULL,'2026-08-14','2026-08-07T00:00:00Z',
    NULL,NULL,NULL,NULL,false,DEFAULT)
$q$, 'a net that is not gross minus netting is refused');

SELECT app.must_fail($q$
  INSERT INTO app.payout VALUES
   ('0197aa00-0000-7000-8000-000000000003','po_01J8BT9A62Y33FW0MFWTX1M0SP',
    '0196aa00-0000-7000-8000-000000000001','0196bb00-0000-7000-8000-000000000001',
    110500,200000,-89500,'INR','scheduled',NULL,'2026-08-14','2026-08-07T00:00:00Z',
    NULL,NULL,NULL,NULL,false,DEFAULT)
$q$, 'netting more advance than the payout is worth is refused');

SELECT app.must_pass($q$
  INSERT INTO app.payout_line VALUES
   ('0197bb00-0000-7000-8000-000000000001','0197aa00-0000-7000-8000-000000000001',
    '0197cc00-0000-7000-8000-000000000001','0197dd00-0000-7000-8000-000000000001',
    110500,'INR','0197ee00-0000-7000-8000-000000000001',DEFAULT)
$q$, 'a payout line for a piece is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.payout_line VALUES
   ('0197bb00-0000-7000-8000-000000000002','0197aa00-0000-7000-8000-000000000001',
    '0197cc00-0000-7000-8000-000000000002','0197dd00-0000-7000-8000-000000000001',
    110500,'INR','0197ee00-0000-7000-8000-000000000001',DEFAULT)
$q$, 'DOUBLE PAYMENT BLOCKED: the same piece cannot be paid twice');

SELECT app.must_fail($q$
  INSERT INTO app.payout_line VALUES
   ('0197bb00-0000-7000-8000-000000000003','0197aa00-0000-7000-8000-000000000001',
    '0197cc00-0000-7000-8000-000000000003','0197dd00-0000-7000-8000-000000000003',
    110550,'INR','0197ee00-0000-7000-8000-000000000001',DEFAULT)
$q$, 'a sub-rupee payout rate is refused — rates are whole rupees');

\echo ''
\echo '=== GROUP 5 · The reserve never goes negative (D-32) ==='

SELECT app.must_fail($q$
  UPDATE app.reserve_balance SET balance_minor = -1 WHERE currency_code = 'INR'
$q$, 'the reserve balance cannot be driven negative');

SELECT app.must_pass($q$
  UPDATE app.reserve_balance SET balance_minor = 110500, last_movement_seq = 1
  WHERE currency_code = 'INR'
$q$, 'funding the reserve from a settlement is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.reserve_movement VALUES
   ('0198aa00-0000-7000-8000-000000000001',1,'0196cc00-0000-7000-8000-000000000001',
    'fund',110500,'INR','settlement_funding',NULL,NULL,110500,false,now(),DEFAULT)
$q$, 'settlement funding with no settlement reference is refused');

SELECT app.must_pass($q$
  INSERT INTO app.reserve_movement VALUES
   ('0198aa00-0000-7000-8000-000000000001',1,'0196cc00-0000-7000-8000-000000000001',
    'fund',110500,'INR','settlement_funding','0198bb00-0000-7000-8000-000000000001',
    NULL,110500,false,now(),DEFAULT)
$q$, 'a referenced funding movement is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.reserve_movement VALUES
   ('0198aa00-0000-7000-8000-000000000002',2,'0196cc00-0000-7000-8000-000000000001',
    'release',200000,'INR','payout_release',NULL,
    '0197aa00-0000-7000-8000-000000000001',-89500,false,now(),DEFAULT)
$q$, 'a release that would overdraw the reserve is refused');

SELECT app.must_fail($q$
  UPDATE app.reserve_movement SET amount_minor = 1
$q$, 'reserve movements cannot be edited');

\echo ''
\echo '=== GROUP 6 · Advances ==='

SELECT app.must_pass($q$
  INSERT INTO app.advance VALUES
   ('0199aa00-0000-7000-8000-000000000001','0196aa00-0000-7000-8000-000000000001',
    '0196bb00-0000-7000-8000-000000000001',50000,0,'INR','materials','outstanding',NULL,
    '0196cc00-0000-7000-8000-000000000001','0199bb00-0000-7000-8000-000000000001',
    now(),NULL,false,DEFAULT)
$q$, 'a materials advance is issued');

SELECT app.must_fail($q$
  UPDATE app.advance SET netted_amount_minor = 60000
  WHERE advance_id = '0199aa00-0000-7000-8000-000000000001'
$q$, 'netting more than was advanced is refused');

SELECT app.must_fail($q$
  UPDATE app.advance SET netted_amount_minor = 50000
  WHERE advance_id = '0199aa00-0000-7000-8000-000000000001'
$q$, 'fully netting without moving to settled is refused as an inconsistent state');

SELECT app.must_pass($q$
  UPDATE app.advance SET netted_amount_minor = 50000, state = 'settled', settled_at = now()
  WHERE advance_id = '0199aa00-0000-7000-8000-000000000001'
$q$, 'full netting with the matching state is accepted');

\echo ''
\echo '=== GROUP 7 · The payout rail (D-45) ==='

SELECT app.must_pass($q$
  INSERT INTO app.payout_attempt VALUES
   ('019aaa00-0000-7000-8000-000000000001','0197aa00-0000-7000-8000-000000000001',
    1,'payout:0197aa00...:1','razorpayx',NULL,'submitted',NULL,NULL,
    110500,'INR',now(),NULL,DEFAULT)
$q$, 'the first transfer attempt is submitted');

SELECT app.must_fail($q$
  INSERT INTO app.payout_attempt VALUES
   ('019aaa00-0000-7000-8000-000000000002','0197aa00-0000-7000-8000-000000000001',
    2,'payout:0197aa00...:2','razorpayx',NULL,'submitted',NULL,NULL,
    110500,'INR',now(),NULL,DEFAULT)
$q$, 'DOUBLE PAYMENT BLOCKED: two live attempts on one payout are refused');

SELECT app.must_fail($q$
  INSERT INTO app.payout_attempt VALUES
   ('019aaa00-0000-7000-8000-000000000003','0197aa00-0000-7000-8000-000000000001',
    3,'payout:0197aa00...:1','razorpayx',NULL,'failed','rail_declined','PAYOUT.DECLINED',
    110500,'INR',now(),now(),DEFAULT)
$q$, 'a reused idempotency key is refused');

SELECT app.must_pass($q$
  UPDATE app.payout_attempt SET state = 'ambiguous', rail_reference = 'rzp_txn_88123'
  WHERE attempt_id = '019aaa00-0000-7000-8000-000000000001'
$q$, 'an ambiguous attempt carrying a rail reference is accepted');

SELECT app.must_fail($q$
  UPDATE app.payout_attempt SET rail_reference = NULL
  WHERE attempt_id = '019aaa00-0000-7000-8000-000000000001'
$q$, 'an ambiguous attempt cannot drop the reference needed to resolve it');

SELECT app.must_fail($q$
  UPDATE app.payout_attempt SET state = 'failed', resolved_at = now()
  WHERE attempt_id = '019aaa00-0000-7000-8000-000000000001'
$q$, 'a failure with no classification is refused');

SELECT app.must_pass($q$
  UPDATE app.payout_attempt
  SET state = 'failed', failure_class = 'bad_beneficiary',
      failure_reason_code = 'PAYOUT.BENEFICIARY_INVALID', resolved_at = now()
  WHERE attempt_id = '019aaa00-0000-7000-8000-000000000001'
$q$, 'a classified failure is accepted, and frees the payout for a retry');

\echo ''
\echo '=== GROUP 8 · The trial balance cannot lie ==='

SELECT app.must_fail($q$
  INSERT INTO app.trial_balance_run VALUES
   ('019bbb00-0000-7000-8000-000000000001','2026-08-07',200000,199999,10,true,
    12000,'balanced',now(),DEFAULT)
$q$, 'a run recorded as balanced with unequal totals is refused');

SELECT app.must_fail($q$
  INSERT INTO app.trial_balance_run VALUES
   ('019bbb00-0000-7000-8000-000000000002','2026-08-07',200000,200000,10,false,
    12000,'balanced',now(),DEFAULT)
$q$, 'a run claiming balanced with an unverified hash chain is refused');

SELECT app.must_pass($q$
  INSERT INTO app.trial_balance_run VALUES
   ('019bbb00-0000-7000-8000-000000000003','2026-08-07',200000,200000,10,true,
    12000,'balanced',now(),DEFAULT)
$q$, 'an honest balanced run is accepted');

\echo ''
\echo '=== GROUP 9 · Grants and structure ==='
RESET ROLE;
SET ROLE kalakar_ledger_app;
SELECT app.must_fail($q$ DELETE FROM app.posting $q$,
  'the app role cannot delete a posting');
SELECT app.must_fail($q$ UPDATE app.account SET account_type = 'expense' $q$,
  'the app role cannot rewrite the chart of accounts');
SELECT app.must_pass($q$ DELETE FROM app.outbox WHERE status = 'sent' $q$,
  'the app role can purge the outbox');
RESET ROLE;

SELECT CASE WHEN count(*)=0 THEN 'pass  every app table owned by kalakar_ledger_owner'
  ELSE 'FAIL  '||count(*)||' wrongly owned' END
FROM pg_tables WHERE schemaname='app' AND tableowner<>'kalakar_ledger_owner';

SELECT CASE WHEN count(*)=0
  THEN 'pass  every append-only relation, parents included, carries ENABLE ALWAYS'
  ELSE 'FAIL  '||count(*)||' missing: '||string_agg(relname,', ') END
FROM (
  SELECT c.relname, c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='app' AND (c.relname IN ('posting','posting_line','reserve_movement','processed_event')
    OR c.oid IN (SELECT i.inhrelid FROM pg_inherits i JOIN pg_class pp ON pp.oid=i.inhparent
                 WHERE pp.relname IN ('processed_event')))
) f
WHERE NOT EXISTS (SELECT 1 FROM pg_trigger t
                  WHERE t.tgrelid=f.oid AND t.tgenabled='A' AND NOT t.tgisinternal);

\echo ''
\echo '=== GROUP 10 · Revision 1.1 — the errata ==='
SET ROLE kalakar_ledger_owner;

-- DM-00 1.6 §15: the dedup table deduplicates.
SELECT app.must_pass($q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic)
    VALUES ('ledger.payment','01a15792-c940-7000-8000-0000000ee101',
      'PaymentCaptured','kalakar.money.payment.v1') ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic)
    VALUES ('ledger.payment','01a15792-c940-7000-8000-0000000ee101',
      'PaymentCaptured','kalakar.money.payment.v1') ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $$
$q$, 'R01 a redelivered PaymentCaptured is suppressed, with no processed_at');

SELECT app.must_pass($q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic, processed_at)
    VALUES ('ledger.payment','01a15792-c940-7000-8000-0000000ee102',
      'PaymentCaptured','kalakar.money.payment.v1','2026-10-20 10:00:00+05:30')
    ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic, processed_at)
    VALUES ('ledger.payment','01a15792-c940-7000-8000-0000000ee102',
      'PaymentCaptured','kalakar.money.payment.v1','2026-10-20 10:00:07+05:30')
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $$
$q$, 'R02 a redelivery stamped seven seconds later still conflicts');

SELECT app.must_fail_by($q$
  INSERT INTO app.processed_event (consumer_group, event_id, event_type,
    source_topic)
  VALUES ('ledger.payment','01a15792-c940-4000-8000-0000000ee103',
    'PaymentCaptured','kalakar.money.payment.v1')
$q$, 'processed_event_uuidv7', 'R03 an event id that is not UUIDv7 is refused');

SELECT app.must_fail_by($q$
  UPDATE app.processed_event_2026_10 SET event_type = 'x'
$q$, 'KLK.APPEND_ONLY_VIOLATION', 'R04 a dedup row cannot be edited through its partition');

-- DM-00 2.2 §15: the outbox writes this service's own audit event.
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
  VALUES ('payout','po_01J8BT9A62Y33FW0MFWTX1M0SM',
    '01920000-0000-7000-8000-00000000dd11','PayoutReleased',
    'kalakar.platform.audit.v1','{}'::jsonb)
$q$, 'outbox_topic', 'R06 a payout event on the audit topic is refused');

SELECT app.must_fail_by($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('audit_record','audit_01JQ8Z9K2M3N4P5Q6R7S8T9V02',
    '01920000-0000-7000-8000-00000000dd12','AuditRecorded',
    'kalakar.money.payout.v1','{}'::jsonb)
$q$, 'outbox_event_type', 'R07 AuditRecorded on the payout topic is refused');

-- The keys of the six events (blueprint 1.1 §09, DM-18 §13).
SELECT app.must_fail_by($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('payout','0197aa00-0000-7000-8000-000000000001',
    '01920000-0000-7000-8000-00000000dd13','PayoutReleased',
    'kalakar.money.payout.v1','{}'::jsonb)
$q$, 'outbox_key_form', 'R08 a payout event keyed by a bare UUID is refused');

SELECT app.must_pass($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('payout','po_01J8BT9A62Y33FW0MFWTX1M0SM',
    '01920000-0000-7000-8000-00000000dd14','ReserveShortfallForecast',
    'kalakar.money.payout.v1','{}'::jsonb)
$q$, 'R09 a shortfall is keyed by the first payout the reserve would not cover');

SELECT app.must_pass($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('payment','pay_01J8BT9A62Y33FW0MFWTX1M0SM',
    '01920000-0000-7000-8000-00000000dd15','PostingRecorded',
    'kalakar.money.payout.v1','{}'::jsonb)
$q$, 'R10 a posting is keyed by the aggregate of the event it records');

SELECT app.must_fail_by($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('posting','posting-17',
    '01920000-0000-7000-8000-00000000dd16','PostingRecorded',
    'kalakar.money.payout.v1','{}'::jsonb)
$q$, 'outbox_key_form', 'R11 a posting keyed by anything but a display ID is refused');

-- DM-18 §11: the made-to-order advance, on ENG-06's command.
SELECT app.must_fail_by($q$
  INSERT INTO app.advance VALUES
   ('0199aa00-0000-7000-8000-000000000010','0196aa00-0000-7000-8000-000000000001',
    '0196bb00-0000-7000-8000-000000000001',30000,0,'INR','made_to_order',
    'outstanding',NULL,'0196cc00-0000-7000-8000-000000000001',
    '0199bb00-0000-7000-8000-000000000001',now(),NULL,false,DEFAULT)
$q$, 'advance_commission_matches_purpose',
  'R12 a made-to-order advance with no commission is refused');

SELECT app.must_pass($q$
  INSERT INTO app.advance (advance_id, artisan_account_id, artisan_ref,
    issued_amount_minor, purpose, posting_id, approved_by, issued_at,
    commission_id)
  VALUES ('0199aa00-0000-7000-8000-000000000011',
    '0196aa00-0000-7000-8000-000000000001',
    '0196bb00-0000-7000-8000-000000000001',30000,'made_to_order',
    '0196cc00-0000-7000-8000-000000000001',
    '0199bb00-0000-7000-8000-000000000001',now(),
    '019acc00-0000-7000-8000-000000000001')
$q$, 'R13 a made-to-order advance naming its commission is accepted');

SELECT app.must_fail_by($q$
  INSERT INTO app.advance (advance_id, artisan_account_id, artisan_ref,
    issued_amount_minor, purpose, posting_id, approved_by, issued_at,
    commission_id)
  VALUES ('0199aa00-0000-7000-8000-000000000012',
    '0196aa00-0000-7000-8000-000000000001',
    '0196bb00-0000-7000-8000-000000000001',30000,'made_to_order',
    '0196cc00-0000-7000-8000-000000000001',
    '0199bb00-0000-7000-8000-000000000001',now(),
    '019acc00-0000-7000-8000-000000000001')
$q$, 'advance_one_per_commission_uq',
  'R14 a redelivered command cannot advance one commission twice');

SELECT app.must_fail_by($q$
  INSERT INTO app.advance (advance_id, artisan_account_id, artisan_ref,
    issued_amount_minor, purpose, posting_id, approved_by, issued_at,
    commission_id)
  VALUES ('0199aa00-0000-7000-8000-000000000013',
    '0196aa00-0000-7000-8000-000000000001',
    '0196bb00-0000-7000-8000-000000000001',30000,'materials',
    '0196cc00-0000-7000-8000-000000000001',
    '0199bb00-0000-7000-8000-000000000001',now(),
    '019acc00-0000-7000-8000-000000000002')
$q$, 'advance_commission_matches_purpose',
  'R15 a materials advance cannot claim a commission');
RESET ROLE;

-- The app role dedups a consumed event as a consumer writes it.
SET ROLE kalakar_ledger_app;
SELECT app.must_pass($q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic)
    VALUES ('ledger.order','01a15792-c940-7000-8000-0000000ee201',
      'OrderDelivered','kalakar.demand.order.v1') ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic)
    VALUES ('ledger.order','01a15792-c940-7000-8000-0000000ee201',
      'OrderDelivered','kalakar.demand.order.v1') ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $$
$q$, 'R16 the app role dedups a redelivered OrderDelivered');
RESET ROLE;

-- DM-00 2.3 §11, Gate 4: no generated name, numbered clones included.
SELECT CASE WHEN bad IS NULL
  THEN 'pass  R17 Gate 4 · no generated constraint or index name'
  ELSE 'FAIL  R17 Gate 4 · generated: ' || bad END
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
  THEN 'pass  R18 seventeen monthly dedup partitions, August 2026 to December 2027'
  ELSE 'FAIL  R18 ' || count(*) || ' dedup partitions' END
FROM pg_inherits WHERE inhparent = 'app.processed_event'::regclass;
