-- ============================================================
-- DM-03 LEDGER & PAYOUT · kalakar_ledger · SVC-13
-- Part A — chart of accounts, the posting register
-- SERIALISABLE — the strongest guarantees in the platform.
-- Conventions: DM-00 revision 2.3. Revision 1.1 of this file: §15
-- processed_event in its 1.6 form, the audit exception on the outbox and the
-- keys of its six events, the made-to-order advance on ENG-06's command, and
-- partition names that Gate 4 as 2.3 states it can pass.
-- ============================================================

CREATE ROLE kalakar_ledger_owner    NOLOGIN NOINHERIT;
CREATE ROLE kalakar_ledger_migrator LOGIN NOINHERIT IN ROLE kalakar_ledger_owner;
CREATE ROLE kalakar_ledger_app      LOGIN NOINHERIT;

CREATE SCHEMA app AUTHORIZATION kalakar_ledger_owner;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO kalakar_ledger_app, kalakar_ledger_migrator;
ALTER DEFAULT PRIVILEGES FOR ROLE kalakar_ledger_owner IN SCHEMA app
  REVOKE ALL ON TABLES FROM PUBLIC;

CREATE EXTENSION IF NOT EXISTS btree_gist;
SET ROLE kalakar_ledger_owner;

CREATE FUNCTION app.deny_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'KLK.APPEND_ONLY_VIOLATION: % is append-only', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;

-- ---------- T-03.01  account ----------
-- Blueprint §15's chart of accounts. Reference data, seeded, never invented at
-- runtime: an account that can be created by an application is an account that
-- can hide a discrepancy.
CREATE TABLE app.account (
  account_code         text     COLLATE "C" NOT NULL,
  account_name         text     NOT NULL,
  account_type         text     COLLATE "C" NOT NULL,
  normal_balance       text     COLLATE "C" NOT NULL,
  is_reserve           boolean  NOT NULL DEFAULT false,
  is_bank_reconciled   boolean  NOT NULL DEFAULT false,
  is_active            boolean  NOT NULL DEFAULT true,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT account_pk PRIMARY KEY (account_code),
  CONSTRAINT account_code_form CHECK (account_code ~ '^[0-9]{4}$'),
  CONSTRAINT account_type CHECK (
    account_type IN ('asset','liability','revenue','expense','equity')),
  CONSTRAINT account_normal_balance CHECK (normal_balance IN ('debit','credit')),
  -- Accounting identity, encoded. An asset with a natural credit balance is a
  -- typo that would invert every report built on the account type.
  CONSTRAINT account_normal_balance_follows_type CHECK (
    (account_type IN ('asset','expense')   AND normal_balance = 'debit')
    OR (account_type IN ('liability','revenue','equity') AND normal_balance = 'credit')),
  -- The composite key the posting line points at, so a line can carry the
  -- account's type without it ever drifting from the chart.
  CONSTRAINT account_type_uq UNIQUE (account_code, account_type, normal_balance)
);

