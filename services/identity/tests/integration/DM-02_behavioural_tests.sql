-- ============================================================
-- DM-02 · BEHAVIOURAL TESTS
-- Revision 1.1: groups 1–9 are revision 1.0's, unchanged. Group 10 proves the
-- errata; every R refusal names the rule that refuses.
-- ============================================================
\set ON_ERROR_STOP off
SET ROLE kalakar_identity_owner;

CREATE OR REPLACE FUNCTION app.must_fail(sql text, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE sql;
    RAISE WARNING 'FAIL  % — ACCEPTED and should not have been', label;
  EXCEPTION WHEN others THEN RAISE NOTICE 'pass  % [%]', label, left(SQLERRM, 52);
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
    RAISE WARNING 'FAIL  % — REJECTED but should have been accepted [%]', label, left(SQLERRM, 52);
  END;
END $$;

-- ---------- seed ----------
INSERT INTO app.permission VALUES
 ('piece.view','piece','standard',true,'View a piece','active',1,NULL,DEFAULT),
 ('order.view','order','standard',true,'View an order','active',1,NULL,DEFAULT),
 ('payout.release','payout','step_up',false,'Release a payout','active',1,NULL,DEFAULT),
 ('privacy.token.detokenize','privacy','step_up',false,'Read a value','active',1,NULL,DEFAULT),
 ('privacy.erasure.execute','privacy','dual_control',false,'Execute erasure','active',1,NULL,DEFAULT),
 ('system.role.assign','system','step_up',false,'Assign a role','active',1,NULL,DEFAULT);

INSERT INTO app.role VALUES
 ('0194aa00-0000-7000-8000-000000000001','SUPER_ADMIN','All permissions',true,
  'standard','active',NULL,NULL,'2026-08-01T00:00:00Z',DEFAULT),
 ('0194aa00-0000-7000-8000-000000000002','RELAY_WORKER','Outbox relay',false,
  'standard','active',NULL,NULL,'2026-08-01T00:00:00Z',DEFAULT),
 ('0194aa00-0000-7000-8000-000000000003','FINANCE','Payout release',false,
  'standard','active',NULL,NULL,'2026-08-01T00:00:00Z',DEFAULT);

INSERT INTO app.user_account VALUES
 ('0194bb00-0000-7000-8000-000000000001','user_01J8BT9A62Y33FW0MFWTX1M0S1','staff',
  'tok_01J8BT9A62Y33FW0MFWTX1M0E1','\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f01'::bytea,
  NULL,NULL,NULL,'active',NULL,false,0,NULL,NULL,'2026-08-01T00:00:00Z',false,DEFAULT),
 ('0194bb00-0000-7000-8000-000000000002','user_01J8BT9A62Y33FW0MFWTX1M0S2','staff',
  'tok_01J8BT9A62Y33FW0MFWTX1M0E2','\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f02'::bytea,
  NULL,NULL,NULL,'active',NULL,false,0,NULL,NULL,'2026-08-01T00:00:00Z',false,DEFAULT),
 ('0194bb00-0000-7000-8000-000000000009','user_01J8BT9A62Y33FW0MFWTX1M0S9','system',
  NULL,NULL,NULL,NULL,NULL,'active',NULL,true,0,NULL,NULL,'2026-08-01T00:00:00Z',false,DEFAULT);

-- No seed row: the counter cannot exist at zero (its CHECK forbids it), so
-- the first SUPER_ADMIN assignment must create it. That is the bootstrap.

\echo ''
\echo '=== GROUP 1 · The machine elevation guard (DM-00 open item 1) ==='

SELECT app.must_pass($q$
  INSERT INTO app.role_permission VALUES
   ('0194aa00-0000-7000-8000-000000000002','order.view','standard',NULL,now(),DEFAULT)
$q$, 'a standard permission joins the relay role');

SELECT app.must_pass($q$
  INSERT INTO app.role_assignment VALUES
   ('0194cc00-0000-7000-8000-000000000001','0194bb00-0000-7000-8000-000000000009',
    '0194aa00-0000-7000-8000-000000000002',true,'standard',NULL,'active',NULL,now(),NULL,false,DEFAULT)
$q$, 'the system principal may hold a standard-only role');

SELECT app.must_pass($q$
  INSERT INTO app.role_permission VALUES
   ('0194aa00-0000-7000-8000-000000000003','payout.release','step_up',NULL,now(),DEFAULT)
$q$, 'a step-up permission joins the finance role');

SELECT app.must_fail($q$
  INSERT INTO app.role_assignment VALUES
   ('0194cc00-0000-7000-8000-000000000002','0194bb00-0000-7000-8000-000000000009',
    '0194aa00-0000-7000-8000-000000000003',true,'step_up',NULL,'active',NULL,now(),NULL,false,DEFAULT)
$q$, 'the system principal CANNOT hold a step-up role');

SELECT app.must_fail($q$
  INSERT INTO app.role_assignment VALUES
   ('0194cc00-0000-7000-8000-000000000003','0194bb00-0000-7000-8000-000000000009',
    '0194aa00-0000-7000-8000-000000000003',true,'standard',NULL,'active',NULL,now(),NULL,false,DEFAULT)
$q$, 'nor by claiming the role is standard — the composite FK refuses the lie');

SELECT app.must_fail($q$
  INSERT INTO app.role_assignment VALUES
   ('0194cc00-0000-7000-8000-000000000004','0194bb00-0000-7000-8000-000000000009',
    '0194aa00-0000-7000-8000-000000000003',false,'step_up',NULL,'active',NULL,now(),NULL,false,DEFAULT)
$q$, 'nor by claiming the user is human — the other composite FK refuses that too');

-- The escalation-by-editing attack: give the machine a harmless role, then add
-- a step-up permission to that role afterwards.
SELECT app.must_fail($q$
  INSERT INTO app.role_permission VALUES
   ('0194aa00-0000-7000-8000-000000000002','privacy.token.detokenize','step_up',NULL,now(),DEFAULT)
$q$, 'ESCALATION BLOCKED: adding a step-up permission to a role a machine holds');

SELECT app.must_fail($q$
  INSERT INTO app.direct_grant VALUES
   ('0194dd00-0000-7000-8000-000000000001','0194bb00-0000-7000-8000-000000000009',
    'payout.release','step_up',true,'0194bb00-0000-7000-8000-000000000001',
    'needed for the automated payout run','active',NULL,now(),NULL,NULL,DEFAULT)
$q$, 'the direct-grant back door is closed too');

\echo ''
\echo '=== GROUP 2 · The SUPER_ADMIN floor ==='

SELECT app.must_pass($q$
  INSERT INTO app.role_assignment VALUES
   ('0194cc00-0000-7000-8000-000000000010','0194bb00-0000-7000-8000-000000000001',
    '0194aa00-0000-7000-8000-000000000001',false,'standard',NULL,'active',NULL,now(),NULL,false,DEFAULT)
$q$, 'first SUPER_ADMIN assigned; the counter reaches one');

SELECT app.must_pass($q$
  INSERT INTO app.role_assignment VALUES
   ('0194cc00-0000-7000-8000-000000000011','0194bb00-0000-7000-8000-000000000002',
    '0194aa00-0000-7000-8000-000000000001',false,'standard',NULL,'active',NULL,now(),NULL,false,DEFAULT)
$q$, 'second SUPER_ADMIN assigned; the counter reaches two');

SELECT app.must_pass($q$
  UPDATE app.role_assignment SET status='revoked', revoked_at=now(),
    status_reason_code='SYSTEM.ROLE_REVOKED'
  WHERE assignment_id='0194cc00-0000-7000-8000-000000000011'
$q$, 'revoking the second is allowed — one remains');

SELECT app.must_fail($q$
  UPDATE app.role_assignment SET status='revoked', revoked_at=now(),
    status_reason_code='SYSTEM.ROLE_REVOKED'
  WHERE assignment_id='0194cc00-0000-7000-8000-000000000010'
$q$, 'revoking the LAST SUPER_ADMIN is refused');

SELECT app.must_fail($q$
  DELETE FROM app.role_assignment
  WHERE assignment_id='0194cc00-0000-7000-8000-000000000010'
$q$, 'and deleting the row instead is refused as well');

SELECT app.must_fail($q$
  UPDATE app.role SET status='retired', status_reason_code='SYSTEM.ROLE_RETIRED'
  WHERE role_name='SUPER_ADMIN'
$q$, 'a bootstrap role cannot be retired');

\echo ''
\echo '=== GROUP 3 · Credentials, MFA and sessions ==='

SELECT app.must_fail($q$
  INSERT INTO app.credential VALUES
   ('0194ee00-0000-7000-8000-000000000001','0194bb00-0000-7000-8000-000000000001',
    'argon2id','$argon2id$x',4096,1,1,false,'active',NULL,now(),NULL,DEFAULT)
$q$, 'argon2id parameters below the OWASP floor are refused');

SELECT app.must_pass($q$
  INSERT INTO app.credential VALUES
   ('0194ee00-0000-7000-8000-000000000001','0194bb00-0000-7000-8000-000000000001',
    'argon2id','$argon2id$x',19456,2,1,false,'active',NULL,now(),NULL,DEFAULT)
$q$, 'parameters at the floor are accepted');

SELECT app.must_fail($q$
  INSERT INTO app.credential VALUES
   ('0194ee00-0000-7000-8000-000000000002','0194bb00-0000-7000-8000-000000000001',
    'argon2id','$argon2id$y',19456,2,1,false,'active',NULL,now(),NULL,DEFAULT)
$q$, 'a second active password for one user is refused');

SELECT app.must_fail($q$
  INSERT INTO app.mfa_enrolment VALUES
   ('0194ff00-0000-7000-8000-000000000001','0194bb00-0000-7000-8000-000000000001',
    'totp','Authenticator',NULL,NULL,NULL,NULL,NULL,'active',NULL,now(),NULL,DEFAULT)
$q$, 'a TOTP enrolment with no secret reference is refused');

SELECT app.must_fail($q$
  INSERT INTO app.mfa_enrolment VALUES
   ('0194ff00-0000-7000-8000-000000000002','0194bb00-0000-7000-8000-000000000001',
    'webauthn','YubiKey','secretsmanager://totp/abc',NULL,NULL,NULL,NULL,'active',NULL,now(),NULL,DEFAULT)
$q$, 'a passkey carrying a TOTP secret is refused as a confused factor');

SELECT app.must_pass($q$
  INSERT INTO app.mfa_enrolment VALUES
   ('0194ff00-0000-7000-8000-000000000003','0194bb00-0000-7000-8000-000000000001',
    'webauthn','YubiKey',NULL,'\xdeadbeef'::bytea,'\xcafe'::bytea,0,NULL,'active',NULL,now(),NULL,DEFAULT)
$q$, 'a well-formed passkey enrolment is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.session VALUES
   ('0195aa00-0000-7000-8000-000000000001','0194bb00-0000-7000-8000-000000000001',
    '0194bb00-0000-7000-8000-000000000001','admin_console','password_totp',
    NULL,NULL,NULL,'active',NULL,NULL,NULL,now(),now(),now()+interval '8 hours',NULL,false,DEFAULT)
$q$, 'a session acting on behalf of itself is refused');

SELECT app.must_fail($q$
  INSERT INTO app.session VALUES
   ('0195aa00-0000-7000-8000-000000000002','0194bb00-0000-7000-8000-000000000001',
    NULL,'admin_console','password_totp',NULL,NULL,NULL,'active',NULL,
    now()+interval '15 minutes',NULL,now(),now(),now()+interval '8 hours',NULL,false,DEFAULT)
$q$, 'an elevation that names no factor is refused');

SELECT app.must_pass($q$
  INSERT INTO app.session VALUES
   ('0195aa00-0000-7000-8000-000000000002','0194bb00-0000-7000-8000-000000000001',
    NULL,'admin_console','password_totp',NULL,NULL,NULL,'active',NULL,
    now()+interval '15 minutes','webauthn',now(),now(),now()+interval '8 hours',NULL,false,DEFAULT)
$q$, 'an elevation naming its factor is accepted');

\echo ''
\echo '=== GROUP 4 · Refresh token families ==='

SELECT app.must_pass($q$
  INSERT INTO app.refresh_token VALUES
   ('0195bb00-0000-7000-8000-000000000001','0195cc00-0000-7000-8000-000000000001',
    '0195aa00-0000-7000-8000-000000000002',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f01'::bytea,
    1,'active',NULL,now(),now()+interval '30 days',NULL,DEFAULT)
$q$, 'generation 1 issued');

SELECT app.must_fail($q$
  INSERT INTO app.refresh_token VALUES
   ('0195bb00-0000-7000-8000-000000000002','0195cc00-0000-7000-8000-000000000001',
    '0195aa00-0000-7000-8000-000000000002',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f02'::bytea,
    2,'active',NULL,now(),now()+interval '30 days',NULL,DEFAULT)
$q$, 'two live tokens in one family are refused — rotation must consume first');

SELECT app.must_pass($q$
  UPDATE app.refresh_token SET status='consumed', consumed_at=now()
  WHERE refresh_token_id='0195bb00-0000-7000-8000-000000000001'
$q$, 'generation 1 consumed');

SELECT app.must_pass($q$
  INSERT INTO app.refresh_token VALUES
   ('0195bb00-0000-7000-8000-000000000002','0195cc00-0000-7000-8000-000000000001',
    '0195aa00-0000-7000-8000-000000000002',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f02'::bytea,
    2,'active',NULL,now(),now()+interval '30 days',NULL,DEFAULT)
$q$, 'generation 2 now issues cleanly');

SELECT app.must_fail($q$
  INSERT INTO app.refresh_token VALUES
   ('0195bb00-0000-7000-8000-000000000003','0195cc00-0000-7000-8000-000000000001',
    '0195aa00-0000-7000-8000-000000000002',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f03'::bytea,
    2,'active',NULL,now(),now()+interval '30 days',NULL,DEFAULT)
$q$, 'a replayed generation number is refused');

\echo ''
\echo '=== GROUP 5 · Invitations and ceremonies ==='

SELECT app.must_fail($q$
  INSERT INTO app.invitation VALUES
   ('0195dd00-0000-7000-8000-000000000001','tok_01J8BT9A62Y33FW0MFWTX1M0E3',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f03'::bytea,
    '0194aa00-0000-7000-8000-000000000003',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f04'::bytea,
    '0194bb00-0000-7000-8000-000000000001',NULL,'pending',NULL,
    now(),now()+interval '30 days',NULL,NULL,NULL,false,DEFAULT)
$q$, 'an invitation valid for 30 days is refused — 48 hours is the ceiling');

SELECT app.must_pass($q$
  INSERT INTO app.invitation VALUES
   ('0195dd00-0000-7000-8000-000000000001','tok_01J8BT9A62Y33FW0MFWTX1M0E3',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f03'::bytea,
    '0194aa00-0000-7000-8000-000000000003',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f04'::bytea,
    '0194bb00-0000-7000-8000-000000000001',NULL,'pending',NULL,
    now(),now()+interval '48 hours',NULL,NULL,NULL,false,DEFAULT)
$q$, 'a 48-hour invitation is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.dual_control_request VALUES
   ('0195ee00-0000-7000-8000-000000000001','payout.release','step_up','po_x',
    '0194bb00-0000-7000-8000-000000000001',NULL,'pending',NULL,
    'release the stuck payout run',now(),now()+interval '1 hour',NULL,NULL,DEFAULT)
$q$, 'routing a step-up permission through dual control is refused');

SELECT app.must_pass($q$
  INSERT INTO app.dual_control_request VALUES
   ('0195ee00-0000-7000-8000-000000000001','privacy.erasure.execute','dual_control','dsar_x',
    '0194bb00-0000-7000-8000-000000000001',NULL,'pending',NULL,
    'data principal erasure request received',now(),now()+interval '1 hour',NULL,NULL,DEFAULT)
$q$, 'a genuine dual-control request is accepted');

SELECT app.must_fail($q$
  UPDATE app.dual_control_request
  SET state='approved', approved_by='0194bb00-0000-7000-8000-000000000001',
      decided_at=now(), approver_step_up_at=now()
  WHERE dc_request_id='0195ee00-0000-7000-8000-000000000001'
$q$, 'self-approval is refused');

SELECT app.must_fail($q$
  UPDATE app.dual_control_request
  SET state='approved', approved_by='0194bb00-0000-7000-8000-000000000002', decided_at=now()
  WHERE dc_request_id='0195ee00-0000-7000-8000-000000000001'
$q$, 'approval without the approver re-authenticating is refused');

SELECT app.must_pass($q$
  UPDATE app.dual_control_request
  SET state='approved', approved_by='0194bb00-0000-7000-8000-000000000002',
      decided_at=now(), approver_step_up_at=now()
  WHERE dc_request_id='0195ee00-0000-7000-8000-000000000001'
$q$, 'a distinct, step-up-verified approver is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.break_glass_session VALUES
   ('0195ff00-0000-7000-8000-000000000001','0194bb00-0000-7000-8000-000000000001',
    '0195aa00-0000-7000-8000-000000000002','payout.release','asdf',NULL,NULL,
    now(),now()+interval '15 minutes',NULL,0,DEFAULT)
$q$, 'a break-glass window opened with a token reason is refused');

SELECT app.must_fail($q$
  INSERT INTO app.break_glass_session VALUES
   ('0195ff00-0000-7000-8000-000000000002','0194bb00-0000-7000-8000-000000000001',
    '0195aa00-0000-7000-8000-000000000002','payout.release',
    'Payout run 4812 stuck after gateway timeout; releasing manually',NULL,NULL,
    now(),now()+interval '4 hours',NULL,0,DEFAULT)
$q$, 'a four-hour break-glass window is refused — fifteen minutes is the ceiling');

SELECT app.must_pass($q$
  INSERT INTO app.break_glass_session VALUES
   ('0195ff00-0000-7000-8000-000000000002','0194bb00-0000-7000-8000-000000000001',
    '0195aa00-0000-7000-8000-000000000002','payout.release',
    'Payout run 4812 stuck after gateway timeout; releasing manually',NULL,NULL,
    now(),now()+interval '15 minutes',NULL,0,DEFAULT)
$q$, 'a properly bounded, properly justified window is accepted');

\echo ''
\echo '=== GROUP 6 · Scope and the permission catalogue ==='

SELECT app.must_fail($q$
  INSERT INTO app.assignment_scope VALUES
   ('0196aa00-0000-7000-8000-000000000001','0194cc00-0000-7000-8000-000000000010',
    'value_ceiling',NULL,NULL,500000,NULL,DEFAULT)
$q$, 'a value ceiling with no currency is refused (DM-00 §08)');

SELECT app.must_pass($q$
  INSERT INTO app.assignment_scope VALUES
   ('0196aa00-0000-7000-8000-000000000001','0194cc00-0000-7000-8000-000000000010',
    'value_ceiling',NULL,NULL,500000,'INR',DEFAULT)
$q$, 'a ₹5,000 ceiling in minor units with a currency is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.assignment_scope VALUES
   ('0196aa00-0000-7000-8000-000000000002','0194cc00-0000-7000-8000-000000000010',
    'cluster','0196bb00-0000-7000-8000-000000000001',
    '0196bb00-0000-7000-8000-000000000002',NULL,NULL,DEFAULT)
$q$, 'a scope row carrying two payloads is refused');

SELECT app.must_fail($q$
  INSERT INTO app.permission VALUES
   ('piece.destroy','order','standard',false,'Mismatched group','active',1,NULL,DEFAULT)
$q$, 'a permission whose key does not match its group is refused');

SELECT app.must_fail($q$
  INSERT INTO app.permission VALUES
   ('payout.auto_release','payout','step_up',true,'Machine step-up','active',1,NULL,DEFAULT)
$q$, 'a machine-eligible step-up permission is refused at the catalogue');

\echo ''
\echo '=== GROUP 7 · Auth audit ==='

SELECT app.must_fail($q$
  INSERT INTO app.auth_event VALUES
   ('2026-08-07T10:00:00Z','019fdbaa-5100-7000-8000-000000000001',NULL,'login','failure',
    NULL,'password_totp',NULL,NULL,NULL,false,'req_01J8BT9A62Y33FW0MFWTX1M0SM',false)
$q$, 'a failed login with no reason code is refused');

SELECT app.must_pass($q$
  INSERT INTO app.auth_event VALUES
   ('2026-08-07T10:00:00Z','019fdbaa-5100-7000-8000-000000000001',NULL,'login','failure',
    'AUTH.BAD_CREDENTIALS','password_totp',NULL,NULL,NULL,false,'req_01J8BT9A62Y33FW0MFWTX1M0SM',false)
$q$, 'a reasoned failure is accepted, with no user_id — the account may not exist');

SELECT app.must_fail($q$
  UPDATE app.auth_event SET outcome='success'
$q$, 'the auth log cannot be edited through the parent');

SELECT app.must_fail($q$
  DELETE FROM app.auth_event_2026m08
$q$, 'nor through a partition');

\echo ''
\echo '=== GROUP 8 · Grants ==='
RESET ROLE;
SET ROLE kalakar_identity_app;
SELECT app.must_fail($q$ DELETE FROM app.auth_event $q$,
  'app role cannot DELETE from the auth log');
SELECT app.must_fail($q$ UPDATE app.permission SET sensitivity='standard' $q$,
  'app role cannot rewrite the permission catalogue');
SELECT app.must_pass($q$ DELETE FROM app.outbox WHERE status='sent' $q$,
  'app role CAN purge the outbox');

RESET ROLE;
\echo ''
\echo '=== GROUP 9 · Structural gates ==='
SELECT CASE WHEN count(*)=0 THEN 'pass  every app table owned by kalakar_identity_owner'
  ELSE 'FAIL  '||count(*)||' wrongly owned' END
FROM pg_tables WHERE schemaname='app' AND tableowner<>'kalakar_identity_owner';

SELECT CASE WHEN count(*)=0
  THEN 'pass  every append-only relation, parents included, carries ENABLE ALWAYS'
  ELSE 'FAIL  '||count(*)||' missing guards: '||string_agg(relname,', ') END
FROM (
  SELECT c.relname, c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='app' AND (c.relname IN ('auth_event','processed_event')
    OR c.oid IN (SELECT i.inhrelid FROM pg_inherits i JOIN pg_class pp ON pp.oid=i.inhparent
                 WHERE pp.relname IN ('auth_event','processed_event')))
) f
WHERE NOT EXISTS (SELECT 1 FROM pg_trigger t
                  WHERE t.tgrelid=f.oid AND t.tgenabled='A' AND NOT t.tgisinternal);

SELECT CASE WHEN active_count >= 1
  THEN 'pass  the SUPER_ADMIN floor holds at '||active_count
  ELSE 'FAIL  floor breached' END FROM app.super_admin_floor;

\echo ''
\echo '=== GROUP 10 · Revision 1.1 — the errata ==='
SET ROLE kalakar_identity_owner;

-- DM-00 1.6 §15: the dedup table deduplicates.
SELECT app.must_pass($q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic)
    VALUES ('identity.artisan','01a1c3b8-5540-7000-8000-0000000ee101',
      'ArtisanVerified','kalakar.supply.artisan.v1') ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic)
    VALUES ('identity.artisan','01a1c3b8-5540-7000-8000-0000000ee101',
      'ArtisanVerified','kalakar.supply.artisan.v1') ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $$
