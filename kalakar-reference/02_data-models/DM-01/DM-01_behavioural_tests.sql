-- ============================================================
-- DM-01 · BEHAVIOURAL TESTS
-- Every test proves a constraint REFUSES, not that the DDL parses.
-- Revision 1.1: groups 1–11 are revision 1.0's, unchanged, with two steps
-- added in group 4 where the erasure they govern executes (R01, R02). Group 12
-- proves the rest of the errata. Every R refusal names the rule that refuses.
-- ============================================================
\set ON_ERROR_STOP off
SET ROLE kalakar_vault_owner;

CREATE OR REPLACE FUNCTION app.must_fail(sql text, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE sql;
    RAISE WARNING 'FAIL  % — statement was ACCEPTED and should not have been', label;
  EXCEPTION WHEN others THEN
    RAISE NOTICE 'pass  % [%]', label, left(SQLERRM, 58);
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
  BEGIN
    EXECUTE sql;
    RAISE NOTICE 'pass  % [accepted as expected]', label;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'FAIL  % — REJECTED but should have been accepted [%]', label, left(SQLERRM, 58);
  END;
END $$;

-- ---------- seed the minimum reference data ----------
INSERT INTO app.retention_class VALUES
 ('financial','Financial records',84,'record_date',false,'Blueprint §17 seven-year floor',true,DEFAULT),
 ('operational','Orders and support',36,'closure_date',false,'Blueprint §17 three years after closure',true,DEFAULT),
 ('identity','Account identity',0,'erasure_request',false,'No statutory floor',true,DEFAULT),
 ('marketing','Marketing contact',0,'consent_withdrawal',false,'No statutory floor',true,DEFAULT);

INSERT INTO app.token_class VALUES
 ('full_name','Full name',true,'name_nfc','identity',256,true,DEFAULT),
 ('phone','Phone number',true,'phone_e164','identity',24,true,DEFAULT),
 ('bank_account','Bank account',false,NULL,'financial',64,true,DEFAULT),
 ('ip_address','IP address',false,NULL,'operational',64,true,DEFAULT);

INSERT INTO app.consent_purpose VALUES
 ('transactional','buyer','Transactional messages',false,false,true,DEFAULT),
 ('marketing','buyer','Marketing',true,true,true,DEFAULT),
 ('platform_display','artisan','Platform display',true,true,true,DEFAULT),
 ('press','artisan','Press and media',true,true,true,DEFAULT);

INSERT INTO app.principal VALUES
 ('01912f4c-8a31-7c62-9f04-2b7e5d1a6033','artisan','0192aa00-0000-7000-8000-000000000001',
  'active',NULL,'2026-08-01T04:30:00Z',false,DEFAULT);

INSERT INTO app.cmk_register VALUES
 ('0192cc00-0000-7000-8000-000000000001','arn:aws:kms:ap-south-1:0:key/fin-2026',
  'financial',2026,'active',NULL,'2026-08-01T00:00:00Z',NULL,NULL,DEFAULT),
 ('0192cc00-0000-7000-8000-000000000002','arn:aws:kms:ap-south-1:0:key/idn-2026',
  'identity',2026,'active',NULL,'2026-08-01T00:00:00Z',NULL,NULL,DEFAULT);

INSERT INTO app.principal_dek VALUES
 ('0192dd00-0000-7000-8000-000000000001','01912f4c-8a31-7c62-9f04-2b7e5d1a6033',
  'identity','0192cc00-0000-7000-8000-000000000002',
  '\x00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff'::bytea,
  'AES-256-GCM','active',NULL,NULL,'2026-08-01T04:30:00Z',NULL,false,DEFAULT);

INSERT INTO app.pepper_register VALUES
 (1,'arn:aws:kms:ap-south-1:0:key/pep-1','HMAC-SHA256','active',NULL,
  '2026-08-01T00:00:00Z',NULL,NULL,DEFAULT);

\echo ''
\echo '=== GROUP 1 · The key hierarchy ==='

SELECT app.must_fail($q$
  UPDATE app.principal_dek SET status='destroyed', destroyed_at=now(),
    status_reason_code='PRIVACY.ERASURE_EXECUTED'
  WHERE dek_id='0192dd00-0000-7000-8000-000000000001'
$q$, 'destroyed status without clearing wrapped_dek is refused');

SELECT app.must_fail($q$
  UPDATE app.principal_dek SET wrapped_dek=NULL
  WHERE dek_id='0192dd00-0000-7000-8000-000000000001'
$q$, 'clearing key material without marking destroyed is refused');

SELECT app.must_pass($q$
  UPDATE app.principal_dek SET status='destroyed', wrapped_dek=NULL, destroyed_at=now(),
    status_reason_code='PRIVACY.ERASURE_EXECUTED'
  WHERE dek_id='0192dd00-0000-7000-8000-000000000001'
$q$, 'a real crypto-shred moves all three together');

SELECT app.must_fail($q$
  INSERT INTO app.principal_dek VALUES
   ('0192dd00-0000-7000-8000-000000000002','01912f4c-8a31-7c62-9f04-2b7e5d1a6033',
    'identity','0192cc00-0000-7000-8000-000000000002','\xaabb'::bytea,
    'AES-256-GCM','active',NULL,NULL,now(),NULL,false,DEFAULT)
$q$, 'a second key for the same (principal, retention class) is refused');

SELECT app.must_pass($q$
  INSERT INTO app.principal_dek VALUES
   ('0192dd00-0000-7000-8000-000000000003','01912f4c-8a31-7c62-9f04-2b7e5d1a6033',
    'financial','0192cc00-0000-7000-8000-000000000001',
    '\x00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff'::bytea,
    'AES-256-GCM','active',NULL,'2033-08-01',now(),NULL,false,DEFAULT)
$q$, 'the financial key survives the identity shred — the carve-out works');

\echo ''
\echo '=== GROUP 2 · Token mappings ==='

SELECT app.must_fail($q$
  INSERT INTO app.token_mapping VALUES
   ('tok_lowercase_not_crockford',1,'01912f4c-8a31-7c62-9f04-2b7e5d1a6033','phone','identity',
    '0192dd00-0000-7000-8000-000000000003','\xdead'::bytea,'\x000102030405060708090a0b'::bytea,
    '\x000102030405060708090a0b0c0d0e0f'::bytea,NULL,NULL,NULL,'SVC-02',NULL,false,now(),DEFAULT)
$q$, 'a malformed token string is refused');

SELECT app.must_fail($q$
  INSERT INTO app.token_mapping VALUES
   ('tok_01J8BT9A62Y33FW0MFWTX1M0SM',1,'01912f4c-8a31-7c62-9f04-2b7e5d1a6033','phone','identity',
    '0192dd00-0000-7000-8000-000000000003','\xdead'::bytea,'\x000102030405060708090a0b'::bytea,
    '\x000102030405060708090a0b0c0d0e0f'::bytea,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20'::bytea,
    NULL,NULL,'SVC-02',NULL,false,now(),DEFAULT)
$q$, 'a blind index with no pepper version is refused as unrotatable');

SELECT app.must_pass($q$
  INSERT INTO app.token_mapping VALUES
   ('tok_01J8BT9A62Y33FW0MFWTX1M0SM',1,'01912f4c-8a31-7c62-9f04-2b7e5d1a6033','phone','identity',
    '0192dd00-0000-7000-8000-000000000003','\xdead'::bytea,'\x000102030405060708090a0b'::bytea,
    '\x000102030405060708090a0b0c0d0e0f'::bytea,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20'::bytea,
    1,1,'SVC-02',NULL,false,now(),DEFAULT)
$q$, 'a properly versioned blind index is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.token_mapping VALUES
   ('tok_01J8BT9A62Y33FW0MFWTX1M0SN',2,'01912f4c-8a31-7c62-9f04-2b7e5d1a6033','phone','identity',
    '0192dd00-0000-7000-8000-000000000003','\xdead'::bytea,'\x000102030405060708090a0b'::bytea,
    '\x000102030405060708090a0b0c0d0e0f'::bytea,NULL,NULL,NULL,'SVC-02',NULL,false,now(),DEFAULT)
$q$, 'a superseding version with no reason code is refused');

SELECT app.must_fail($q$
  UPDATE app.token_mapping SET ciphertext='\xbeef'::bytea
  WHERE token='tok_01J8BT9A62Y33FW0MFWTX1M0SM'
$q$, 'UPDATE on the parent is refused by the append-only trigger');

SELECT app.must_fail($q$
  DELETE FROM app.token_mapping_p07
$q$, 'DELETE aimed straight at a partition is refused — the parent trigger is not enough');

\echo ''
\echo '=== GROUP 3 · Consent ==='

SELECT app.must_pass($q$
  INSERT INTO app.consent_notice VALUES
   ('0192ee00-0000-7000-8000-000000000001','platform_display',1,'hi-IN','...',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20'::bytea,
    'published','2026-08-01T00:00:00Z',NULL,DEFAULT)
$q$, 'the first published notice is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.consent_notice VALUES
   ('0192ee00-0000-7000-8000-000000000002','platform_display',2,'hi-IN','...',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f21'::bytea,
    'published','2026-09-01T00:00:00Z',NULL,DEFAULT)
$q$, 'a second overlapping published notice is refused by the gist exclusion');

SELECT app.must_fail($q$
  INSERT INTO app.consent_record VALUES
   ('0192ff00-0000-7000-8000-000000000001','01912f4c-8a31-7c62-9f04-2b7e5d1a6033',1,
    'platform_display','0192ee00-0000-7000-8000-000000000001','granted','field_paper',
    'user_01J8BT9A62Y33FW0MFWTX1M0SM',NULL,NULL,NULL,NULL,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20'::bytea,
    false,now(),DEFAULT)
$q$, 'paper consent with no evidence reference is refused');

SELECT app.must_pass($q$
  INSERT INTO app.consent_record VALUES
   ('0192ff00-0000-7000-8000-000000000001','01912f4c-8a31-7c62-9f04-2b7e5d1a6033',1,
    'platform_display','0192ee00-0000-7000-8000-000000000001','granted','field_paper',
    'user_01J8BT9A62Y33FW0MFWTX1M0SM',NULL,'s3://kalakar-consent/2026/08/AR-0001.pdf',NULL,NULL,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20'::bytea,
    false,now(),DEFAULT)
$q$, 'paper consent with a scan reference is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.consent_record VALUES
   ('0192ff00-0000-7000-8000-000000000002','01912f4c-8a31-7c62-9f04-2b7e5d1a6033',2,
    'platform_display','0192ee00-0000-7000-8000-000000000001','withdrawn','web',
    'user_01J8BT9A62Y33FW0MFWTX1M0SM',NULL,NULL,NULL,NULL,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f21'::bytea,
    false,now(),DEFAULT)
$q$, 'a non-genesis link with no previous hash breaks the chain and is refused');

SELECT app.must_fail($q$
  INSERT INTO app.consent_purpose VALUES
   ('lifecycle','buyer','Lifecycle',false,true,true,DEFAULT)
$q$, 'a non-refusable purpose that also demands opt-in is refused as incoherent');

\echo ''
\echo '=== GROUP 4 · Rights requests ==='

SELECT app.must_fail($q$
  INSERT INTO app.rights_request VALUES
   ('0193aa00-0000-7000-8000-000000000001','dsar_01J8BT9A62Y33FW0MFWTX1M0SM',
    '01912f4c-8a31-7c62-9f04-2b7e5d1a6033','erasure','received',false,
    'user_01J8BT9A62Y33FW0MFWTX1M0SM',NULL,NULL,now(),now()+interval '30 days',
    NULL,NULL,NULL,false,DEFAULT)
$q$, 'an erasure request that claims not to need dual control is refused');

SELECT app.must_pass($q$
  INSERT INTO app.rights_request VALUES
   ('0193aa00-0000-7000-8000-000000000001','dsar_01J8BT9A62Y33FW0MFWTX1M0SM',
    '01912f4c-8a31-7c62-9f04-2b7e5d1a6033','erasure','received',true,
    'user_01J8BT9A62Y33FW0MFWTX1M0SM',NULL,NULL,now(),now()+interval '30 days',
    NULL,NULL,NULL,false,DEFAULT)
$q$, 'dual control derived correctly from the type is accepted');

-- Revision 1.1 (blueprint 1.1 §17): the suppression command precedes the shred.
SELECT app.must_fail_by($q$
  UPDATE app.rights_request
  SET approved_by='user_01J8BT9A62Y33FW0MFWTX1M0ZZ', approved_at=now(), state='executing'
  WHERE rights_request_id='0193aa00-0000-7000-8000-000000000001'
$q$, 'rights_request_suppression_before_shred',
  'R01 an approved erasure cannot execute before the suppression is recorded');

SELECT app.must_pass($q$
  UPDATE app.rights_request SET suppression_recorded_at = now()
  WHERE rights_request_id='0193aa00-0000-7000-8000-000000000001'
$q$, 'R02 the vault records that SVC-15 accepted the suppression command');

SELECT app.must_fail($q$
  UPDATE app.rights_request
  SET approved_by='user_01J8BT9A62Y33FW0MFWTX1M0SM', approved_at=now(), state='executing'
  WHERE rights_request_id='0193aa00-0000-7000-8000-000000000001'
$q$, 'self-approval is refused — requester cannot be approver');

SELECT app.must_pass($q$
  UPDATE app.rights_request
  SET approved_by='user_01J8BT9A62Y33FW0MFWTX1M0ZZ', approved_at=now(), state='executing'
  WHERE rights_request_id='0193aa00-0000-7000-8000-000000000001'
$q$, 'a distinct approver is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.rights_request_scope VALUES
   ('0193bb00-0000-7000-8000-000000000001','0193aa00-0000-7000-8000-000000000001',
    'financial','shred_deferred',412,NULL,NULL,NULL,DEFAULT)
$q$, 'a deferred shred with no date and no statutory basis is refused');

SELECT app.must_pass($q$
  INSERT INTO app.rights_request_scope VALUES
   ('0193bb00-0000-7000-8000-000000000001','0193aa00-0000-7000-8000-000000000001',
    'financial','shred_deferred',412,'Blueprint §17 seven-year financial floor',
    '2033-08-07',NULL,DEFAULT)
$q$, 'a dated, cited deferral is accepted');

\echo ''
\echo '=== GROUP 5 · Detokenisation ==='

SELECT app.must_fail($q$
  INSERT INTO app.detokenisation_log VALUES
   ('0193cc00-0000-7000-8000-000000000001','2026-08-07T10:00:00Z',
    'tok_01J8BT9A62Y33FW0MFWTX1M0SM','01912f4c-8a31-7c62-9f04-2b7e5d1a6033','phone',
    'value',NULL,'user_01J8BT9A62Y33FW0MFWTX1M0SM',NULL,'privacy.token.detokenize',
    'none',NULL,'SVC-12','label generation','req_01J8BT9A62Y33FW0MFWTX1M0SM',1,false)
$q$, 'a successful detokenisation with no step-up is refused');

SELECT app.must_pass($q$
  INSERT INTO app.detokenisation_log VALUES
   ('0193cc00-0000-7000-8000-000000000001','2026-08-07T10:00:00Z',
    'tok_01J8BT9A62Y33FW0MFWTX1M0SM','01912f4c-8a31-7c62-9f04-2b7e5d1a6033','phone',
    'value',NULL,'user_01J8BT9A62Y33FW0MFWTX1M0SM',NULL,'privacy.token.detokenize',
    'step_up','2026-08-07T09:58:00Z','SVC-12','label generation',
    'req_01J8BT9A62Y33FW0MFWTX1M0SM',1,false)
$q$, 'a step-up-backed detokenisation is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.detokenisation_log VALUES
   ('0193cc00-0000-7000-8000-000000000002','2026-08-07T10:01:00Z',
    'tok_01J8BT9A62Y33FW0MFWTX1M0SM',NULL,'phone',
    'not_permitted',NULL,'system:notification.digest',NULL,'privacy.token.detokenize',
    'none',NULL,'SVC-15','digest','req_01J8BT9A62Y33FW0MFWTX1M0SN',1,false)
$q$, 'a denial with no reason code is refused as unauditable');

SELECT app.must_pass($q$
  INSERT INTO app.detokenisation_log VALUES
   ('0193cc00-0000-7000-8000-000000000002','2026-08-07T10:01:00Z',
    'tok_01J8BT9A62Y33FW0MFWTX1M0SM',NULL,'phone',
    'withheld_erased',NULL,'user_01J8BT9A62Y33FW0MFWTX1M0SM',NULL,'privacy.token.detokenize',
    'none',NULL,'SVC-04','verification page','req_01J8BT9A62Y33FW0MFWTX1M0SN',1,false)
$q$, 'withheld_erased needs no step-up — it reveals nothing');

SELECT app.must_fail($q$
  INSERT INTO app.detokenisation_budget VALUES
   ('0193dd00-0000-7000-8000-000000000001','system:vault.rotation',now(),3600,1000,0,100000,0,DEFAULT)
$q$, 'an unbounded bulk ceiling is refused');

\echo ''
\echo '=== GROUP 6 · Peppers and rotation ==='

SELECT app.must_pass($q$
  INSERT INTO app.pepper_register VALUES
   (2,'arn:aws:kms:ap-south-1:0:key/pep-2','HMAC-SHA256','pending',NULL,NULL,NULL,NULL,DEFAULT)
$q$, 'a pending successor pepper is accepted');

SELECT app.must_fail($q$
  UPDATE app.pepper_register SET status='destroyed', destroyed_at=now()
  WHERE pepper_version=1
$q$, 'destroying a pepper that was never retired is refused');

SELECT app.must_fail($q$
  INSERT INTO app.pepper_rotation VALUES
   ('0193ee00-0000-7000-8000-000000000001',2,1,'SVC-02','expand',NULL,NULL,0,NULL,
    now(),NULL,NULL,DEFAULT)
$q$, 'a rotation that runs backwards is refused');

SELECT app.must_fail($q$
  INSERT INTO app.pepper_rotation VALUES
   ('0193ee00-0000-7000-8000-000000000001',1,2,'SVC-02','contracted',NULL,100,100,NULL,
    now(),NULL,now(),DEFAULT)
$q$, 'contracting without passing the verify gate is refused');

SELECT app.must_pass($q$
  INSERT INTO app.pepper_rotation VALUES
   ('0193ee00-0000-7000-8000-000000000001',1,2,'SVC-02','contracted',NULL,100,100,NULL,
    now(),now(),now(),DEFAULT)
$q$, 'contracting after verification is accepted');

\echo ''
\echo '=== GROUP 7 · Retention and tombstones ==='

SELECT app.must_fail($q$
  INSERT INTO app.retention_binding VALUES
   ('0193ff00-0000-7000-8000-000000000001','01912f4c-8a31-7c62-9f04-2b7e5d1a6033',
    'financial','2026-08-07T00:00:00Z','2020-01-01','erasure_carve_out',NULL,
    'running',NULL,NULL,DEFAULT)
$q$, 'a shred date before the clock started is refused — a floor cannot be lowered');

SELECT app.must_pass($q$
  INSERT INTO app.retention_binding VALUES
   ('0193ff00-0000-7000-8000-000000000001','01912f4c-8a31-7c62-9f04-2b7e5d1a6033',
    'financial','2026-08-07T00:00:00Z','2033-08-07','erasure_carve_out',NULL,
    'running',NULL,NULL,DEFAULT)
$q$, 'a forward-dated statutory floor is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.erasure_tombstone VALUES
   ('0194aa00-0000-7000-8000-000000000001','01912f4c-8a31-7c62-9f04-2b7e5d1a6033',
    'identity','0192dd00-0000-7000-8000-000000000001','0193aa00-0000-7000-8000-000000000001',
    9,'user_01J8BT9A62Y33FW0MFWTX1M0SM','user_01J8BT9A62Y33FW0MFWTX1M0SM',
    'PRIVACY.ERASURE_EXECUTED',NULL,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20'::bytea,
    1,false,now(),DEFAULT)
$q$, 'a tombstone recording self-approval is refused');

SELECT app.must_pass($q$
  INSERT INTO app.erasure_tombstone VALUES
   ('0194aa00-0000-7000-8000-000000000001','01912f4c-8a31-7c62-9f04-2b7e5d1a6033',
    'identity','0192dd00-0000-7000-8000-000000000001','0193aa00-0000-7000-8000-000000000001',
    9,'user_01J8BT9A62Y33FW0MFWTX1M0SM','user_01J8BT9A62Y33FW0MFWTX1M0ZZ',
    'PRIVACY.ERASURE_EXECUTED',NULL,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20'::bytea,
    1,false,now(),DEFAULT)
$q$, 'a dual-controlled tombstone is accepted');

SELECT app.must_fail($q$
  UPDATE app.erasure_tombstone SET tokens_shredded=0
$q$, 'the tombstone cannot be edited afterwards');

\echo ''
\echo '=== GROUP 8 · Grants — the app role must not be able to rewrite history ==='
RESET ROLE;
SET ROLE kalakar_vault_app;

SELECT app.must_fail($q$ DELETE FROM app.erasure_tombstone $q$,
  'app role cannot DELETE from the tombstone');
SELECT app.must_fail($q$ UPDATE app.consent_record SET decision='granted' $q$,
  'app role cannot UPDATE a consent record');
SELECT app.must_fail($q$ DELETE FROM app.detokenisation_log_2026m08 $q$,
  'app role cannot DELETE from a detokenisation partition');
SELECT app.must_fail($q$ TRUNCATE app.token_mapping $q$,
  'app role cannot TRUNCATE the token store');
SELECT app.must_pass($q$ DELETE FROM app.outbox WHERE status='sent' $q$,
  'app role CAN purge the outbox — explicitly exempt (DM-00 §11)');

RESET ROLE;
\echo ''
\echo '=== GROUP 9 · Ownership — CI Gate 2 (DM-00 Appendix B finding 1) ==='
SELECT CASE WHEN count(*) = 0
  THEN 'pass  every app table is owned by kalakar_vault_owner'
  ELSE 'FAIL  ' || count(*) || ' tables owned by the wrong role' END
FROM pg_tables WHERE schemaname='app' AND tableowner <> 'kalakar_vault_owner';

\echo ''
\echo '=== GROUP 10 · Partition coverage — Appendix B finding 3 ==='
SELECT CASE WHEN count(*) = 16
  THEN 'pass  all 16 token_mapping hash partitions exist before first insert'
  ELSE 'FAIL  only ' || count(*) || ' of 16 token_mapping partitions exist' END
FROM pg_inherits i JOIN pg_class c ON c.oid=i.inhrelid
JOIN pg_class p ON p.oid=i.inhparent WHERE p.relname='token_mapping';

SELECT CASE WHEN count(*) = 16
  THEN 'pass  all 16 consent_record hash partitions exist before first insert'
  ELSE 'FAIL  only ' || count(*) || ' of 16 consent_record partitions exist' END
FROM pg_inherits i JOIN pg_class c ON c.oid=i.inhrelid
JOIN pg_class p ON p.oid=i.inhparent WHERE p.relname='consent_record';

\echo ''
\echo '=== GROUP 11 · Trigger coverage — CI Gate 3 (Appendix B finding 2) ==='
-- Widened in line with DM-00 v1.1 §11: parents are asserted too.
SELECT CASE WHEN count(*) = 0
  THEN 'pass  every append-only relation, parents included, carries ENABLE ALWAYS'
  ELSE 'FAIL  ' || count(*) || ' relations have no guard trigger: ' || string_agg(relname, ', ') END
FROM (
  SELECT c.relname, c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='app' AND (
    c.relname IN ('token_mapping','consent_record','detokenisation_log',
                  'erasure_tombstone','processed_event')
    OR c.oid IN (SELECT i.inhrelid FROM pg_inherits i JOIN pg_class pp ON pp.oid=i.inhparent
                 WHERE pp.relname IN ('token_mapping','consent_record',
                                      'detokenisation_log','processed_event')))
) f
WHERE NOT EXISTS (SELECT 1 FROM pg_trigger t
                  WHERE t.tgrelid=f.oid AND t.tgenabled='A' AND NOT t.tgisinternal);

\echo ''
\echo '=== GROUP 12 · Revision 1.1 — the errata ==='
SET ROLE kalakar_vault_owner;

SELECT app.must_fail_by($q$
  INSERT INTO app.rights_request (rights_request_id, display_id, principal_id,
    request_type, state, requires_dual_control, requested_by, received_at,
    due_at, suppression_recorded_at)
  VALUES ('0193aa00-0000-7000-8000-000000000002','dsar_01J8BT9A62Y33FW0MFWTX1M0T0',
    '01912f4c-8a31-7c62-9f04-2b7e5d1a6033','access_export','received',false,
    'user_01J8BT9A62Y33FW0MFWTX1M0SM',now(),now()+interval '30 days',now())
$q$, 'rights_request_suppression_only_erasure',
  'R03 an export cannot claim a suppression; only an erasure suppresses');

-- DM-00 1.6 §15: the dedup table deduplicates.
SELECT app.must_pass($q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic)
    VALUES ('vault.order','01a1c3b8-5540-7000-8000-0000000ee101',
      'OrderClosed','kalakar.demand.order.v1') ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic)
    VALUES ('vault.order','01a1c3b8-5540-7000-8000-0000000ee101',
      'OrderClosed','kalakar.demand.order.v1') ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $$
