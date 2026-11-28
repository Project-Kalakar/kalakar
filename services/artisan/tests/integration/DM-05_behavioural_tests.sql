-- ============================================================
-- DM-05 · BEHAVIOURAL TESTS
-- Revision 1.1: groups 1–7 are revision 1.0's, unchanged. Group 8 proves the
-- errata; every R refusal names the rule that refuses.
-- ============================================================
\set ON_ERROR_STOP off
SET ROLE kalakar_artisan_owner;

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

INSERT INTO app.cluster (cluster_id, cluster_code, cluster_name, state_code, district, batch_weekday, status, opened_at) VALUES
 ('019eaa00-0000-7000-8000-000000000001','KULLU','Kullu','HP','Kullu',2,'active','2026-04-01');

\echo ''
\echo '=== GROUP 1 · The verification gate (D-18, F-04, F-05) ==='

SELECT app.must_fail($q$
  INSERT INTO app.applicant (applicant_id, phone_token, phone_bidx_v1, full_name_token, claimed_cluster_id, work_photo_count, source, state, state_reason_code, queued_for_visit_at, visited_at, visited_by, decided_at, decided_by, artisan_id, registered_at) VALUES
   ('019ebb00-0000-7000-8000-000000000001','tok_01J8BT9A62Y33FW0MFWTX1M0A1',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f01'::bytea,
    'tok_01J8BT9A62Y33FW0MFWTX1M0N1','019eaa00-0000-7000-8000-000000000001',
    3,'self_registration','approved',NULL,NULL,
    NULL,NULL,now(),'019ecc00-0000-7000-8000-000000000002',
    '019edd00-0000-7000-8000-000000000001',now())
$q$, 'an applicant approved with NO recorded visit is refused');

SELECT app.must_fail($q$
  INSERT INTO app.applicant (applicant_id, phone_token, phone_bidx_v1, full_name_token, claimed_cluster_id, work_photo_count, source, state, state_reason_code, queued_for_visit_at, visited_at, visited_by, decided_at, decided_by, artisan_id, registered_at) VALUES
   ('019ebb00-0000-7000-8000-000000000001','tok_01J8BT9A62Y33FW0MFWTX1M0A1',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f01'::bytea,
    'tok_01J8BT9A62Y33FW0MFWTX1M0N1','019eaa00-0000-7000-8000-000000000001',
    3,'self_registration','approved',NULL,NULL,
    now(),'019ecc00-0000-7000-8000-000000000001',
    now(),'019ecc00-0000-7000-8000-000000000001',
    '019edd00-0000-7000-8000-000000000001',now())
$q$, 'SELF-VERIFICATION BLOCKED: the visitor cannot also be the decider');

SELECT app.must_pass($q$
  INSERT INTO app.applicant (applicant_id, phone_token, phone_bidx_v1, full_name_token, claimed_cluster_id, work_photo_count, source, state, state_reason_code, queued_for_visit_at, visited_at, visited_by, decided_at, decided_by, artisan_id, registered_at) VALUES
   ('019ebb00-0000-7000-8000-000000000001','tok_01J8BT9A62Y33FW0MFWTX1M0A1',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f01'::bytea,
    'tok_01J8BT9A62Y33FW0MFWTX1M0N1','019eaa00-0000-7000-8000-000000000001',
    3,'self_registration','approved',NULL,NULL,
    now(),'019ecc00-0000-7000-8000-000000000001',
    now(),'019ecc00-0000-7000-8000-000000000002',
    '019eff00-0000-7000-8000-000000000001',now())
$q$, 'a visited application decided by a second person is approved');

SELECT app.must_fail($q$
  INSERT INTO app.applicant (applicant_id, phone_token, phone_bidx_v1, full_name_token, claimed_cluster_id, work_photo_count, source, state, state_reason_code, queued_for_visit_at, visited_at, visited_by, decided_at, decided_by, artisan_id, registered_at) VALUES
   ('019ebb00-0000-7000-8000-000000000002','tok_01J8BT9A62Y33FW0MFWTX1M0A2',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f02'::bytea,
    'tok_01J8BT9A62Y33FW0MFWTX1M0N2','019eaa00-0000-7000-8000-000000000001',
    0,'self_registration','rejected',NULL,NULL,
    now(),'019ecc00-0000-7000-8000-000000000001',
    now(),'019ecc00-0000-7000-8000-000000000002',NULL,now())
$q$, 'a rejection with no reason code is refused');

SELECT app.must_pass($q$
  INSERT INTO app.applicant (applicant_id, phone_token, phone_bidx_v1, full_name_token, claimed_cluster_id, work_photo_count, source, state, state_reason_code, queued_for_visit_at, visited_at, visited_by, decided_at, decided_by, artisan_id, registered_at) VALUES
   ('019ebb00-0000-7000-8000-000000000002','tok_01J8BT9A62Y33FW0MFWTX1M0A2',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f02'::bytea,
    'tok_01J8BT9A62Y33FW0MFWTX1M0N2','019eaa00-0000-7000-8000-000000000001',
    0,'self_registration','rejected','ARTISAN.WORK_NOT_VERIFIED',NULL,
    now(),'019ecc00-0000-7000-8000-000000000001',
    now(),'019ecc00-0000-7000-8000-000000000002',NULL,now())
$q$, 'a reasoned rejection is accepted');