$q$, 'R01 a redelivered ArtisanVerified is suppressed, with no processed_at');

SELECT app.must_pass($q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic, processed_at)
    VALUES ('identity.artisan','01a1c3b8-5540-7000-8000-0000000ee102',
      'ArtisanVerified','kalakar.supply.artisan.v1','2026-11-10 10:00:00+05:30')
    ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic, processed_at)
    VALUES ('identity.artisan','01a1c3b8-5540-7000-8000-0000000ee102',
      'ArtisanVerified','kalakar.supply.artisan.v1','2026-11-10 10:00:07+05:30')
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $$
$q$, 'R02 a redelivery stamped seven seconds later still conflicts');

SELECT app.must_fail_by($q$
  INSERT INTO app.processed_event (consumer_group, event_id, event_type,
    source_topic)
  VALUES ('identity.artisan','01a1c3b8-5540-4000-8000-0000000ee103',
    'ArtisanVerified','kalakar.supply.artisan.v1')
$q$, 'processed_event_uuidv7', 'R03 an event id that is not UUIDv7 is refused');

SELECT app.must_fail_by($q$
  UPDATE app.processed_event_2026m11 SET event_type = 'x'
$q$, 'KLK.APPEND_ONLY_VIOLATION', 'R04 a dedup row cannot be edited through its partition');