-- ---------- T-03.02  posting ----------
-- The journal header. Append-only, hash-chained, Shape A on the batch axis.
CREATE TABLE app.posting (
  posting_id           uuid     NOT NULL,
  posting_seq          bigint   NOT NULL,
  event_id             uuid     NOT NULL,
  event_type           text     COLLATE "C" NOT NULL,
  source_service       text     COLLATE "C" NOT NULL,
  narrative            text     NOT NULL,
  reverses_posting_id  uuid     NULL,
  reversal_reason_code text     COLLATE "C" NULL,
  business_date        date     NOT NULL,
  currency_code        text     COLLATE "C" NOT NULL DEFAULT 'INR',
  total_debit_minor    bigint   NOT NULL,
  total_credit_minor   bigint   NOT NULL,
  prev_row_hash        bytea    NULL,
  row_hash             bytea    NOT NULL,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  occurred_at          timestamptz NOT NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT posting_pk PRIMARY KEY (posting_id),
  CONSTRAINT posting_seq_uq UNIQUE (posting_seq),
  -- D-31: idempotent by event_id. The same event replayed posts once.
  CONSTRAINT posting_event_uq UNIQUE (event_id),
  CONSTRAINT posting_reverses_fk FOREIGN KEY (reverses_posting_id)
    REFERENCES app.posting (posting_id),
  -- The identity that makes the ledger a ledger. Checked on the header so a
  -- posting cannot exist unbalanced even for the length of a transaction.
  CONSTRAINT posting_balanced CHECK (total_debit_minor = total_credit_minor),
  CONSTRAINT posting_amounts_positive CHECK (total_debit_minor > 0),
  CONSTRAINT posting_currency CHECK (char_length(currency_code) = 3),
  CONSTRAINT posting_seq_positive CHECK (posting_seq >= 1),
  CONSTRAINT posting_genesis CHECK ((posting_seq = 1) = (prev_row_hash IS NULL)),
  CONSTRAINT posting_hash_len CHECK (octet_length(row_hash) = 32),
  CONSTRAINT posting_source_form CHECK (source_service ~ '^SVC-[0-9]{2}$'),
  -- Corrections are reversing entries (D-31). A reversal must say why, and a
  -- non-reversal must not claim a reason it does not have.
  CONSTRAINT posting_reversal_pair CHECK (
    (reverses_posting_id IS NULL) = (reversal_reason_code IS NULL)),
  CONSTRAINT posting_reason_form CHECK (
    reversal_reason_code IS NULL OR reversal_reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  CONSTRAINT posting_narrative CHECK (char_length(narrative) BETWEEN 6 AND 240),
  -- The composite key the line points at, so a line cannot belong to one
  -- posting while claiming another's currency.
  CONSTRAINT posting_currency_uq UNIQUE (posting_id, currency_code)
);

CREATE TRIGGER posting_ao BEFORE UPDATE OR DELETE ON app.posting
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.posting ENABLE ALWAYS TRIGGER posting_ao;
GRANT SELECT, INSERT ON app.posting TO kalakar_ledger_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.posting
  FROM PUBLIC, kalakar_ledger_app, kalakar_ledger_migrator;

CREATE INDEX posting_business_date_ix ON app.posting (business_date, posting_seq);
CREATE INDEX posting_reverses_ix ON app.posting (reverses_posting_id)
  WHERE reverses_posting_id IS NOT NULL;
-- One reversal per posting: a double reversal would restore the original and
-- leave the books looking corrected twice.
CREATE UNIQUE INDEX posting_one_reversal_uq ON app.posting (reverses_posting_id)
  WHERE reverses_posting_id IS NOT NULL;

-- ---------- T-03.03  posting_line ----------
CREATE TABLE app.posting_line (
  posting_line_id      uuid     NOT NULL,
  posting_id           uuid     NOT NULL,
  line_no              integer  NOT NULL,
  account_code         text     COLLATE "C" NOT NULL,
  account_type         text     COLLATE "C" NOT NULL,
  normal_balance       text     COLLATE "C" NOT NULL,
  side                 text     COLLATE "C" NOT NULL,
  amount_minor         bigint   NOT NULL,
  currency_code        text     COLLATE "C" NOT NULL,
  counterparty_kind    text     COLLATE "C" NULL,
  counterparty_ref     uuid     NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT posting_line_pk PRIMARY KEY (posting_line_id),
  CONSTRAINT posting_line_no_uq UNIQUE (posting_id, line_no),
  CONSTRAINT posting_line_posting_fk FOREIGN KEY (posting_id, currency_code)
    REFERENCES app.posting (posting_id, currency_code) ON UPDATE CASCADE,
  CONSTRAINT posting_line_account_fk
    FOREIGN KEY (account_code, account_type, normal_balance)
    REFERENCES app.account (account_code, account_type, normal_balance)
    ON UPDATE CASCADE,
  CONSTRAINT posting_line_side CHECK (side IN ('debit','credit')),
  -- D-07: integer minor units, and never zero. A zero line is either a bug or
  -- padding, and both make a trial balance harder to read.
  CONSTRAINT posting_line_amount_positive CHECK (amount_minor > 0),
  CONSTRAINT posting_line_no_positive CHECK (line_no >= 1),
  CONSTRAINT posting_line_counterparty_pair CHECK (
    (counterparty_kind IS NULL) = (counterparty_ref IS NULL)),
  CONSTRAINT posting_line_counterparty_kind CHECK (
    counterparty_kind IS NULL OR counterparty_kind IN ('artisan','buyer','corporate'))
);

CREATE TRIGGER posting_line_ao BEFORE UPDATE OR DELETE ON app.posting_line
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.posting_line ENABLE ALWAYS TRIGGER posting_line_ao;
GRANT SELECT, INSERT ON app.posting_line TO kalakar_ledger_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.posting_line
  FROM PUBLIC, kalakar_ledger_app, kalakar_ledger_migrator;

CREATE INDEX posting_line_account_ix
  ON app.posting_line (account_code, posting_id);
CREATE INDEX posting_line_counterparty_ix
  ON app.posting_line (counterparty_kind, counterparty_ref)
  WHERE counterparty_ref IS NOT NULL;

-- The header totals must equal the sum of the lines, or the balance check on
-- the header is checking a number nobody computed. A constraint trigger runs
-- at COMMIT, so lines may be inserted in any order within the transaction.
CREATE FUNCTION app.assert_posting_balanced() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE h record; d bigint; c bigint;
BEGIN
  SELECT total_debit_minor, total_credit_minor INTO h
    FROM app.posting WHERE posting_id = NEW.posting_id;
  SELECT COALESCE(SUM(amount_minor) FILTER (WHERE side = 'debit'), 0),
         COALESCE(SUM(amount_minor) FILTER (WHERE side = 'credit'), 0)
    INTO d, c FROM app.posting_line WHERE posting_id = NEW.posting_id;
  IF d <> c THEN
    RAISE EXCEPTION 'KLK.POSTING_UNBALANCED: debits % <> credits %', d, c
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF d <> h.total_debit_minor OR c <> h.total_credit_minor THEN
    RAISE EXCEPTION 'KLK.POSTING_HEADER_MISMATCH: lines % / % vs header % / %',
      d, c, h.total_debit_minor, h.total_credit_minor
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER posting_line_balance
  AFTER INSERT ON app.posting_line
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION app.assert_posting_balanced();

RESET ROLE;
-- ============================================================
-- DM-03 LEDGER & PAYOUT · Part B — payout, reserve, advances, rail
-- ============================================================
SET ROLE kalakar_ledger_owner;

-- ---------- T-03.04  artisan_account ----------
-- The per-artisan sub-ledger. Balances are derived from postings; this table
-- is the identity and the running cache, never the source of truth.
CREATE TABLE app.artisan_account (
  artisan_account_id   uuid     NOT NULL,
  artisan_ref          uuid     NOT NULL,
  currency_code        text     COLLATE "C" NOT NULL DEFAULT 'INR',
  payable_balance_minor bigint  NOT NULL DEFAULT 0,
  advance_balance_minor bigint  NOT NULL DEFAULT 0,
  lifetime_paid_minor  bigint   NOT NULL DEFAULT 0,
  status               text     COLLATE "C" NOT NULL DEFAULT 'active',
  status_reason_code   text     COLLATE "C" NULL,
  opened_at            timestamptz NOT NULL,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT artisan_account_pk PRIMARY KEY (artisan_account_id),
  CONSTRAINT artisan_account_uq UNIQUE (artisan_ref, currency_code),
  CONSTRAINT artisan_account_status CHECK (status IN ('active','frozen','closed')),
  CONSTRAINT artisan_account_reason CHECK (
    status = 'active' OR status_reason_code IS NOT NULL),
  CONSTRAINT artisan_account_currency CHECK (char_length(currency_code) = 3),
  -- An artisan may be owed nothing but can never be owed a negative amount:
  -- that would mean the platform is owed money by a maker, which the advance
  -- balance represents separately and explicitly.
  CONSTRAINT artisan_account_payable_nonneg CHECK (payable_balance_minor >= 0),
  CONSTRAINT artisan_account_advance_nonneg CHECK (advance_balance_minor >= 0),
  CONSTRAINT artisan_account_lifetime_nonneg CHECK (lifetime_paid_minor >= 0),
  CONSTRAINT artisan_account_balance_uq UNIQUE (artisan_account_id, advance_balance_minor)
);

CREATE INDEX artisan_account_owed_ix ON app.artisan_account (payable_balance_minor DESC)
  WHERE status = 'active' AND payable_balance_minor > 0;

-- ---------- T-03.05  payout ----------
CREATE TABLE app.payout (
  payout_id            uuid     NOT NULL,
  display_id           text     COLLATE "C" NOT NULL,
  artisan_account_id   uuid     NOT NULL,
  artisan_ref          uuid     NOT NULL,
  gross_amount_minor   bigint   NOT NULL,
  advance_netted_minor bigint   NOT NULL DEFAULT 0,
  net_amount_minor     bigint   NOT NULL,
  currency_code        text     COLLATE "C" NOT NULL DEFAULT 'INR',
  state                text     COLLATE "C" NOT NULL DEFAULT 'scheduled',
  state_reason_code    text     COLLATE "C" NULL,
  scheduled_for        date     NOT NULL,
  delivery_confirmed_at timestamptz NOT NULL,
  released_at          timestamptz NULL,
  released_by          uuid     NULL,
  approved_by          uuid     NULL,
  bank_account_token   text     COLLATE "C" NULL,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT payout_pk PRIMARY KEY (payout_id),
  CONSTRAINT payout_display_uq UNIQUE (display_id),
  CONSTRAINT payout_account_fk FOREIGN KEY (artisan_account_id)
    REFERENCES app.artisan_account (artisan_account_id),
  CONSTRAINT payout_display_form CHECK (display_id ~ '^po_[0-9A-HJKMNP-TV-Z]{26}$'),
  CONSTRAINT payout_state CHECK (state IN (
    'scheduled','approved','releasing','paid','failed','cancelled','held')),
  CONSTRAINT payout_amounts_positive CHECK (gross_amount_minor > 0),
  CONSTRAINT payout_netting_bounded CHECK (
    advance_netted_minor >= 0 AND advance_netted_minor <= gross_amount_minor),
  -- The arithmetic, enforced. A net that does not equal gross minus the
  -- netting is a payout that pays the wrong amount and balances anyway.
  CONSTRAINT payout_net_is_derived CHECK (
    net_amount_minor = gross_amount_minor - advance_netted_minor),
  CONSTRAINT payout_terminal_reason CHECK (
    state NOT IN ('failed','cancelled','held') OR state_reason_code IS NOT NULL),
  CONSTRAINT payout_paid_pair CHECK ((state = 'paid') = (released_at IS NOT NULL)),
  -- Blueprint §13: bulk payouts above threshold are dual control, and the
  -- approver can never be the releaser.
  CONSTRAINT payout_approver_differs CHECK (
    approved_by IS NULL OR released_by IS NULL OR approved_by <> released_by),
  -- The seven-day promise, as a constraint. Scheduling earlier than delivery
  -- confirmation is not generosity, it is a payout for goods not yet received.
  CONSTRAINT payout_not_before_delivery CHECK (
    scheduled_for >= (delivery_confirmed_at AT TIME ZONE 'Asia/Kolkata')::date),
  CONSTRAINT payout_currency CHECK (char_length(currency_code) = 3),
  CONSTRAINT payout_token_form CHECK (
    bank_account_token IS NULL OR bank_account_token ~ '^tok_[0-9A-HJKMNP-TV-Z]{26}$')
);

CREATE INDEX payout_due_ix ON app.payout (scheduled_for)
  WHERE state IN ('scheduled','approved');
CREATE INDEX payout_artisan_ix ON app.payout (artisan_ref, scheduled_for DESC);
-- The forward coverage window (D-32) is a range scan over this index.
CREATE INDEX payout_coverage_ix ON app.payout (scheduled_for, net_amount_minor)
  WHERE state IN ('scheduled','approved','releasing');

-- ---------- T-03.06  payout_line ----------
-- Which orders a payout covers. One line per order piece.
CREATE TABLE app.payout_line (
  payout_line_id       uuid     NOT NULL,
  payout_id            uuid     NOT NULL,
  order_ref            uuid     NOT NULL,
  piece_ref            uuid     NOT NULL,
  agreed_rate_minor    bigint   NOT NULL,
  currency_code        text     COLLATE "C" NOT NULL DEFAULT 'INR',
  rate_version_ref     uuid     NOT NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT payout_line_pk PRIMARY KEY (payout_line_id),
  -- A piece is paid once. This is the constraint that stops a replayed
  -- delivery event paying an artisan twice for the same object.
  CONSTRAINT payout_line_piece_uq UNIQUE (piece_ref),
  CONSTRAINT payout_line_payout_fk FOREIGN KEY (payout_id)
    REFERENCES app.payout (payout_id),
  CONSTRAINT payout_line_rate_positive CHECK (agreed_rate_minor > 0),
  -- Blueprint §15: artisan payouts are agreed as whole rupees per piece and
  -- stored that way. A sub-rupee payout rate is a rounding artefact.
  CONSTRAINT payout_line_whole_rupees CHECK (agreed_rate_minor % 100 = 0),
  CONSTRAINT payout_line_currency CHECK (char_length(currency_code) = 3)
);

CREATE INDEX payout_line_payout_ix ON app.payout_line (payout_id);
CREATE INDEX payout_line_order_ix ON app.payout_line (order_ref);

-- ---------- T-03.07  reserve_movement ----------
-- Account 1010. Append-only; the balance is the sum, never a stored number.
CREATE TABLE app.reserve_movement (
  movement_id          uuid     NOT NULL,
  movement_seq         bigint   NOT NULL,
  posting_id           uuid     NOT NULL,
  direction            text     COLLATE "C" NOT NULL,
  amount_minor         bigint   NOT NULL,
  currency_code        text     COLLATE "C" NOT NULL DEFAULT 'INR',
  reason               text     COLLATE "C" NOT NULL,
  settlement_ref       uuid     NULL,
  payout_id            uuid     NULL,
  balance_after_minor  bigint   NOT NULL,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  occurred_at          timestamptz NOT NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT reserve_movement_pk PRIMARY KEY (movement_id),
  CONSTRAINT reserve_movement_seq_uq UNIQUE (movement_seq),
  CONSTRAINT reserve_movement_posting_fk FOREIGN KEY (posting_id)
    REFERENCES app.posting (posting_id),
  CONSTRAINT reserve_movement_payout_fk FOREIGN KEY (payout_id)
    REFERENCES app.payout (payout_id),
  CONSTRAINT reserve_movement_direction CHECK (direction IN ('fund','release')),
  CONSTRAINT reserve_movement_amount_positive CHECK (amount_minor > 0),
  CONSTRAINT reserve_movement_reason CHECK (
    reason IN ('settlement_funding','payout_release','correction','opening_balance')),
  -- D-32: the reserve holds only real money. It can never go negative, which
  -- is the whole guarantee the seven-day promise rests on.
  CONSTRAINT reserve_movement_balance_nonneg CHECK (balance_after_minor >= 0),
  CONSTRAINT reserve_movement_seq_positive CHECK (movement_seq >= 1),
  -- Funding comes from a settlement; a release goes to a payout. Neither is
  -- allowed to be anonymous.
  CONSTRAINT reserve_movement_fund_has_settlement CHECK (
    direction <> 'fund' OR reason <> 'settlement_funding' OR settlement_ref IS NOT NULL),
  CONSTRAINT reserve_movement_release_has_payout CHECK (
    direction <> 'release' OR reason <> 'payout_release' OR payout_id IS NOT NULL)
);

CREATE TRIGGER reserve_movement_ao BEFORE UPDATE OR DELETE ON app.reserve_movement
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.reserve_movement ENABLE ALWAYS TRIGGER reserve_movement_ao;
GRANT SELECT, INSERT ON app.reserve_movement TO kalakar_ledger_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.reserve_movement
  FROM PUBLIC, kalakar_ledger_app, kalakar_ledger_migrator;

CREATE INDEX reserve_movement_time_ix ON app.reserve_movement (occurred_at DESC);

-- ---------- T-03.08  reserve_balance ----------
-- The single row that serialises reserve decisions. Same pattern as DM-02's
-- SUPER_ADMIN floor, and for the same reason: two concurrent releases must not
-- both read the balance, both decide there is enough, and both proceed.
CREATE TABLE app.reserve_balance (
  currency_code        text     COLLATE "C" NOT NULL,
  balance_minor        bigint   NOT NULL,
  last_movement_seq    bigint   NOT NULL DEFAULT 0,
  updated_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT reserve_balance_pk PRIMARY KEY (currency_code),
  CONSTRAINT reserve_balance_currency CHECK (char_length(currency_code) = 3),
  CONSTRAINT reserve_balance_nonneg CHECK (balance_minor >= 0),
  CONSTRAINT reserve_balance_seq_nonneg CHECK (last_movement_seq >= 0)
);

-- ---------- T-03.09  advance ----------
CREATE TABLE app.advance (
  advance_id           uuid     NOT NULL,
  artisan_account_id   uuid     NOT NULL,
  artisan_ref          uuid     NOT NULL,
  issued_amount_minor  bigint   NOT NULL,
  netted_amount_minor  bigint   NOT NULL DEFAULT 0,
  currency_code        text     COLLATE "C" NOT NULL DEFAULT 'INR',
  purpose              text     COLLATE "C" NOT NULL,
  state                text     COLLATE "C" NOT NULL DEFAULT 'outstanding',
  state_reason_code    text     COLLATE "C" NULL,
  posting_id           uuid     NOT NULL,
  approved_by          uuid     NOT NULL,
  issued_at            timestamptz NOT NULL,
  settled_at           timestamptz NULL,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT advance_pk PRIMARY KEY (advance_id),
  CONSTRAINT advance_account_fk FOREIGN KEY (artisan_account_id)
    REFERENCES app.artisan_account (artisan_account_id),
  CONSTRAINT advance_posting_fk FOREIGN KEY (posting_id)
    REFERENCES app.posting (posting_id),
  CONSTRAINT advance_purpose CHECK (purpose IN ('materials','made_to_order','hardship')),
  CONSTRAINT advance_state CHECK (
    state IN ('outstanding','partially_netted','settled','written_off')),
  CONSTRAINT advance_amount_positive CHECK (issued_amount_minor > 0),
  -- An advance cannot be netted for more than it was worth. This is the
  -- constraint that stops a netting bug taking money from an artisan.
  CONSTRAINT advance_netting_bounded CHECK (
    netted_amount_minor >= 0 AND netted_amount_minor <= issued_amount_minor),
  CONSTRAINT advance_settled_pair CHECK (
    (state = 'settled') = (netted_amount_minor = issued_amount_minor)),
  CONSTRAINT advance_written_off_reason CHECK (
    state <> 'written_off' OR state_reason_code IS NOT NULL),
  CONSTRAINT advance_currency CHECK (char_length(currency_code) = 3)
);

-- Revision 1.1. A made-to-order advance is issued on ENG-06's command when a
-- commission is accepted (DM-18 §11), so it names the commission, and nothing
-- else does. Added last so the column order of revision 1.0 is unchanged.
ALTER TABLE app.advance
  ADD COLUMN commission_id uuid NULL,  -- cross-service ref -> ENG-06, no FK
  ADD CONSTRAINT advance_commission_matches_purpose CHECK (
    (purpose = 'made_to_order') = (commission_id IS NOT NULL));

CREATE INDEX advance_outstanding_ix ON app.advance (artisan_account_id)
  WHERE state IN ('outstanding','partially_netted');
-- One advance per commission: a redelivered command must not pay twice.
CREATE UNIQUE INDEX advance_one_per_commission_uq ON app.advance (commission_id)
  WHERE commission_id IS NOT NULL;

-- ---------- T-03.10  payout_attempt ----------
-- D-45: the rail adapter. Every transfer carries a derived idempotency key.
CREATE TABLE app.payout_attempt (
  attempt_id           uuid     NOT NULL,
  payout_id            uuid     NOT NULL,
  attempt_no           integer  NOT NULL,
  idempotency_key      text     COLLATE "C" NOT NULL,
  rail_provider        text     COLLATE "C" NOT NULL,
  rail_reference       text     COLLATE "C" NULL,
  state                text     COLLATE "C" NOT NULL DEFAULT 'submitted',
  failure_class        text     COLLATE "C" NULL,
  failure_reason_code  text     COLLATE "C" NULL,
  amount_minor         bigint   NOT NULL,
  currency_code        text     COLLATE "C" NOT NULL DEFAULT 'INR',
  submitted_at         timestamptz NOT NULL,
  resolved_at          timestamptz NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT payout_attempt_pk PRIMARY KEY (attempt_id),
  -- The key is derived from the payout id and attempt semantics (DM-00 §21),
  -- so a retry after an ambiguous timeout reuses it and cannot pay twice.
  CONSTRAINT payout_attempt_key_uq UNIQUE (idempotency_key),
  CONSTRAINT payout_attempt_no_uq UNIQUE (payout_id, attempt_no),
  CONSTRAINT payout_attempt_payout_fk FOREIGN KEY (payout_id)
    REFERENCES app.payout (payout_id),
  CONSTRAINT payout_attempt_state CHECK (
    state IN ('submitted','succeeded','failed','ambiguous','reversed')),
  CONSTRAINT payout_attempt_no_positive CHECK (attempt_no >= 1),
  CONSTRAINT payout_attempt_amount_positive CHECK (amount_minor > 0),
  -- Blueprint §10: failure classification separates user error from rail
  -- failure, because only one of them may be retried automatically.
  CONSTRAINT payout_attempt_failure_pair CHECK (
    (state = 'failed') = (failure_class IS NOT NULL)
    AND (state = 'failed') = (failure_reason_code IS NOT NULL)),
  CONSTRAINT payout_attempt_failure_class CHECK (
    failure_class IS NULL OR failure_class IN (
      'bad_beneficiary','rail_declined','rail_unavailable','insufficient_float','compliance_hold')),
  CONSTRAINT payout_attempt_resolved_pair CHECK (
    (state IN ('submitted','ambiguous')) = (resolved_at IS NULL)),
  -- An ambiguous attempt is the dangerous state: the rail may or may not have
  -- paid. It must carry the reference needed to ask.
  CONSTRAINT payout_attempt_ambiguous_has_reference CHECK (
    state <> 'ambiguous' OR rail_reference IS NOT NULL)
);

-- At most one live attempt per payout. Two in flight is how a double payment
-- happens, and it is refused rather than detected.
CREATE UNIQUE INDEX payout_attempt_one_live_uq ON app.payout_attempt (payout_id)
  WHERE state IN ('submitted','ambiguous');
CREATE INDEX payout_attempt_exception_ix ON app.payout_attempt (submitted_at)
  WHERE state IN ('failed','ambiguous');

-- ---------- T-03.11  trial_balance_run ----------
CREATE TABLE app.trial_balance_run (
  run_id               uuid     NOT NULL,
  business_date        date     NOT NULL,
  total_debit_minor    bigint   NOT NULL,
  total_credit_minor   bigint   NOT NULL,
  posting_seq_high     bigint   NOT NULL,
  chain_verified       boolean  NOT NULL,
  reserve_coverage_bp  integer  NULL,
  state                text     COLLATE "C" NOT NULL,
  ran_at               timestamptz NOT NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT trial_balance_run_pk PRIMARY KEY (run_id),
  CONSTRAINT trial_balance_run_date_uq UNIQUE (business_date),
  CONSTRAINT trial_balance_run_state CHECK (state IN ('balanced','unbalanced')),
  -- The run's own verdict must agree with its own numbers. A run recorded as
  -- balanced with unequal totals is a report that lies quietly.
  CONSTRAINT trial_balance_run_verdict_is_honest CHECK (
    (state = 'balanced') = (total_debit_minor = total_credit_minor AND chain_verified)),
  CONSTRAINT trial_balance_run_coverage CHECK (
    reserve_coverage_bp IS NULL OR reserve_coverage_bp >= 0)
);

-- ---------- T-03.12  outbox / T-03.13 processed_event ----------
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
    topic = 'kalakar.money.payout.v1'
    OR (topic = 'kalakar.platform.audit.v1'
        AND event_type = 'AuditRecorded' AND aggregate_type = 'audit_record'
        AND aggregate_id ~ '^audit_[0-7][0-9A-HJKMNP-TV-Z]{25}$')),
  CONSTRAINT outbox_event_type CHECK (
    topic <> 'kalakar.money.payout.v1' OR event_type IN (
    'PayoutScheduled','PayoutReleased','PayoutFailed','AdvanceIssued',
    'ReserveShortfallForecast','PostingRecorded')),
  -- The partition key is a display ID (DM-00 §16). Five events are keyed by
  -- a payout; a shortfall by the first payout the reserve would not cover;
  -- a posting by the aggregate of the event it records (revision 1.1).
  CONSTRAINT outbox_key_form CHECK (
    topic <> 'kalakar.money.payout.v1'
    OR (event_type <> 'PostingRecorded'
        AND aggregate_id ~ '^po_[0-7][0-9A-HJKMNP-TV-Z]{25}$')
    OR (event_type = 'PostingRecorded'
        AND aggregate_id ~ '^[a-z]{2,8}_[0-7][0-9A-HJKMNP-TV-Z]{25}$')),
  CONSTRAINT outbox_sent_pair CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  CONSTRAINT outbox_attempts CHECK (attempt_count >= 0)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON app.outbox TO kalakar_ledger_app;
