-- ============================================================
-- DM-04 PAYMENT & INVOICING · kalakar_payment · SVC-10
-- Conventions: DM-00 revision 2.5. Revision 1.2 of this file: gateway_event's months
-- by one function, August 2026 to December 2027. Revision 1.1: §15
-- processed_event in its 1.6 form, the audit exception on the outbox, the
-- buyer's PO on the invoice register, and partition keys Gate 4 can pass.
-- ============================================================

CREATE ROLE kalakar_payment_owner    NOLOGIN NOINHERIT;
CREATE ROLE kalakar_payment_migrator LOGIN NOINHERIT IN ROLE kalakar_payment_owner;
CREATE ROLE kalakar_payment_app      LOGIN NOINHERIT;

CREATE SCHEMA app AUTHORIZATION kalakar_payment_owner;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO kalakar_payment_app, kalakar_payment_migrator;
ALTER DEFAULT PRIVILEGES FOR ROLE kalakar_payment_owner IN SCHEMA app
  REVOKE ALL ON TABLES FROM PUBLIC;

CREATE EXTENSION IF NOT EXISTS btree_gist;
SET ROLE kalakar_payment_owner;

CREATE FUNCTION app.deny_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'KLK.APPEND_ONLY_VIOLATION: % is append-only', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;

-- ---------- T-04.01  hsn_rate ----------
-- D-33: GST effective-dated per HSN. Handicraft rates are not uniform and they
-- change; the rate table carries validity windows and an invoice snapshots it.
CREATE TABLE app.hsn_rate (
  hsn_rate_id          uuid     NOT NULL,
  hsn_code             text     COLLATE "C" NOT NULL,
  description          text     NOT NULL,
  rate_bp              integer  NOT NULL,
  cess_bp              integer  NOT NULL DEFAULT 0,
  effective_from       date     NOT NULL,
  effective_to         date     NULL,
  confirmed_by_ca      boolean  NOT NULL DEFAULT false,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT hsn_rate_pk PRIMARY KEY (hsn_rate_id),
  CONSTRAINT hsn_rate_code_form CHECK (hsn_code ~ '^[0-9]{4,8}$'),
  -- Basis points, so 5% is 500 and 12% is 1200. A percentage stored as a
  -- decimal is a floating-point tax calculation waiting to happen (D-07).
  CONSTRAINT hsn_rate_bp_bounded CHECK (rate_bp BETWEEN 0 AND 10000),
  CONSTRAINT hsn_rate_cess_bounded CHECK (cess_bp BETWEEN 0 AND 10000),
  CONSTRAINT hsn_rate_window_ordered CHECK (
    effective_to IS NULL OR effective_to > effective_from),
  -- DM-00 §19: one rate per HSN at any instant. Two overlapping rates would
  -- make the tax on an invoice depend on which row the query happened to read.
  CONSTRAINT hsn_rate_no_overlap_ex EXCLUDE USING gist (
    hsn_code WITH =, daterange(effective_from, effective_to) WITH &&)
);

CREATE INDEX hsn_rate_lookup_ix ON app.hsn_rate (hsn_code, effective_from DESC);

