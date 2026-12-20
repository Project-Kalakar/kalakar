-- DM-13 1.2, website enquiries only (R-0023). No staff owner, quote or account implied.
BEGIN;
SET LOCAL ROLE kalakar_corporate_owner;

-- Reserve a contact before the first call to the vault. An interrupted submission can
-- resume with that same subject. Only the digest survives, never the browser's nonce.
CREATE TABLE app.enquiry_submission (
  request_id uuid NOT NULL,
  digest bytea NOT NULL,
  CONSTRAINT enquiry_submission_pk PRIMARY KEY (request_id),
  CONSTRAINT enquiry_submission_uq UNIQUE (digest),
  CONSTRAINT enquiry_submission_size CHECK (octet_length(digest) = 32),
  CONSTRAINT enquiry_submission_v7 CHECK (request_id::text ~ '^[0-9a-f-]{14}7...-[89ab]')
);

CREATE TABLE app.gifting_enquiry (
  request_id uuid NOT NULL,
  name_token text COLLATE "C" NOT NULL,
  email_token text COLLATE "C" NOT NULL,
  phone_token text COLLATE "C",
  company_token text COLLATE "C" NOT NULL,
  message_token text COLLATE "C",
  occasion text COLLATE "C" NOT NULL,
  estimated_gifts integer NOT NULL,
  needed_on date NOT NULL,
  received_at timestamptz NOT NULL,
  purpose_code text COLLATE "C" NOT NULL,
  notice_hash bytea NOT NULL,
  reply_consent boolean NOT NULL,
  is_synthetic boolean NOT NULL,
  CONSTRAINT gifting_enquiry_pk PRIMARY KEY (request_id),
  CONSTRAINT gifting_enquiry_submission_fk FOREIGN KEY (request_id)
    REFERENCES app.enquiry_submission (request_id),
  CONSTRAINT gifting_enquiry_tokens CHECK (
    name_token ~ '^tok_[0-7][0-9A-HJKMNP-TV-Z]{25}$'
    AND email_token ~ '^tok_[0-7][0-9A-HJKMNP-TV-Z]{25}$'
    AND (phone_token IS NULL OR phone_token ~ '^tok_[0-7][0-9A-HJKMNP-TV-Z]{25}$')
    AND company_token ~ '^tok_[0-7][0-9A-HJKMNP-TV-Z]{25}$'
    AND (message_token IS NULL OR message_token ~ '^tok_[0-7][0-9A-HJKMNP-TV-Z]{25}$')),
  CONSTRAINT gifting_enquiry_occasion CHECK (occasion IN ('Diwali','Year-end thank-you',
    'Client gift','Employee milestone','Event or offsite','Something else')),
  CONSTRAINT gifting_enquiry_count CHECK (estimated_gifts BETWEEN 1 AND 99999),
  CONSTRAINT gifting_enquiry_date CHECK (isfinite(needed_on) AND isfinite(received_at)
    AND needed_on > (received_at AT TIME ZONE 'Asia/Kolkata')::date),
  CONSTRAINT gifting_enquiry_consent CHECK (purpose_code = 'gifting_reply' AND octet_length(notice_hash) = 32 AND reply_consent),
  CONSTRAINT gifting_enquiry_fixture CHECK (is_synthetic)
);
GRANT SELECT, INSERT ON app.enquiry_submission, app.gifting_enquiry TO kalakar_corporate_app;

-- Keep every 1.1 gate. Allow one new pair, keyed by the request's correlation reference.
ALTER TABLE app.outbox
  DROP CONSTRAINT outbox_event_type,
  DROP CONSTRAINT outbox_aggregate_type,
  DROP CONSTRAINT outbox_order_events_by_order,
  ADD CONSTRAINT outbox_event_type CHECK (topic <> 'kalakar.demand.corporate.v1'
    OR event_type IN ('QuoteRequested','QuoteApproved','CorporateOrderConfirmed',
      'ComponentsCommitted','CorporateOrderDelivered','CorporateOrderCancelled',
      'ImpactReportGenerated','GiftingEnquiryReceived')),
  ADD CONSTRAINT outbox_aggregate_type CHECK (topic <> 'kalakar.demand.corporate.v1'
    OR aggregate_type IN ('quote','corporate_order','gifting_enquiry')),
  ADD CONSTRAINT outbox_order_events_by_order CHECK (topic <> 'kalakar.demand.corporate.v1'
    OR aggregate_type = 'corporate_order'
    OR event_type IN ('QuoteRequested','QuoteApproved','GiftingEnquiryReceived')),
  ADD CONSTRAINT outbox_enquiry_pair CHECK (
    (event_type = 'GiftingEnquiryReceived') = (aggregate_type = 'gifting_enquiry')
    AND (aggregate_type <> 'gifting_enquiry' OR aggregate_id ~ '^req_[0-7][0-9A-HJKMNP-TV-Z]{25}$'));
COMMIT;
