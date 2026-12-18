-- DM-12 revision 1.3 · decision 0109 · apply once after 1.2
BEGIN;
SET LOCAL ROLE kalakar_order_owner;

-- Old addresses remain unlabelled. The app can already insert, but only retire, an address.
ALTER TABLE app.address
  ADD COLUMN address_label text COLLATE "C",
  ADD CONSTRAINT address_label_known CHECK (address_label IN ('Home', 'Office'));

-- No words here. The vault holds a sealed message, readable only with the short-lived key.
ALTER TABLE app.return_request
  ADD COLUMN buyer_note_token text COLLATE "C",
  ADD COLUMN buyer_note_key bytea,
  ADD CONSTRAINT return_request_note_pair CHECK
    ((buyer_note_token IS NULL) = (buyer_note_key IS NULL)),
  ADD CONSTRAINT return_request_note_token CHECK
    (buyer_note_token ~ '^tok_[0-9A-HJKMNP-TV-Z]{26}$'),
  ADD CONSTRAINT return_request_note_length CHECK (octet_length(buyer_note_key) = 32),
  ADD CONSTRAINT return_request_note_pending CHECK
    (state = 'requested' OR buyer_note_token IS NULL);

-- The note belongs only to the initial request. A decision discards both fields atomically.
-- Keep DM-12's eight always-on guards. Extend the existing one after all 1.2 checks.
CREATE OR REPLACE FUNCTION app.return_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'requested' THEN
      RAISE EXCEPTION 'KLK.RETURN_BIRTH: born %', NEW.state;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.state <> OLD.state AND NOT (
       (OLD.state = 'requested' AND NEW.state IN ('approved', 'declined'))
    OR (OLD.state = 'approved' AND NEW.state = 'received')
    OR (OLD.state = 'received' AND NEW.state IN ('refunded', 'closed'))) THEN
    RAISE EXCEPTION 'KLK.RETURN_TRANSITION: % -> %', OLD.state, NEW.state;
  END IF;
  IF NEW.claim_reason_code <> OLD.claim_reason_code
     OR NEW.requested_at <> OLD.requested_at
     OR NEW.delivered_at <> OLD.delivered_at THEN
    RAISE EXCEPTION 'KLK.RETURN_IMMUTABLE: the claim is what the buyer said';
  END IF;
  -- Revision 1.1, DM-18 §11: a commissioned object is non-returnable except
  -- for damage. The policy CHECK already refuses variation and a changed
  -- mind; this answers the one claim it would otherwise let through.
  IF NEW.state NOT IN ('requested', 'declined')
     AND NEW.claim_reason_code = 'RET.MISDESCRIBED'
     AND EXISTS (SELECT 1 FROM app.allocation a
                  WHERE a.allocation_id = NEW.allocation_id
                    AND a.commission_ref IS NOT NULL) THEN
    RAISE EXCEPTION 'KLK.RETURN_COMMISSION_DAMAGE_ONLY: % was made to order',
      NEW.allocation_id;
  END IF;
  IF NEW.buyer_note_token IS DISTINCT FROM OLD.buyer_note_token
     OR NEW.buyer_note_key IS DISTINCT FROM OLD.buyer_note_key THEN
    RAISE EXCEPTION 'KLK.RETURN_NOTE_IMMUTABLE: cannot change a submitted note';
  END IF;
  IF NEW.state <> 'requested' THEN
    NEW.buyer_note_token := NULL;
    NEW.buyer_note_key := NULL;
  END IF;
  RETURN NEW;
END $$;
COMMIT;