-- DM-00 2.2 §15: the outbox writes this service's own audit event.
SELECT app.must_pass($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('audit_record','audit_01JQ8Z9K2M3N4P5Q6R7S8T9V01',
    '01a1c3b8-5540-7000-8000-0000000dd101','AuditRecorded',
    'kalakar.platform.audit.v1','{"schema_version":1}'::jsonb)
$q$, 'R05 the outbox admits AuditRecorded on the audit topic');

SELECT app.must_fail_by($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('user_account','user_01J8BT9A62Y33FW0MFWTX1M0S1',
    '01a1c3b8-5540-7000-8000-0000000dd102','RoleGranted',
    'kalakar.platform.audit.v1','{}'::jsonb)
$q$, 'outbox_topic', 'R06 an identity event on the audit topic is refused');

SELECT app.must_fail_by($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('audit_record','audit_01JQ8Z9K2M3N4P5Q6R7S8T9V02',
    '01a1c3b8-5540-7000-8000-0000000dd103','AuditRecorded',
    'kalakar.identity.user.v1','{}'::jsonb)
$q$, 'outbox_event_type', 'R07 AuditRecorded on the identity topic is refused');

SELECT app.must_fail_by($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('audit_record','audit_81JQ8Z9K2M3N4P5Q6R7S8T9V03',
    '01a1c3b8-5540-7000-8000-0000000dd104','AuditRecorded',
    'kalakar.platform.audit.v1','{}'::jsonb)
$q$, 'outbox_topic', 'R08 an audit key that decodes to no UUID (first character 8) is refused');