SELECT app.must_pass($q$
  INSERT INTO app.applicant (applicant_id, phone_token, phone_bidx_v1, full_name_token, claimed_cluster_id, work_photo_count, source, state, state_reason_code, queued_for_visit_at, visited_at, visited_by, decided_at, decided_by, artisan_id, registered_at) VALUES
   ('019ebb00-0000-7000-8000-000000000003','tok_01J8BT9A62Y33FW0MFWTX1M0A3',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f03'::bytea,
    'tok_01J8BT9A62Y33FW0MFWTX1M0N3','019eaa00-0000-7000-8000-000000000001',
    2,'self_registration','queued',NULL,now(),
    NULL,NULL,NULL,NULL,NULL,now())
$q$, 'a queued application is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.applicant (applicant_id, phone_token, phone_bidx_v1, full_name_token, claimed_cluster_id, work_photo_count, source, state, state_reason_code, queued_for_visit_at, visited_at, visited_by, decided_at, decided_by, artisan_id, registered_at) VALUES
   ('019ebb00-0000-7000-8000-000000000004','tok_01J8BT9A62Y33FW0MFWTX1M0A3',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f03'::bytea,
    'tok_01J8BT9A62Y33FW0MFWTX1M0N3','019eaa00-0000-7000-8000-000000000001',
    2,'self_registration','received',NULL,NULL,
    NULL,NULL,NULL,NULL,NULL,now())
$q$, 're-registering while already queued is refused — one visit, not two');

\echo ''
\echo '=== GROUP 2 · The artisan record ==='

SELECT app.must_fail($q$
  INSERT INTO app.artisan (artisan_id, display_id, cluster_id, full_name_token, phone_token, phone_bidx_v1, bank_account_token, public_display_name, public_village, public_story, village_name, latitude_e6, longitude_e6, geo_precision, years_of_practice, status, verified_at, verified_by, intake_by, applicant_id, commission_capable) VALUES
   ('019eff00-0000-7000-8000-000000000001','artisan_01J8BT9A62Y33FW0MFWTX1M0S1',
    '019eaa00-0000-7000-8000-000000000001','tok_01J8BT9A62Y33FW0MFWTX1M0N1',
    'tok_01J8BT9A62Y33FW0MFWTX1M0A1',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f01'::bytea,
    NULL,NULL,NULL,NULL,'Naggar',NULL,NULL,'village',22,'active',
    now(),'019ecc00-0000-7000-8000-000000000001',
    '019ecc00-0000-7000-8000-000000000001',NULL,false)
$q$, 'an artisan verified by their own intake worker is refused');

SELECT app.must_pass($q$
  INSERT INTO app.artisan (artisan_id, display_id, cluster_id, full_name_token, phone_token, phone_bidx_v1, bank_account_token, public_display_name, public_village, public_story, village_name, latitude_e6, longitude_e6, geo_precision, years_of_practice, status, verified_at, verified_by, intake_by, applicant_id, commission_capable) VALUES
   ('019eff00-0000-7000-8000-000000000001','artisan_01J8BT9A62Y33FW0MFWTX1M0S1',
    '019eaa00-0000-7000-8000-000000000001','tok_01J8BT9A62Y33FW0MFWTX1M0N1',
    'tok_01J8BT9A62Y33FW0MFWTX1M0A1',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f01'::bytea,
    'tok_01J8BT9A62Y33FW0MFWTX1M0B1','Devi','Naggar',
    'Weaves in the Kullu tradition','Naggar',32100000,77180000,'village',22,
    'active',now(),'019ecc00-0000-7000-8000-000000000002',
    '019ecc00-0000-7000-8000-000000000001',NULL,true)
$q$, 'a two-eyes verified artisan with bank details is accepted');

SELECT app.must_fail($q$
  UPDATE app.artisan SET commission_capable = true,
    bank_account_token = NULL, upi_vpa_token = NULL
  WHERE artisan_id = '019eff00-0000-7000-8000-000000000001'
$q$, 'commission capability with nowhere to send money is refused');

SELECT app.must_fail($q$
  UPDATE app.artisan SET geo_precision = 'withheld'
  WHERE artisan_id = '019eff00-0000-7000-8000-000000000001'
$q$, 'PRIVACY: withholding geolocation while keeping the coordinates is refused');

SELECT app.must_pass($q$
  UPDATE app.artisan SET geo_precision = 'withheld',
    latitude_e6 = NULL, longitude_e6 = NULL
  WHERE artisan_id = '019eff00-0000-7000-8000-000000000001'
$q$, 'withholding geolocation and clearing it is accepted');

SELECT app.must_fail($q$
  UPDATE app.artisan SET latitude_e6 = 99000000, longitude_e6 = 77180000
  WHERE artisan_id = '019eff00-0000-7000-8000-000000000001'
$q$, 'a latitude outside the possible range is refused');

\echo ''
\echo '=== GROUP 3 · Crafts ==='

SELECT app.must_pass($q$
  INSERT INTO app.artisan_craft (artisan_craft_id, artisan_id, craft_ref, is_primary, years_in_craft) VALUES
   ('019f0000-0000-7000-8000-000000000001','019eff00-0000-7000-8000-000000000001',
    '019f1100-0000-7000-8000-000000000001',true,22)
$q$, 'a primary craft is recorded');

