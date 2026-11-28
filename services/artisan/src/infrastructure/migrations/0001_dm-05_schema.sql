-- ============================================================
-- DM-05 ARTISAN · kalakar_artisan · SVC-02
-- The most sensitive personal and financial data in the platform.
-- Conventions: DM-00 revision 2.5. Revision 1.1 of this file: §15
-- processed_event in its 1.6 form; the outbox's audit exception and the
-- artisan_ key of its six events; partition names Gate 4 can pass; and a
-- craft retired by DM-10 takes no new rate. Revision 1.2: blueprint §21's
-- artisan_self_registration kill-switch, DM-00 2.5 §19's primitive.
-- ============================================================

CREATE ROLE kalakar_artisan_owner    NOLOGIN NOINHERIT;
CREATE ROLE kalakar_artisan_migrator LOGIN NOINHERIT IN ROLE kalakar_artisan_owner;
CREATE ROLE kalakar_artisan_app      LOGIN NOINHERIT;

CREATE SCHEMA app AUTHORIZATION kalakar_artisan_owner;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO kalakar_artisan_app, kalakar_artisan_migrator;
ALTER DEFAULT PRIVILEGES FOR ROLE kalakar_artisan_owner IN SCHEMA app
  REVOKE ALL ON TABLES FROM PUBLIC;

CREATE EXTENSION IF NOT EXISTS btree_gist;
SET ROLE kalakar_artisan_owner;

CREATE FUNCTION app.deny_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'KLK.APPEND_ONLY_VIOLATION: % is append-only', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;

-- ---------- T-05.01  cluster ----------
CREATE TABLE app.cluster (
  cluster_id           uuid     NOT NULL,
  cluster_code         text     COLLATE "C" NOT NULL,
  cluster_name         text     NOT NULL,
  state_code           text     COLLATE "C" NOT NULL,
  district             text     NOT NULL,
  batch_weekday        integer  NOT NULL,
  status               text     COLLATE "C" NOT NULL DEFAULT 'active',
  status_reason_code   text     COLLATE "C" NULL,
  opened_at            date     NOT NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT cluster_pk PRIMARY KEY (cluster_id),
  CONSTRAINT cluster_code_uq UNIQUE (cluster_code),
  CONSTRAINT cluster_code_form CHECK (cluster_code ~ '^[A-Z]{3,8}$'),
  CONSTRAINT cluster_state_form CHECK (state_code ~ '^[A-Z]{2}$'),
  CONSTRAINT cluster_status CHECK (status IN ('active','paused','closed')),
  CONSTRAINT cluster_status_reason CHECK (
    status = 'active' OR status_reason_code IS NOT NULL),
  -- D-27: a weekly batch per cluster. ISO weekday, so 2 is Tuesday and Kullu
  -- leaving on Tuesday is a value rather than a comment in a scheduler.
  CONSTRAINT cluster_batch_weekday CHECK (batch_weekday BETWEEN 1 AND 7)
);