CREATE INDEX outbox_sweep_ix ON app.outbox (aggregate_id, outbox_id) WHERE status = 'unsent';

-- DM-00 §15 in its revision 1.6 form. Until v1.1 this table was partitioned
-- by processed_at, a clock_timestamp() default inside the primary key: a
-- redelivered PaymentCaptured carried a new value, never conflicted, and the
-- posting it triggered was attempted twice. Partitioned by the event's own
-- UUIDv7 time, a redelivery always lands on its first copy.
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

-- One partition per IST month, August 2026 to December 2027, each bounded by
-- the first UUIDv7 of its IST midnight; a scheduled migration adds each month
-- ahead. Each partition's key is renamed and its guard added in the same
-- statement (DM-00 §11), so Gate 4 and Gate 3 hold for every month.
DO $pe$ DECLARE m date := DATE '2026-08-01'; p text; BEGIN
  WHILE m <= DATE '2027-12-01' LOOP
    p := 'processed_event_' || to_char(m, 'YYYY_MM');
    EXECUTE format('CREATE TABLE app.%I PARTITION OF app.processed_event '
      'FOR VALUES FROM (%L) TO (%L)', p,
      app.uuidv7_floor(m::timestamp AT TIME ZONE 'Asia/Kolkata'),
      app.uuidv7_floor((m + interval '1 month')::timestamp
                       AT TIME ZONE 'Asia/Kolkata'));
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', p || '_pkey', p || '_pk');
    EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_ledger_app', p);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I '
      'FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()', p || '_ao', p);
    EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', p, p || '_ao');
    m := m + interval '1 month';
  END LOOP;
END $pe$;
GRANT SELECT, INSERT ON app.processed_event TO kalakar_ledger_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.processed_event
  FROM PUBLIC, kalakar_ledger_app, kalakar_ledger_migrator;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  app.artisan_account, app.payout, app.payout_line, app.reserve_balance,
  app.advance, app.payout_attempt, app.trial_balance_run
  TO kalakar_ledger_app;
GRANT SELECT ON app.account TO kalakar_ledger_app;

RESET ROLE;
