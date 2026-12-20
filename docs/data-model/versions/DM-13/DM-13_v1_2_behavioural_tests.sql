-- DM-13 revision 1.2. Use the unchanged 1.1 harness and report a separate total.
\set ON_ERROR_STOP 1
\o /dev/null
INSERT INTO t.base VALUES ('submission','enquiry_submission',jsonb_build_object(
  'request_id',t.u(90001),'digest',decode(repeat('ab',32),'hex')));
INSERT INTO t.base VALUES ('gift','gifting_enquiry',jsonb_build_object(
  'request_id',t.u(90001),'name_token',t.ref('tok',1),'email_token',t.ref('tok',2),
  'company_token',t.ref('tok',3),'occasion','Diwali','estimated_gifts',25,
  'received_at','2026-01-01 18:30+00','needed_on','2026-01-03',
  'purpose_code','gifting_reply','notice_hash',decode(repeat('ab',32),'hex'),'reply_consent',true,'is_synthetic',true));
CREATE FUNCTION t.gift(overrides jsonb DEFAULT '{}') RETURNS text LANGUAGE sql AS $$
  SELECT t.row('submission') || ';' || t.row('gift',overrides)
$$;
SELECT t.ok('WEB01',t.gift());
SELECT t.ok('WEB02',t.gift(jsonb_build_object('phone_token',t.ref('tok',4),'message_token',t.ref('tok',5))));
SELECT t.no('WEB03','enquiry_submission_size',t.row('submission','{"digest":"short"}'));
SELECT t.no('WEB04','enquiry_submission_v7',t.row('submission','{"request_id":"00000000-0000-4000-8000-000000000000"}'));
SELECT t.no('WEB05','enquiry_submission_uq',t.row('submission') || ';' ||
  t.row('submission',jsonb_build_object('request_id',t.u(90002))));
SELECT t.no('WEB06','gifting_enquiry_submission_fk',t.row('gift'));
SELECT t.no('WEB07','gifting_enquiry_pk',t.gift() || ';' || t.row('gift'));
SELECT t.no('WEB08','42501',t.gift() || ';DELETE FROM app.gifting_enquiry');
SELECT t.no('WEB09','42501',t.gift() || ';UPDATE app.gifting_enquiry SET reply_consent=false');
SELECT t.no('WEB10','gifting_enquiry_tokens',t.gift('{"name_token":"words"}'));
SELECT t.no('WEB11','gifting_enquiry_tokens',t.gift('{"email_token":"words"}'));
SELECT t.no('WEB12','gifting_enquiry_tokens',t.gift('{"phone_token":"words"}'));
SELECT t.no('WEB13','gifting_enquiry_tokens',t.gift('{"company_token":"words"}'));
SELECT t.no('WEB14','gifting_enquiry_tokens',t.gift('{"message_token":"words"}'));
SELECT t.no('WEB15','gifting_enquiry_occasion',t.gift('{"occasion":"words"}'));
SELECT t.no('WEB16','gifting_enquiry_count',t.gift('{"estimated_gifts":0}'));
SELECT t.no('WEB17','gifting_enquiry_count',t.gift('{"estimated_gifts":100000}'));
SELECT t.no('WEB18','gifting_enquiry_date',t.gift('{"needed_on":"2026-01-02"}'));
SELECT t.no('WEB19','gifting_enquiry_date',t.gift('{"needed_on":"infinity"}'));
SELECT t.no('WEB20','gifting_enquiry_consent',t.gift('{"notice_hash":"short"}'));
SELECT t.no('WEB21','gifting_enquiry_consent',t.gift('{"reply_consent":false}'));
SELECT t.no('WEB22','gifting_enquiry_fixture',t.gift('{"is_synthetic":false}'));
INSERT INTO t.base VALUES ('gift_event','outbox',jsonb_build_object(
  'event_id',t.ev(90001),'aggregate_id',t.ref('req',1),'aggregate_type','gifting_enquiry',
  'event_type','GiftingEnquiryReceived','topic','kalakar.demand.corporate.v1','envelope','{}'::jsonb));
SELECT t.ok('WEB23',t.row('gift_event'));
SELECT t.no('WEB24','outbox_enquiry_pair',t.row('gift_event',jsonb_build_object('aggregate_id',t.ref('corp',1))));
SELECT t.no('WEB25','outbox_enquiry_pair',t.row('gift_event',jsonb_build_object(
  'aggregate_type','quote','aggregate_id',t.ref('quote',1))));
SELECT t.no('WEB26','outbox_enquiry_pair',t.row('gift_event','{"event_type":"CorporateOrderConfirmed"}'));
SELECT t.no('WEB27','gifting_enquiry_consent',t.gift('{"purpose_code":"marketing"}'));
\o
SELECT id,expect,got FROM t.result WHERE id LIKE 'WEB%' AND NOT passed ORDER BY id;
SELECT count(*) FILTER (WHERE passed) AS revision_passed,
       count(*) FILTER (WHERE NOT passed) AS revision_failed, count(*) AS revision_total
  FROM t.result WHERE id LIKE 'WEB%';