-- ---------- T-05.02  applicant ----------
-- D-18/F-05: self-registration creates an applicant, never an artisan.
CREATE TABLE app.applicant (
  applicant_id         uuid     NOT NULL,
  phone_token          text     COLLATE "C" NOT NULL,
  phone_bidx_v1        bytea    NOT NULL,
  full_name_token      text     COLLATE "C" NOT NULL,
  claimed_craft_ref    uuid     NULL,
  claimed_cluster_id   uuid     NULL,
  work_photo_count     integer  NOT NULL DEFAULT 0,
  source               text     COLLATE "C" NOT NULL,
  state                text     COLLATE "C" NOT NULL DEFAULT 'received',
  state_reason_code    text     COLLATE "C" NULL,
  queued_for_visit_at  timestamptz NULL,
  visited_at           timestamptz NULL,
  visited_by           uuid     NULL,
  decided_at           timestamptz NULL,
  decided_by           uuid     NULL,
  artisan_id           uuid     NULL,
  registered_at        timestamptz NOT NULL,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT applicant_pk PRIMARY KEY (applicant_id),
  CONSTRAINT applicant_cluster_fk FOREIGN KEY (claimed_cluster_id)
    REFERENCES app.cluster (cluster_id),
  CONSTRAINT applicant_source CHECK (source IN ('self_registration','field_intake')),
  CONSTRAINT applicant_state CHECK (state IN (
    'received','queued','visited','approved','rejected','withdrawn','duplicate')),
  CONSTRAINT applicant_bidx_len CHECK (octet_length(phone_bidx_v1) = 32),
  CONSTRAINT applicant_token_form CHECK (
    phone_token ~ '^tok_[0-9A-HJKMNP-TV-Z]{26}$'
    AND full_name_token ~ '^tok_[0-9A-HJKMNP-TV-Z]{26}$'),
  CONSTRAINT applicant_photos CHECK (work_photo_count >= 0),
  CONSTRAINT applicant_terminal_reason CHECK (
    state NOT IN ('rejected','withdrawn','duplicate') OR state_reason_code IS NOT NULL),
  -- F-04/F-05: the visit is the gate. Approval without a recorded physical
  -- visit is the one shortcut that would make the verification claim false.
  CONSTRAINT applicant_approved_was_visited CHECK (
    state <> 'approved' OR (visited_at IS NOT NULL AND visited_by IS NOT NULL)),
  -- D-18: nobody verifies their own intake. Two sets of eyes, enforced.
  CONSTRAINT applicant_reviewer_differs CHECK (
    decided_by IS NULL OR visited_by IS NULL OR decided_by <> visited_by),
  CONSTRAINT applicant_decided_pair CHECK (
    (state IN ('approved','rejected')) = (decided_at IS NOT NULL)),
  CONSTRAINT applicant_approved_has_artisan CHECK (
    (state = 'approved') = (artisan_id IS NOT NULL))
);

-- One live application per phone: a person re-registering while queued should
-- join the existing queue, not create a second visit.
CREATE UNIQUE INDEX applicant_one_live_uq ON app.applicant (phone_bidx_v1)
  WHERE state IN ('received','queued','visited');
CREATE INDEX applicant_queue_ix ON app.applicant (claimed_cluster_id, registered_at)
  WHERE state IN ('received','queued');