-- DM-18 §13: every identity event is keyed by the user's display ID.
SELECT app.must_fail_by($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('user_account','0194bb00-0000-7000-8000-000000000001',
    '01a1c3b8-5540-7000-8000-0000000dd105','UserRegistered',
    'kalakar.identity.user.v1','{}'::jsonb)
$q$, 'outbox_key_form', 'R09 a registration keyed by a bare internal key is refused');

SELECT app.must_pass($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('user_account','user_01J8BT9A62Y33FW0MFWTX1M0S1',
    '01a1c3b8-5540-7000-8000-0000000dd106','UserRegistered',
    'kalakar.identity.user.v1','{}'::jsonb)
$q$, 'R10 a registration keyed by user_ is accepted');

SELECT app.must_fail_by($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('role_assignment','user_01J8BT9A62Y33FW0MFWTX1M0S1',
    '01a1c3b8-5540-7000-8000-0000000dd107','RoleGranted',
    'kalakar.identity.user.v1','{}'::jsonb)
$q$, 'outbox_key_form', 'R11 a role grant whose aggregate is the assignment, not the user, is refused');

SELECT app.must_fail_by($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('user_account','user_81J8BT9A62Y33FW0MFWTX1M0S1',
    '01a1c3b8-5540-7000-8000-0000000dd108','StepUpPerformed',
    'kalakar.identity.user.v1','{}'::jsonb)
$q$, 'outbox_key_form', 'R12 a user key that decodes to no UUID (first character 8) is refused');