SELECT app.must_fail($q$
  INSERT INTO app.artisan_craft (artisan_craft_id, artisan_id, craft_ref, is_primary, years_in_craft) VALUES
   ('019f0000-0000-7000-8000-000000000002','019eff00-0000-7000-8000-000000000001',
    '019f1100-0000-7000-8000-000000000002',true,8)
$q$, 'a second primary craft is refused');

SELECT app.must_pass($q$
  INSERT INTO app.artisan_craft (artisan_craft_id, artisan_id, craft_ref, is_primary, years_in_craft) VALUES
   ('019f0000-0000-7000-8000-000000000002','019eff00-0000-7000-8000-000000000001',
    '019f1100-0000-7000-8000-000000000002',false,8)
$q$, 'a secondary craft is accepted');

\echo ''
\echo '=== GROUP 4 · Payout rates — the dual-control decrease ==='

SELECT app.must_fail($q$
  INSERT INTO app.payout_rate (payout_rate_id, artisan_id, craft_ref, rate_seq, rate_minor, currency_code, trader_benchmark_minor, change_kind, change_reason_code, agreed_by, approved_by, effective_from, prev_row_hash, row_hash) VALUES
   ('019f2200-0000-7000-8000-000000000001','019eff00-0000-7000-8000-000000000001',
    '019f1100-0000-7000-8000-000000000001',1,110550,'INR',85000,'initial',NULL,
    '019ecc00-0000-7000-8000-000000000001',NULL,'2026-08-01',NULL,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f01'::bytea)
$q$, 'a sub-rupee payout rate is refused — rates are whole rupees, never percentages');

SELECT app.must_pass($q$
  INSERT INTO app.payout_rate (payout_rate_id, artisan_id, craft_ref, rate_seq, rate_minor, currency_code, trader_benchmark_minor, change_kind, change_reason_code, agreed_by, approved_by, effective_from, prev_row_hash, row_hash) VALUES
   ('019f2200-0000-7000-8000-000000000001','019eff00-0000-7000-8000-000000000001',
    '019f1100-0000-7000-8000-000000000001',1,110500,'INR',85000,'initial',NULL,
    '019ecc00-0000-7000-8000-000000000001',NULL,'2026-08-01',NULL,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f01'::bytea)
$q$, 'the initial rate of ₹1,105 against a ₹850 trader benchmark is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.payout_rate (payout_rate_id, artisan_id, craft_ref, rate_seq, rate_minor, currency_code, trader_benchmark_minor, change_kind, change_reason_code, agreed_by, approved_by, effective_from, prev_row_hash, row_hash) VALUES
   ('019f2200-0000-7000-8000-000000000002','019eff00-0000-7000-8000-000000000001',
    '019f1100-0000-7000-8000-000000000001',2,110500,'INR',85000,'initial',NULL,
    '019ecc00-0000-7000-8000-000000000001',NULL,'2026-09-01',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f01'::bytea,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f02'::bytea)
$q$, 'a second rate calling itself initial is refused');

SELECT app.must_pass($q$
  INSERT INTO app.payout_rate (payout_rate_id, artisan_id, craft_ref, rate_seq, rate_minor, currency_code, trader_benchmark_minor, change_kind, change_reason_code, agreed_by, approved_by, effective_from, prev_row_hash, row_hash) VALUES
   ('019f2200-0000-7000-8000-000000000002','019eff00-0000-7000-8000-000000000001',
    '019f1100-0000-7000-8000-000000000001',2,120000,'INR',85000,'increase',NULL,
    '019ecc00-0000-7000-8000-000000000001',NULL,'2026-09-01',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f01'::bytea,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f02'::bytea)
$q$, 'an increase needs no approver — nobody is harmed by being paid more');

SELECT app.must_fail($q$
  INSERT INTO app.payout_rate (payout_rate_id, artisan_id, craft_ref, rate_seq, rate_minor, currency_code, trader_benchmark_minor, change_kind, change_reason_code, agreed_by, approved_by, effective_from, prev_row_hash, row_hash) VALUES
   ('019f2200-0000-7000-8000-000000000003','019eff00-0000-7000-8000-000000000001',
    '019f1100-0000-7000-8000-000000000001',3,100000,'INR',85000,'decrease',NULL,
    '019ecc00-0000-7000-8000-000000000001',NULL,'2026-10-01',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f02'::bytea,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f03'::bytea)
$q$, 'DUAL CONTROL: a rate DECREASE with no approver is refused');

SELECT app.must_fail($q$
  INSERT INTO app.payout_rate (payout_rate_id, artisan_id, craft_ref, rate_seq, rate_minor, currency_code, trader_benchmark_minor, change_kind, change_reason_code, agreed_by, approved_by, effective_from, prev_row_hash, row_hash) VALUES
   ('019f2200-0000-7000-8000-000000000003','019eff00-0000-7000-8000-000000000001',
    '019f1100-0000-7000-8000-000000000001',3,100000,'INR',85000,'decrease',
    'ARTISAN.RATE_RENEGOTIATED','019ecc00-0000-7000-8000-000000000001',
    '019ecc00-0000-7000-8000-000000000001',NULL,'2026-10-01',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f02'::bytea,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f03'::bytea)
$q$, 'self-approving a decrease is refused');

SELECT app.must_fail($q$
  INSERT INTO app.payout_rate (payout_rate_id, artisan_id, craft_ref, rate_seq, rate_minor, currency_code, trader_benchmark_minor, change_kind, change_reason_code, agreed_by, approved_by, effective_from, prev_row_hash, row_hash) VALUES
   ('019f2200-0000-7000-8000-000000000003','019eff00-0000-7000-8000-000000000001',
    '019f1100-0000-7000-8000-000000000001',3,100000,'INR',85000,'decrease',NULL,
    '019ecc00-0000-7000-8000-000000000001','019ecc00-0000-7000-8000-000000000002',
    '2026-10-01',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f02'::bytea,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f03'::bytea)
$q$, 'a decrease approved by a second person but with no reason is refused');

SELECT app.must_pass($q$
  INSERT INTO app.payout_rate (payout_rate_id, artisan_id, craft_ref, rate_seq, rate_minor, currency_code, trader_benchmark_minor, change_kind, change_reason_code, agreed_by, approved_by, effective_from, prev_row_hash, row_hash) VALUES
   ('019f2200-0000-7000-8000-000000000003','019eff00-0000-7000-8000-000000000001',
    '019f1100-0000-7000-8000-000000000001',3,100000,'INR',85000,'decrease',
    'ARTISAN.RATE_RENEGOTIATED','019ecc00-0000-7000-8000-000000000001',
    '019ecc00-0000-7000-8000-000000000002','2026-10-01',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f02'::bytea,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f03'::bytea)
$q$, 'a decrease with a distinct approver AND a reason is accepted');

SELECT app.must_fail($q$
  UPDATE app.payout_rate SET rate_minor = 50000
  WHERE payout_rate_id = '019f2200-0000-7000-8000-000000000001'
$q$, 'a historical rate cannot be edited — the history is immutable');

SELECT app.must_fail($q$
  DELETE FROM app.payout_rate_p00
$q$, 'nor deleted through a partition');

\echo ''
\echo '=== GROUP 5 · Agreements ==='

SELECT app.must_fail($q$
  INSERT INTO app.agreement (agreement_id, artisan_id, agreement_version, template_version, locale, document_hash, document_ref, signed_form, witnessed_by, explained_verbally, copies_left_with_artisan, status, signed_at) VALUES
   ('019f3300-0000-7000-8000-000000000001','019eff00-0000-7000-8000-000000000001',
    1,'v1.0','hi-IN',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f01'::bytea,
    's3://kalakar-agreements/2026/08/AR-1.pdf','paper',NULL,false,2,'active',now())
$q$, 'a paper agreement with no witness and no verbal explanation is refused');

SELECT app.must_pass($q$
  INSERT INTO app.agreement (agreement_id, artisan_id, agreement_version, template_version, locale, document_hash, document_ref, signed_form, witnessed_by, explained_verbally, copies_left_with_artisan, status, signed_at) VALUES
   ('019f3300-0000-7000-8000-000000000001','019eff00-0000-7000-8000-000000000001',
    1,'v1.0','hi-IN',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f01'::bytea,
    's3://kalakar-agreements/2026/08/AR-1.pdf','paper',
    '019ecc00-0000-7000-8000-000000000002',true,2,'active',now())
$q$, 'a witnessed, verbally explained Hindi agreement is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.agreement (agreement_id, artisan_id, agreement_version, template_version, locale, document_hash, document_ref, signed_form, witnessed_by, explained_verbally, copies_left_with_artisan, status, signed_at) VALUES
   ('019f3300-0000-7000-8000-000000000002','019eff00-0000-7000-8000-000000000001',
    2,'v1.1','hi-IN',
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f02'::bytea,
    's3://kalakar-agreements/2026/09/AR-2.pdf','paper',
    '019ecc00-0000-7000-8000-000000000002',true,2,'active',now())
$q$, 'a second active agreement is refused — supersede the first');

\echo ''
\echo '=== GROUP 6 · Reliability ==='

SELECT app.must_fail($q$
  INSERT INTO app.reliability_metric (metric_id, artisan_id, window_start, window_end, on_time_rate_bp, qc_pass_rate_bp, response_latency_hours, pieces_in_window, reliability_score_bp, computed_at) VALUES
   ('019f4400-0000-7000-8000-000000000001','019eff00-0000-7000-8000-000000000001',
    '2026-08-01','2026-08-31',9800,9500,4.5,0,9600,now())
$q$, 'a reliability score computed from zero pieces is refused');

SELECT app.must_pass($q$
  INSERT INTO app.reliability_metric (metric_id, artisan_id, window_start, window_end, on_time_rate_bp, qc_pass_rate_bp, response_latency_hours, pieces_in_window, reliability_score_bp, computed_at) VALUES
   ('019f4400-0000-7000-8000-000000000001','019eff00-0000-7000-8000-000000000001',
    '2026-08-01','2026-08-31',9800,9500,4.5,14,9600,now())
$q$, 'a score backed by fourteen pieces is accepted');

SELECT app.must_fail($q$
  INSERT INTO app.reliability_metric (metric_id, artisan_id, window_start, window_end, on_time_rate_bp, qc_pass_rate_bp, response_latency_hours, pieces_in_window, reliability_score_bp, computed_at) VALUES
   ('019f4400-0000-7000-8000-000000000002','019eff00-0000-7000-8000-000000000001',
    '2026-09-01','2026-09-30',12000,9500,4.5,10,9600,now())
$q$, 'an on-time rate above 100% is refused');

\echo ''
\echo '=== GROUP 7 · Grants and structure ==='
RESET ROLE;
SET ROLE kalakar_artisan_app;
SELECT app.must_fail($q$ UPDATE app.payout_rate SET rate_minor = 1 $q$,
  'the app role cannot rewrite a payout rate');
SELECT app.must_fail($q$ UPDATE app.cluster SET batch_weekday = 5 $q$,
  'the app role cannot change a cluster batch day');
SELECT app.must_pass($q$ DELETE FROM app.outbox WHERE status = 'sent' $q$,
  'the app role can purge the outbox');
RESET ROLE;

SELECT CASE WHEN count(*)=0 THEN 'pass  every app table owned by kalakar_artisan_owner'
  ELSE 'FAIL  '||count(*)||' wrongly owned' END
FROM pg_tables WHERE schemaname='app' AND tableowner<>'kalakar_artisan_owner';

SELECT CASE WHEN count(*)=16
  THEN 'pass  all 16 payout_rate hash partitions exist before first insert'
  ELSE 'FAIL  only '||count(*)||' of 16' END
FROM pg_inherits i JOIN pg_class p ON p.oid=i.inhparent WHERE p.relname='payout_rate';

SELECT CASE WHEN count(*)=0
  THEN 'pass  every append-only relation, parents included, carries ENABLE ALWAYS'
  ELSE 'FAIL  '||count(*)||' missing: '||string_agg(relname,', ') END
FROM (
  SELECT c.relname, c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='app' AND (c.relname IN ('payout_rate','processed_event')
    OR c.oid IN (SELECT i.inhrelid FROM pg_inherits i JOIN pg_class pp ON pp.oid=i.inhparent
                 WHERE pp.relname IN ('payout_rate','processed_event')))
) f
WHERE NOT EXISTS (SELECT 1 FROM pg_trigger t
                  WHERE t.tgrelid=f.oid AND t.tgenabled='A' AND NOT t.tgisinternal);

\echo ''
\echo '=== GROUP 8 · Revision 1.1 — the errata ==='
SET ROLE kalakar_artisan_owner;

-- DM-00 1.6 §15: the dedup table deduplicates.
SELECT app.must_pass($q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic)
    VALUES ('artisan.craft_taxonomy','01a1c3b8-5540-7000-8000-0000000ee101',
      'CraftMerged','kalakar.demand.catalogue.v1') ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic)
    VALUES ('artisan.craft_taxonomy','01a1c3b8-5540-7000-8000-0000000ee101',
      'CraftMerged','kalakar.demand.catalogue.v1') ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $$
$q$, 'R01 a redelivered CraftMerged is suppressed, with no processed_at');