-- ---------- T-04.02  payment_intent ----------
CREATE TABLE app.payment_intent (
  payment_intent_id    uuid     NOT NULL,
  display_id           text     COLLATE "C" NOT NULL,
  order_ref            uuid     NOT NULL,
  buyer_ref            uuid     NULL,
  amount_minor         bigint   NOT NULL,
  currency_code        text     COLLATE "C" NOT NULL DEFAULT 'INR',
  state                text     COLLATE "C" NOT NULL DEFAULT 'created',
  state_reason_code    text     COLLATE "C" NULL,
  failure_class        text     COLLATE "C" NULL,
  gateway              text     COLLATE "C" NOT NULL,
  gateway_intent_ref   text     COLLATE "C" NULL,
  method               text     COLLATE "C" NULL,
  idempotency_key      text     COLLATE "C" NOT NULL,
  captured_amount_minor bigint  NOT NULL DEFAULT 0,
  refunded_amount_minor bigint  NOT NULL DEFAULT 0,
  created_at           timestamptz NOT NULL,
  captured_at          timestamptz NULL,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT payment_intent_pk PRIMARY KEY (payment_intent_id),
  CONSTRAINT payment_intent_display_uq UNIQUE (display_id),
  CONSTRAINT payment_intent_key_uq UNIQUE (idempotency_key),
  CONSTRAINT payment_intent_display_form CHECK (
    display_id ~ '^pay_[0-9A-HJKMNP-TV-Z]{26}$'),
  CONSTRAINT payment_intent_state CHECK (state IN (
    'created','pending','captured','failed','cancelled','expired','refunded','partly_refunded')),
  CONSTRAINT payment_intent_method CHECK (
    method IS NULL OR method IN ('upi','card','netbanking','wallet')),
  CONSTRAINT payment_intent_amount_positive CHECK (amount_minor > 0),
  CONSTRAINT payment_intent_currency CHECK (char_length(currency_code) = 3),
  -- Blueprint §10: failure classification separates user error from gateway
  -- failure. Only one of them is worth retrying, and only one is the buyer's.
  CONSTRAINT payment_intent_failure_pair CHECK (
    (state = 'failed') = (failure_class IS NOT NULL)),
  CONSTRAINT payment_intent_failure_class CHECK (
    failure_class IS NULL OR failure_class IN (
      'user_abandoned','user_declined','insufficient_funds',
      'gateway_timeout','gateway_error','fraud_blocked')),
  CONSTRAINT payment_intent_captured_pair CHECK (
    (state IN ('captured','refunded','partly_refunded')) = (captured_at IS NOT NULL)),
  -- A double capture is the incident this service exists to prevent. Capturing
  -- more than was authorised is refused arithmetically, not procedurally.
  CONSTRAINT payment_intent_no_overcapture CHECK (
    captured_amount_minor >= 0 AND captured_amount_minor <= amount_minor),
  CONSTRAINT payment_intent_no_overrefund CHECK (
    refunded_amount_minor >= 0 AND refunded_amount_minor <= captured_amount_minor),
  CONSTRAINT payment_intent_refund_state_agrees CHECK (
    (state = 'refunded') = (captured_amount_minor > 0
      AND refunded_amount_minor = captured_amount_minor))
);

CREATE INDEX payment_intent_order_ix ON app.payment_intent (order_ref);
CREATE INDEX payment_intent_gateway_ref_ix ON app.payment_intent (gateway, gateway_intent_ref)
  WHERE gateway_intent_ref IS NOT NULL;
CREATE INDEX payment_intent_open_ix ON app.payment_intent (created_at)
  WHERE state IN ('created','pending');

-- ---------- T-04.03  gateway_event ----------
-- Append-only webhook log. Gateways retry aggressively; a double capture is a
-- real incident, so dedup is a unique constraint rather than a code path.
CREATE TABLE app.gateway_event (
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  gateway_event_id     uuid       NOT NULL,
  gateway              text       COLLATE "C" NOT NULL,
  provider_event_id    text       COLLATE "C" NOT NULL,
  event_type           text       COLLATE "C" NOT NULL,
  payment_intent_id    uuid       NULL,
  signature_verified   boolean    NOT NULL,
  within_replay_window boolean    NOT NULL,
  processing_outcome   text       COLLATE "C" NOT NULL,
  rejection_reason_code text      COLLATE "C" NULL,
  provider_timestamp   timestamptz NOT NULL,
  payload_hash         bytea      NOT NULL,
  is_synthetic         boolean    NOT NULL DEFAULT false,
  CONSTRAINT gateway_event_pk PRIMARY KEY (recorded_at, gateway_event_id),
  CONSTRAINT gateway_event_outcome CHECK (processing_outcome IN (
    'applied','duplicate_ignored','rejected_signature','rejected_stale','rejected_unknown')),
  CONSTRAINT gateway_event_hash_len CHECK (octet_length(payload_hash) = 32),
  CONSTRAINT gateway_event_rejection_pair CHECK (
    (processing_outcome LIKE 'rejected%') = (rejection_reason_code IS NOT NULL)),
  -- A webhook may only change state if it was signed AND fresh. Encoding it
  -- here means an implementation that forgets one cannot record having applied
  -- the event, so the failure is a rejected insert rather than a silent
  -- acceptance of a forged or replayed message.
  CONSTRAINT gateway_event_applied_was_verified CHECK (
    processing_outcome <> 'applied' OR (signature_verified AND within_replay_window))
) PARTITION BY RANGE (recorded_at);