-- DM-00 §04: the error a developer meets names a constraint this document declares.
SELECT app.must_fail_by($q$
  INSERT INTO app.permission VALUES
   ('piece.edit','order','standard',true,'Edit a piece','active',1,NULL,DEFAULT)
$q$, 'permission_group_is_key_prefix',
  'R13 a permission filed under another group names permission_group_is_key_prefix');

SELECT app.must_fail_by($q$
  INSERT INTO app.auth_event VALUES
   ('2026-08-07T10:00:00Z','019fdbaa-5100-7000-8000-000000000001',NULL,'login','failure',
    'AUTH.BAD_CREDENTIALS','password_totp',NULL,NULL,NULL,false,'req_01J8BT9A62Y33FW0MFWTX1M0SM',false)
$q$, 'auth_event_2026m08_pk"', 'R14 a duplicate auth row names auth_event_2026m08_pk');

SELECT app.must_fail_by($q$
  INSERT INTO app.processed_event (consumer_group, event_id, event_type,
    source_topic)
  VALUES ('identity.artisan','01a1c3b8-5540-7000-8000-0000000ee101',
    'ArtisanVerified','kalakar.supply.artisan.v1')
$q$, 'processed_event_2026m11_pk"', 'R15 a duplicate consumption names processed_event_2026m11_pk');
RESET ROLE;