$q$, 'R04 a redelivered OrderClosed is suppressed, with no processed_at');

SELECT app.must_pass($q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic, processed_at)
    VALUES ('vault.order','01a1c3b8-5540-7000-8000-0000000ee102',
      'OrderClosed','kalakar.demand.order.v1','2026-11-10 10:00:00+05:30')
    ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic, processed_at)
    VALUES ('vault.order','01a1c3b8-5540-7000-8000-0000000ee102',
      'OrderClosed','kalakar.demand.order.v1','2026-11-10 10:00:07+05:30')
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $$
$q$, 'R05 a redelivery stamped seven seconds later still conflicts');

SELECT app.must_fail_by($q$
  INSERT INTO app.processed_event (consumer_group, event_id, event_type,
    source_topic)
  VALUES ('vault.order','01a1c3b8-5540-4000-8000-0000000ee103',
    'OrderClosed','kalakar.demand.order.v1')
$q$, 'processed_event_uuidv7', 'R06 an event id that is not UUIDv7 is refused');

SELECT app.must_fail_by($q$
  UPDATE app.processed_event_2026m11 SET event_type = 'x'
$q$, 'KLK.APPEND_ONLY_VIOLATION', 'R07 a dedup row cannot be edited through its partition');

-- DM-00 2.2 §15: the outbox writes this service's own audit event.
SELECT app.must_pass($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('audit_record','audit_01JQ8Z9K2M3N4P5Q6R7S8T9V01',
    '01a1c3b8-5540-7000-8000-0000000dd101','AuditRecorded',
    'kalakar.platform.audit.v1','{"schema_version":1}'::jsonb)
$q$, 'R08 the outbox admits AuditRecorded on the audit topic');

