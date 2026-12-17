-- ============================================================
-- DM-01 · BEHAVIOURAL TESTS · revision 1.3 (decision 0101)
-- Run after DM-01_behavioural_tests.sql, in the same database, on a schema with
-- DM-01_migration_v1_3.sql applied. Revision 1.2's ninety-two pass unchanged before it; these
-- ten prove a buyer's read of their own value. Every fixture is its own, recorded in March
-- 2027, so nothing here depends on the earlier suite's rows or on today's date.
-- ============================================================
\set ON_ERROR_STOP off
SET ROLE kalakar_vault_owner;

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

-- Two buyers, A and B, and an artisan C, each with their own subject.
INSERT INTO app.principal (principal_id, subject_type, subject_ref, status, first_seen_at)
  VALUES
  ('019d0101-0000-7000-8000-00000000000a', 'buyer', '019d0102-0000-7000-8000-00000000000a',
   'active', '2027-03-01T04:30:00Z'),
  ('019d0101-0000-7000-8000-00000000000b', 'buyer', '019d0102-0000-7000-8000-00000000000b',
   'active', '2027-03-01T04:30:00Z'),
  ('019d0101-0000-7000-8000-00000000000c', 'artisan', '019d0102-0000-7000-8000-00000000000c',
   'active', '2027-03-01T04:30:00Z');

\echo ''
\echo '=== GROUP 13 · Revision 1.3 — a buyer reads their own value ==='

SET ROLE kalakar_vault_app;

SELECT app.must_pass($q$
  INSERT INTO app.detokenisation_log (detokenisation_id, recorded_at, token, principal_id,
    token_class, outcome, actor, permission_used, elevation, step_up_at, calling_service,
    purpose_stated, correlation_id, self_subject_ref)
  VALUES ('019d0103-0000-7000-8000-000000000001', '2027-03-01T10:00:00Z',
    'tok_01J8BT9A62Y33FW0MFWTX1M0SA', '019d0101-0000-7000-8000-00000000000a',
    'postal_address', 'value', 'user_01J8BT9A62Y33FW0MFWTX1M0SA', 'account.self.manage',
    'subject_self', '2027-03-01T09:00:00Z', 'SVC-09', 'the buyer''s saved addresses',
    'req_01J8BT9A62Y33FW0MFWTX1M0S1', '019d0102-0000-7000-8000-00000000000a')
$q$, 'S01 a buyer''s read of their own address is accepted');

SELECT app.must_fail_by($q$
  INSERT INTO app.detokenisation_log (detokenisation_id, recorded_at, token, principal_id,
    token_class, outcome, actor, permission_used, elevation, step_up_at, calling_service,
    purpose_stated, correlation_id)
  VALUES ('019d0103-0000-7000-8000-000000000002', '2027-03-01T10:01:00Z',
    'tok_01J8BT9A62Y33FW0MFWTX1M0SA', '019d0101-0000-7000-8000-00000000000a',
    'postal_address', 'value', 'user_01J8BT9A62Y33FW0MFWTX1M0SA', 'account.self.manage',
    'subject_self', '2027-03-01T09:00:00Z', 'SVC-09', 'the buyer''s saved addresses',
    'req_01J8BT9A62Y33FW0MFWTX1M0S2')
$q$, 'detokenisation_log_self_names_subject', 'S02 a subject''s read that names no subject is refused');

SELECT app.must_fail_by($q$
  INSERT INTO app.detokenisation_log (detokenisation_id, recorded_at, token, principal_id,
    token_class, outcome, actor, permission_used, elevation, step_up_at, calling_service,
    purpose_stated, correlation_id, self_subject_ref)
  VALUES ('019d0103-0000-7000-8000-000000000003', '2027-03-01T10:02:00Z',
    'tok_01J8BT9A62Y33FW0MFWTX1M0SA', '019d0101-0000-7000-8000-00000000000a',
    'postal_address', 'value', 'user_01J8BT9A62Y33FW0MFWTX1M0SB', 'privacy.token.detokenize',
    'step_up', '2027-03-01T10:00:00Z', 'SVC-12', 'label generation',
    'req_01J8BT9A62Y33FW0MFWTX1M0S3', '019d0102-0000-7000-8000-00000000000a')
$q$, 'detokenisation_log_self_names_subject', 'S03 a staff read cannot claim to be the subject''s own');

SELECT app.must_fail_by($q$
  INSERT INTO app.detokenisation_log (detokenisation_id, recorded_at, token, principal_id,
    token_class, outcome, actor, permission_used, elevation, step_up_at, calling_service,
    purpose_stated, correlation_id, self_subject_ref)
  VALUES ('019d0103-0000-7000-8000-000000000004', '2027-03-01T10:03:00Z',
    'tok_01J8BT9A62Y33FW0MFWTX1M0SA', '019d0101-0000-7000-8000-00000000000a',
    'postal_address', 'value', 'user_01J8BT9A62Y33FW0MFWTX1M0SB', 'account.self.manage',
    'subject_self', '2027-03-01T09:00:00Z', 'SVC-09', 'the buyer''s saved addresses',
    'req_01J8BT9A62Y33FW0MFWTX1M0S4', '019d0102-0000-7000-8000-00000000000b')
$q$, 'KLK.SELF_READ_NOT_SUBJECT', 'S04 buyer B''s read of buyer A''s address is refused');

