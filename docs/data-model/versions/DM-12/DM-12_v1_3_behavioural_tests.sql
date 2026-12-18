-- DM-12 1.3 · run after the unchanged delivered suite, using its rolled-back probes.
\set ON_ERROR_STOP 1
\o /dev/null
CREATE FUNCTION t.labelled(label text) RETURNS text LANGUAGE sql AS $f$
  SELECT format($q$INSERT INTO app.address
   (address_id, principal_id, address_token, pincode, state_code, country_code, address_label)
   VALUES (t.u(299), t.u(1), t.ref('tok', 1), '175101', '02', 'IN', %L)$q$, label)
$f$;
SELECT t.ok('R13N01 Home', t.labelled('Home'));
SELECT t.ok('R13N02 Office', t.labelled('Office'));
SELECT t.ok('R13N03 unlabelled', t.labelled(NULL));
SELECT t.no('R13N04 no free text', 'address_label_known', t.labelled('Free text'));
SELECT t.no('R13N05 no relabelling', '42501', t.labelled('Home') ||
  $q$; UPDATE app.address SET address_label='Office' WHERE address_id=t.u(299)$q$);

CREATE FUNCTION t.noted(tok text DEFAULT t.ref('tok', 93), bytes int DEFAULT 32)
RETURNS text LANGUAGE sql AS $f$
 SELECT format($q$INSERT INTO app.return_request (return_request_id, order_id, allocation_id,
   shipment_id, delivered_at, requested_at, claim_reason_code, state, buyer_note_token, buyer_note_key)
   VALUES (t.u(40001), t.u(503), t.u(10303), t.u(703), t.tsd('09', '15:00'), t.tsd('10', '09:00'),
           'RET.DAMAGED_IN_TRANSIT', 'requested', %L, decode(repeat('ab',%L::int),'hex'))$q$, tok, bytes)
$f$;
SELECT t.ok('R13N06 optional note', t.noted());
SELECT t.no('R13N07 no raw words', 'return_request_note_token', t.noted('Some text'));
SELECT t.no('R13N08 key alone', 'return_request_note_pair', t.noted(NULL));
SELECT t.no('R13N09 token alone', 'return_request_note_pair', t.noted(bytes=>NULL));
SELECT t.no('R13N10 wrong key length', 'return_request_note_length', t.noted(bytes=>31));
SELECT t.no('R13N11 no replacement', 'KLK.RETURN_NOTE_IMMUTABLE', t.noted() ||
  $q$; UPDATE app.return_request SET buyer_note_token=t.ref('tok',94) WHERE return_request_id=t.u(40001)$q$);
SELECT t.no('R13N12 no new key', 'KLK.RETURN_NOTE_IMMUTABLE', t.noted() ||
  $q$; UPDATE app.return_request SET buyer_note_key=decode(repeat('bc',32),'hex') WHERE return_request_id=t.u(40001)$q$);
CREATE FUNCTION t.forgotten() RETURNS text LANGUAGE sql AS $f$ SELECT $q$;
 DO $d$ BEGIN IF NOT EXISTS (SELECT 1 FROM app.return_request WHERE return_request_id=t.u(40001)
   AND buyer_note_token IS NULL AND buyer_note_key IS NULL) THEN RAISE EXCEPTION 'T.STILL_KEPT';
 END IF; END $d$$q$ $f$;
SELECT t.ok('R13N13 approval forgets', t.noted() || t.approve() || t.forgotten());
SELECT t.ok('R13N14 decline forgets', t.noted() || replace(t.approve(), 'approved', 'declined') || t.forgotten());
SELECT t.no('R13N15 cannot add later', 'KLK.RETURN_NOTE_IMMUTABLE', t.ret() ||
 $q$; UPDATE app.return_request SET buyer_note_key=decode(repeat('bc',32),'hex'),
   buyer_note_token=t.ref('tok',94) WHERE return_request_id=t.u(40001)$q$);
\o
SELECT count(*) FILTER (WHERE pass) AS revision_passed, count(*) FILTER (WHERE NOT pass) AS revision_failed,
       count(*) AS revision_total FROM t.result WHERE id LIKE 'R13N__ %';
SELECT id, expect, got FROM t.result WHERE id LIKE 'R13N__ %' AND NOT pass ORDER BY n;
