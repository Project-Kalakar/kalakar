-- ============================================================
-- DM-04 PAYMENT & INVOICING · kalakar_payment · SVC-10
-- Migration 1.2 -> 1.3: a refund of money taken before any invoice.
-- Written by Claude Code under decision 0094 (item 12) and recorded in decision 0098;
-- revision 1.2's files are unchanged beside it. Run after DM-04_schema.sql, on a fresh
-- database or on a 1.2 one holding rows: it adds a column with a default and changes no row.
--
-- Revision 1.2's refund_completed_has_credit_note requires every completed refund to name
-- a credit note, and a credit note reverses an invoice. DM-04 §13 issues the invoice at
-- dispatch, so money taken for an order that is never dispatched has no invoice to credit:
-- a capture after the hold ended and the piece was sold (D-30, F-16), a piece that failed
-- its inspection (F-03), a payment for an order cancelled before dispatch. No GST invoice
-- was raised for that money, so no credit note can exist for it, and its refund could
-- never complete. Revision 1.3 lets such a refund say so, and refuses the claim when the
-- order has an invoice: a refund of an invoiced sale still needs its credit note (D-33).
-- ============================================================

SET ROLE kalakar_payment_owner;

ALTER TABLE app.refund
  ADD COLUMN before_invoice boolean NOT NULL DEFAULT false;

-- A completed refund names its credit note, or was of money taken before any invoice.
ALTER TABLE app.refund DROP CONSTRAINT refund_completed_has_credit_note;
ALTER TABLE app.refund ADD CONSTRAINT refund_completed_has_credit_note CHECK (
  state <> 'completed' OR credit_note_id IS NOT NULL OR before_invoice);

-- Money returned before an invoice has no credit note to name.
ALTER TABLE app.refund ADD CONSTRAINT refund_before_invoice_has_no_note CHECK (
  NOT before_invoice OR credit_note_id IS NULL);

-- The claim is checked at commit, against the register: an order with an invoice of its
-- own (not a credit note) cannot be refunded as though it had none. At commit, so that a
-- refund and an invoice written in one transaction are judged together.
CREATE FUNCTION app.refund_before_invoice_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.before_invoice AND EXISTS (
       SELECT 1 FROM app.invoice_register i
         JOIN app.payment_intent p ON p.order_ref = i.order_ref
        WHERE p.payment_intent_id = NEW.payment_intent_id
          AND i.reverses_invoice_id IS NULL) THEN
    RAISE EXCEPTION 'KLK.REFUND_INVOICED: refund % is of an invoiced sale and needs its credit note',
      NEW.refund_id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER refund_before_invoice_ck
  AFTER INSERT OR UPDATE OF before_invoice, state ON app.refund
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION app.refund_before_invoice_guard();
ALTER TABLE app.refund ENABLE ALWAYS TRIGGER refund_before_invoice_ck;

RESET ROLE;