SELECT app.must_pass($q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic, processed_at)
    VALUES ('artisan.craft_taxonomy','01a1c3b8-5540-7000-8000-0000000ee102',
      'CraftMerged','kalakar.demand.catalogue.v1','2026-11-10 10:00:00+05:30') ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic, processed_at)
    VALUES ('artisan.craft_taxonomy','01a1c3b8-5540-7000-8000-0000000ee102',
      'CraftMerged','kalakar.demand.catalogue.v1','2026-11-10 10:00:07+05:30') ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $$
$q$, 'R02 a redelivery stamped seven seconds later still conflicts');

SELECT app.must_fail_by($q$
  INSERT INTO app.processed_event (consumer_group, event_id, event_type,
    source_topic)
  VALUES ('artisan.craft_taxonomy','01a1c3b8-5540-4000-8000-0000000ee103',
    'CraftSplit','kalakar.demand.catalogue.v1')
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
    'kalakar.platform.audit.v1','{}'::jsonb)
$q$, 'R05 the outbox admits AuditRecorded on the audit topic');

SELECT app.must_fail_by($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('artisan','artisan_01J8BT9A62Y33FW0MFWTX1M0A1',
    '01a1c3b8-5540-7000-8000-0000000dd102','PayoutRateChanged',
    'kalakar.platform.audit.v1','{}'::jsonb)
$q$, 'outbox_topic', 'R06 an artisan event on the audit topic is refused');

