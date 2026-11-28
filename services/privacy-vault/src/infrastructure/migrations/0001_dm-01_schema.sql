-- ============================================================
-- DM-01 PRIVACY VAULT · kalakar_vault · SVC-20
-- Part A — bootstrap, principals, class registries, key hierarchy
-- Conventions: DM-00 revision 2.5. Revision 1.1 of this file: §15
-- processed_event in its 1.6 form; the outbox's audit exception and the
-- principal_ key of its five events; partition names Gate 4 can pass; an
-- engine may be granted and issue a token; and an erasure may not execute
-- until the suppression digests are recorded in SVC-15. Revision 1.2:
-- detokenisation_log's months made to December 2027 by one function the
-- scheduled job also calls; the _pid's stored form, and no token under the
-- pseudonymous class (DM-00 2.5 §14).
-- ============================================================

CREATE ROLE kalakar_vault_owner    NOLOGIN NOINHERIT;
CREATE ROLE kalakar_vault_migrator LOGIN NOINHERIT IN ROLE kalakar_vault_owner;
CREATE ROLE kalakar_vault_app      LOGIN NOINHERIT;

CREATE SCHEMA app AUTHORIZATION kalakar_vault_owner;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO kalakar_vault_app, kalakar_vault_migrator;
ALTER DEFAULT PRIVILEGES FOR ROLE kalakar_vault_owner IN SCHEMA app
  REVOKE ALL ON TABLES FROM PUBLIC;

CREATE EXTENSION IF NOT EXISTS btree_gist;

SET ROLE kalakar_vault_owner;

-- The append-only guard (DM-00 §11). Statement-level, ENABLE ALWAYS.
CREATE FUNCTION app.deny_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'KLK.APPEND_ONLY_VIOLATION: % is append-only', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;

-- ---------- T-01.03  retention_class ----------
CREATE TABLE app.retention_class (
  retention_class      text     COLLATE "C" NOT NULL,
  display_name         text     NOT NULL,
  floor_months         integer  NOT NULL,
  clock_start          text     COLLATE "C" NOT NULL,
  survives_erasure     boolean  NOT NULL,
  statutory_basis      text     NOT NULL,
  is_active            boolean  NOT NULL DEFAULT true,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT retention_class_pk PRIMARY KEY (retention_class),
  CONSTRAINT retention_class_floor_nonneg CHECK (floor_months >= 0),
  CONSTRAINT retention_class_clock_start CHECK (
    clock_start IN ('record_date','closure_date','consent_withdrawal','erasure_request')),
  CONSTRAINT retention_class_name_form CHECK (retention_class ~ '^[a-z][a-z_]{2,23}$')
);

-- ---------- the _pid stored form (DM-00 2.5 §14) ----------
-- Revision 1.2. A _pid is HMAC-SHA-256 under the principal's key of the
-- pseudonymous class, over the purpose code, one zero byte and the principal's
-- UUID, cut to 16 bytes. SVC-20 mints it: the key is a DEK, and the database
-- holds it only wrapped. No vault table stores a _pid; a consumer that does
-- declares its column with this form, and never beside an _id.
CREATE DOMAIN app.pid AS bytea
  CONSTRAINT pid_is_16_bytes CHECK (octet_length(VALUE) = 16);

-- ---------- T-01.02  token_class ----------
CREATE TABLE app.token_class (
  token_class          text     COLLATE "C" NOT NULL,
  display_name         text     NOT NULL,
  is_searchable        boolean  NOT NULL,
  normaliser_name      text     COLLATE "C" NULL,
  default_retention_class text  COLLATE "C" NOT NULL,
  max_plaintext_bytes  integer  NOT NULL,
  is_active            boolean  NOT NULL DEFAULT true,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT token_class_pk PRIMARY KEY (token_class),
  CONSTRAINT token_class_retention_fk FOREIGN KEY (default_retention_class)
    REFERENCES app.retention_class (retention_class),
  CONSTRAINT token_class_searchable_needs_normaliser
    CHECK ((is_searchable = false) = (normaliser_name IS NULL)),
  CONSTRAINT token_class_size CHECK (max_plaintext_bytes BETWEEN 1 AND 4096),
  CONSTRAINT token_class_name_form CHECK (token_class ~ '^[a-z][a-z_]{2,23}$')
);