-- ---------- T-05.03  artisan ----------
CREATE TABLE app.artisan (
  artisan_id           uuid     NOT NULL,
  display_id           text     COLLATE "C" NOT NULL,
  user_ref             uuid     NULL,
  cluster_id           uuid     NOT NULL,
  -- Vault tokens (DM-01). No raw personal data in this database.
  full_name_token      text     COLLATE "C" NOT NULL,
  phone_token          text     COLLATE "C" NOT NULL,
  phone_bidx_v1        bytea    NULL,
  address_token        text     COLLATE "C" NULL,
  bank_account_token   text     COLLATE "C" NULL,
  upi_vpa_token        text     COLLATE "C" NULL,
  govt_registration_token text  COLLATE "C" NULL,
  -- The consented public projection (DM-00 §14). Not tokenised: legitimately
  -- public, nulled when consent is withdrawn.
  public_display_name  text     NULL,
  public_village       text     NULL,
  public_story         text     NULL,
  village_name         text     NOT NULL,
  latitude_e6          integer  NULL,
  longitude_e6         integer  NULL,
  geo_precision        text     COLLATE "C" NOT NULL DEFAULT 'village',
  years_of_practice    integer  NULL,
  status               text     COLLATE "C" NOT NULL DEFAULT 'active',
  status_reason_code   text     COLLATE "C" NULL,
  verified_at          timestamptz NOT NULL,
  verified_by          uuid     NOT NULL,
  intake_by            uuid     NOT NULL,
  applicant_id         uuid     NULL,
  commission_capable   boolean  NOT NULL DEFAULT false,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT artisan_pk PRIMARY KEY (artisan_id),
  CONSTRAINT artisan_display_uq UNIQUE (display_id),
  CONSTRAINT artisan_applicant_uq UNIQUE (applicant_id),
  CONSTRAINT artisan_cluster_fk FOREIGN KEY (cluster_id)
    REFERENCES app.cluster (cluster_id),
  CONSTRAINT artisan_applicant_fk FOREIGN KEY (applicant_id)
    REFERENCES app.applicant (applicant_id),
  CONSTRAINT artisan_display_form CHECK (
    display_id ~ '^artisan_[0-9A-HJKMNP-TV-Z]{26}$'),
  CONSTRAINT artisan_status CHECK (
    status IN ('active','paused','retired','suspended')),
  CONSTRAINT artisan_status_reason CHECK (
    status = 'active' OR status_reason_code IS NOT NULL),
  CONSTRAINT artisan_token_form CHECK (
    full_name_token ~ '^tok_[0-9A-HJKMNP-TV-Z]{26}$'
    AND phone_token ~ '^tok_[0-9A-HJKMNP-TV-Z]{26}$'
    AND (address_token IS NULL OR address_token ~ '^tok_[0-9A-HJKMNP-TV-Z]{26}$')
    AND (bank_account_token IS NULL OR bank_account_token ~ '^tok_[0-9A-HJKMNP-TV-Z]{26}$')
    AND (upi_vpa_token IS NULL OR upi_vpa_token ~ '^tok_[0-9A-HJKMNP-TV-Z]{26}$')),
  CONSTRAINT artisan_bidx_len CHECK (
    phone_bidx_v1 IS NULL OR octet_length(phone_bidx_v1) = 32),
  -- D-18: two sets of eyes on every artisan that exists, not merely on the
  -- application. Copied onto this row so the guarantee survives an applicant
  -- record that a retention sweep later shreds.
  CONSTRAINT artisan_verifier_differs CHECK (verified_by <> intake_by),
  -- Geolocation privacy toggle. Coordinates are stored as integer microdegrees
  -- (D-07's discipline applied to geography), and precision says what they mean.
  CONSTRAINT artisan_geo_precision CHECK (
    geo_precision IN ('exact','village','cluster','withheld')),
  CONSTRAINT artisan_geo_pair CHECK (
    (latitude_e6 IS NULL) = (longitude_e6 IS NULL)),
  CONSTRAINT artisan_geo_withheld_is_empty CHECK (
    geo_precision <> 'withheld' OR latitude_e6 IS NULL),
  CONSTRAINT artisan_lat_range CHECK (
    latitude_e6 IS NULL OR latitude_e6 BETWEEN -90000000 AND 90000000),
  CONSTRAINT artisan_lng_range CHECK (
    longitude_e6 IS NULL OR longitude_e6 BETWEEN -180000000 AND 180000000),
  CONSTRAINT artisan_years CHECK (
    years_of_practice IS NULL OR years_of_practice BETWEEN 0 AND 90),
  -- A payout needs somewhere to send money. Enforced at commission capability
  -- rather than at creation, because a field intake records bank details after
  -- the visit and before the first listing.
  CONSTRAINT artisan_payable_if_commission_capable CHECK (
    NOT commission_capable
    OR bank_account_token IS NOT NULL OR upi_vpa_token IS NOT NULL)
);

CREATE UNIQUE INDEX artisan_phone_bidx_uq ON app.artisan (phone_bidx_v1)
  WHERE phone_bidx_v1 IS NOT NULL;
CREATE INDEX artisan_cluster_ix ON app.artisan (cluster_id, status);
CREATE INDEX artisan_public_ix ON app.artisan (cluster_id)
  WHERE public_display_name IS NOT NULL AND status = 'active';

-- ---------- T-05.04  artisan_craft ----------
CREATE TABLE app.artisan_craft (
  artisan_craft_id     uuid     NOT NULL,
  artisan_id           uuid     NOT NULL,
  craft_ref            uuid     NOT NULL,
  is_primary           boolean  NOT NULL DEFAULT false,
  years_in_craft       integer  NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT artisan_craft_pk PRIMARY KEY (artisan_craft_id),
  CONSTRAINT artisan_craft_uq UNIQUE (artisan_id, craft_ref),
  CONSTRAINT artisan_craft_artisan_fk FOREIGN KEY (artisan_id)
    REFERENCES app.artisan (artisan_id),
  CONSTRAINT artisan_craft_years CHECK (
    years_in_craft IS NULL OR years_in_craft BETWEEN 0 AND 90)
);

-- Exactly one primary craft per artisan, and the partial unique index is what
-- makes "primary" mean something rather than being advisory.
CREATE UNIQUE INDEX artisan_craft_one_primary_uq ON app.artisan_craft (artisan_id)
  WHERE is_primary;

-- Revision 1.1. DM-10 §07: when a craft is merged or split, the rate history
-- keyed by it is evidence and is untouched, and a rate under a successor is
-- agreed through the ordinary path, never migrated. The consumer of CraftMerged
-- and CraftSplit records the retirement on every artisan's tie to the craft,
-- naming the event; added last so the column order of revision 1.0 is
-- unchanged. Two one-directional rules, never one biconditional (DM-08).
ALTER TABLE app.artisan_craft
  ADD COLUMN craft_retired_at       timestamptz NULL,
  ADD COLUMN craft_retired_event_id uuid        NULL,
  ADD CONSTRAINT artisan_craft_retired_has_event CHECK (
    craft_retired_at IS NULL OR craft_retired_event_id IS NOT NULL),
  ADD CONSTRAINT artisan_craft_event_has_retired CHECK (
    craft_retired_event_id IS NULL OR craft_retired_at IS NOT NULL);

-- A retired craft is never active again (DM-10 §06), so neither is the tie.
CREATE FUNCTION app.keep_craft_retirement() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.craft_retired_at IS NOT NULL
     AND (NEW.craft_retired_at IS DISTINCT FROM OLD.craft_retired_at
          OR NEW.craft_retired_event_id IS DISTINCT FROM OLD.craft_retired_event_id)
  THEN
    RAISE EXCEPTION 'KLK.CRAFT_RETIREMENT_FINAL: craft % was retired by event %',
      OLD.craft_ref, OLD.craft_retired_event_id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER artisan_craft_retirement_final BEFORE UPDATE ON app.artisan_craft
  FOR EACH ROW EXECUTE FUNCTION app.keep_craft_retirement();
ALTER TABLE app.artisan_craft ENABLE ALWAYS TRIGGER artisan_craft_retirement_final;

-- ---------- T-05.05  payout_rate ----------
-- Shape A: per-artisan-per-craft chained history. Append-only, because
-- blueprint §10 says "agreed payout rates with immutable change history" and
-- an editable rate is a rate that can be reduced without anyone knowing.
CREATE TABLE app.payout_rate (
  payout_rate_id       uuid     NOT NULL,
  artisan_id           uuid     NOT NULL,
  craft_ref            uuid     NOT NULL,
  rate_seq             integer  NOT NULL,
  rate_minor           bigint   NOT NULL,
  currency_code        text     COLLATE "C" NOT NULL DEFAULT 'INR',
  trader_benchmark_minor bigint NULL,
  change_kind          text     COLLATE "C" NOT NULL,
  change_reason_code   text     COLLATE "C" NULL,
  agreed_by            uuid     NOT NULL,
  approved_by          uuid     NULL,
  agreement_id         uuid     NULL,
  effective_from       date     NOT NULL,
  effective_to         date     NULL,
  prev_row_hash        bytea    NULL,
  row_hash             bytea    NOT NULL,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT payout_rate_pk PRIMARY KEY (artisan_id, payout_rate_id),
  CONSTRAINT payout_rate_chain_uq UNIQUE (artisan_id, craft_ref, rate_seq),
  CONSTRAINT payout_rate_seq_positive CHECK (rate_seq >= 1),
  CONSTRAINT payout_rate_genesis CHECK ((rate_seq = 1) = (prev_row_hash IS NULL)),
  CONSTRAINT payout_rate_hash_len CHECK (octet_length(row_hash) = 32),
  -- Blueprint §10: payout rates in rupees, never percentages. §15: agreed as
  -- whole rupees per piece and stored that way.
  CONSTRAINT payout_rate_positive CHECK (rate_minor > 0),
  CONSTRAINT payout_rate_whole_rupees CHECK (rate_minor % 100 = 0),
  CONSTRAINT payout_rate_currency CHECK (char_length(currency_code) = 3),
  CONSTRAINT payout_rate_benchmark CHECK (
    trader_benchmark_minor IS NULL OR trader_benchmark_minor > 0),
  CONSTRAINT payout_rate_change_kind CHECK (
    change_kind IN ('initial','increase','decrease','correction')),
  CONSTRAINT payout_rate_window_ordered CHECK (
    effective_to IS NULL OR effective_to > effective_from),
  -- Blueprint §13: reducing an agreed payout rate is DUAL CONTROL. A decrease
  -- must carry an approver who is not the person who agreed it, and a reason.
  CONSTRAINT payout_rate_decrease_is_dual_controlled CHECK (
    change_kind <> 'decrease'
    OR (approved_by IS NOT NULL AND approved_by <> agreed_by
        AND change_reason_code IS NOT NULL)),
  CONSTRAINT payout_rate_reason_form CHECK (
    change_reason_code IS NULL OR change_reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  CONSTRAINT payout_rate_genesis_is_initial CHECK (
    (rate_seq = 1) = (change_kind = 'initial'))
) PARTITION BY HASH (artisan_id);

DO $pr$ DECLARE i int; n text; BEGIN
  FOR i IN 0..15 LOOP
    n := format('payout_rate_p%s', lpad(i::text, 2, '0'));
    EXECUTE format('CREATE TABLE app.%I PARTITION OF app.payout_rate
                    FOR VALUES WITH (MODULUS 16, REMAINDER %s)', n, i);
    EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_artisan_app', n);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I
                    FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()', n||'_ao', n);
    EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', n, n||'_ao');
  END LOOP;
END $pr$;

CREATE TRIGGER payout_rate_ao BEFORE UPDATE OR DELETE ON app.payout_rate
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.payout_rate ENABLE ALWAYS TRIGGER payout_rate_ao;
GRANT SELECT, INSERT ON app.payout_rate TO kalakar_artisan_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.payout_rate
  FROM PUBLIC, kalakar_artisan_app, kalakar_artisan_migrator;

CREATE INDEX payout_rate_current_ix
  ON app.payout_rate (artisan_id, craft_ref, rate_seq DESC);

-- Revision 1.1: no new rate on a craft this artisan's tie records as retired.
-- Declines when there is no tie or the tie is live: those are not its question.
CREATE FUNCTION app.refuse_rate_on_retired_craft() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM app.artisan_craft ac
              WHERE ac.artisan_id = NEW.artisan_id AND ac.craft_ref = NEW.craft_ref
                AND ac.craft_retired_at IS NOT NULL) THEN
    RAISE EXCEPTION 'KLK.RATE_ON_RETIRED_CRAFT: craft % is retired; agree a rate '
      'under its successor', NEW.craft_ref USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payout_rate_craft_live BEFORE INSERT ON app.payout_rate
  FOR EACH ROW EXECUTE FUNCTION app.refuse_rate_on_retired_craft();
ALTER TABLE app.payout_rate ENABLE ALWAYS TRIGGER payout_rate_craft_live;

-- ---------- partition names (DM-00 §11) ----------
-- Revision 1.1. PostgreSQL names each partition's copy of a parent index
-- itself (payout_rate_p00_pkey, ..._artisan_id_craft_ref_rate_seq_key), so the
-- error a developer meets names nothing this document declares. Each copy
-- becomes <partition><the parent index's own suffix>: payout_rate_p00_pk,
-- payout_rate_p00_chain_uq. Renaming an index renames the constraint it backs.
DO $nm$ DECLARE p record; BEGIN
  FOR p IN
    SELECT ci.relname AS child_index, cp.relname AS parent_index,
           ct.relname AS child_table, pt.relname AS parent_table
      FROM pg_inherits ix
      JOIN pg_class ci ON ci.oid = ix.inhrelid
      JOIN pg_class cp ON cp.oid = ix.inhparent
      JOIN pg_index i  ON i.indexrelid = ci.oid
      JOIN pg_class ct ON ct.oid = i.indrelid
      JOIN pg_index pi ON pi.indexrelid = cp.oid
      JOIN pg_class pt ON pt.oid = pi.indrelid
     WHERE cp.relnamespace = 'app'::regnamespace
       AND pt.relname IN ('payout_rate')
  LOOP
    IF left(p.parent_index, length(p.parent_table) + 1)
       <> p.parent_table || '_' THEN
      RAISE EXCEPTION 'index % is not named for its table', p.parent_index;
    END IF;
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', p.child_index,
      p.child_table || substr(p.parent_index, length(p.parent_table) + 1));
  END LOOP;
END $nm$;

-- ---------- T-05.06  agreement ----------
CREATE TABLE app.agreement (
  agreement_id         uuid     NOT NULL,
  artisan_id           uuid     NOT NULL,
  agreement_version    integer  NOT NULL,
  template_version     text     COLLATE "C" NOT NULL,
  locale               text     COLLATE "C" NOT NULL,
  document_hash        bytea    NOT NULL,
  document_ref         text     COLLATE "C" NOT NULL,
  signed_form          text     COLLATE "C" NOT NULL,
  witnessed_by         uuid     NULL,
  explained_verbally   boolean  NOT NULL,
  copies_left_with_artisan integer NOT NULL DEFAULT 1,
  status               text     COLLATE "C" NOT NULL DEFAULT 'active',
  status_reason_code   text     COLLATE "C" NULL,
  signed_at            timestamptz NOT NULL,
  superseded_at        timestamptz NULL,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT agreement_pk PRIMARY KEY (agreement_id),
  CONSTRAINT agreement_version_uq UNIQUE (artisan_id, agreement_version),
  CONSTRAINT agreement_artisan_fk FOREIGN KEY (artisan_id)
    REFERENCES app.artisan (artisan_id),
  CONSTRAINT agreement_version_positive CHECK (agreement_version >= 1),
  CONSTRAINT agreement_hash_len CHECK (octet_length(document_hash) = 32),
  CONSTRAINT agreement_status CHECK (status IN ('active','superseded','terminated')),
  CONSTRAINT agreement_superseded_pair CHECK (
    (status = 'superseded') = (superseded_at IS NOT NULL)),
  CONSTRAINT agreement_signed_form CHECK (signed_form IN ('paper','digital')),
  -- Blueprint §10: Hindi, explained verbally, two copies. A paper agreement
  -- signed by someone who may not read fluently, with no witness and no
  -- verbal explanation recorded, is not informed consent to a commercial term.
  CONSTRAINT agreement_paper_needs_witness CHECK (
    signed_form <> 'paper' OR (witnessed_by IS NOT NULL AND explained_verbally)),
  CONSTRAINT agreement_locale CHECK (locale IN ('hi-IN','en-IN','bn-IN','ta-IN')),
  CONSTRAINT agreement_copies CHECK (copies_left_with_artisan >= 1)
);

CREATE UNIQUE INDEX agreement_one_active_uq ON app.agreement (artisan_id)
  WHERE status = 'active';

-- ---------- T-05.07  reliability_metric ----------
CREATE TABLE app.reliability_metric (
  metric_id            uuid     NOT NULL,
  artisan_id           uuid     NOT NULL,
  window_start         date     NOT NULL,
  window_end           date     NOT NULL,
  on_time_rate_bp      integer  NOT NULL,
  qc_pass_rate_bp      integer  NOT NULL,
  response_latency_hours numeric(6,2) NULL,
  pieces_in_window     integer  NOT NULL,
  reliability_score_bp integer  NOT NULL,
  computed_at          timestamptz NOT NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT reliability_metric_pk PRIMARY KEY (metric_id),
  CONSTRAINT reliability_metric_window_uq UNIQUE (artisan_id, window_start),
  CONSTRAINT reliability_metric_artisan_fk FOREIGN KEY (artisan_id)
    REFERENCES app.artisan (artisan_id),
  CONSTRAINT reliability_metric_window_ordered CHECK (window_end > window_start),
  CONSTRAINT reliability_metric_rates_bounded CHECK (
    on_time_rate_bp BETWEEN 0 AND 10000
    AND qc_pass_rate_bp BETWEEN 0 AND 10000
    AND reliability_score_bp BETWEEN 0 AND 10000),
  CONSTRAINT reliability_metric_pieces CHECK (pieces_in_window >= 0),
  -- A score computed from no pieces is noise presented as judgement, and it
  -- would rank a new artisan below one with a genuine record.
  CONSTRAINT reliability_metric_needs_evidence CHECK (
    pieces_in_window > 0 OR reliability_score_bp = 0)
);

CREATE INDEX reliability_metric_recent_ix
  ON app.reliability_metric (artisan_id, window_start DESC);

-- ---------- T-05.08  consent_reference ----------
-- SVC-20 owns consent (DM-01 §08). This is the local projection so the public
-- page can render without a synchronous vault call on every request.
CREATE TABLE app.consent_reference (
  consent_reference_id uuid     NOT NULL,
  artisan_id           uuid     NOT NULL,
  purpose_code         text     COLLATE "C" NOT NULL,
  decision             text     COLLATE "C" NOT NULL,
  notice_version       integer  NOT NULL,
  vault_consent_seq    integer  NOT NULL,
  decided_at           timestamptz NOT NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT consent_reference_pk PRIMARY KEY (consent_reference_id),
  CONSTRAINT consent_reference_uq UNIQUE (artisan_id, purpose_code),
  CONSTRAINT consent_reference_artisan_fk FOREIGN KEY (artisan_id)
    REFERENCES app.artisan (artisan_id),
  CONSTRAINT consent_reference_decision CHECK (decision IN ('granted','withdrawn')),
  CONSTRAINT consent_reference_purpose CHECK (
    purpose_code IN ('platform_display','press','likeness')),
  CONSTRAINT consent_reference_seq CHECK (vault_consent_seq >= 1)
);

-- ---------- T-05.09  outbox / T-05.10 processed_event ----------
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
    topic = 'kalakar.supply.artisan.v1'
    OR (topic = 'kalakar.platform.audit.v1'
        AND event_type = 'AuditRecorded' AND aggregate_type = 'audit_record'
        AND aggregate_id ~ '^audit_[0-7][0-9A-HJKMNP-TV-Z]{25}$')),
  CONSTRAINT outbox_event_type CHECK (
    topic <> 'kalakar.supply.artisan.v1' OR event_type IN (
    'ArtisanVerified','ArtisanStatusChanged','PayoutRateChanged',
    'AgreementSigned','PublicProfileChanged','ReliabilityRecomputed')),
  -- Revision 1.1: the six are keyed by the artisan's display ID (DM-18 §13),
  -- so one maker's events are one partition and arrive in the order written.
  CONSTRAINT outbox_key_form CHECK (
    event_type NOT IN ('ArtisanVerified','ArtisanStatusChanged',
      'PayoutRateChanged','AgreementSigned','PublicProfileChanged',
      'ReliabilityRecomputed')
    OR (aggregate_type = 'artisan'
        AND aggregate_id ~ '^artisan_[0-7][0-9A-HJKMNP-TV-Z]{25}$')),
  CONSTRAINT outbox_sent_pair CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  CONSTRAINT outbox_attempts CHECK (attempt_count >= 0)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON app.outbox TO kalakar_artisan_app;