SELECT app.must_fail_by($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('audit_record','audit_01JQ8Z9K2M3N4P5Q6R7S8T9V02',
    '01a1c3b8-5540-7000-8000-0000000dd103','AuditRecorded',
    'kalakar.supply.artisan.v1','{}'::jsonb)
$q$, 'outbox_event_type', 'R07 AuditRecorded on the artisan topic is refused');

SELECT app.must_fail_by($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('audit_record','audit_81JQ8Z9K2M3N4P5Q6R7S8T9V03',
    '01a1c3b8-5540-7000-8000-0000000dd104','AuditRecorded',
    'kalakar.platform.audit.v1','{}'::jsonb)
$q$, 'outbox_topic', 'R08 an audit key that decodes to no UUID (first character 8) is refused');

-- DM-18 §13: every artisan event is keyed by the artisan's display ID.
SELECT app.must_fail_by($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('artisan','019eff00-0000-7000-8000-000000000001',
    '01a1c3b8-5540-7000-8000-0000000dd105','ArtisanVerified',
    'kalakar.supply.artisan.v1','{}'::jsonb)
$q$, 'outbox_key_form', 'R09 a verification keyed by a bare internal key is refused');

SELECT app.must_pass($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('artisan','artisan_01J8BT9A62Y33FW0MFWTX1M0A1',
    '01a1c3b8-5540-7000-8000-0000000dd106','ArtisanVerified',
    'kalakar.supply.artisan.v1','{}'::jsonb)
$q$, 'R10 a verification keyed by artisan_ is accepted');

