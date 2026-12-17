-- ============================================================
-- DM-04 · BEHAVIOURAL TESTS · revision 1.3 (decision 0098)
-- Run after DM-04_behavioural_tests.sql, in the same database, on a schema with
-- DM-04_migration_v1_3.sql applied. Revision 1.2's sixty-four pass unchanged before it; these
-- eight prove the refund of money taken before any invoice. Every fixture is its own, in the
-- financial year 2029-30, so nothing here depends on the earlier suite's rows. The rate is a
-- labelled synthetic test value, never a real one (plan §B14).
-- ============================================================
\set ON_ERROR_STOP off
SET ROLE kalakar_payment_owner;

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

-- Synthetic test rate (not a real GST rate), and three captured intents: A was never
-- invoiced, B was, C is used to show the guard waits for commit.
INSERT INTO app.hsn_rate (hsn_rate_id, hsn_code, description, rate_bp, effective_from,
    confirmed_by_ca)
  VALUES ('019d0400-0000-7000-8000-000000000001', '99999999', 'Synthetic test rate', 500,
    '2026-04-01', true);

INSERT INTO app.payment_intent (payment_intent_id, display_id, order_ref, amount_minor, state,
    gateway, gateway_intent_ref, method, idempotency_key, captured_amount_minor, created_at,
    captured_at)
  VALUES
  ('019d0401-0000-7000-8000-000000000001', 'pay_01J8BT9A62Y33FW0MFWTX1M1A1',
   '019d0402-0000-7000-8000-000000000001', 200000, 'captured', 'stand_in', 'order_v13A',
   'upi', 'v13:A', 200000, now(), now()),
  ('019d0401-0000-7000-8000-000000000002', 'pay_01J8BT9A62Y33FW0MFWTX1M1A2',
   '019d0402-0000-7000-8000-000000000002', 200000, 'captured', 'stand_in', 'order_v13B',
   'upi', 'v13:B', 200000, now(), now()),
  ('019d0401-0000-7000-8000-000000000003', 'pay_01J8BT9A62Y33FW0MFWTX1M1A3',
   '019d0402-0000-7000-8000-000000000003', 200000, 'captured', 'stand_in', 'order_v13C',
   'upi', 'v13:C', 200000, now(), now());

-- B's invoice: the worked example of §07, 200000 = 9524 + 190476 at 500 bp.
INSERT INTO app.invoice_register (invoice_id, invoice_number, series, financial_year,
    serial_in_series, order_ref, payment_intent_id, buyer_kind, place_of_supply, gross_minor,
    tax_minor, net_minor, hsn_rate_id, rate_bp_snapshot, issued_at)
  VALUES ('019d0403-0000-7000-8000-000000000001', 'KLK/B2C/29-30/1', 'B2C', '29-30', 1,
    '019d0402-0000-7000-8000-000000000002', '019d0401-0000-7000-8000-000000000002',
    'consumer', 'HP', 200000, 9524, 190476, '019d0400-0000-7000-8000-000000000001', 500, now());

\echo ''
\echo '== 11 · Revision 1.3: a refund of money taken before any invoice'

SELECT app.must_pass($q$
  INSERT INTO app.refund (refund_id, payment_intent_id, amount_minor, reason_code, state,
      idempotency_key, requested_at, completed_at, before_invoice)
    VALUES ('019d0404-0000-7000-8000-000000000001', '019d0401-0000-7000-8000-000000000001',
      200000, 'REFUND.LATE_CAPTURE', 'completed', 'v13:refund:A', now(), now(), true)
$q$, 'V01 money taken before any invoice is refunded with no credit note, and says so');

SELECT app.must_fail_by($q$
  INSERT INTO app.refund (refund_id, payment_intent_id, amount_minor, reason_code, state,
      idempotency_key, requested_at, completed_at)
    VALUES ('019d0404-0000-7000-8000-000000000002', '019d0401-0000-7000-8000-000000000001',
      100, 'REFUND.LATE_CAPTURE', 'completed', 'v13:refund:A2', now(), now())
$q$, 'refund_completed_has_credit_note',
  'V02 a completed refund that does not say so still needs its credit note');

SELECT app.must_fail_by($q$
  INSERT INTO app.refund (refund_id, payment_intent_id, credit_note_id, amount_minor,
      reason_code, state, idempotency_key, requested_at, before_invoice)
    VALUES ('019d0404-0000-7000-8000-000000000003', '019d0401-0000-7000-8000-000000000001',
      '019d0403-0000-7000-8000-000000000001', 100, 'REFUND.LATE_CAPTURE', 'processing',
      'v13:refund:A3', now(), true)
$q$, 'refund_before_invoice_has_no_note',
  'V03 a refund before any invoice cannot also name a credit note');