CREATE INDEX outbox_sweep_ix ON app.outbox (aggregate_id, outbox_id) WHERE status = 'unsent';

-- DM-00 §15 in its revision 1.6 form. Until v1.1 this table was partitioned
-- by processed_at, a clock_timestamp() default inside the primary key: a
-- redelivered event carried a new value, never conflicted, and was applied
-- twice. Partitioned by the event's own UUIDv7 time, a redelivery always lands
-- on its first copy. SVC-02 consumes the vault's consent events (§10) and,
-- since v1.1, DM-10's CraftMerged and CraftSplit (§07).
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
    p := 'processed_event_' || to_char(m, 'YYYY"m"MM');
    EXECUTE format('CREATE TABLE app.%I PARTITION OF app.processed_event '
      'FOR VALUES FROM (%L) TO (%L)', p,
      app.uuidv7_floor(m::timestamp AT TIME ZONE 'Asia/Kolkata'),
      app.uuidv7_floor((m + interval '1 month')::timestamp
                       AT TIME ZONE 'Asia/Kolkata'));
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', p || '_pkey', p || '_pk');
    EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_artisan_app', p);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I '
      'FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()', p || '_ao', p);
    EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', p, p || '_ao');
    m := m + interval '1 month';
  END LOOP;
END $pe$;
GRANT SELECT, INSERT ON app.processed_event TO kalakar_artisan_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.processed_event
  FROM PUBLIC, kalakar_artisan_app, kalakar_artisan_migrator;