SELECT app.must_fail_by($q$
  INSERT INTO app.detokenisation_log (detokenisation_id, recorded_at, token, principal_id,
    token_class, outcome, actor, permission_used, elevation, step_up_at, calling_service,
    purpose_stated, correlation_id, self_subject_ref)
  VALUES ('019d0103-0000-7000-8000-000000000005', '2027-03-01T10:04:00Z',
    'tok_01J8BT9A62Y33FW0MFWTX1M0SC', '019d0101-0000-7000-8000-00000000000c',
    'phone', 'value', 'user_01J8BT9A62Y33FW0MFWTX1M0SC', 'account.self.manage',
    'subject_self', '2027-03-01T09:00:00Z', 'SVC-02', 'the artisan''s own phone',
    'req_01J8BT9A62Y33FW0MFWTX1M0S5', '019d0102-0000-7000-8000-00000000000c')
$q$, 'KLK.SELF_READ_NOT_SUBJECT', 'S05 the read is a buyer''s alone: an artisan''s is refused');

SELECT app.must_fail_by($q$
  INSERT INTO app.detokenisation_log (detokenisation_id, recorded_at, token, principal_id,
    token_class, outcome, actor, on_behalf_of, permission_used, elevation, step_up_at,
    calling_service, purpose_stated, correlation_id, self_subject_ref)
  VALUES ('019d0103-0000-7000-8000-000000000006', '2027-03-01T10:05:00Z',
    'tok_01J8BT9A62Y33FW0MFWTX1M0SA', '019d0101-0000-7000-8000-00000000000a',
    'postal_address', 'value', 'user_01J8BT9A62Y33FW0MFWTX1M0SB',
    'user_01J8BT9A62Y33FW0MFWTX1M0SA', 'account.self.manage', 'subject_self',
    '2027-03-01T09:00:00Z', 'SVC-09', 'the buyer''s saved addresses',
    'req_01J8BT9A62Y33FW0MFWTX1M0S6', '019d0102-0000-7000-8000-00000000000a')
$q$, 'detokenisation_log_self_alone', 'S06 nobody reads a buyer''s value for them as the buyer');

SELECT app.must_fail_by($q$
  INSERT INTO app.detokenisation_log (detokenisation_id, recorded_at, token, principal_id,
    token_class, outcome, actor, permission_used, elevation, step_up_at, calling_service,
    purpose_stated, correlation_id, self_subject_ref)
  VALUES ('019d0103-0000-7000-8000-000000000007', '2027-03-01T10:06:00Z',
    'tok_01J8BT9A62Y33FW0MFWTX1M0SA', NULL,
    'postal_address', 'value', 'user_01J8BT9A62Y33FW0MFWTX1M0SA', 'account.self.manage',
    'subject_self', '2027-03-01T09:00:00Z', 'SVC-09', 'the buyer''s saved addresses',
    'req_01J8BT9A62Y33FW0MFWTX1M0S7', '019d0102-0000-7000-8000-00000000000a')
$q$, 'detokenisation_log_self_alone', 'S07 a subject''s read of a token with no principal is refused');

SELECT app.must_fail_by($q$
  INSERT INTO app.detokenisation_log (detokenisation_id, recorded_at, token, principal_id,
    token_class, outcome, actor, permission_used, elevation, step_up_at, calling_service,
    purpose_stated, correlation_id, self_subject_ref)
  VALUES ('019d0103-0000-7000-8000-000000000008', '2027-03-01T10:07:00Z',
    'tok_01J8BT9A62Y33FW0MFWTX1M0SA', '019d0101-0000-7000-8000-00000000000a',
    'postal_address', 'value', 'user_01J8BT9A62Y33FW0MFWTX1M0SA', 'account.self.manage',
    'subject_self', NULL, 'SVC-09', 'the buyer''s saved addresses',
    'req_01J8BT9A62Y33FW0MFWTX1M0S8', '019d0102-0000-7000-8000-00000000000a')
$q$, 'detokenisation_log_success_was_elevated', 'S08 a subject''s read still shows when they signed in');

-- A month the scheduled job adds after the migration carries the guard, ENABLE ALWAYS.
SET ROLE kalakar_vault_owner;
SELECT app.add_detokenisation_log_month(date '2028-02-01');
SET ROLE kalakar_vault_app;

SELECT app.must_fail_by($q$
  INSERT INTO app.detokenisation_log (detokenisation_id, recorded_at, token, principal_id,
    token_class, outcome, actor, permission_used, elevation, step_up_at, calling_service,
    purpose_stated, correlation_id, self_subject_ref)
  VALUES ('019d0103-0000-7000-8000-000000000009', '2028-02-01T10:00:00Z',
    'tok_01J8BT9A62Y33FW0MFWTX1M0SA', '019d0101-0000-7000-8000-00000000000a',
    'postal_address', 'value', 'user_01J8BT9A62Y33FW0MFWTX1M0SB', 'account.self.manage',
    'subject_self', '2028-02-01T09:00:00Z', 'SVC-09', 'the buyer''s saved addresses',
    'req_01J8BT9A62Y33FW0MFWTX1M0S9', '019d0102-0000-7000-8000-00000000000b')
$q$, 'KLK.SELF_READ_NOT_SUBJECT', 'S09 a month added later refuses another buyer''s read too');

SET ROLE kalakar_vault_owner;
SELECT CASE WHEN count(*) = 0
  THEN 'pass  S10 every month of the log carries the subject guard, ENABLE ALWAYS'
  ELSE 'FAIL  S10 ' || count(*) || ' months lack the subject guard: ' || string_agg(c.relname, ', ') END
FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
JOIN pg_class p ON p.oid = i.inhparent
WHERE p.relname = 'detokenisation_log'
  AND NOT EXISTS (SELECT 1 FROM pg_trigger t
                   WHERE t.tgrelid = c.oid AND t.tgname = 'detokenisation_log_self_bi'
                     AND t.tgenabled = 'A');

RESET ROLE;