SELECT app.must_fail_by($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('principal','principal_01J4QMS2HHFHH9Y11BFSEHMR1K',
    '01a1c3b8-5540-7000-8000-0000000dd102','ErasureCompleted',
    'kalakar.platform.audit.v1','{}'::jsonb)
$q$, 'outbox_topic', 'R09 a privacy event on the audit topic is refused');

SELECT app.must_fail_by($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('audit_record','audit_01JQ8Z9K2M3N4P5Q6R7S8T9V02',
    '01a1c3b8-5540-7000-8000-0000000dd103','AuditRecorded',
    'kalakar.platform.privacy.v1','{}'::jsonb)
$q$, 'outbox_event_type', 'R10 AuditRecorded on the privacy topic is refused');

-- DM-18 §13: every privacy event is keyed by its principal's display ID.
SELECT app.must_fail_by($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('principal','01912f4c-8a31-7c62-9f04-2b7e5d1a6033',
    '01a1c3b8-5540-7000-8000-0000000dd104','ConsentRecorded',
    'kalakar.platform.privacy.v1','{}'::jsonb)
$q$, 'outbox_key_form', 'R11 a consent event keyed by a bare internal key is refused');

SELECT app.must_pass($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('principal','principal_01J4QMS2HHFHH9Y11BFSEHMR1K',
    '01a1c3b8-5540-7000-8000-0000000dd105','ConsentRecorded',
    'kalakar.platform.privacy.v1','{}'::jsonb)
$q$, 'R12 a consent event keyed by principal_ is accepted');