-- ---------- T-05.11  kill_switch ----------
-- Revision 1.2. Blueprint §21's artisan_self_registration switch, DM-00 2.5
-- §19's primitive verbatim. Engaged, F-05 stops: SVC-02 reads
-- app.switch_engaged('artisan_self_registration') before it writes an
-- applicant whose source is self_registration, and refuses the registration
-- if it is engaged. F-04's field intake does not read it. Seeded disengaged:
-- DM-00 §19 names no launch state for it, and F-05 is a launch flow.
CREATE TABLE app.kill_switch (
  switch_key     text        COLLATE "C" NOT NULL,
  is_engaged     boolean     NOT NULL,
  engaged_reason text        NULL,
  changed_by     text        COLLATE "C" NOT NULL,
  changed_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kill_switch_pk PRIMARY KEY (switch_key),
  -- The service's own switches, by name; a new one is a migration.
  CONSTRAINT kill_switch_known CHECK (switch_key IN ('artisan_self_registration')),
  CONSTRAINT kill_switch_engaged_says_why
    CHECK (NOT is_engaged OR length(btrim(engaged_reason)) > 0),
  CONSTRAINT kill_switch_engaged_reason_present
    CHECK (NOT is_engaged OR engaged_reason IS NOT NULL),
  CONSTRAINT kill_switch_disengaged_is_silent
    CHECK (is_engaged OR engaged_reason IS NULL),
  -- A person (flags.edit, step-up) or the migration that seeded it.
  CONSTRAINT kill_switch_changer_format CHECK (changed_by
    ~ '^(user_[0-7][0-9A-HJKMNP-TV-Z]{25}|seed:DM-[0-9]{2})$')
);