CREATE TRIGGER gateway_event_ao BEFORE UPDATE OR DELETE ON app.gateway_event
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.gateway_event ENABLE ALWAYS TRIGGER gateway_event_ao;

-- One IST month of the webhook log, with everything a month needs in one
-- statement: the owner (whoever runs the job), the append-only guard ENABLE
-- ALWAYS, the application's grant and the key named for the partition (DM-00
-- §11). Until v1.2 two months were typed by hand and the last ended on 30
-- September 2026: from then no webhook could be recorded, so no payment could
-- be captured. The factory creates August 2026 to December 2027; DM-00 §24's
-- scheduled job calls this function for each later month. Owner only: it is DDL.
CREATE FUNCTION app.add_gateway_event_month(m date) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE p text := 'gateway_event_' || to_char(m, 'YYYY"m"MM');
BEGIN
  IF m <> date_trunc('month', m)::date THEN
    RAISE EXCEPTION 'KLK.PARTITION_NOT_A_MONTH: % is not the first of a month', m
      USING ERRCODE = '22023';
  END IF;
  EXECUTE format('CREATE TABLE app.%I PARTITION OF app.gateway_event '
    'FOR VALUES FROM (%L) TO (%L)', p,
    m::timestamp AT TIME ZONE 'Asia/Kolkata',
    (m + interval '1 month')::timestamp AT TIME ZONE 'Asia/Kolkata');
  EXECUTE format('ALTER TABLE app.%I OWNER TO kalakar_payment_owner', p);
  EXECUTE format('ALTER INDEX app.%I RENAME TO %I', p || '_pkey', p || '_pk');
  EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_payment_app', p);
  EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I '
    'FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()', p || '_ao', p);
  EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', p, p || '_ao');
  RETURN p;
END $$;
REVOKE EXECUTE ON FUNCTION app.add_gateway_event_month(date) FROM PUBLIC;

SELECT app.add_gateway_event_month(m::date)
  FROM generate_series(date '2026-08-01', date '2027-12-01', interval '1 month') m;
GRANT SELECT, INSERT ON app.gateway_event TO kalakar_payment_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.gateway_event
  FROM PUBLIC, kalakar_payment_app, kalakar_payment_migrator;

-- ---------- T-04.04  gateway_event_seen ----------
-- The dedup table. Unpartitioned so the uniqueness is global rather than
-- per-month: a webhook retried across a month boundary must still dedup.
CREATE TABLE app.gateway_event_seen (
  gateway              text     COLLATE "C" NOT NULL,
  provider_event_id    text     COLLATE "C" NOT NULL,
  first_seen_at        timestamptz NOT NULL DEFAULT clock_timestamp(),
  seen_count           integer  NOT NULL DEFAULT 1,
  CONSTRAINT gateway_event_seen_pk PRIMARY KEY (gateway, provider_event_id),
  CONSTRAINT gateway_event_seen_count CHECK (seen_count >= 1)
);