SELECT app.must_fail_by($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('rights_request','dsar_01J8BT9A62Y33FW0MFWTX1M0SM',
    '01a1c3b8-5540-7000-8000-0000000dd106','ErasureCompleted',
    'kalakar.platform.privacy.v1','{}'::jsonb)
$q$, 'outbox_key_form', 'R13 an erasure keyed by its request, not its principal, is refused');

-- DM-16 §06, DM-18 §11: the free-text class, and an engine that issues it.
SELECT app.must_pass($q$
  INSERT INTO app.token_class (token_class, display_name, is_searchable,
    normaliser_name, default_retention_class, max_plaintext_bytes)
  VALUES ('message_body','Free text: a message or a brief',false,NULL,
    'operational',4096)
$q$, 'R14 the free-text class is unsearchable, operational, at the existing ceiling');

SELECT app.must_pass($q$
  INSERT INTO app.service_token_grant (service_id, token_class, retention_class,
    may_issue, may_detokenise)
  VALUES ('ENG-06','message_body','operational',true,false)
$q$, 'R15 ENG-06 may be granted issue on the free-text class');

SELECT app.must_fail_by($q$
  INSERT INTO app.service_token_grant (service_id, token_class, retention_class,
    may_issue, may_detokenise)
  VALUES ('ENGINE-6','message_body','operational',true,false)
$q$, 'service_token_grant_service_form', 'R16 a grant to a malformed service id is refused');