-- The app role dedups a consumed event as a consumer writes it.
SET ROLE kalakar_identity_app;
SELECT app.must_pass($q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic)
    VALUES ('identity.artisan','01a1c3b8-5540-7000-8000-0000000ee201',
      'ArtisanVerified','kalakar.supply.artisan.v1') ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic)
    VALUES ('identity.artisan','01a1c3b8-5540-7000-8000-0000000ee201',
      'ArtisanVerified','kalakar.supply.artisan.v1') ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $$
$q$, 'R16 the app role dedups a redelivered ArtisanVerified');
RESET ROLE;

-- DM-00 2.3 §11, Gate 4: no generated name, numbered clones included.
SELECT CASE WHEN bad IS NULL
  THEN 'pass  R17 Gate 4 · no generated constraint or index name'
  ELSE 'FAIL  R17 Gate 4 · ' || n || ' generated, e.g. ' || bad END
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
  THEN 'pass  R18 seventeen monthly dedup partitions, August 2026 to December 2027'
  ELSE 'FAIL  R18 ' || count(*) || ' dedup partitions' END
FROM pg_inherits WHERE inhparent = 'app.processed_event'::regclass;

\echo ''
\echo '=== GROUP 11 · Revision 1.2 — the auth log keyed by its own UUIDv7 ==='
-- DM-00 2.5 §11: auth_event is partitioned by the row's UUIDv7, keyed by the ID
-- alone, and holds its instant to the ID's millisecond. Every S refusal names
-- the rule that refuses. app.t_v7 mints the UUIDv7 a service mints: the
-- instant's millisecond, version 7, a fixed tail.
SET ROLE kalakar_identity_owner;
CREATE OR REPLACE FUNCTION app.t_v7(t timestamptz, tail text) RETURNS uuid
LANGUAGE sql IMMUTABLE AS $$
  SELECT (lpad(to_hex(floor(extract(epoch FROM t) * 1000)::bigint), 12, '0')
          || '7000' || '8000' || tail)::uuid