SELECT app.must_fail_by($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('payout_rate','artisan_01J8BT9A62Y33FW0MFWTX1M0A1',
    '01a1c3b8-5540-7000-8000-0000000dd107','PayoutRateChanged',
    'kalakar.supply.artisan.v1','{}'::jsonb)
$q$, 'outbox_key_form', 'R11 a rate change whose aggregate is the rate, not the artisan, is refused');

SELECT app.must_fail_by($q$
  INSERT INTO app.outbox (aggregate_type, aggregate_id, event_id, event_type,
    topic, envelope)
  VALUES ('artisan','artisan_81J8BT9A62Y33FW0MFWTX1M0A1',
    '01a1c3b8-5540-7000-8000-0000000dd108','ReliabilityRecomputed',
    'kalakar.supply.artisan.v1','{}'::jsonb)
$q$, 'outbox_key_form', 'R12 an artisan key that decodes to no UUID (first character 8) is refused');

-- DM-10 §07: a retired craft keeps its rate history and takes no new rate.
SELECT app.must_pass($q$
  INSERT INTO app.artisan_craft (artisan_craft_id, artisan_id, craft_ref, is_primary,
    years_in_craft) VALUES
   ('019f0000-0000-7000-8000-000000000009','019eff00-0000-7000-8000-000000000001',
    '019f1100-0000-7000-8000-000000000009',false,4)
$q$, 'R13 a tie to a craft that DM-10 will later merge is recorded');

SELECT app.must_fail_by($q$
  UPDATE app.artisan_craft SET craft_retired_at = now()
   WHERE artisan_craft_id = '019f0000-0000-7000-8000-000000000009'
$q$, 'artisan_craft_retired_has_event', 'R14 a retirement that names no event is refused');

SELECT app.must_fail_by($q$
  UPDATE app.artisan_craft SET craft_retired_event_id = '01a1c3b8-5540-7000-8000-0000000ee101'
   WHERE artisan_craft_id = '019f0000-0000-7000-8000-000000000009'
$q$, 'artisan_craft_event_has_retired', 'R15 an event with no retirement time is refused');

SELECT app.must_pass($q$
  UPDATE app.artisan_craft SET craft_retired_at = now(),
         craft_retired_event_id = '01a1c3b8-5540-7000-8000-0000000ee101'
   WHERE artisan_craft_id = '019f0000-0000-7000-8000-000000000009'
$q$, 'R16 the CraftMerged consumer records the retirement on the tie');