SELECT app.must_pass($q$
  INSERT INTO app.token_mapping (token, mapping_version, principal_id,
    token_class, retention_class, dek_id, ciphertext, nonce, auth_tag,
    issued_by_service, created_at)
  VALUES ('tok_01J8BT9A62Y33FW0MFWTX1M0R1',1,'01912f4c-8a31-7c62-9f04-2b7e5d1a6033',
    'message_body','operational','0192dd00-0000-7000-8000-000000000004',
    '\xdead'::bytea,'\x000102030405060708090a0b'::bytea,
    '\x000102030405060708090a0b0c0d0e0f'::bytea,'ENG-06',now())
$q$, 'R17 a token issued by ENG-06 is accepted');

SELECT app.must_fail_by($q$
  INSERT INTO app.detokenisation_log (detokenisation_id, recorded_at, token,
    token_class, outcome, denial_reason_code, actor, permission_used,
    calling_service, purpose_stated, correlation_id)
  VALUES ('0195aa00-0000-7000-8000-000000000009','2026-08-10T00:00:00Z',
    'tok_01J8BT9A62Y33FW0MFWTX1M0R1','message_body','not_permitted',
    'PRIVACY.NO_GRANT','system:eng06','privacy.token.detokenize','ENG-06',
    'read a brief','req_01J8BT9A62Y33FW0MFWTX1M0SM')
$q$, 'detokenisation_log_service_form',
  'R18 no engine detokenises: the log still admits services only');