-- ---------- T-04.05  series_counter ----------
-- DM-00 §21 verbatim. A PostgreSQL sequence cannot be gapless.
CREATE TABLE app.series_counter (
  series               text     COLLATE "C" NOT NULL,
  financial_year       text     COLLATE "C" NOT NULL,
  next_value           bigint   NOT NULL DEFAULT 1,
  updated_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT series_counter_pk PRIMARY KEY (series, financial_year),
  CONSTRAINT series_counter_series CHECK (
    series IN ('B2C','B2B','CN_B2C','CN_B2B')),
  CONSTRAINT series_counter_fy CHECK (financial_year ~ '^[0-9]{2}-[0-9]{2}$'),
  CONSTRAINT series_counter_positive CHECK (next_value >= 1)
);

-- ---------- T-04.06  invoice_register ----------
-- Append-only. Rule 46 CGST: consecutive serial, unique within the financial
-- year, at most sixteen characters.
CREATE TABLE app.invoice_register (
  invoice_id           uuid     NOT NULL,
  invoice_number       text     COLLATE "C" NOT NULL,
  series               text     COLLATE "C" NOT NULL,
  financial_year       text     COLLATE "C" NOT NULL,
  serial_in_series     bigint   NOT NULL,
  order_ref            uuid     NOT NULL,
  payment_intent_id    uuid     NULL,
  buyer_kind           text     COLLATE "C" NOT NULL,
  buyer_gstin          text     COLLATE "C" NULL,
  buyer_po_reference   text     COLLATE "C" NULL,  -- v1.1: was po_reference
  place_of_supply      text     COLLATE "C" NOT NULL,
  gross_minor          bigint   NOT NULL,
  tax_minor            bigint   NOT NULL,
  net_minor            bigint   NOT NULL,
  rounding_minor       bigint   NOT NULL DEFAULT 0,
  currency_code        text     COLLATE "C" NOT NULL DEFAULT 'INR',
  hsn_rate_id          uuid     NOT NULL,
  rate_bp_snapshot     integer  NOT NULL,
  irn                  text     COLLATE "C" NULL,
  irn_acknowledged_at  timestamptz NULL,
  reverses_invoice_id  uuid     NULL,
  issued_at            timestamptz NOT NULL,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT invoice_register_pk PRIMARY KEY (invoice_id),
  CONSTRAINT invoice_register_number_uq UNIQUE (invoice_number),
  -- Gaplessness is asserted here: the serial is unique within series and year,
  -- and allocated inside the same transaction as this insert (DM-00 §21).
  CONSTRAINT invoice_register_serial_uq UNIQUE (series, financial_year, serial_in_series),
  CONSTRAINT invoice_register_rate_fk FOREIGN KEY (hsn_rate_id)
    REFERENCES app.hsn_rate (hsn_rate_id),
  CONSTRAINT invoice_register_reverses_fk FOREIGN KEY (reverses_invoice_id)
    REFERENCES app.invoice_register (invoice_id),
  -- Rule 46: at most sixteen characters.
  CONSTRAINT invoice_register_number_length CHECK (char_length(invoice_number) <= 16),
  CONSTRAINT invoice_register_number_form CHECK (
    invoice_number ~ '^[A-Z0-9/-]{1,16}$'),
  CONSTRAINT invoice_register_series CHECK (series IN ('B2C','B2B','CN_B2C','CN_B2B')),
  CONSTRAINT invoice_register_fy CHECK (financial_year ~ '^[0-9]{2}-[0-9]{2}$'),
  CONSTRAINT invoice_register_serial_positive CHECK (serial_in_series >= 1),
  CONSTRAINT invoice_register_buyer_kind CHECK (buyer_kind IN ('consumer','corporate')),
  -- Blueprint §15: the split must sum to exactly what the customer paid.
  -- Net absorbs the residue, so the residue can never inflate a tax liability.
  CONSTRAINT invoice_register_split_sums CHECK (net_minor + tax_minor = gross_minor),
  -- And the tax must be the blueprint's formula, recomputed. Every input is in
  -- the row, so this is checkable rather than merely documented:
  --   tax = round_half_up(gross x rate_bp / (10000 + rate_bp))
  -- Integer arithmetic throughout; abs() so a credit note checks identically.
  CONSTRAINT invoice_register_tax_is_computed CHECK (
    abs(tax_minor) = (abs(gross_minor) * rate_bp_snapshot
                      + (10000 + rate_bp_snapshot) / 2)
                     / (10000 + rate_bp_snapshot)),
  -- A credit note credits tax as well as value, so the sign of every component
  -- follows the sign of the gross. Requiring tax >= 0 would have made a credit
  -- note unrepresentable, and the GSTR-1 filing would never net down.
  CONSTRAINT invoice_register_amounts CHECK (
    gross_minor <> 0 AND net_minor <> 0
    AND sign(tax_minor) IN (0, sign(gross_minor))
    AND sign(net_minor) = sign(gross_minor)),
  CONSTRAINT invoice_register_rate_snapshot CHECK (rate_bp_snapshot BETWEEN 0 AND 10000),
  -- A B2B invoice without a GSTIN is not a B2B invoice; a B2C one with a GSTIN
  -- is in the wrong series and will not reconcile against a GSTR filing.
  CONSTRAINT invoice_register_b2b_has_gstin CHECK (
    (series IN ('B2B','CN_B2B')) = (buyer_gstin IS NOT NULL)),
  CONSTRAINT invoice_register_gstin_form CHECK (
    buyer_gstin IS NULL OR buyer_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]{3}$'),
  CONSTRAINT invoice_register_kind_matches_series CHECK (
    (buyer_kind = 'corporate') = (series IN ('B2B','CN_B2B'))),
  -- Revision 1.1 (DM-13 §05): a corporate buyer's invoice quotes its PO, as
  -- their accounts payable will not pay one that does not; a consumer's
  -- carries none. The credit note follows its invoice's kind.
  CONSTRAINT invoice_register_po_follows_kind CHECK (
    (buyer_kind = 'corporate') = (buyer_po_reference IS NOT NULL)),
  CONSTRAINT invoice_register_po_form CHECK (
    buyer_po_reference IS NULL OR char_length(buyer_po_reference) BETWEEN 1 AND 64),
  -- A credit note reverses an invoice and lives in its own series; an invoice
  -- reverses nothing. Corrections are never edits (D-33).
  CONSTRAINT invoice_register_credit_note_reverses CHECK (
    (series IN ('CN_B2C','CN_B2B')) = (reverses_invoice_id IS NOT NULL)),
  -- A credit note carries negative amounts, an invoice positive ones, so the
  -- register sums to the net tax position without a CASE anywhere.
  CONSTRAINT invoice_register_sign_follows_series CHECK (
    (series IN ('CN_B2C','CN_B2B')) = (gross_minor < 0)),
  CONSTRAINT invoice_register_irn_pair CHECK (
    (irn IS NULL) = (irn_acknowledged_at IS NULL))
);