$$;
RESET ROLE;

SET ROLE kalakar_identity_app;
SELECT app.must_pass($q$
  DO $$ DECLARE t timestamptz := clock_timestamp(); BEGIN
    INSERT INTO app.auth_event VALUES
     (t, app.t_v7(t,'00000000a001'),NULL,'login','success',NULL,'password_totp',
      NULL,NULL,NULL,false,'req_01J8BT9A62Y33FW0MFWTX1M0SN',false);
  END $$
$q$, 'S01 a login today is recorded by the app role');

SELECT app.must_pass($q$
  INSERT INTO app.auth_event VALUES
   ('2026-11-19 10:00:00.123+05:30',
    app.t_v7('2026-11-19 10:00:00.123+05:30','00000000a002'),NULL,'login',
    'success',NULL,'password_totp',NULL,NULL,NULL,false,
    'req_01J8BT9A62Y33FW0MFWTX1M0SP',false)
$q$, 'S02a a login at 10:00:00.123 IST on 19 November 2026 is recorded');

SELECT app.must_fail_by($q$
  INSERT INTO app.auth_event VALUES
   ('2026-11-19 10:00:00.123+05:30',
    app.t_v7('2026-11-19 10:00:00.123+05:30','00000000a002'),NULL,'login',
    'success',NULL,'password_totp',NULL,NULL,NULL,false,
    'req_01J8BT9A62Y33FW0MFWTX1M0SP',false)
$q$, 'auth_event_2026m11_pk"', 'S02 a retried event with the same ID is refused by the month''s key');

SELECT app.must_fail_by($q$
  INSERT INTO app.auth_event VALUES
   ('2026-11-19 10:00:07.123+05:30',
    app.t_v7('2026-11-19 10:00:00.123+05:30','00000000a002'),NULL,'login',
    'success',NULL,'password_totp',NULL,NULL,NULL,false,
    'req_01J8BT9A62Y33FW0MFWTX1M0SP',false)
$q$, 'auth_event_id_is_occurrence', 'S03 the same ID stamped seven seconds later is refused');

SELECT app.must_fail_by($q$
  INSERT INTO app.auth_event (auth_event_id, event_type, outcome, correlation_id)
  VALUES (app.t_v7('2026-11-19 10:00:01+05:30','00000000a003'),'logout',
          'success','req_01J8BT9A62Y33FW0MFWTX1M0SQ')
$q$, 'null value in column "recorded_at"', 'S04 an event with no instant is refused; the clock no longer supplies one');

SELECT app.must_fail_by($q$
  INSERT INTO app.auth_event VALUES
   ('2026-11-19 10:00:02+05:30',
    replace(app.t_v7('2026-11-19 10:00:02+05:30','00000000a004')::text,
            '-7000-','-4000-')::uuid,NULL,'logout','success',NULL,NULL,NULL,NULL,
    NULL,false,'req_01J8BT9A62Y33FW0MFWTX1M0SR',false)
$q$, 'auth_event_id_is_v7', 'S05 an ID that is not UUIDv7 is refused');

SELECT app.must_pass($q$
  INSERT INTO app.auth_event VALUES
   ('2027-12-31 23:59:59.999+05:30',
    app.t_v7('2027-12-31 23:59:59.999+05:30','00000000a005'),NULL,'logout',
    'success',NULL,NULL,NULL,NULL,NULL,false,'req_01J8BT9A62Y33FW0MFWTX1M0SS',false)
$q$, 'S06 the last millisecond of December 2027 IST is accepted');

SELECT app.must_fail_by($q$
  INSERT INTO app.auth_event VALUES
   ('2028-01-01 00:00:00+05:30',
    app.t_v7('2028-01-01 00:00:00+05:30','00000000a006'),NULL,'logout',
    'success',NULL,NULL,NULL,NULL,NULL,false,'req_01J8BT9A62Y33FW0MFWTX1M0ST',false)
$q$, 'no partition of relation "auth_event"', 'S07 January 2028 has no month until the job adds it');