BEGIN;
SET CONSTRAINTS app.refund_before_invoice_ck IMMEDIATE;
SELECT app.must_fail_by($q$
  INSERT INTO app.refund (refund_id, payment_intent_id, amount_minor, reason_code, state,
      idempotency_key, requested_at, before_invoice)
    VALUES ('019d0404-0000-7000-8000-000000000004', '019d0401-0000-7000-8000-000000000002',
      200000, 'REFUND.RETURN', 'processing', 'v13:refund:B', now(), true)
$q$, 'KLK.REFUND_INVOICED', 'V04 an invoiced sale cannot be refunded as though it had no invoice');
ROLLBACK;

-- V05: the guard runs at commit. A refund claimed before any invoice, then an invoice for
-- the same order in the same transaction: the commit refuses both.
BEGIN;
INSERT INTO app.refund (refund_id, payment_intent_id, amount_minor, reason_code, state,
    idempotency_key, requested_at, before_invoice)
  VALUES ('019d0404-0000-7000-8000-000000000005', '019d0401-0000-7000-8000-000000000003',
    200000, 'REFUND.QC_FAILED', 'processing', 'v13:refund:C', now(), true);
INSERT INTO app.invoice_register (invoice_id, invoice_number, series, financial_year,
    serial_in_series, order_ref, payment_intent_id, buyer_kind, place_of_supply, gross_minor,
    tax_minor, net_minor, hsn_rate_id, rate_bp_snapshot, issued_at)
  VALUES ('019d0403-0000-7000-8000-000000000003', 'KLK/B2C/29-30/2', 'B2C', '29-30', 2,
    '019d0402-0000-7000-8000-000000000003', '019d0401-0000-7000-8000-000000000003',
    'consumer', 'HP', 200000, 9524, 190476, '019d0400-0000-7000-8000-000000000001', 500, now());
COMMIT;
SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM app.refund
                              WHERE refund_id = '019d0404-0000-7000-8000-000000000005')
             AND NOT EXISTS (SELECT 1 FROM app.invoice_register
                              WHERE invoice_id = '019d0403-0000-7000-8000-000000000003')
  THEN 'pass  V05 a refund and an invoice of one order, written together, are refused at commit'
  ELSE 'FAIL  V05 the commit kept a refund claimed before an invoice it was written with' END;

SELECT app.must_pass($q$
  INSERT INTO app.invoice_register (invoice_id, invoice_number, series, financial_year,
      serial_in_series, order_ref, payment_intent_id, buyer_kind, place_of_supply, gross_minor,
      tax_minor, net_minor, hsn_rate_id, rate_bp_snapshot, reverses_invoice_id, issued_at)
    VALUES ('019d0403-0000-7000-8000-000000000002', 'KLK/CN/29-30/1', 'CN_B2C', '29-30', 1,
      '019d0402-0000-7000-8000-000000000002', '019d0401-0000-7000-8000-000000000002',
      'consumer', 'HP', -200000, -9524, -190476, '019d0400-0000-7000-8000-000000000001', 500,
      '019d0403-0000-7000-8000-000000000001', now());
  INSERT INTO app.refund (refund_id, payment_intent_id, credit_note_id, amount_minor,
      reason_code, state, idempotency_key, requested_at, completed_at)
    VALUES ('019d0404-0000-7000-8000-000000000006', '019d0401-0000-7000-8000-000000000002',
      '019d0403-0000-7000-8000-000000000002', 200000, 'REFUND.RETURN', 'completed',
      'v13:refund:B2', now(), now())
$q$, 'V06 an invoiced sale is refunded with its credit note, as in revision 1.2');

SELECT app.must_pass($q$
  INSERT INTO app.refund (refund_id, payment_intent_id, amount_minor, reason_code, state,
      idempotency_key, requested_at)
    VALUES ('019d0404-0000-7000-8000-000000000007', '019d0401-0000-7000-8000-000000000003',
      100, 'REFUND.QC_FAILED', 'requested', 'v13:refund:C2', now())
$q$, 'V07 a refund written as revision 1.2 wrote one is accepted');
SELECT CASE WHEN (SELECT NOT before_invoice FROM app.refund
                   WHERE refund_id = '019d0404-0000-7000-8000-000000000007')
  THEN 'pass  V07b and it does not claim to be before an invoice'
  ELSE 'FAIL  V07b a refund that said nothing claims to be before an invoice' END;

SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_trigger
                          WHERE tgrelid = 'app.refund'::regclass
                            AND tgname = 'refund_before_invoice_ck'
                            AND tgenabled = 'A' AND tgdeferrable AND tginitdeferred)
  THEN 'pass  V08 the guard is a deferred constraint trigger, enabled always'
  ELSE 'FAIL  V08 the guard is missing, not deferred, or can be switched off by replication' END;

RESET ROLE;