CREATE TRIGGER invoice_register_ao BEFORE UPDATE OR DELETE ON app.invoice_register
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.invoice_register ENABLE ALWAYS TRIGGER invoice_register_ao;
GRANT SELECT, INSERT ON app.invoice_register TO kalakar_payment_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.invoice_register
  FROM PUBLIC, kalakar_payment_app, kalakar_payment_migrator;

CREATE INDEX invoice_register_order_ix ON app.invoice_register (order_ref);
CREATE INDEX invoice_register_period_ix
  ON app.invoice_register (financial_year, series, serial_in_series);
-- One credit note per invoice: two would credit the same sale twice.
CREATE UNIQUE INDEX invoice_register_one_credit_note_uq
  ON app.invoice_register (reverses_invoice_id) WHERE reverses_invoice_id IS NOT NULL;

-- ---------- T-04.07  invoice_line ----------
CREATE TABLE app.invoice_line (
  invoice_line_id      uuid     NOT NULL,
  invoice_id           uuid     NOT NULL,
  line_no              integer  NOT NULL,
  piece_ref            uuid     NULL,
  description          text     NOT NULL,
  hsn_code             text     COLLATE "C" NOT NULL,
  quantity             integer  NOT NULL,
  gross_minor          bigint   NOT NULL,
  tax_minor            bigint   NOT NULL,
  net_minor            bigint   NOT NULL,
  rate_bp_snapshot     integer  NOT NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT invoice_line_pk PRIMARY KEY (invoice_line_id),
  CONSTRAINT invoice_line_no_uq UNIQUE (invoice_id, line_no),
  CONSTRAINT invoice_line_invoice_fk FOREIGN KEY (invoice_id)
    REFERENCES app.invoice_register (invoice_id),
  CONSTRAINT invoice_line_quantity_positive CHECK (quantity >= 1),
  CONSTRAINT invoice_line_split_sums CHECK (net_minor + tax_minor = gross_minor),
  CONSTRAINT invoice_line_no_positive CHECK (line_no >= 1),
  CONSTRAINT invoice_line_hsn_form CHECK (hsn_code ~ '^[0-9]{4,8}$')
);