SELECT app.must_fail_by($q$ SELECT app.add_auth_event_month(date '2028-01-01') $q$,
  'permission denied for function add_auth_event_month',
  'S08 the app role cannot create a month');
RESET ROLE;

-- The scheduled job (DM-00 §24) may run as a superuser.
SELECT app.must_fail_by($q$ SELECT app.add_auth_event_month(date '2028-01-15') $q$,
  'KLK.PARTITION_NOT_A_MONTH', 'S09 the job given a day that is not the first is refused');
SELECT app.must_pass($q$ SELECT app.add_auth_event_month(date '2028-01-01') $q$,
  'S10 the job, as superuser, adds January 2028');

SET ROLE kalakar_identity_app;
SELECT app.must_pass($q$
  INSERT INTO app.auth_event VALUES
   ('2028-01-01 00:00:00+05:30',
    app.t_v7('2028-01-01 00:00:00+05:30','00000000a006'),NULL,'logout',
    'success',NULL,NULL,NULL,NULL,NULL,false,'req_01J8BT9A62Y33FW0MFWTX1M0ST',false)
$q$, 'S11 the app role writes to the month the job added');
RESET ROLE;

SET ROLE kalakar_identity_owner;
SELECT app.must_fail_by($q$ DELETE FROM app.auth_event_2028m01 $q$,
  'KLK.APPEND_ONLY_VIOLATION', 'S12 the owner''s DELETE on the job''s month is refused by its guard');
RESET ROLE;

-- Catalogue: every month, the job's included.
SELECT CASE WHEN bad = 0 AND n = 18
  THEN 'pass  S13 eighteen months, contiguous at IST midnights, owned, guarded ALWAYS and granted'
  ELSE 'FAIL  S13 ' || n || ' months, ' || bad || ' wrong' END
FROM (SELECT count(*) n, count(*) FILTER (WHERE NOT ok) bad FROM (
  SELECT c.relname,
    pg_get_expr(c.relpartbound, c.oid) = format('FOR VALUES FROM (%L) TO (%L)',
      app.uuidv7_floor(m::timestamp AT TIME ZONE 'Asia/Kolkata'),
      app.uuidv7_floor((m + interval '1 month')::timestamp AT TIME ZONE 'Asia/Kolkata'))
    AND c.relowner = 'kalakar_identity_owner'::regrole
    AND EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = c.oid
                 AND t.tgname = c.relname || '_ao' AND t.tgenabled = 'A')
    AND has_table_privilege('kalakar_identity_app', c.oid, 'INSERT')
    AND NOT has_table_privilege('kalakar_identity_app', c.oid, 'DELETE') AS ok
  FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid,
       LATERAL (SELECT to_date(substr(c.relname, 12), 'YYYY"m"MM') m) d
  WHERE i.inhparent = 'app.auth_event'::regclass) x) y;

SELECT CASE WHEN pg_get_partkeydef('app.auth_event'::regclass) = 'RANGE (auth_event_id)'
         AND pg_get_constraintdef(c.oid) = 'PRIMARY KEY (auth_event_id)'
         AND NOT EXISTS (SELECT 1 FROM information_schema.columns
                          WHERE table_schema = 'app' AND table_name = 'auth_event'
                            AND column_default IS NOT NULL
                            AND column_name = 'recorded_at')
  THEN 'pass  S14 the partition key and the primary key are the ID; recorded_at has no default'
  ELSE 'FAIL  S14 ' || pg_get_partkeydef('app.auth_event'::regclass) END
FROM pg_constraint c WHERE c.conname = 'auth_event_pk';

SELECT CASE WHEN bad IS NULL
  THEN 'pass  S15 Gate 4 · no generated name, the job''s month included'
  ELSE 'FAIL  S15 Gate 4 · ' || n || ' generated, e.g. ' || bad END
FROM (SELECT count(*) AS n, min(g.nm) AS bad FROM (
  SELECT c.conname AS nm FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace ns ON ns.oid = t.relnamespace
   WHERE ns.nspname = 'app' AND c.contype IN ('c','u','p','f','x')
     AND c.conname ~ '(_check|_key|_pkey|_fkey|_idx)[0-9]*$'
  UNION ALL
  SELECT i.relname FROM pg_class i JOIN pg_namespace ns ON ns.oid = i.relnamespace
   WHERE ns.nspname = 'app' AND i.relkind IN ('i','I')
     AND i.relname ~ '(_check|_key|_pkey|_fkey|_idx)[0-9]*$') g) x;

SELECT CASE WHEN count(*) = 4
  THEN 'pass  S16 the job''s month carries the parent''s four indexes under its own name'
  ELSE 'FAIL  S16 ' || count(*) || ' of the four' END
FROM pg_indexes WHERE schemaname = 'app' AND tablename = 'auth_event_2028m01'
  AND indexname IN ('auth_event_2028m01_pk','auth_event_2028m01_user_ix',
                    'auth_event_2028m01_failure_ix','auth_event_2028m01_reuse_ix');