-- Blueprint 1.1 §17: the buyer's lifecycle purpose, the artisan's marketing.
SELECT app.must_pass($q$
  INSERT INTO app.consent_purpose (purpose_code, principal_type, display_name,
    is_refusable, requires_opt_in)
  VALUES ('lifecycle','buyer','Lifecycle messages',true,false),
         ('artisan_marketing','artisan','Marketing',true,true),
         ('social_media','artisan','Social media',true,true),
         ('third_party_reuse','artisan','Third-party reuse',true,true)
$q$, 'R19 lifecycle (opt-out) and the three missing artisan purposes are accepted');

SELECT app.must_fail_by($q$
  INSERT INTO app.consent_purpose (purpose_code, principal_type, display_name,
    is_refusable, requires_opt_in)
  VALUES ('marketing','artisan','Marketing',true,true)
$q$, 'consent_purpose_pk',
  'R20 one code, one notice: artisan marketing cannot reuse the buyer''s code');

-- DM-00 §11: the error a developer meets names a constraint this document declares.
SELECT app.must_fail_by($q$
  INSERT INTO app.consent_record VALUES
   ('0192ff00-0000-7000-8000-000000000009','01912f4c-8a31-7c62-9f04-2b7e5d1a6033',1,
    'platform_display','0192ee00-0000-7000-8000-000000000001','granted','web',
    'user_01J8BT9A62Y33FW0MFWTX1M0SM',NULL,NULL,NULL,NULL,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20'::bytea,
    false,now(),DEFAULT)
$q$, '_chain"', 'R21 a second consent at sequence 1 names consent_record_pNN_chain');

SELECT app.must_fail_by($q$
  INSERT INTO app.token_mapping VALUES
   ('tok_01J8BT9A62Y33FW0MFWTX1M0SM',1,'01912f4c-8a31-7c62-9f04-2b7e5d1a6033','phone','identity',
    '0192dd00-0000-7000-8000-000000000003','\xdead'::bytea,'\x000102030405060708090a0b'::bytea,
    '\x000102030405060708090a0b0c0d0e0f'::bytea,NULL,NULL,NULL,'SVC-02',NULL,false,now(),DEFAULT)
$q$, '_pk"', 'R22 a duplicate token version names token_mapping_pNN_pk');
RESET ROLE;

-- The app role dedups a consumed event as a consumer writes it.
SET ROLE kalakar_vault_app;
SELECT app.must_pass($q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic)
    VALUES ('vault.order','01a1c3b8-5540-7000-8000-0000000ee201',
      'OrderClosed','kalakar.demand.order.v1') ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic)
    VALUES ('vault.order','01a1c3b8-5540-7000-8000-0000000ee201',
      'OrderClosed','kalakar.demand.order.v1') ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $$
$q$, 'R23 the app role dedups a redelivered OrderClosed');
RESET ROLE;

-- DM-00 2.3 §11, Gate 4: no generated name, numbered clones included.
SELECT CASE WHEN bad IS NULL
  THEN 'pass  R24 Gate 4 · no generated constraint or index name'
  ELSE 'FAIL  R24 Gate 4 · ' || n || ' generated, e.g. ' || bad END
FROM (SELECT count(*) AS n, min(g.nm) AS bad FROM (
  SELECT c.conname AS nm FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace ns ON ns.oid = t.relnamespace
   WHERE ns.nspname = 'app' AND c.contype IN ('c','u','p','f','x')
     AND c.conname ~ '(_check|_key|_pkey|_fkey)[0-9]*$'
  UNION ALL
  SELECT i.relname FROM pg_class i JOIN pg_namespace ns ON ns.oid = i.relnamespace
   WHERE ns.nspname = 'app' AND i.relkind IN ('i','I')
     AND i.relname ~ '(_idx|_key|_pkey)[0-9]*$') g) x;

SELECT CASE WHEN count(*) = 17
  THEN 'pass  R25 seventeen monthly dedup partitions, August 2026 to December 2027'
  ELSE 'FAIL  R25 ' || count(*) || ' dedup partitions' END
FROM pg_inherits WHERE inhparent = 'app.processed_event'::regclass;