-- ---------- T-01.04  service_token_grant ----------
CREATE TABLE app.service_token_grant (
  service_id           text     COLLATE "C" NOT NULL,
  token_class          text     COLLATE "C" NOT NULL,
  retention_class      text     COLLATE "C" NOT NULL,
  may_issue            boolean  NOT NULL DEFAULT true,
  may_detokenise       boolean  NOT NULL DEFAULT false,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT service_token_grant_pk PRIMARY KEY (service_id, token_class, retention_class),
  CONSTRAINT service_token_grant_class_fk FOREIGN KEY (token_class)
    REFERENCES app.token_class (token_class),
  CONSTRAINT service_token_grant_retention_fk FOREIGN KEY (retention_class)
    REFERENCES app.retention_class (retention_class),
  -- Revision 1.1: an engine may hold a grant (ENG-06's commission brief).
  CONSTRAINT service_token_grant_service_form CHECK (
    service_id ~ '^(SVC|ENG)-[0-9]{2}$'),
  -- Revision 1.2: the pseudonymous key derives _pids and encrypts nothing; a
  -- _pid is never a vault token (DM-00 2.5 §14).
  CONSTRAINT service_token_grant_not_pseudonymous CHECK (
    retention_class <> 'pseudonymous')
);

-- ---------- T-01.01  principal ----------
CREATE TABLE app.principal (
  principal_id         uuid     NOT NULL,
  subject_type         text     COLLATE "C" NOT NULL,
  subject_ref          uuid     NOT NULL,
  status               text     COLLATE "C" NOT NULL DEFAULT 'active',
  status_reason_code   text     COLLATE "C" NULL,
  first_seen_at        timestamptz NOT NULL,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT principal_pk PRIMARY KEY (principal_id),
  CONSTRAINT principal_subject_uq UNIQUE (subject_type, subject_ref),
  CONSTRAINT principal_subject_type CHECK (
    subject_type IN ('buyer','artisan','staff','corporate_contact')),
  CONSTRAINT principal_status CHECK (status IN ('active','erased','erasure_pending')),
  CONSTRAINT principal_reason_form CHECK (
    status_reason_code IS NULL OR status_reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  CONSTRAINT principal_erased_has_reason CHECK (
    status <> 'erased' OR status_reason_code IS NOT NULL)
);

-- ---------- T-01.05  cmk_register ----------
CREATE TABLE app.cmk_register (
  cmk_id               uuid     NOT NULL,
  kms_key_arn          text     COLLATE "C" NOT NULL,
  retention_class      text     COLLATE "C" NOT NULL,
  vintage_year         integer  NOT NULL,
  status               text     COLLATE "C" NOT NULL DEFAULT 'active',
  status_reason_code   text     COLLATE "C" NULL,
  activated_at         timestamptz NOT NULL,
  sealed_at            timestamptz NULL,
  destroyed_at         timestamptz NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT cmk_register_pk PRIMARY KEY (cmk_id),
  CONSTRAINT cmk_register_arn_uq UNIQUE (kms_key_arn),
  CONSTRAINT cmk_register_vintage_uq UNIQUE (retention_class, vintage_year),
  CONSTRAINT cmk_register_retention_fk FOREIGN KEY (retention_class)
    REFERENCES app.retention_class (retention_class),
  CONSTRAINT cmk_register_status CHECK (status IN ('active','sealed','destroyed')),
  CONSTRAINT cmk_register_vintage CHECK (vintage_year BETWEEN 2026 AND 2199),
  CONSTRAINT cmk_register_sealed_when_sealed CHECK (
    (status = 'active') = (sealed_at IS NULL)),
  CONSTRAINT cmk_register_destroyed_when_destroyed CHECK (
    (status = 'destroyed') = (destroyed_at IS NOT NULL)),
  CONSTRAINT cmk_register_destroy_needs_reason CHECK (
    status <> 'destroyed' OR status_reason_code IS NOT NULL)
);

-- ---------- T-01.06  principal_dek ----------
CREATE TABLE app.principal_dek (
  dek_id               uuid     NOT NULL,
  principal_id         uuid     NOT NULL,
  retention_class      text     COLLATE "C" NOT NULL,
  cmk_id               uuid     NOT NULL,
  wrapped_dek          bytea    NULL,
  key_algorithm        text     COLLATE "C" NOT NULL DEFAULT 'AES-256-GCM',
  status               text     COLLATE "C" NOT NULL DEFAULT 'active',
  status_reason_code   text     COLLATE "C" NULL,
  shred_not_before     date     NULL,
  created_at           timestamptz NOT NULL,
  destroyed_at         timestamptz NULL,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT principal_dek_pk PRIMARY KEY (dek_id),
  CONSTRAINT principal_dek_scope_uq UNIQUE (principal_id, retention_class),
  CONSTRAINT principal_dek_principal_fk FOREIGN KEY (principal_id)
    REFERENCES app.principal (principal_id),
  CONSTRAINT principal_dek_retention_fk FOREIGN KEY (retention_class)
    REFERENCES app.retention_class (retention_class),
  CONSTRAINT principal_dek_cmk_fk FOREIGN KEY (cmk_id)
    REFERENCES app.cmk_register (cmk_id),
  CONSTRAINT principal_dek_status CHECK (status IN ('active','destroyed')),
  CONSTRAINT principal_dek_algorithm CHECK (key_algorithm IN ('AES-256-GCM')),
  -- The load-bearing one: destroyed means the wrapped key material is gone,
  -- not merely flagged. Both halves must move together or neither did.
  CONSTRAINT principal_dek_destruction_is_real CHECK (
    (status = 'destroyed') = (wrapped_dek IS NULL)
    AND (status = 'destroyed') = (destroyed_at IS NOT NULL)),
  CONSTRAINT principal_dek_destroy_needs_reason CHECK (
    status <> 'destroyed' OR status_reason_code IS NOT NULL),
  CONSTRAINT principal_dek_wrapped_len CHECK (
    wrapped_dek IS NULL OR octet_length(wrapped_dek) BETWEEN 32 AND 1024)
);

RESET ROLE;
-- ============================================================
-- DM-01 PRIVACY VAULT · Part B — token store, consent, rights
-- ============================================================
SET ROLE kalakar_vault_owner;

-- ---------- T-01.07  token_mapping ----------
-- Shape A (DM-00 §11): per-key chained, hash-partitioned on the aggregate key.
-- The aggregate key is the token, because UNIQUE(token) must mean what it says:
-- a token is a surrogate handed to nineteen services and must resolve to exactly
-- one principal. Partitioning on principal_id would widen it to
-- UNIQUE(principal_id, token) and permit the same token under two people.
CREATE TABLE app.token_mapping (
  token                text     COLLATE "C" NOT NULL,
  mapping_version      integer  NOT NULL,
  principal_id         uuid     NOT NULL,
  token_class          text     COLLATE "C" NOT NULL,
  retention_class      text     COLLATE "C" NOT NULL,
  dek_id               uuid     NOT NULL,
  ciphertext           bytea    NOT NULL,
  nonce                bytea    NOT NULL,
  auth_tag             bytea    NOT NULL,
  bidx                 bytea    NULL,
  bidx_pepper_version  integer  NULL,
  normaliser_version   integer  NULL,
  issued_by_service    text     COLLATE "C" NOT NULL,
  supersedes_reason_code text   COLLATE "C" NULL,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  created_at           timestamptz NOT NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT token_mapping_pk PRIMARY KEY (token, mapping_version),
  CONSTRAINT token_mapping_token_form CHECK (token ~ '^tok_[0-9A-HJKMNP-TV-Z]{26}$'),
  CONSTRAINT token_mapping_version_positive CHECK (mapping_version >= 1),
  CONSTRAINT token_mapping_genesis_has_no_reason CHECK (
    (mapping_version = 1) = (supersedes_reason_code IS NULL)),
  CONSTRAINT token_mapping_reason_form CHECK (
    supersedes_reason_code IS NULL OR supersedes_reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  CONSTRAINT token_mapping_nonce_len CHECK (octet_length(nonce) = 12),
  CONSTRAINT token_mapping_tag_len CHECK (octet_length(auth_tag) = 16),
  CONSTRAINT token_mapping_bidx_len CHECK (bidx IS NULL OR octet_length(bidx) = 32),
  -- A blind index without the pepper and normaliser versions that produced it is
  -- unrotatable: nothing can tell whether it is current.
  CONSTRAINT token_mapping_bidx_versioned CHECK (
    (bidx IS NULL) = (bidx_pepper_version IS NULL)
    AND (bidx IS NULL) = (normaliser_version IS NULL)),
  CONSTRAINT token_mapping_service_form CHECK (
    issued_by_service ~ '^(SVC|ENG)-[0-9]{2}$'),
  CONSTRAINT token_mapping_ciphertext_len CHECK (octet_length(ciphertext) BETWEEN 1 AND 4096),
  -- Revision 1.2: no token is encrypted under the pseudonymous key (§14).
  CONSTRAINT token_mapping_not_pseudonymous CHECK (retention_class <> 'pseudonymous')
) PARTITION BY HASH (token);

DO $$ DECLARE i int; n text; BEGIN
  FOR i IN 0..15 LOOP
    n := format('token_mapping_p%s', lpad(i::text, 2, '0'));
    EXECUTE format('CREATE TABLE app.%I PARTITION OF app.token_mapping
                    FOR VALUES WITH (MODULUS 16, REMAINDER %s)', n, i);
    EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_vault_app', n);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I
                    FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()', n || '_ao', n);
    EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', n, n || '_ao');
  END LOOP;
END $$;

-- The parent needs its own guard. A statement trigger on a partition does not
-- fire for DML naming the parent (DM-00 §11, amended 1.1). Both are required.
CREATE TRIGGER token_mapping_ao BEFORE UPDATE OR DELETE ON app.token_mapping
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.token_mapping ENABLE ALWAYS TRIGGER token_mapping_ao;

GRANT SELECT, INSERT ON app.token_mapping TO kalakar_vault_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.token_mapping
  FROM PUBLIC, kalakar_vault_app, kalakar_vault_migrator;

-- NOT unique, and deliberately so. See DM-01 §05: token uniqueness forces the
-- partition key to be the token, which makes a unique index on the blind index
-- impossible here — and it turns out never to have been the vault's constraint
-- to hold. Domain uniqueness lives in the owning service (DM-00 §14).
CREATE INDEX token_mapping_bidx_ix
  ON app.token_mapping (principal_id, token_class, bidx)
  WHERE bidx IS NOT NULL;
CREATE INDEX token_mapping_principal_ix
  ON app.token_mapping (principal_id, token_class);
CREATE INDEX token_mapping_rotation_ix
  ON app.token_mapping (issued_by_service, bidx_pepper_version, token)
  WHERE bidx IS NOT NULL;

-- ---------- T-01.09  consent_purpose ----------
CREATE TABLE app.consent_purpose (
  purpose_code         text     COLLATE "C" NOT NULL,
  principal_type       text     COLLATE "C" NOT NULL,
  display_name         text     NOT NULL,
  is_refusable         boolean  NOT NULL,
  requires_opt_in      boolean  NOT NULL,
  is_active            boolean  NOT NULL DEFAULT true,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT consent_purpose_pk PRIMARY KEY (purpose_code),
  CONSTRAINT consent_purpose_principal_type CHECK (
    principal_type IN ('buyer','artisan','staff','corporate_contact')),
  CONSTRAINT consent_purpose_code_form CHECK (purpose_code ~ '^[a-z][a-z_.]{2,39}$'),
  -- Transactional processing cannot be refused and cannot be opt-in; encoding it
  -- as data stops a console offering a checkbox that would be a lie.
  CONSTRAINT consent_purpose_non_refusable_is_not_opt_in CHECK (
    is_refusable OR NOT requires_opt_in)
);

-- ---------- T-01.08  consent_notice ----------
CREATE TABLE app.consent_notice (
  notice_id            uuid     NOT NULL,
  purpose_code         text     COLLATE "C" NOT NULL,
  notice_version       integer  NOT NULL,
  locale               text     COLLATE "C" NOT NULL,
  notice_text          text     NOT NULL,
  notice_hash          bytea    NOT NULL,
  status               text     COLLATE "C" NOT NULL DEFAULT 'draft',
  effective_from       timestamptz NULL,
  effective_to         timestamptz NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT consent_notice_pk PRIMARY KEY (notice_id),
  CONSTRAINT consent_notice_version_uq UNIQUE (purpose_code, notice_version, locale),
  CONSTRAINT consent_notice_purpose_fk FOREIGN KEY (purpose_code)
    REFERENCES app.consent_purpose (purpose_code),
  CONSTRAINT consent_notice_status CHECK (status IN ('draft','published','superseded')),
  CONSTRAINT consent_notice_hash_len CHECK (octet_length(notice_hash) = 32),
  CONSTRAINT consent_notice_locale CHECK (locale IN ('en-IN','hi-IN')),
  CONSTRAINT consent_notice_version_positive CHECK (notice_version >= 1),
  CONSTRAINT consent_notice_published_has_start CHECK (
    status = 'draft' OR effective_from IS NOT NULL),
  CONSTRAINT consent_notice_window_ordered CHECK (
    effective_to IS NULL OR effective_from IS NULL OR effective_to > effective_from),
  -- DM-00 §19: one published notice per purpose per locale at any instant.
  CONSTRAINT consent_notice_no_overlap_ex EXCLUDE USING gist (
    purpose_code WITH =, locale WITH =,
    tstzrange(effective_from, effective_to) WITH &&
  ) WHERE (status <> 'draft')
);

-- ---------- T-01.10  consent_record ----------
-- Shape A: hash-partitioned on principal_id. The per-key sequence is the
-- principal's consent history, and UNIQUE(principal_id, consent_seq) contains
-- the partition key, so it means exactly what it says.
CREATE TABLE app.consent_record (
  consent_record_id    uuid     NOT NULL,
  principal_id         uuid     NOT NULL,
  consent_seq          integer  NOT NULL,
  purpose_code         text     COLLATE "C" NOT NULL,
  notice_id            uuid     NOT NULL,
  decision             text     COLLATE "C" NOT NULL,
  channel              text     COLLATE "C" NOT NULL,
  actor                text     COLLATE "C" NOT NULL,
  on_behalf_of         text     COLLATE "C" NULL,
  evidence_ref         text     COLLATE "C" NULL,
  reason_code          text     COLLATE "C" NULL,
  prev_row_hash        bytea    NULL,
  row_hash             bytea    NOT NULL,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  occurred_at          timestamptz NOT NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT consent_record_pk PRIMARY KEY (principal_id, consent_record_id),
  CONSTRAINT consent_record_chain UNIQUE (principal_id, consent_seq),
  CONSTRAINT consent_record_decision CHECK (decision IN ('granted','withdrawn')),
  CONSTRAINT consent_record_channel CHECK (
    channel IN ('web','lite_web','admin_console','field_paper','whatsapp','api')),
  CONSTRAINT consent_record_genesis CHECK ((consent_seq = 1) = (prev_row_hash IS NULL)),
  CONSTRAINT consent_record_hash_len CHECK (octet_length(row_hash) = 32),
  CONSTRAINT consent_record_seq_positive CHECK (consent_seq >= 1),
  CONSTRAINT consent_record_reason_form CHECK (
    reason_code IS NULL OR reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  -- A paper consent collected in a village has a scan; a withdrawal by phone has
  -- a call reference. Consent with no evidence is an assertion, not a record.
  CONSTRAINT consent_record_field_needs_evidence CHECK (
    channel <> 'field_paper' OR evidence_ref IS NOT NULL)
) PARTITION BY HASH (principal_id);

DO $$ DECLARE i int; n text; BEGIN
  FOR i IN 0..15 LOOP
    n := format('consent_record_p%s', lpad(i::text, 2, '0'));
    EXECUTE format('CREATE TABLE app.%I PARTITION OF app.consent_record
                    FOR VALUES WITH (MODULUS 16, REMAINDER %s)', n, i);
    EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_vault_app', n);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I
                    FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()', n || '_ao', n);
    EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', n, n || '_ao');
  END LOOP;
END $$;

CREATE TRIGGER consent_record_ao BEFORE UPDATE OR DELETE ON app.consent_record
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.consent_record ENABLE ALWAYS TRIGGER consent_record_ao;

GRANT SELECT, INSERT ON app.consent_record TO kalakar_vault_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.consent_record
  FROM PUBLIC, kalakar_vault_app, kalakar_vault_migrator;

CREATE INDEX consent_record_current_ix
  ON app.consent_record (principal_id, purpose_code, consent_seq DESC);

-- ---------- T-01.11  rights_request ----------
CREATE TABLE app.rights_request (
  rights_request_id    uuid     NOT NULL,
  display_id           text     COLLATE "C" NOT NULL,
  principal_id         uuid     NOT NULL,
  request_type         text     COLLATE "C" NOT NULL,
  state                text     COLLATE "C" NOT NULL DEFAULT 'received',
  requires_dual_control boolean NOT NULL,
  requested_by         text     COLLATE "C" NOT NULL,
  approved_by          text     COLLATE "C" NULL,
  state_reason_code    text     COLLATE "C" NULL,
  received_at          timestamptz NOT NULL,
  due_at               timestamptz NOT NULL,
  scope_assessed_at    timestamptz NULL,
  approved_at          timestamptz NULL,
  completed_at         timestamptz NULL,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT rights_request_pk PRIMARY KEY (rights_request_id),
  CONSTRAINT rights_request_display_uq UNIQUE (display_id),
  CONSTRAINT rights_request_principal_fk FOREIGN KEY (principal_id)
    REFERENCES app.principal (principal_id),
  CONSTRAINT rights_request_display_form CHECK (
    display_id ~ '^dsar_[0-9A-HJKMNP-TV-Z]{26}$'),
  CONSTRAINT rights_request_type CHECK (
    request_type IN ('access_export','correction','erasure')),
  CONSTRAINT rights_request_state CHECK (state IN (
    'received','scope_assessed','awaiting_approval','executing',
    'completed','rejected','withdrawn','failed')),
  -- Derived at intake, never asserted by the caller. Erasure is dual control
  -- (blueprint §13); the other two are not.
  CONSTRAINT rights_request_dual_control_is_derived CHECK (
    requires_dual_control = (request_type = 'erasure')),
  -- Requester ≠ approver, enforced rather than asked.
  CONSTRAINT rights_request_approver_differs CHECK (
    approved_by IS NULL OR approved_by <> requested_by),
  CONSTRAINT rights_request_approval_only_when_required CHECK (
    requires_dual_control OR approved_by IS NULL),
  CONSTRAINT rights_request_approved_pair CHECK (
    (approved_by IS NULL) = (approved_at IS NULL)),
  CONSTRAINT rights_request_terminal_has_reason CHECK (
    state NOT IN ('rejected','withdrawn','failed') OR state_reason_code IS NOT NULL),
  CONSTRAINT rights_request_completed_pair CHECK (
    (state = 'completed') = (completed_at IS NOT NULL)),
  CONSTRAINT rights_request_due_after_received CHECK (due_at > received_at),
  CONSTRAINT rights_request_reason_form CHECK (
    state_reason_code IS NULL OR state_reason_code ~ '^[A-Z]+\.[A-Z_]+$')
);

CREATE INDEX rights_request_open_ix
  ON app.rights_request (due_at)
  WHERE state NOT IN ('completed','rejected','withdrawn','failed');
CREATE INDEX rights_request_principal_ix
  ON app.rights_request (principal_id, received_at DESC);
CREATE INDEX rights_request_approval_queue_ix
  ON app.rights_request (received_at)
  WHERE state = 'awaiting_approval';

-- Revision 1.1. Blueprint 1.1 §17: before an erasure destroys a key, the vault
-- records the principal's suppression digests in SVC-15 by synchronous command,
-- and destroys nothing until the command succeeds. Once the key is gone the
-- digest can never be computed, so the order is the guarantee. Added last so
-- the column order of revision 1.0 is unchanged.
ALTER TABLE app.rights_request
  ADD COLUMN suppression_recorded_at timestamptz NULL,
  ADD CONSTRAINT rights_request_suppression_before_shred CHECK (
    request_type <> 'erasure' OR state NOT IN ('executing','completed')
    OR suppression_recorded_at IS NOT NULL),
  ADD CONSTRAINT rights_request_suppression_only_erasure CHECK (
    suppression_recorded_at IS NULL OR request_type = 'erasure');

-- ---------- T-01.12  rights_request_scope ----------
CREATE TABLE app.rights_request_scope (
  scope_line_id        uuid     NOT NULL,
  rights_request_id    uuid     NOT NULL,
  retention_class      text     COLLATE "C" NOT NULL,
  disposition          text     COLLATE "C" NOT NULL,
  token_count          bigint   NOT NULL,
  carve_out_basis      text     NULL,
  shred_not_before     date     NULL,
  executed_at          timestamptz NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT rights_request_scope_pk PRIMARY KEY (scope_line_id),
  CONSTRAINT rights_request_scope_uq UNIQUE (rights_request_id, retention_class),
  CONSTRAINT rights_request_scope_request_fk FOREIGN KEY (rights_request_id)
    REFERENCES app.rights_request (rights_request_id),
  CONSTRAINT rights_request_scope_retention_fk FOREIGN KEY (retention_class)
    REFERENCES app.retention_class (retention_class),
  CONSTRAINT rights_request_scope_disposition CHECK (
    disposition IN ('shred_now','shred_deferred','retain','not_applicable')),
  CONSTRAINT rights_request_scope_count_nonneg CHECK (token_count >= 0),
  -- A deferred shred that names no date and no statute is an unkept promise.
  CONSTRAINT rights_request_scope_deferred_is_dated CHECK (
    disposition <> 'shred_deferred'
    OR (shred_not_before IS NOT NULL AND carve_out_basis IS NOT NULL)),
  CONSTRAINT rights_request_scope_retain_has_basis CHECK (
    disposition <> 'retain' OR carve_out_basis IS NOT NULL)
);

CREATE INDEX rights_request_scope_due_ix
  ON app.rights_request_scope (shred_not_before)
  WHERE disposition = 'shred_deferred' AND executed_at IS NULL;

-- ---------- T-01.13  dsar_export_artifact ----------
CREATE TABLE app.dsar_export_artifact (
  artifact_id          uuid     NOT NULL,
  rights_request_id    uuid     NOT NULL,
  object_key           text     COLLATE "C" NOT NULL,
  content_hash         bytea    NOT NULL,
  size_bytes           bigint   NOT NULL,
  state                text     COLLATE "C" NOT NULL DEFAULT 'assembling',
  state_reason_code    text     COLLATE "C" NULL,
  download_count       integer  NOT NULL DEFAULT 0,
  max_downloads        integer  NOT NULL DEFAULT 3,
  available_from       timestamptz NULL,
  expires_at           timestamptz NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT dsar_export_artifact_pk PRIMARY KEY (artifact_id),
  CONSTRAINT dsar_export_artifact_request_uq UNIQUE (rights_request_id),
  CONSTRAINT dsar_export_artifact_request_fk FOREIGN KEY (rights_request_id)
    REFERENCES app.rights_request (rights_request_id),
  CONSTRAINT dsar_export_artifact_state CHECK (
    state IN ('assembling','available','expired','purged','failed')),
  CONSTRAINT dsar_export_artifact_hash_len CHECK (octet_length(content_hash) = 32),
  CONSTRAINT dsar_export_artifact_size CHECK (size_bytes > 0),
  CONSTRAINT dsar_export_artifact_downloads CHECK (
    download_count >= 0 AND download_count <= max_downloads),
  CONSTRAINT dsar_export_artifact_available_pair CHECK (
    (state = 'assembling') OR (available_from IS NOT NULL AND expires_at IS NOT NULL)),
  CONSTRAINT dsar_export_artifact_window CHECK (
    expires_at IS NULL OR available_from IS NULL OR expires_at > available_from),
  CONSTRAINT dsar_export_artifact_terminal_reason CHECK (
    state <> 'failed' OR state_reason_code IS NOT NULL)
);

CREATE INDEX dsar_export_artifact_expiry_ix
  ON app.dsar_export_artifact (expires_at)
  WHERE state = 'available';

RESET ROLE;
-- ============================================================
-- DM-01 PRIVACY VAULT · Part C — shredding, detokenisation,
-- blind-index registers, retention bindings, outbox
-- ============================================================
SET ROLE kalakar_vault_owner;

-- ---------- T-01.14  erasure_tombstone ----------
-- Append-only, UNPARTITIONED. It is the smallest table in the vault and the one
-- that must be readable in full, in one query, after a restore — see the
-- replay rule in DM-01 §07. Partitioning it would buy nothing and add a way
-- for a partition to be missing at exactly the wrong moment.
CREATE TABLE app.erasure_tombstone (
  tombstone_id         uuid     NOT NULL,
  principal_id         uuid     NOT NULL,
  retention_class      text     COLLATE "C" NOT NULL,
  dek_id               uuid     NOT NULL,
  rights_request_id    uuid     NOT NULL,
  tokens_shredded      bigint   NOT NULL,
  requested_by         text     COLLATE "C" NOT NULL,
  approved_by          text     COLLATE "C" NOT NULL,
  reason_code          text     COLLATE "C" NOT NULL,
  prev_row_hash        bytea    NULL,
  row_hash             bytea    NOT NULL,
  tombstone_seq        bigint   NOT NULL,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  destroyed_at         timestamptz NOT NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT erasure_tombstone_pk PRIMARY KEY (tombstone_id),
  CONSTRAINT erasure_tombstone_scope_uq UNIQUE (principal_id, retention_class),
  CONSTRAINT erasure_tombstone_chain_uq UNIQUE (tombstone_seq),
  CONSTRAINT erasure_tombstone_dek_fk FOREIGN KEY (dek_id)
    REFERENCES app.principal_dek (dek_id),
  CONSTRAINT erasure_tombstone_request_fk FOREIGN KEY (rights_request_id)
    REFERENCES app.rights_request (rights_request_id),
  CONSTRAINT erasure_tombstone_retention_fk FOREIGN KEY (retention_class)
    REFERENCES app.retention_class (retention_class),
  CONSTRAINT erasure_tombstone_approver_differs CHECK (approved_by <> requested_by),
  CONSTRAINT erasure_tombstone_genesis CHECK ((tombstone_seq = 1) = (prev_row_hash IS NULL)),
  CONSTRAINT erasure_tombstone_hash_len CHECK (octet_length(row_hash) = 32),
  CONSTRAINT erasure_tombstone_seq_positive CHECK (tombstone_seq >= 1),
  CONSTRAINT erasure_tombstone_count_nonneg CHECK (tokens_shredded >= 0),
  CONSTRAINT erasure_tombstone_reason_form CHECK (reason_code ~ '^[A-Z]+\.[A-Z_]+$')
);

CREATE TRIGGER erasure_tombstone_ao
  BEFORE UPDATE OR DELETE ON app.erasure_tombstone
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.erasure_tombstone ENABLE ALWAYS TRIGGER erasure_tombstone_ao;

GRANT SELECT, INSERT ON app.erasure_tombstone TO kalakar_vault_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.erasure_tombstone
  FROM PUBLIC, kalakar_vault_app, kalakar_vault_migrator;

CREATE INDEX erasure_tombstone_principal_ix
  ON app.erasure_tombstone (principal_id, destroyed_at);

-- ---------- T-01.15  detokenisation_log ----------
-- Shape B (DM-00 §11): genuine time series, range-partitioned monthly at IST
-- midnight, with a period-disposal story. Highest-volume table in the vault.
CREATE TABLE app.detokenisation_log (
  detokenisation_id    uuid     NOT NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  token                text     COLLATE "C" NOT NULL,
  principal_id         uuid     NULL,
  token_class          text     COLLATE "C" NOT NULL,
  outcome              text     COLLATE "C" NOT NULL,
  denial_reason_code   text     COLLATE "C" NULL,
  actor                text     COLLATE "C" NOT NULL,
  on_behalf_of         text     COLLATE "C" NULL,
  permission_used      text     COLLATE "C" NOT NULL,
  elevation            text     COLLATE "C" NOT NULL DEFAULT 'none',
  step_up_at           timestamptz NULL,
  calling_service      text     COLLATE "C" NOT NULL,
  purpose_stated       text     COLLATE "C" NOT NULL,
  correlation_id       text     COLLATE "C" NOT NULL,
  batch_size           integer  NOT NULL DEFAULT 1,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  CONSTRAINT detokenisation_log_pk PRIMARY KEY (recorded_at, detokenisation_id),
  CONSTRAINT detokenisation_log_outcome CHECK (
    outcome IN ('value','withheld_erased','not_permitted')),
  -- The three-outcome contract is enforced, not merely documented: a denial
  -- with no reason is unauditable, and a success with one is a contradiction.
  CONSTRAINT detokenisation_log_denial_pair CHECK (
    (outcome = 'not_permitted') = (denial_reason_code IS NOT NULL)),
  CONSTRAINT detokenisation_log_elevation CHECK (
    elevation IN ('none','step_up','dual_control','break_glass')),
  -- Every successful read of a real value must show which step-up permitted it.
  CONSTRAINT detokenisation_log_success_was_elevated CHECK (
    outcome <> 'value' OR (elevation <> 'none' AND step_up_at IS NOT NULL)),
  CONSTRAINT detokenisation_log_batch_positive CHECK (batch_size >= 1),
  CONSTRAINT detokenisation_log_service_form CHECK (calling_service ~ '^SVC-[0-9]{2}$'),
  CONSTRAINT detokenisation_log_reason_form CHECK (
    denial_reason_code IS NULL OR denial_reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  CONSTRAINT detokenisation_log_purpose CHECK (char_length(purpose_stated) BETWEEN 3 AND 120)
) PARTITION BY RANGE (recorded_at);

CREATE TRIGGER detokenisation_log_ao BEFORE UPDATE OR DELETE ON app.detokenisation_log
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.detokenisation_log ENABLE ALWAYS TRIGGER detokenisation_log_ao;

GRANT SELECT, INSERT ON app.detokenisation_log TO kalakar_vault_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.detokenisation_log
  FROM PUBLIC, kalakar_vault_app, kalakar_vault_migrator;

CREATE INDEX detokenisation_log_actor_ix
  ON app.detokenisation_log (actor, recorded_at DESC);
CREATE INDEX detokenisation_log_principal_ix
  ON app.detokenisation_log (principal_id, recorded_at DESC);
CREATE INDEX detokenisation_log_denied_ix
  ON app.detokenisation_log (recorded_at DESC)
  WHERE outcome = 'not_permitted';

-- One IST month of the log, bounded at IST midnight (DM-00 §07), with
-- everything a month needs in one statement: the owner (whoever runs the job),
-- the append-only guard ENABLE ALWAYS, the application's grant, and every copy
-- of a parent index named <partition><the parent index's own suffix> (DM-00
-- §11). Until v1.2 two months were typed by hand and the last ended on 30
-- September 2026: from then no value could be detokenised, so no message could
-- be sent. The key stays (recorded_at, detokenisation_id): each detokenisation
-- is one fact at the vault's own instant, written once in the transaction that
-- reads the value, and nothing redelivers it. The factory creates August 2026
-- to December 2027; DM-00 §24's scheduled job calls this function for each
-- later month. Owner only: it is DDL.
CREATE FUNCTION app.add_detokenisation_log_month(m date) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE p text := 'detokenisation_log_' || to_char(m, 'YYYY"m"MM'); r record;
BEGIN
  IF m <> date_trunc('month', m)::date THEN
    RAISE EXCEPTION 'KLK.PARTITION_NOT_A_MONTH: % is not the first of a month', m
      USING ERRCODE = '22023';
  END IF;
  EXECUTE format('CREATE TABLE app.%I PARTITION OF app.detokenisation_log '
    'FOR VALUES FROM (%L) TO (%L)', p,
    m::timestamp AT TIME ZONE 'Asia/Kolkata',
    (m + interval '1 month')::timestamp AT TIME ZONE 'Asia/Kolkata');
  EXECUTE format('ALTER TABLE app.%I OWNER TO kalakar_vault_owner', p);
  EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_vault_app', p);
  EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I '
    'FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()', p || '_ao', p);
  EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', p, p || '_ao');
  FOR r IN
    SELECT ci.relname AS child_index, cp.relname AS parent_index
      FROM pg_inherits ix
      JOIN pg_class ci ON ci.oid = ix.inhrelid
      JOIN pg_class cp ON cp.oid = ix.inhparent
      JOIN pg_index i  ON i.indexrelid = ci.oid
     WHERE i.indrelid = format('app.%I', p)::regclass
  LOOP
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', r.child_index,
      p || '_' || regexp_replace(r.parent_index, '^detokenisation_log_', ''));
  END LOOP;
  RETURN p;
END $$;
REVOKE EXECUTE ON FUNCTION app.add_detokenisation_log_month(date) FROM PUBLIC;

SELECT app.add_detokenisation_log_month(m::date)
  FROM generate_series(date '2026-08-01', date '2027-12-01', interval '1 month') m;

-- ---------- partition names (DM-00 §11) ----------
-- Revision 1.1. PostgreSQL names each partition's copy of a parent index
-- itself (token_mapping_p00_pkey, ..._principal_id_token_class_bidx_idx), so
-- the error a developer meets names nothing this document declares. Each copy
-- becomes <partition><the parent index's own suffix>: token_mapping_p00_pk,
-- consent_record_p00_chain. Renaming an index renames the constraint it backs.
-- Revision 1.2: detokenisation_log's months are named by the function that
-- creates them (above), so this block covers the two fixed families.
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
       AND pt.relname IN ('token_mapping','consent_record')
  LOOP
    IF left(p.parent_index, length(p.parent_table) + 1)
       <> p.parent_table || '_' THEN
      RAISE EXCEPTION 'index % is not named for its table', p.parent_index;
    END IF;
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', p.child_index,
      p.child_table || substr(p.parent_index, length(p.parent_table) + 1));
  END LOOP;
END $nm$;

-- ---------- T-01.16  detokenisation_budget ----------
CREATE TABLE app.detokenisation_budget (
  budget_id            uuid     NOT NULL,
  actor                text     COLLATE "C" NOT NULL,
  window_start         timestamptz NOT NULL,
  window_seconds       integer  NOT NULL,
  calls_permitted      integer  NOT NULL,
  calls_used           integer  NOT NULL DEFAULT 0,
  bulk_ceiling         integer  NOT NULL DEFAULT 1,
  breach_count         integer  NOT NULL DEFAULT 0,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT detokenisation_budget_pk PRIMARY KEY (budget_id),
  CONSTRAINT detokenisation_budget_window_uq UNIQUE (actor, window_start),
  CONSTRAINT detokenisation_budget_window CHECK (window_seconds IN (60, 3600, 86400)),
  CONSTRAINT detokenisation_budget_permitted CHECK (calls_permitted > 0),
  CONSTRAINT detokenisation_budget_used CHECK (calls_used >= 0),
  CONSTRAINT detokenisation_budget_breach CHECK (breach_count >= 0),
  -- Bulk denied by default: the ceiling may be raised for a named actor, never
  -- silently, and never to unbounded.
  CONSTRAINT detokenisation_budget_bulk_bounded CHECK (bulk_ceiling BETWEEN 1 AND 500)
);

-- ---------- T-01.17  pepper_register ----------
CREATE TABLE app.pepper_register (
  pepper_version       integer  NOT NULL,
  kms_key_arn          text     COLLATE "C" NOT NULL,
  algorithm            text     COLLATE "C" NOT NULL DEFAULT 'HMAC-SHA256',
  status               text     COLLATE "C" NOT NULL DEFAULT 'pending',
  status_reason_code   text     COLLATE "C" NULL,
  activated_at         timestamptz NULL,
  retired_at           timestamptz NULL,
  destroyed_at         timestamptz NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT pepper_register_pk PRIMARY KEY (pepper_version),
  CONSTRAINT pepper_register_arn_uq UNIQUE (kms_key_arn),
  CONSTRAINT pepper_register_algorithm CHECK (algorithm IN ('HMAC-SHA256')),
  CONSTRAINT pepper_register_status CHECK (
    status IN ('pending','active','retiring','retired','destroyed')),
  CONSTRAINT pepper_register_version_positive CHECK (pepper_version >= 1),
  CONSTRAINT pepper_register_active_has_start CHECK (
    status = 'pending' OR activated_at IS NOT NULL),
  CONSTRAINT pepper_register_destroyed_pair CHECK (
    (status = 'destroyed') = (destroyed_at IS NOT NULL)),
  -- Step 5 of the rotation, as a constraint: a pepper destroyed before its
  -- column is dropped leaves an unreadable column that looks like data.
  CONSTRAINT pepper_register_destroy_after_retire CHECK (
    destroyed_at IS NULL OR (retired_at IS NOT NULL AND destroyed_at >= retired_at))
);

-- ---------- T-01.18  normaliser_register ----------
CREATE TABLE app.normaliser_register (
  normaliser_name      text     COLLATE "C" NOT NULL,
  normaliser_version   integer  NOT NULL,
  specification        text     NOT NULL,
  implementation_hash  bytea    NOT NULL,
  fixture_hash         bytea    NOT NULL,
  status               text     COLLATE "C" NOT NULL DEFAULT 'active',
  effective_from       timestamptz NOT NULL,
  superseded_at        timestamptz NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT normaliser_register_pk PRIMARY KEY (normaliser_name, normaliser_version),
  CONSTRAINT normaliser_register_status CHECK (status IN ('active','superseded')),
  CONSTRAINT normaliser_register_impl_hash_len CHECK (octet_length(implementation_hash) = 32),
  CONSTRAINT normaliser_register_fixture_hash_len CHECK (octet_length(fixture_hash) = 32),
  CONSTRAINT normaliser_register_version_positive CHECK (normaliser_version >= 1),
  CONSTRAINT normaliser_register_superseded_pair CHECK (
    (status = 'superseded') = (superseded_at IS NOT NULL))
);

-- ---------- T-01.19  pepper_rotation ----------
CREATE TABLE app.pepper_rotation (
  rotation_id          uuid     NOT NULL,
  from_pepper_version  integer  NOT NULL,
  to_pepper_version    integer  NOT NULL,
  service_id           text     COLLATE "C" NOT NULL,
  state                text     COLLATE "C" NOT NULL DEFAULT 'expand',
  state_reason_code    text     COLLATE "C" NULL,
  tokens_total         bigint   NULL,
  tokens_reissued      bigint   NOT NULL DEFAULT 0,
  last_token_cursor    text     COLLATE "C" NULL,
  started_at           timestamptz NOT NULL,
  verified_at          timestamptz NULL,
  contracted_at        timestamptz NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT pepper_rotation_pk PRIMARY KEY (rotation_id),
  CONSTRAINT pepper_rotation_scope_uq UNIQUE (service_id, from_pepper_version, to_pepper_version),
  CONSTRAINT pepper_rotation_from_fk FOREIGN KEY (from_pepper_version)
    REFERENCES app.pepper_register (pepper_version),
  CONSTRAINT pepper_rotation_to_fk FOREIGN KEY (to_pepper_version)
    REFERENCES app.pepper_register (pepper_version),
  CONSTRAINT pepper_rotation_forward CHECK (to_pepper_version > from_pepper_version),
  CONSTRAINT pepper_rotation_state CHECK (
    state IN ('expand','backfilling','read_both','verified','contracted','abandoned')),
  CONSTRAINT pepper_rotation_service_form CHECK (service_id ~ '^SVC-[0-9]{2}$'),
  CONSTRAINT pepper_rotation_counts CHECK (
    tokens_reissued >= 0 AND (tokens_total IS NULL OR tokens_reissued <= tokens_total)),
  -- Step 4 is a gate, not a date: verification is what permits contraction.
  CONSTRAINT pepper_rotation_verify_before_contract CHECK (
    contracted_at IS NULL OR (verified_at IS NOT NULL AND contracted_at >= verified_at)),
  CONSTRAINT pepper_rotation_verified_pair CHECK (
    state NOT IN ('verified','contracted') OR verified_at IS NOT NULL),
  CONSTRAINT pepper_rotation_abandoned_reason CHECK (
    state <> 'abandoned' OR state_reason_code IS NOT NULL)
);

CREATE INDEX pepper_rotation_open_ix
  ON app.pepper_rotation (to_pepper_version, service_id)
  WHERE state <> 'contracted';

-- ---------- T-01.20  retention_binding ----------
CREATE TABLE app.retention_binding (
  binding_id           uuid     NOT NULL,
  principal_id         uuid     NOT NULL,
  retention_class      text     COLLATE "C" NOT NULL,
  clock_started_at     timestamptz NOT NULL,
  shred_not_before     date     NOT NULL,
  origin               text     COLLATE "C" NOT NULL,
  origin_ref           uuid     NULL,
  state                text     COLLATE "C" NOT NULL DEFAULT 'running',
  state_reason_code    text     COLLATE "C" NULL,
  executed_at          timestamptz NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT retention_binding_pk PRIMARY KEY (binding_id),
  CONSTRAINT retention_binding_scope_uq UNIQUE (principal_id, retention_class),
  CONSTRAINT retention_binding_principal_fk FOREIGN KEY (principal_id)
    REFERENCES app.principal (principal_id),
  CONSTRAINT retention_binding_retention_fk FOREIGN KEY (retention_class)
    REFERENCES app.retention_class (retention_class),
  CONSTRAINT retention_binding_origin CHECK (
    origin IN ('first_token','order_closure','erasure_carve_out','consent_withdrawal')),
  CONSTRAINT retention_binding_state CHECK (
    state IN ('running','due','executed','superseded')),
  CONSTRAINT retention_binding_executed_pair CHECK (
    (state = 'executed') = (executed_at IS NOT NULL)),
  -- The clock may only ever be extended. A binding that could be shortened is a
  -- statutory floor that an admin can lower, which is not a floor.
  CONSTRAINT retention_binding_forward_only CHECK (
    shred_not_before >= (clock_started_at AT TIME ZONE 'Asia/Kolkata')::date)
);

CREATE INDEX retention_binding_due_ix
  ON app.retention_binding (shred_not_before)
  WHERE state IN ('running','due');

-- ---------- T-01.21  outbox ----------
-- Explicitly exempt from the append-only grant matrix (DM-00 §11): the relay
-- marks rows sent and purges at seven days.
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
    topic = 'kalakar.platform.privacy.v1'
    OR (topic = 'kalakar.platform.audit.v1'
        AND event_type = 'AuditRecorded' AND aggregate_type = 'audit_record'
        AND aggregate_id ~ '^audit_[0-7][0-9A-HJKMNP-TV-Z]{25}$')),
  CONSTRAINT outbox_event_type CHECK (
    topic <> 'kalakar.platform.privacy.v1' OR event_type IN (
    'ConsentRecorded','ConsentWithdrawn','ErasureRequested',
    'ErasureCompleted','ExportCompleted')),
  -- Revision 1.1: the five are keyed by their principal (DM-18 §13), in the
  -- display form DM-00 2.4 §06 registers. Never the person's own values.
  CONSTRAINT outbox_key_form CHECK (
    event_type NOT IN ('ConsentRecorded','ConsentWithdrawn','ErasureRequested',
                       'ErasureCompleted','ExportCompleted')
    OR (aggregate_type = 'principal'
        AND aggregate_id ~ '^principal_[0-7][0-9A-HJKMNP-TV-Z]{25}$')),
  CONSTRAINT outbox_sent_pair CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  CONSTRAINT outbox_attempts CHECK (attempt_count >= 0)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON app.outbox TO kalakar_vault_app;

CREATE INDEX outbox_sweep_ix
  ON app.outbox (aggregate_id, outbox_id)
  WHERE status = 'unsent';

-- ---------- T-01.22  processed_event ----------
-- DM-00 §15 in its revision 1.6 form. Until v1.1 this table was partitioned
-- by processed_at, a clock_timestamp() default inside the primary key: a
-- redelivered event carried a new value, never conflicted, and was applied
-- twice. Partitioned by the event's own UUIDv7 time, a redelivery always lands
-- on its first copy. The vault consumes OrderClosed, which starts the
-- operational clock (§12).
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
    EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_vault_app', p);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I '
      'FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()', p || '_ao', p);
    EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', p, p || '_ao');
    m := m + interval '1 month';
  END LOOP;
END $pe$;
GRANT SELECT, INSERT ON app.processed_event TO kalakar_vault_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.processed_event
  FROM PUBLIC, kalakar_vault_app, kalakar_vault_migrator;

-- ---------- mutable-table grants ----------
GRANT SELECT, INSERT, UPDATE, DELETE ON
  app.principal, app.cmk_register, app.principal_dek, app.rights_request,
  app.rights_request_scope, app.dsar_export_artifact, app.detokenisation_budget,
  app.pepper_register, app.normaliser_register, app.pepper_rotation,
  app.retention_binding, app.consent_notice
  TO kalakar_vault_app;

GRANT SELECT ON
  app.retention_class, app.token_class, app.service_token_grant, app.consent_purpose
  TO kalakar_vault_app;

RESET ROLE;