CREATE TRIGGER invoice_line_ao BEFORE UPDATE OR DELETE ON app.invoice_line
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.invoice_line ENABLE ALWAYS TRIGGER invoice_line_ao;
GRANT SELECT, INSERT ON app.invoice_line TO kalakar_payment_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.invoice_line
  FROM PUBLIC, kalakar_payment_app, kalakar_payment_migrator;

-- ---------- T-04.08  refund ----------
CREATE TABLE app.refund (
  refund_id            uuid     NOT NULL,
  payment_intent_id    uuid     NOT NULL,
  credit_note_id       uuid     NULL,
  amount_minor         bigint   NOT NULL,
  currency_code        text     COLLATE "C" NOT NULL DEFAULT 'INR',
  reason_code          text     COLLATE "C" NOT NULL,
  state                text     COLLATE "C" NOT NULL DEFAULT 'requested',
  state_reason_code    text     COLLATE "C" NULL,
  idempotency_key      text     COLLATE "C" NOT NULL,
  gateway_refund_ref   text     COLLATE "C" NULL,
  approved_by          uuid     NULL,
  requested_at         timestamptz NOT NULL,
  completed_at         timestamptz NULL,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT refund_pk PRIMARY KEY (refund_id),
  CONSTRAINT refund_key_uq UNIQUE (idempotency_key),
  CONSTRAINT refund_intent_fk FOREIGN KEY (payment_intent_id)
    REFERENCES app.payment_intent (payment_intent_id),
  CONSTRAINT refund_credit_note_fk FOREIGN KEY (credit_note_id)
    REFERENCES app.invoice_register (invoice_id),
  CONSTRAINT refund_state CHECK (
    state IN ('requested','approved','processing','completed','failed','rejected')),
  CONSTRAINT refund_amount_positive CHECK (amount_minor > 0),
  CONSTRAINT refund_reason_form CHECK (reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  CONSTRAINT refund_completed_pair CHECK ((state = 'completed') = (completed_at IS NOT NULL)),
  CONSTRAINT refund_terminal_reason CHECK (
    state NOT IN ('failed','rejected') OR state_reason_code IS NOT NULL),
  -- A completed refund must have its credit note. The original invoice is
  -- never touched; the credit note references it (D-33).
  CONSTRAINT refund_completed_has_credit_note CHECK (
    state <> 'completed' OR credit_note_id IS NOT NULL)
);

CREATE INDEX refund_intent_ix ON app.refund (payment_intent_id);
CREATE INDEX refund_open_ix ON app.refund (requested_at)
  WHERE state IN ('requested','approved','processing');

-- ---------- T-04.09  settlement ----------
CREATE TABLE app.settlement (
  settlement_id        uuid     NOT NULL,
  gateway              text     COLLATE "C" NOT NULL,
  gateway_settlement_ref text   COLLATE "C" NOT NULL,
  gross_minor          bigint   NOT NULL,
  fee_minor            bigint   NOT NULL,
  tax_on_fee_minor     bigint   NOT NULL DEFAULT 0,
  net_minor            bigint   NOT NULL,
  currency_code        text     COLLATE "C" NOT NULL DEFAULT 'INR',
  state                text     COLLATE "C" NOT NULL DEFAULT 'reported',
  variance_minor       bigint   NOT NULL DEFAULT 0,
  settled_on           date     NOT NULL,
  reconciled_at        timestamptz NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT settlement_pk PRIMARY KEY (settlement_id),
  CONSTRAINT settlement_ref_uq UNIQUE (gateway, gateway_settlement_ref),
  CONSTRAINT settlement_state CHECK (
    state IN ('reported','reconciled','disputed')),
  CONSTRAINT settlement_amounts CHECK (gross_minor > 0 AND fee_minor >= 0),
  -- The arithmetic the bank statement must agree with.
  CONSTRAINT settlement_net_is_derived CHECK (
    net_minor = gross_minor - fee_minor - tax_on_fee_minor),
  -- A reconciled settlement with an unexplained variance is not reconciled.
  CONSTRAINT settlement_reconciled_is_clean CHECK (
    state <> 'reconciled' OR (variance_minor = 0 AND reconciled_at IS NOT NULL))
);

CREATE INDEX settlement_open_ix ON app.settlement (settled_on) WHERE state <> 'reconciled';

-- ---------- T-04.10  settlement_line ----------
CREATE TABLE app.settlement_line (
  settlement_line_id   uuid     NOT NULL,
  settlement_id        uuid     NOT NULL,
  payment_intent_id    uuid     NULL,
  refund_id            uuid     NULL,
  amount_minor         bigint   NOT NULL,
  fee_minor            bigint   NOT NULL DEFAULT 0,
  matched              boolean  NOT NULL DEFAULT false,
  mismatch_reason_code text     COLLATE "C" NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT settlement_line_pk PRIMARY KEY (settlement_line_id),
  CONSTRAINT settlement_line_settlement_fk FOREIGN KEY (settlement_id)
    REFERENCES app.settlement (settlement_id),
  CONSTRAINT settlement_line_intent_fk FOREIGN KEY (payment_intent_id)
    REFERENCES app.payment_intent (payment_intent_id),
  CONSTRAINT settlement_line_refund_fk FOREIGN KEY (refund_id)
    REFERENCES app.refund (refund_id),
  -- A settlement line is either a capture or a refund, never both and never
  -- neither: an unattributed line is money the books cannot explain.
  CONSTRAINT settlement_line_exactly_one_side CHECK (
    (payment_intent_id IS NOT NULL) <> (refund_id IS NOT NULL)),
  CONSTRAINT settlement_line_unmatched_has_reason CHECK (
    matched OR mismatch_reason_code IS NOT NULL)
);

CREATE INDEX settlement_line_settlement_ix ON app.settlement_line (settlement_id);
CREATE INDEX settlement_line_unmatched_ix ON app.settlement_line (settlement_id)
  WHERE NOT matched;

-- ---------- T-04.11  outbox / T-04.12 processed_event ----------
CREATE TABLE app.outbox (
  outbox_id            bigint   GENERATED ALWAYS AS IDENTITY,
  aggregate_type       text     COLLATE "C" NOT NULL,
  aggregate_id         text     COLLATE "C" NOT NULL,
  event_id             uuid     NOT NULL,
  event_type           text     COLLATE "C" NOT NULL,
  topic                text     COLLATE "C" NOT NULL,
  envelope             jsonb    NOT NULL,
  status               text     COLLATE "C" NOT NULL DEFAULT 'unsent',
  attempt_count        integer  NOT NULL DEFAULT 0,
  last_error           text     NULL,
  created_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at              timestamptz NULL,
  CONSTRAINT outbox_pk PRIMARY KEY (outbox_id),
  CONSTRAINT outbox_event_uq UNIQUE (event_id),
  CONSTRAINT outbox_status CHECK (status IN ('unsent','sent','failed')),
  -- Its own topic, and the audit topic for AuditRecorded alone (DM-00 2.2
  -- §15): the closed rule refused the one event every service must write.
  CONSTRAINT outbox_topic CHECK (
    topic = 'kalakar.money.payment.v1'
    OR (topic = 'kalakar.platform.audit.v1'
        AND event_type = 'AuditRecorded' AND aggregate_type = 'audit_record'
        AND aggregate_id ~ '^audit_[0-7][0-9A-HJKMNP-TV-Z]{25}$')),
  CONSTRAINT outbox_event_type CHECK (
    topic <> 'kalakar.money.payment.v1' OR event_type IN (
    'PaymentCaptured','PaymentFailed','RefundCompleted',
    'InvoiceIssued','CreditNoteIssued','SettlementReconciled')),
  CONSTRAINT outbox_sent_pair CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  CONSTRAINT outbox_attempts CHECK (attempt_count >= 0)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON app.outbox TO kalakar_payment_app;
CREATE INDEX outbox_sweep_ix ON app.outbox (aggregate_id, outbox_id) WHERE status = 'unsent';

-- DM-00 §15 in its revision 1.6 form. Until v1.1 this table was partitioned
-- by processed_at, a clock_timestamp() default inside the primary key, so a
-- redelivered event never conflicted. Partitioned by the event's own UUIDv7
-- time, a redelivery always lands on its first copy.
CREATE FUNCTION app.uuidv7_floor(ts timestamptz) RETURNS uuid
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4)
          || '-0000-0000-000000000000')::uuid
    FROM (SELECT lpad(to_hex((extract(epoch FROM ts) * 1000)::bigint), 12, '0')
            AS h) x