\echo ''
\echo '=== GROUP 11 · Revision 1.2 — the log''s months, and the pseudonymous class ==='
-- DM-00 2.5 §11 (months by one function; the key kept, as DM-04's gateway_event)
-- and §14 (the pseudonymous class and the _pid). Every P refusal names its rule.

SET ROLE kalakar_vault_app;
SELECT app.must_pass($q$
  INSERT INTO app.detokenisation_log (detokenisation_id, token, token_class,
    outcome, actor, permission_used, elevation, step_up_at, calling_service,
    purpose_stated, correlation_id)
  VALUES ('01a1f211-9140-7000-8000-0000000a0001','tok_01J8BT9A62Y33FW0MFWTX1M0SM',
    'phone','value','user_01J8BT9A62Y33FW0MFWTX1M0SM','privacy.token.detokenize',
    'step_up',clock_timestamp(),'SVC-15','order confirmation','req_01J8BT9A62Y33FW0MFWTX1M0P1')
$q$, 'P01 a detokenisation today is recorded at the vault''s own instant');

SELECT app.must_pass($q$
  INSERT INTO app.detokenisation_log (detokenisation_id, recorded_at, token,
    token_class, outcome, denial_reason_code, actor, permission_used,
    calling_service, purpose_stated, correlation_id)
  VALUES ('01a1f211-9140-7000-8000-0000000a0002','2027-12-31 23:59:59.999+05:30',
    'tok_01J8BT9A62Y33FW0MFWTX1M0SM','phone','not_permitted','PRIVACY.NO_GRANT',
    'system:notification.digest','privacy.token.detokenize','SVC-15','digest',
    'req_01J8BT9A62Y33FW0MFWTX1M0P2')
$q$, 'P02 the last millisecond of December 2027 IST is accepted');

SELECT app.must_fail_by($q$
  INSERT INTO app.detokenisation_log (detokenisation_id, recorded_at, token,
    token_class, outcome, denial_reason_code, actor, permission_used,
    calling_service, purpose_stated, correlation_id)
  VALUES ('01a1f211-9140-7000-8000-0000000a0003','2028-01-01 00:00:00+05:30',
    'tok_01J8BT9A62Y33FW0MFWTX1M0SM','phone','not_permitted','PRIVACY.NO_GRANT',
    'system:notification.digest','privacy.token.detokenize','SVC-15','digest',
    'req_01J8BT9A62Y33FW0MFWTX1M0P3')
$q$, 'no partition of relation "detokenisation_log"', 'P03 January 2028 has no month until the job adds it');

SELECT app.must_fail_by($q$ SELECT app.add_detokenisation_log_month(date '2028-01-01') $q$,
  'permission denied for function add_detokenisation_log_month',
  'P04 the app role cannot create a month');
RESET ROLE;

SELECT app.must_fail_by($q$ SELECT app.add_detokenisation_log_month(date '2028-01-31') $q$,
  'KLK.PARTITION_NOT_A_MONTH', 'P05 the job given a day that is not the first is refused');
SELECT app.must_pass($q$ SELECT app.add_detokenisation_log_month(date '2028-01-01') $q$,
  'P06 the job, as superuser, adds January 2028');

SET ROLE kalakar_vault_app;
SELECT app.must_pass($q$
  INSERT INTO app.detokenisation_log (detokenisation_id, recorded_at, token,
    token_class, outcome, denial_reason_code, actor, permission_used,
    calling_service, purpose_stated, correlation_id)
  VALUES ('01a1f211-9140-7000-8000-0000000a0003','2028-01-01 00:00:00+05:30',
    'tok_01J8BT9A62Y33FW0MFWTX1M0SM','phone','not_permitted','PRIVACY.NO_GRANT',
    'system:notification.digest','privacy.token.detokenize','SVC-15','digest',
    'req_01J8BT9A62Y33FW0MFWTX1M0P3')
$q$, 'P07 the app role writes to the month the job added');
RESET ROLE;

SET ROLE kalakar_vault_owner;
SELECT app.must_fail_by($q$ DELETE FROM app.detokenisation_log_2028m01 $q$,
  'KLK.APPEND_ONLY_VIOLATION', 'P08 the owner''s DELETE on the job''s month is refused by its guard');
RESET ROLE;

SELECT CASE WHEN bad = 0 AND n = 18
  THEN 'pass  P09 eighteen months, contiguous at IST midnights, owned, guarded ALWAYS and granted'
  ELSE 'FAIL  P09 ' || n || ' months, ' || bad || ' wrong' END
FROM (SELECT count(*) n, count(*) FILTER (WHERE NOT ok) bad FROM (
  SELECT pg_get_expr(c.relpartbound, c.oid) = format('FOR VALUES FROM (%L) TO (%L)',
      m::timestamp AT TIME ZONE 'Asia/Kolkata',
      (m + interval '1 month')::timestamp AT TIME ZONE 'Asia/Kolkata')
    AND c.relowner = 'kalakar_vault_owner'::regrole
    AND EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = c.oid
                 AND t.tgname = c.relname || '_ao' AND t.tgenabled = 'A')
    AND has_table_privilege('kalakar_vault_app', c.oid, 'INSERT')
    AND NOT has_table_privilege('kalakar_vault_app', c.oid, 'DELETE') AS ok
  FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid,
       LATERAL (SELECT to_date(substr(c.relname, 20), 'YYYY"m"MM') m) d
  WHERE i.inhparent = 'app.detokenisation_log'::regclass) x) y;

SELECT CASE WHEN count(*) = 4
  THEN 'pass  P10 the job''s month carries the parent''s four indexes under its own name'
  ELSE 'FAIL  P10 ' || count(*) || ' of the four' END
FROM pg_indexes WHERE schemaname = 'app' AND tablename = 'detokenisation_log_2028m01'
  AND indexname IN ('detokenisation_log_2028m01_pk','detokenisation_log_2028m01_actor_ix',
    'detokenisation_log_2028m01_principal_ix','detokenisation_log_2028m01_denied_ix');

SELECT CASE WHEN bad IS NULL
  THEN 'pass  P11 Gate 4 · no generated name, the job''s month included'
  ELSE 'FAIL  P11 Gate 4 · ' || n || ' generated, e.g. ' || bad END