SELECT app.must_fail_by($q$
  INSERT INTO app.payout_rate (payout_rate_id, artisan_id, craft_ref, rate_seq,
    rate_minor, currency_code, trader_benchmark_minor, change_kind,
    change_reason_code, agreed_by, approved_by, effective_from, prev_row_hash,
    row_hash) VALUES
   ('019f2200-0000-7000-8000-000000000009','019eff00-0000-7000-8000-000000000001',
    '019f1100-0000-7000-8000-000000000009',1,110500,'INR',85000,'initial',NULL,
    '019ecc00-0000-7000-8000-000000000001',NULL,'2026-11-01',NULL,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f01'::bytea)
$q$, 'KLK.RATE_ON_RETIRED_CRAFT', 'R17 a new rate on the retired craft is refused');

SELECT app.must_fail_by($q$
  UPDATE app.artisan_craft SET craft_retired_at = NULL, craft_retired_event_id = NULL
   WHERE artisan_craft_id = '019f0000-0000-7000-8000-000000000009'
$q$, 'KLK.CRAFT_RETIREMENT_FINAL', 'R18 a retirement cannot be undone');

SELECT app.must_pass($q$
  INSERT INTO app.payout_rate (payout_rate_id, artisan_id, craft_ref, rate_seq,
    rate_minor, currency_code, trader_benchmark_minor, change_kind,
    change_reason_code, agreed_by, approved_by, effective_from, prev_row_hash,
    row_hash) VALUES
   ('019f2200-0000-7000-8000-000000000010','019eff00-0000-7000-8000-000000000001',
    '019f1100-0000-7000-8000-000000000010',1,110500,'INR',85000,'initial',NULL,
    '019ecc00-0000-7000-8000-000000000001',NULL,'2026-11-01',NULL,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f01'::bytea)
$q$, 'R19 a rate under the successor is agreed through the ordinary path');

-- DM-00 §04: the error a developer meets names a constraint this document declares.
SELECT app.must_fail_by($q$
  INSERT INTO app.payout_rate (payout_rate_id, artisan_id, craft_ref, rate_seq,
    rate_minor, currency_code, trader_benchmark_minor, change_kind,
    change_reason_code, agreed_by, approved_by, effective_from, prev_row_hash,
    row_hash) VALUES
   ('019f2200-0000-7000-8000-000000000011','019eff00-0000-7000-8000-000000000001',
    '019f1100-0000-7000-8000-000000000010',1,110500,'INR',85000,'initial',NULL,
    '019ecc00-0000-7000-8000-000000000001',NULL,'2026-11-01',NULL,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f01'::bytea)
$q$, '_chain_uq"', 'R20 a second rate at one sequence names payout_rate_pNN_chain_uq');

SELECT app.must_fail_by($q$
  INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic)
    VALUES ('artisan.craft_taxonomy','01a1c3b8-5540-7000-8000-0000000ee101',
      'CraftMerged','kalakar.demand.catalogue.v1')
$q$, 'processed_event_2026m11_pk"', 'R21 a duplicate consumption names processed_event_2026m11_pk');
RESET ROLE;

-- The app role dedups a consumed event, and the consumer retires a tie, as itself.
SET ROLE kalakar_artisan_app;
SELECT app.must_pass($q$
  DO $$ DECLARE n integer; BEGIN
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic)
    VALUES ('artisan.craft_taxonomy','01a1c3b8-5540-7000-8000-0000000ee201',
      'CraftMerged','kalakar.demand.catalogue.v1') ON CONFLICT DO NOTHING;
    INSERT INTO app.processed_event (consumer_group, event_id, event_type,
      source_topic)
    VALUES ('artisan.craft_taxonomy','01a1c3b8-5540-7000-8000-0000000ee201',
      'CraftMerged','kalakar.demand.catalogue.v1') ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'the redelivery was applied'; END IF;
  END $$
$q$, 'R22 the app role dedups a redelivered CraftMerged');
SELECT app.must_fail_by($q$
  INSERT INTO app.payout_rate (payout_rate_id, artisan_id, craft_ref, rate_seq,
    rate_minor, currency_code, trader_benchmark_minor, change_kind,
    change_reason_code, agreed_by, approved_by, effective_from, prev_row_hash,
    row_hash) VALUES
   ('019f2200-0000-7000-8000-000000000012','019eff00-0000-7000-8000-000000000001',
    '019f1100-0000-7000-8000-000000000009',1,110500,'INR',85000,'initial',NULL,
    '019ecc00-0000-7000-8000-000000000001',NULL,'2026-11-01',NULL,
    '\x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f01'::bytea)
$q$, 'KLK.RATE_ON_RETIRED_CRAFT', 'R23 the app role is refused the rate on a retired craft too');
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

SELECT CASE WHEN count(*) = 17
  THEN 'pass  R26 the retired-craft guard is ENABLE ALWAYS on the parent and all 16 partitions'
  ELSE 'FAIL  R26 ' || count(*) || ' of 17 carry it enabled always' END
FROM pg_trigger WHERE tgname = 'payout_rate_craft_live' AND tgenabled = 'A';

\echo ''
\echo '=== GROUP 9 · Revision 1.2 — the artisan_self_registration switch ==='
-- DM-00 2.5 §19's primitive, as SVC-02 holds it. Every W refusal names its rule.
SELECT CASE WHEN NOT app.switch_engaged('artisan_self_registration')
         AND (SELECT changed_by FROM app.kill_switch) = 'seed:DM-05'
  THEN 'pass  W01 seeded disengaged by seed:DM-05: self-registration is open'
  ELSE 'FAIL  W01 the seed' END;
SELECT CASE WHEN app.switch_engaged('support_assistant')
  THEN 'pass  W02 a switch with no row reads engaged (fail closed)'
  ELSE 'FAIL  W02 a missing switch read disengaged' END;

SET ROLE kalakar_artisan_app;
SELECT app.must_pass($q$
  UPDATE app.kill_switch SET is_engaged = true,
    engaged_reason = 'fake applications from one district',
    changed_by = 'user_01JQ00000000000000000000W3', changed_at = clock_timestamp()
$q$, 'W03 a person engages it, with a reason');
SELECT app.must_fail_by($q$
  UPDATE app.kill_switch SET engaged_reason = NULL,
    changed_by = 'user_01JQ00000000000000000000W4', changed_at = clock_timestamp()
$q$, 'kill_switch_engaged_reason_present', 'W04 engaged needs a reason');
SELECT app.must_fail_by($q$
  UPDATE app.kill_switch SET engaged_reason = '   ',
    changed_by = 'user_01JQ00000000000000000000W5', changed_at = clock_timestamp()
$q$, 'kill_switch_engaged_says_why', 'W05 nor a blank one');
SELECT app.must_fail_by($q$
  UPDATE app.kill_switch SET is_engaged = false,
    changed_by = 'user_01JQ00000000000000000000W6', changed_at = clock_timestamp()
$q$, 'kill_switch_disengaged_is_silent', 'W06 off says nothing');
SELECT app.must_fail_by($q$
  UPDATE app.kill_switch SET is_engaged = false, engaged_reason = NULL,
    changed_by = 'seed:DM-05', changed_at = clock_timestamp()
$q$, 'KLK.SWITCH_CHANGE_UNATTRIBUTED', 'W07 a change is a person''s');
SELECT app.must_fail_by($q$
  UPDATE app.kill_switch SET is_engaged = false, engaged_reason = NULL,
    changed_by = 'user_01JQ00000000000000000000W8'
$q$, 'KLK.SWITCH_CHANGE_UNATTRIBUTED', 'W08 and moves the clock');
SELECT app.must_fail_by($q$
  UPDATE app.kill_switch SET is_engaged = false, engaged_reason = NULL,
    changed_by = 'user_ops', changed_at = clock_timestamp()
$q$, 'kill_switch_changer_format', 'W09 a changer that is no display ID is refused');
SELECT app.must_fail_by($q$
  INSERT INTO app.kill_switch VALUES ('artisan_self_registration_2', false, NULL,
    'seed:DM-05')
$q$, 'permission denied for table kill_switch', 'W10 the service cannot add a switch');
SELECT app.must_fail_by($q$ DELETE FROM app.kill_switch $q$,
  'permission denied for table kill_switch', 'W11 nor remove one');
SELECT app.must_fail_by($q$
  UPDATE app.kill_switch SET switch_key = 'self_registration'
$q$, 'permission denied for table kill_switch', 'W12 nor rename one');
RESET ROLE;

SET ROLE kalakar_artisan_owner;
SELECT app.must_fail_by($q$
  UPDATE app.kill_switch SET switch_key = 'self_registration',
    changed_by = 'user_01JQ00000000000000000000WD', changed_at = clock_timestamp()
$q$, 'KLK.SWITCH_RENAMED', 'W13 a rename is refused even to the owner');
SELECT app.must_fail_by($q$
  INSERT INTO app.kill_switch VALUES ('support_assistant', false, NULL, 'seed:DM-05')
$q$, 'kill_switch_known', 'W14 an unknown switch is refused, even to a migration');
SELECT app.must_fail_by($q$
  DO $$ BEGIN
    DELETE FROM app.kill_switch;
    INSERT INTO app.kill_switch VALUES ('artisan_self_registration', false, NULL,
      'system:migration');
  END $$
$q$, 'kill_switch_changer_format', 'W15 a seed that names no document is refused');
SELECT app.must_pass($q$
  DO $$ BEGIN
    INSERT INTO app.kill_switch (switch_key, is_engaged, engaged_reason, changed_by)
    VALUES ('artisan_self_registration', false, NULL, 'seed:DM-05')
    ON CONFLICT (switch_key) DO NOTHING;
    IF NOT app.switch_engaged('artisan_self_registration') THEN
      RAISE EXCEPTION 'the seed undid a person'; END IF;
  END $$
$q$, 'W16 a seed re-run during an incident does not reopen self-registration');
RESET ROLE;

SET ROLE kalakar_artisan_app;
SELECT app.must_pass($q$
  DO $$ BEGIN
    UPDATE app.kill_switch SET is_engaged = false, engaged_reason = NULL,
      changed_by = 'user_01JQ00000000000000000000WH', changed_at = clock_timestamp();
    IF app.switch_engaged('artisan_self_registration') THEN
      RAISE EXCEPTION 'still engaged'; END IF;
  END $$
$q$, 'W17 a person disengages it, and the service reads it open');
RESET ROLE;

SELECT app.must_fail_by($q$
  DO $$ BEGIN
    PERFORM set_config('session_replication_role', 'replica', true);
    UPDATE app.kill_switch SET is_engaged = true, engaged_reason = 'x',
      changed_by = 'seed:DM-05', changed_at = clock_timestamp();
  END $$
$q$, 'KLK.SWITCH_CHANGE_UNATTRIBUTED', 'W18 the guard holds in a replica-mode session');

SELECT CASE WHEN (SELECT tgenabled FROM pg_trigger WHERE tgname = 'kill_switch_guard'
                   AND tgrelid = 'app.kill_switch'::regclass) = 'A'
         AND has_table_privilege('kalakar_artisan_app', 'app.kill_switch', 'SELECT')
         AND NOT has_table_privilege('kalakar_artisan_app', 'app.kill_switch', 'INSERT')
         AND NOT has_table_privilege('kalakar_artisan_app', 'app.kill_switch', 'DELETE')
         AND NOT has_column_privilege('kalakar_artisan_app', 'app.kill_switch', 'switch_key', 'UPDATE')
         AND has_column_privilege('kalakar_artisan_app', 'app.kill_switch', 'changed_at', 'UPDATE')
  THEN 'pass  W19 the guard is ENABLE ALWAYS; the service reads and flips, never adds, removes or renames'
  ELSE 'FAIL  W19 guard or grants' END;
SELECT CASE WHEN count(*) = 11
  THEN 'pass  W20 eleven tables: kill_switch is the eleventh'
  ELSE 'FAIL  W20 ' || count(*) || ' tables' END
FROM pg_class WHERE relnamespace = 'app'::regnamespace AND relkind IN ('r','p')
  AND NOT relispartition;