-- A change is a person's, and moves the clock; a seed never re-runs over one.
CREATE FUNCTION app.kill_switch_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.switch_key IS DISTINCT FROM OLD.switch_key THEN
    RAISE EXCEPTION 'KLK.SWITCH_RENAMED: %', OLD.switch_key;
  END IF;
  IF NEW.changed_by !~ '^user_' OR NEW.changed_at <= OLD.changed_at THEN
    RAISE EXCEPTION 'KLK.SWITCH_CHANGE_UNATTRIBUTED: %', OLD.switch_key;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kill_switch_guard BEFORE UPDATE ON app.kill_switch
  FOR EACH ROW EXECUTE FUNCTION app.kill_switch_guard();
ALTER TABLE app.kill_switch ENABLE ALWAYS TRIGGER kill_switch_guard;

INSERT INTO app.kill_switch (switch_key, is_engaged, engaged_reason, changed_by)
VALUES ('artisan_self_registration', false, NULL, 'seed:DM-05')
ON CONFLICT (switch_key) DO NOTHING;

-- Fail closed: a switch with no row reads as engaged.
CREATE FUNCTION app.switch_engaged(k text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT is_engaged FROM app.kill_switch
                    WHERE switch_key = k), true)
$$;

-- Flipped, never created or removed, by the service.
GRANT SELECT ON app.kill_switch TO kalakar_artisan_app;
GRANT UPDATE (is_engaged, engaged_reason, changed_by, changed_at)
  ON app.kill_switch TO kalakar_artisan_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  app.applicant, app.artisan, app.artisan_craft, app.agreement,
  app.reliability_metric, app.consent_reference
  TO kalakar_artisan_app;
GRANT SELECT ON app.cluster TO kalakar_artisan_app;

RESET ROLE;