FROM (SELECT count(*) AS n, min(g.nm) AS bad FROM (
  SELECT c.conname AS nm FROM pg_constraint c
    JOIN pg_namespace ns ON ns.oid = c.connamespace
   WHERE ns.nspname = 'app' AND c.contype IN ('c','u','p','f','x')
     AND c.conname ~ '(_check|_key|_pkey|_fkey|_idx)[0-9]*$'
  UNION ALL
  SELECT i.relname FROM pg_class i JOIN pg_namespace ns ON ns.oid = i.relnamespace
   WHERE ns.nspname = 'app' AND i.relkind IN ('i','I')
     AND i.relname ~ '(_check|_key|_pkey|_fkey|_idx)[0-9]*$') g) x;

-- DM-00 2.5 §14: the pseudonymous class, its key, and the _pid.
SET ROLE kalakar_vault_owner;
SELECT app.must_pass($q$
  INSERT INTO app.retention_class VALUES
   ('pseudonymous','Pseudonymous analytics',0,'erasure_request',false,
    'DM-00 2.5 §14 — no statutory floor; destroyed at erasure',true,DEFAULT)
$q$, 'P12 the pseudonymous class is seeded: no floor, its clock the erasure request');

SELECT app.must_pass($q$
  DO $$ BEGIN
    INSERT INTO app.cmk_register VALUES
     ('0192cc00-0000-7000-8000-0000000000a1','arn:aws:kms:ap-south-1:0:key/psd-2026',
      'pseudonymous',2026,'active',NULL,'2026-08-01T00:00:00Z',NULL,NULL,DEFAULT);
    INSERT INTO app.principal_dek VALUES
     ('0192dd00-0000-7000-8000-0000000000a1','01912f4c-8a31-7c62-9f04-2b7e5d1a6033',
      'pseudonymous','0192cc00-0000-7000-8000-0000000000a1',
      '\x00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff'::bytea,
      'AES-256-GCM','active',NULL,NULL,'2026-08-01T04:30:00Z',NULL,false,DEFAULT);
  END $$
$q$, 'P13 a principal holds one pseudonymous key, wrapped like any other');

SELECT app.must_fail_by($q$
  INSERT INTO app.principal_dek VALUES
   ('0192dd00-0000-7000-8000-0000000000a2','01912f4c-8a31-7c62-9f04-2b7e5d1a6033',
    'pseudonymous','0192cc00-0000-7000-8000-0000000000a1',
    '\x00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff'::bytea,
    'AES-256-GCM','active',NULL,NULL,'2026-08-01T04:30:00Z',NULL,false,DEFAULT)
$q$, 'principal_dek_scope_uq', 'P14 a second pseudonymous key for one principal (a key per purpose) is refused');

SELECT app.must_fail_by($q$
  INSERT INTO app.service_token_grant (service_id, token_class, retention_class,
    may_issue, may_detokenise)
  VALUES ('SVC-19','phone','pseudonymous',true,false)
$q$, 'service_token_grant_not_pseudonymous', 'P15 no service is granted to issue a token under the pseudonymous class');

SELECT app.must_fail_by($q$
  INSERT INTO app.token_mapping (token, mapping_version, principal_id,
    token_class, retention_class, dek_id, ciphertext, nonce, auth_tag,
    issued_by_service, created_at)
  VALUES ('tok_01J8BT9A62Y33FW0MFWTX1M0P6',1,'01912f4c-8a31-7c62-9f04-2b7e5d1a6033',
    'phone','pseudonymous','0192dd00-0000-7000-8000-0000000000a1',
    '\xdead'::bytea,'\x000102030405060708090a0b'::bytea,
    '\x000102030405060708090a0b0c0d0e0f'::bytea,'SVC-20',now())
$q$, 'token_mapping_not_pseudonymous', 'P16 no token is encrypted under the pseudonymous key');

SELECT app.must_pass($q$ SELECT '\xd9213e5b430837b223ee3246c8c91670'::bytea::app.pid $q$,
  'P17 a 16-byte value is a _pid');
SELECT app.must_fail_by($q$
  SELECT '\xd9213e5b430837b223ee3246c8c91670fb'::bytea::app.pid $q$,
  'pid_is_16_bytes', 'P18 seventeen bytes is not a _pid');
SELECT app.must_fail_by($q$ SELECT sha256('x'::bytea)::app.pid $q$,
  'pid_is_16_bytes', 'P19 an uncut HMAC (32 bytes) is not a _pid');

-- The derivation is fully specified: HMAC-SHA-256 (RFC 2104) built here from
-- sha256() alone, over the purpose code in UTF-8, one zero byte and the
-- principal's sixteen UUID bytes, cut to sixteen. The key is a test vector
-- (SHA-256 of 'kalakar _pid test vector'); a real key never leaves SVC-20.
CREATE OR REPLACE FUNCTION pg_temp.t_hmac(k bytea, m bytea) RETURNS bytea
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE ip bytea; op bytea; kk bytea := k || decode(repeat('00', 64 - length(k)), 'hex'); i int;
BEGIN
  ip := kk; op := kk;
  FOR i IN 0..63 LOOP
    ip := set_byte(ip, i, get_byte(kk, i) # 54);
    op := set_byte(op, i, get_byte(kk, i) # 92);
  END LOOP;
  RETURN sha256(op || sha256(ip || m));
END $$;
SELECT CASE WHEN
    substr(pg_temp.t_hmac(sha256('kalakar _pid test vector'::bytea),
      convert_to('marketing', 'UTF8') || '\x00'::bytea
      || decode(replace('01912f4c-8a31-7c62-9f04-2b7e5d1a6033', '-', ''), 'hex')), 1, 16)
      = '\xd9213e5b430837b223ee3246c8c91670'::bytea
  AND substr(pg_temp.t_hmac(sha256('kalakar _pid test vector'::bytea),
      convert_to('transactional', 'UTF8') || '\x00'::bytea
      || decode(replace('01912f4c-8a31-7c62-9f04-2b7e5d1a6033', '-', ''), 'hex')), 1, 16)
      = '\x0d90015a7867d11e2ef982386d450a1d'::bytea
  THEN 'pass  P20 the stated derivation reproduces the known-answer vector, and two purposes share nothing'
  ELSE 'FAIL  P20 the derivation does not reproduce the vector' END;
RESET ROLE;