$$;

CREATE TABLE app.processed_event (
  consumer_group       text     COLLATE "C" NOT NULL,
  event_id             uuid     NOT NULL,
  event_type           text     COLLATE "C" NOT NULL,
  source_topic         text     COLLATE "C" NOT NULL,
  processed_at         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT processed_event_pk PRIMARY KEY (consumer_group, event_id),
  CONSTRAINT processed_event_uuidv7 CHECK (substr(event_id::text, 15, 1) = '7')
) PARTITION BY RANGE (event_id);
CREATE TRIGGER processed_event_ao BEFORE UPDATE OR DELETE ON app.processed_event
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.processed_event ENABLE ALWAYS TRIGGER processed_event_ao;

-- One partition per IST month, August 2026 to December 2027, bounded by the
-- first UUIDv7 of its IST midnight; key renamed and guard added in the loop.
DO $pe$ DECLARE m date := DATE '2026-08-01'; p text; BEGIN
  WHILE m <= DATE '2027-12-01' LOOP
    p := 'processed_event_' || to_char(m, 'YYYY_MM');
    EXECUTE format('CREATE TABLE app.%I PARTITION OF app.processed_event '
      'FOR VALUES FROM (%L) TO (%L)', p,
      app.uuidv7_floor(m::timestamp AT TIME ZONE 'Asia/Kolkata'),
      app.uuidv7_floor((m + interval '1 month')::timestamp
                       AT TIME ZONE 'Asia/Kolkata'));
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', p || '_pkey', p || '_pk');
    EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_payment_app', p);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I '
      'FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()', p || '_ao', p);
    EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', p, p || '_ao');
    m := m + interval '1 month';
  END LOOP;
END $pe$;
GRANT SELECT, INSERT ON app.processed_event TO kalakar_payment_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.processed_event
  FROM PUBLIC, kalakar_payment_app, kalakar_payment_migrator;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  app.payment_intent, app.gateway_event_seen, app.series_counter,
  app.refund, app.settlement, app.settlement_line
  TO kalakar_payment_app;
GRANT SELECT ON app.hsn_rate TO kalakar_payment_app;

RESET ROLE;
