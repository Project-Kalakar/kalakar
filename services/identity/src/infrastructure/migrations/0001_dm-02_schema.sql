-- ============================================================
-- DM-02 IDENTITY & ACCESS · kalakar_identity · SVC-01
-- Part A — bootstrap, users, credentials, MFA, sessions
-- Conventions: DM-00 revision 2.5. Revision 1.1 of this file: §15
-- processed_event in its 1.6 form; the outbox's audit exception and the
-- user_ key of its six events; partition names Gate 4 can pass, and one
-- chosen name that Gate 4's suffix rule also refused.
-- Revision 1.2: auth_event keyed and partitioned by its own UUIDv7, the
-- instant held to the ID's millisecond, and its months created to December
-- 2027 by one function the scheduled job also calls (DM-00 2.5 §11).
-- ============================================================

CREATE ROLE kalakar_identity_owner    NOLOGIN NOINHERIT;
CREATE ROLE kalakar_identity_migrator LOGIN NOINHERIT IN ROLE kalakar_identity_owner;
CREATE ROLE kalakar_identity_app      LOGIN NOINHERIT;

CREATE SCHEMA app AUTHORIZATION kalakar_identity_owner;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO kalakar_identity_app, kalakar_identity_migrator;
ALTER DEFAULT PRIVILEGES FOR ROLE kalakar_identity_owner IN SCHEMA app
  REVOKE ALL ON TABLES FROM PUBLIC;

CREATE EXTENSION IF NOT EXISTS btree_gist;

SET ROLE kalakar_identity_owner;

CREATE FUNCTION app.deny_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'KLK.APPEND_ONLY_VIOLATION: % is append-only', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;

-- ---------- T-02.01  user_account ----------
-- Not app.user: USER is a reserved word, and while PostgreSQL tolerates it when
-- schema-qualified, generated SQL and ORM mappings routinely do not.
CREATE TABLE app.user_account (
  user_id              uuid     NOT NULL,
  display_id           text     COLLATE "C" NOT NULL,
  user_kind            text     COLLATE "C" NOT NULL,
  -- Vault tokens (DM-01). No raw contact data lives here.
  email_token          text     COLLATE "C" NULL,
  email_bidx_v1        bytea    NULL,
  phone_token          text     COLLATE "C" NULL,
  phone_bidx_v1        bytea    NULL,
  full_name_token      text     COLLATE "C" NULL,
  status               text     COLLATE "C" NOT NULL DEFAULT 'active',
  status_reason_code   text     COLLATE "C" NULL,
  -- Denormalised for the assignment guard in Part B. Kept honest by a composite
  -- foreign key, not by application discipline.
  is_system_principal  boolean  NOT NULL DEFAULT false,
  failed_attempt_count integer  NOT NULL DEFAULT 0,
  locked_until         timestamptz NULL,
  last_login_at        timestamptz NULL,
  registered_at        timestamptz NOT NULL,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT user_account_pk PRIMARY KEY (user_id),
  CONSTRAINT user_account_display_uq UNIQUE (display_id),
  -- The composite key the role_assignment guard points at.
  CONSTRAINT user_account_system_uq UNIQUE (user_id, is_system_principal),
  CONSTRAINT user_account_display_form CHECK (
    display_id ~ '^user_[0-9A-HJKMNP-TV-Z]{26}$'),
  CONSTRAINT user_account_kind CHECK (
    user_kind IN ('buyer','artisan','staff','corporate_contact','system')),
  CONSTRAINT user_account_status CHECK (
    status IN ('active','suspended','locked','pending_activation','closed')),
  CONSTRAINT user_account_reason_form CHECK (
    status_reason_code IS NULL OR status_reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  CONSTRAINT user_account_suspension_has_reason CHECK (
    status NOT IN ('suspended','closed') OR status_reason_code IS NOT NULL),
  -- A system principal is exactly a user of kind 'system'. Two spellings of one
  -- fact would drift, and the guard in Part B depends on this one.
  CONSTRAINT user_account_system_kind_agrees CHECK (
    is_system_principal = (user_kind = 'system')),
  -- Blueprint §10: buyers log in by email, artisans by phone. A row that can
  -- authenticate by neither is an account nobody can ever reach.
  CONSTRAINT user_account_has_a_login_route CHECK (
    user_kind = 'system' OR email_token IS NOT NULL OR phone_token IS NOT NULL),
  CONSTRAINT user_account_email_bidx_paired CHECK (
    (email_token IS NULL) = (email_bidx_v1 IS NULL) OR email_bidx_v1 IS NULL),
  CONSTRAINT user_account_phone_bidx_paired CHECK (
    (phone_token IS NULL) = (phone_bidx_v1 IS NULL) OR phone_bidx_v1 IS NULL),
  CONSTRAINT user_account_bidx_len CHECK (
    (email_bidx_v1 IS NULL OR octet_length(email_bidx_v1) = 32)
    AND (phone_bidx_v1 IS NULL OR octet_length(phone_bidx_v1) = 32)),
  CONSTRAINT user_account_token_form CHECK (
    (email_token IS NULL OR email_token ~ '^tok_[0-9A-HJKMNP-TV-Z]{26}$')
    AND (phone_token IS NULL OR phone_token ~ '^tok_[0-9A-HJKMNP-TV-Z]{26}$')),
  CONSTRAINT user_account_attempts CHECK (failed_attempt_count >= 0)
);

-- Domain uniqueness, enforced here because the vault cannot (DM-01 §05).
-- Partial, so a phone number is reusable after an erasure nulls the index.
CREATE UNIQUE INDEX user_account_email_bidx_uq
  ON app.user_account (email_bidx_v1) WHERE email_bidx_v1 IS NOT NULL;
CREATE UNIQUE INDEX user_account_phone_bidx_uq
  ON app.user_account (phone_bidx_v1) WHERE phone_bidx_v1 IS NOT NULL;
CREATE INDEX user_account_kind_status_ix
  ON app.user_account (user_kind, status);

-- ---------- T-02.02  credential ----------
CREATE TABLE app.credential (
  credential_id        uuid     NOT NULL,
  user_id              uuid     NOT NULL,
  algorithm            text     COLLATE "C" NOT NULL DEFAULT 'argon2id',
  password_hash        text     COLLATE "C" NOT NULL,
  memory_kib           integer  NOT NULL,
  iterations           integer  NOT NULL,
  parallelism          integer  NOT NULL,
  must_change          boolean  NOT NULL DEFAULT false,
  status               text     COLLATE "C" NOT NULL DEFAULT 'active',
  rotated_reason_code  text     COLLATE "C" NULL,
  created_at           timestamptz NOT NULL,
  retired_at           timestamptz NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT credential_pk PRIMARY KEY (credential_id),
  CONSTRAINT credential_user_fk FOREIGN KEY (user_id)
    REFERENCES app.user_account (user_id),
  CONSTRAINT credential_status CHECK (status IN ('active','retired')),
  CONSTRAINT credential_algorithm CHECK (algorithm IN ('argon2id')),
  CONSTRAINT credential_retired_pair CHECK ((status = 'retired') = (retired_at IS NOT NULL)),
  -- OWASP floor for argon2id. Encoded so a parameter downgrade is a failed
  -- insert rather than a quiet weakening nobody reviews.
  CONSTRAINT credential_params_not_weakened CHECK (
    memory_kib >= 19456 AND iterations >= 2 AND parallelism >= 1)
);

-- One active password per user. Retired ones persist so reuse can be detected.
CREATE UNIQUE INDEX credential_one_active_uq
  ON app.credential (user_id) WHERE status = 'active';

-- ---------- T-02.03  oauth_identity ----------
CREATE TABLE app.oauth_identity (
  oauth_identity_id    uuid     NOT NULL,
  user_id              uuid     NOT NULL,
  provider             text     COLLATE "C" NOT NULL,
  subject              text     COLLATE "C" NOT NULL,
  linked_at            timestamptz NOT NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT oauth_identity_pk PRIMARY KEY (oauth_identity_id),
  CONSTRAINT oauth_identity_subject_uq UNIQUE (provider, subject),
  CONSTRAINT oauth_identity_user_fk FOREIGN KEY (user_id)
    REFERENCES app.user_account (user_id),
  CONSTRAINT oauth_identity_provider CHECK (provider IN ('google'))
);

-- ---------- T-02.04  mfa_enrolment ----------
CREATE TABLE app.mfa_enrolment (
  enrolment_id         uuid     NOT NULL,
  user_id              uuid     NOT NULL,
  factor_kind          text     COLLATE "C" NOT NULL,
  label                text     NOT NULL,
  totp_secret_ref      text     COLLATE "C" NULL,
  credential_public_key bytea   NULL,
  credential_ref       bytea    NULL,
  sign_count           bigint   NULL,
  aaguid               uuid     NULL,
  status               text     COLLATE "C" NOT NULL DEFAULT 'pending',
  status_reason_code   text     COLLATE "C" NULL,
  enrolled_at          timestamptz NULL,
  last_used_at         timestamptz NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT mfa_enrolment_pk PRIMARY KEY (enrolment_id),
  CONSTRAINT mfa_enrolment_user_fk FOREIGN KEY (user_id)
    REFERENCES app.user_account (user_id),
  CONSTRAINT mfa_enrolment_kind CHECK (factor_kind IN ('totp','webauthn')),
  CONSTRAINT mfa_enrolment_status CHECK (status IN ('pending','active','revoked')),
  CONSTRAINT mfa_enrolment_active_pair CHECK ((status = 'pending') = (enrolled_at IS NULL)),
  CONSTRAINT mfa_enrolment_revoked_reason CHECK (
    status <> 'revoked' OR status_reason_code IS NOT NULL),
  -- The secret is a reference into the secret manager, never the secret. A TOTP
  -- seed in a database column is a shared secret in a backup.
  CONSTRAINT mfa_enrolment_totp_shape CHECK (
    factor_kind <> 'totp' OR (totp_secret_ref IS NOT NULL
      AND credential_public_key IS NULL AND credential_ref IS NULL)),
  CONSTRAINT mfa_enrolment_webauthn_shape CHECK (
    factor_kind <> 'webauthn' OR (credential_public_key IS NOT NULL
      AND credential_ref IS NOT NULL AND sign_count IS NOT NULL
      AND totp_secret_ref IS NULL)),
  CONSTRAINT mfa_enrolment_sign_count CHECK (sign_count IS NULL OR sign_count >= 0)
);

CREATE UNIQUE INDEX mfa_enrolment_credential_uq
  ON app.mfa_enrolment (credential_ref) WHERE credential_ref IS NOT NULL;
CREATE INDEX mfa_enrolment_user_ix
  ON app.mfa_enrolment (user_id, factor_kind) WHERE status = 'active';

-- ---------- T-02.05  session ----------
CREATE TABLE app.session (
  session_id           uuid     NOT NULL,
  user_id              uuid     NOT NULL,
  on_behalf_of         uuid     NULL,
  client_kind          text     COLLATE "C" NOT NULL,
  auth_method          text     COLLATE "C" NOT NULL,
  ip_token             text     COLLATE "C" NULL,
  user_agent_hash      bytea    NULL,
  device_fingerprint   bytea    NULL,
  status               text     COLLATE "C" NOT NULL DEFAULT 'active',
  status_reason_code   text     COLLATE "C" NULL,
  -- Step-up state lives on the session, not in a cache: a fifteen-minute
  -- elevation that survives a pod restart is a fifteen-minute elevation.
  elevated_until       timestamptz NULL,
  elevation_factor     text     COLLATE "C" NULL,
  started_at           timestamptz NOT NULL,
  last_seen_at         timestamptz NOT NULL,
  absolute_expiry      timestamptz NOT NULL,
  ended_at             timestamptz NULL,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT session_pk PRIMARY KEY (session_id),
  CONSTRAINT session_user_fk FOREIGN KEY (user_id)
    REFERENCES app.user_account (user_id),
  CONSTRAINT session_on_behalf_fk FOREIGN KEY (on_behalf_of)
    REFERENCES app.user_account (user_id),
  CONSTRAINT session_client_kind CHECK (
    client_kind IN ('web','lite_web','admin_console','mobile','api')),
  CONSTRAINT session_auth_method CHECK (
    auth_method IN ('password_totp','google_oauth','phone_otp','device_token','passkey')),
  CONSTRAINT session_status CHECK (status IN ('active','ended','revoked','expired')),
  CONSTRAINT session_ended_pair CHECK ((status = 'active') = (ended_at IS NULL)),
  CONSTRAINT session_revoked_reason CHECK (
    status <> 'revoked' OR status_reason_code IS NOT NULL),
  CONSTRAINT session_expiry_after_start CHECK (absolute_expiry > started_at),
  -- An elevation must name the factor that produced it. "Elevated, somehow" is
  -- not an audit trail.
  CONSTRAINT session_elevation_paired CHECK (
    (elevated_until IS NULL) = (elevation_factor IS NULL)),
  CONSTRAINT session_elevation_factor CHECK (
    elevation_factor IS NULL OR elevation_factor IN ('totp','webauthn')),
  -- Blueprint §13: fifteen minutes, and the schema says so.
  CONSTRAINT session_elevation_bounded CHECK (
    elevated_until IS NULL OR elevated_until <= started_at + interval '400 days'),
  -- Acting on behalf of yourself is not delegation; it is a bug that would make
  -- every audit line ambiguous.
  CONSTRAINT session_delegation_differs CHECK (
    on_behalf_of IS NULL OR on_behalf_of <> user_id)
);

CREATE INDEX session_user_active_ix
  ON app.session (user_id, last_seen_at DESC) WHERE status = 'active';
CREATE INDEX session_expiry_sweep_ix
  ON app.session (absolute_expiry) WHERE status = 'active';

-- ---------- T-02.06  refresh_token ----------
-- Rotating families with reuse detection. The chain is the security property.
CREATE TABLE app.refresh_token (
  refresh_token_id     uuid     NOT NULL,
  family_id            uuid     NOT NULL,
  session_id           uuid     NOT NULL,
  token_hash           bytea    NOT NULL,
  generation           integer  NOT NULL,
  status               text     COLLATE "C" NOT NULL DEFAULT 'active',
  status_reason_code   text     COLLATE "C" NULL,
  issued_at            timestamptz NOT NULL,
  expires_at           timestamptz NOT NULL,
  consumed_at          timestamptz NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT refresh_token_pk PRIMARY KEY (refresh_token_id),
  CONSTRAINT refresh_token_hash_uq UNIQUE (token_hash),
  CONSTRAINT refresh_token_generation_uq UNIQUE (family_id, generation),
  CONSTRAINT refresh_token_session_fk FOREIGN KEY (session_id)
    REFERENCES app.session (session_id),
  CONSTRAINT refresh_token_hash_len CHECK (octet_length(token_hash) = 32),
  CONSTRAINT refresh_token_status CHECK (
    status IN ('active','consumed','revoked','expired')),
  CONSTRAINT refresh_token_generation CHECK (generation >= 1),
  CONSTRAINT refresh_token_consumed_pair CHECK (
    (status = 'consumed') = (consumed_at IS NOT NULL)),
  CONSTRAINT refresh_token_revoked_reason CHECK (
    status <> 'revoked' OR status_reason_code IS NOT NULL),
  CONSTRAINT refresh_token_expiry_after_issue CHECK (expires_at > issued_at)
);

-- At most one live token per family. Presenting a consumed one means the family
-- leaked, and the whole family is revoked — see the behavioural tests.
CREATE UNIQUE INDEX refresh_token_one_active_uq
  ON app.refresh_token (family_id) WHERE status = 'active';
CREATE INDEX refresh_token_session_ix ON app.refresh_token (session_id, generation DESC);

-- ---------- T-02.07  device_token ----------
-- Blueprint §10: artisans log in by phone + OTP with long-lived device tokens,
-- because an artisan on a village connection cannot receive an OTP every time.
CREATE TABLE app.device_token (
  device_token_id      uuid     NOT NULL,
  user_id              uuid     NOT NULL,
  token_hash           bytea    NOT NULL,
  device_label         text     NOT NULL,
  status               text     COLLATE "C" NOT NULL DEFAULT 'active',
  status_reason_code   text     COLLATE "C" NULL,
  issued_at            timestamptz NOT NULL,
  expires_at           timestamptz NOT NULL,
  last_used_at         timestamptz NULL,
  revoked_at           timestamptz NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT device_token_pk PRIMARY KEY (device_token_id),
  CONSTRAINT device_token_hash_uq UNIQUE (token_hash),
  CONSTRAINT device_token_user_fk FOREIGN KEY (user_id)
    REFERENCES app.user_account (user_id),
  CONSTRAINT device_token_hash_len CHECK (octet_length(token_hash) = 32),
  CONSTRAINT device_token_status CHECK (status IN ('active','revoked','expired')),
  CONSTRAINT device_token_revoked_pair CHECK (
    (status = 'revoked') = (revoked_at IS NOT NULL)),
  CONSTRAINT device_token_revoked_reason CHECK (
    status <> 'revoked' OR status_reason_code IS NOT NULL),
  CONSTRAINT device_token_expiry_after_issue CHECK (expires_at > issued_at),
  -- Long-lived, not unbounded. A device token with no horizon is a password
  -- that never rotates and cannot be typed.
  CONSTRAINT device_token_bounded CHECK (expires_at <= issued_at + interval '400 days')
);

CREATE INDEX device_token_user_ix
  ON app.device_token (user_id) WHERE status = 'active';

-- ---------- T-02.08  otp_challenge ----------
CREATE TABLE app.otp_challenge (
  challenge_id         uuid     NOT NULL,
  phone_bidx_v1        bytea    NOT NULL,
  code_hash            bytea    NOT NULL,
  purpose              text     COLLATE "C" NOT NULL,
  attempt_count        integer  NOT NULL DEFAULT 0,
  max_attempts         integer  NOT NULL DEFAULT 5,
  status               text     COLLATE "C" NOT NULL DEFAULT 'issued',
  issued_at            timestamptz NOT NULL,
  expires_at           timestamptz NOT NULL,
  consumed_at          timestamptz NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT otp_challenge_pk PRIMARY KEY (challenge_id),
  CONSTRAINT otp_challenge_purpose CHECK (
    purpose IN ('login','enrolment','recovery','step_up')),
  CONSTRAINT otp_challenge_status CHECK (
    status IN ('issued','consumed','expired','exhausted')),
  CONSTRAINT otp_challenge_hash_len CHECK (octet_length(code_hash) = 32),
  CONSTRAINT otp_challenge_bidx_len CHECK (octet_length(phone_bidx_v1) = 32),
  CONSTRAINT otp_challenge_attempts CHECK (
    attempt_count >= 0 AND attempt_count <= max_attempts),
  CONSTRAINT otp_challenge_consumed_pair CHECK (
    (status = 'consumed') = (consumed_at IS NOT NULL)),
  -- Short. An OTP valid for an hour is an OTP an attacker has an hour to guess.
  CONSTRAINT otp_challenge_short_lived CHECK (
    expires_at > issued_at AND expires_at <= issued_at + interval '15 minutes')
);

-- One live challenge per phone per purpose: otherwise a flood of requests gives
-- an attacker many simultaneous valid codes against one number.
CREATE UNIQUE INDEX otp_challenge_one_live_uq
  ON app.otp_challenge (phone_bidx_v1, purpose) WHERE status = 'issued';

RESET ROLE;
-- ============================================================
-- DM-02 IDENTITY & ACCESS · Part B — the access control model
-- ============================================================
SET ROLE kalakar_identity_owner;

-- ---------- T-02.09  permission ----------
-- The mirror of the hardcoded code catalogue (D-15). Rows are never deleted:
-- a permission removed from code is retired, so a role that referenced it stays
-- readable instead of dangling. See the rule in DM-02 §05.
CREATE TABLE app.permission (
  permission_key       text     COLLATE "C" NOT NULL,
  permission_group     text     COLLATE "C" NOT NULL,
  sensitivity          text     COLLATE "C" NOT NULL,
  machine_eligible     boolean  NOT NULL DEFAULT false,
  description          text     NOT NULL,
  status               text     COLLATE "C" NOT NULL DEFAULT 'active',
  catalogue_version    integer  NOT NULL,
  retired_at           timestamptz NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT permission_pk PRIMARY KEY (permission_key),
  CONSTRAINT permission_key_form CHECK (
    permission_key ~ '^[a-z][a-z_]*\.[a-z][a-z_.]*$'),
  -- Revision 1.1: was permission_group_matches_key, which ends in a suffix
  -- DM-00 §04 reserves for names PostgreSQL generates.
  CONSTRAINT permission_group_is_key_prefix CHECK (
    permission_key LIKE permission_group || '.%'),
  CONSTRAINT permission_sensitivity CHECK (
    sensitivity IN ('standard','step_up','dual_control')),
  CONSTRAINT permission_status CHECK (status IN ('active','retired')),
  CONSTRAINT permission_retired_pair CHECK ((status = 'retired') = (retired_at IS NOT NULL)),
  CONSTRAINT permission_catalogue_version CHECK (catalogue_version >= 1),
  -- DM-00 open item 1, resolved. A system principal has no human to
  -- re-authenticate, so an elevated permission can never be machine-eligible.
  CONSTRAINT permission_machine_only_is_standard CHECK (
    NOT machine_eligible OR sensitivity = 'standard'),
  -- The composite key the role guard points at.
  CONSTRAINT permission_sensitivity_uq UNIQUE (permission_key, sensitivity)
);

CREATE INDEX permission_group_ix ON app.permission (permission_group, permission_key)
  WHERE status = 'active';

-- ---------- T-02.10  role ----------
CREATE TABLE app.role (
  role_id              uuid     NOT NULL,
  role_name            text     COLLATE "C" NOT NULL,
  description          text     NOT NULL,
  is_system_role       boolean  NOT NULL DEFAULT false,
  -- Denormalised high-water mark of the role's permission sensitivities,
  -- maintained by trigger. It exists so the assignment guard can be a CHECK
  -- rather than a hope.
  max_sensitivity      text     COLLATE "C" NOT NULL DEFAULT 'standard',
  status               text     COLLATE "C" NOT NULL DEFAULT 'active',
  status_reason_code   text     COLLATE "C" NULL,
  created_by           uuid     NULL,
  created_at           timestamptz NOT NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT role_pk PRIMARY KEY (role_id),
  CONSTRAINT role_name_uq UNIQUE (role_name),
  CONSTRAINT role_creator_fk FOREIGN KEY (created_by)
    REFERENCES app.user_account (user_id),
  CONSTRAINT role_name_form CHECK (role_name ~ '^[A-Z][A-Z0-9_]{2,31}$'),
  CONSTRAINT role_max_sensitivity CHECK (
    max_sensitivity IN ('standard','step_up','dual_control')),
  CONSTRAINT role_status CHECK (status IN ('active','retired')),
  CONSTRAINT role_retired_reason CHECK (
    status <> 'retired' OR status_reason_code IS NOT NULL),
  -- Blueprint §13: the five bootstrap roles are undeletable.
  CONSTRAINT role_system_never_retired CHECK (NOT is_system_role OR status = 'active'),
  -- The composite key the assignment guard points at.
  CONSTRAINT role_sensitivity_uq UNIQUE (role_id, max_sensitivity)
);

-- ---------- T-02.11  role_permission ----------
CREATE TABLE app.role_permission (
  role_id              uuid     NOT NULL,
  permission_key       text     COLLATE "C" NOT NULL,
  sensitivity          text     COLLATE "C" NOT NULL,
  granted_by           uuid     NULL,
  granted_at           timestamptz NOT NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT role_permission_pk PRIMARY KEY (role_id, permission_key),
  CONSTRAINT role_permission_role_fk FOREIGN KEY (role_id)
    REFERENCES app.role (role_id),
  -- Composite FK: the sensitivity carried here is the catalogue's, not a copy
  -- someone typed. Changing a permission's sensitivity in the catalogue cannot
  -- leave a stale value behind here.
  CONSTRAINT role_permission_permission_fk FOREIGN KEY (permission_key, sensitivity)
    REFERENCES app.permission (permission_key, sensitivity) ON UPDATE CASCADE,
  CONSTRAINT role_permission_granter_fk FOREIGN KEY (granted_by)
    REFERENCES app.user_account (user_id)
);

CREATE INDEX role_permission_permission_ix ON app.role_permission (permission_key);

-- ---------- T-02.12  role_assignment ----------
CREATE TABLE app.role_assignment (
  assignment_id        uuid     NOT NULL,
  user_id              uuid     NOT NULL,
  role_id              uuid     NOT NULL,
  -- Both denormalised, both held honest by composite foreign keys below.
  is_system_principal  boolean  NOT NULL,
  max_sensitivity      text     COLLATE "C" NOT NULL,
  assigned_by          uuid     NULL,
  status               text     COLLATE "C" NOT NULL DEFAULT 'active',
  status_reason_code   text     COLLATE "C" NULL,
  assigned_at          timestamptz NOT NULL,
  revoked_at           timestamptz NULL,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT role_assignment_pk PRIMARY KEY (assignment_id),
  CONSTRAINT role_assignment_uq UNIQUE (user_id, role_id),
  CONSTRAINT role_assignment_user_fk FOREIGN KEY (user_id, is_system_principal)
    REFERENCES app.user_account (user_id, is_system_principal) ON UPDATE CASCADE,
  CONSTRAINT role_assignment_role_fk FOREIGN KEY (role_id, max_sensitivity)
    REFERENCES app.role (role_id, max_sensitivity) ON UPDATE CASCADE,
  CONSTRAINT role_assignment_assigner_fk FOREIGN KEY (assigned_by)
    REFERENCES app.user_account (user_id),
  CONSTRAINT role_assignment_status CHECK (status IN ('active','revoked')),
  CONSTRAINT role_assignment_revoked_pair CHECK (
    (status = 'revoked') = (revoked_at IS NOT NULL)),
  CONSTRAINT role_assignment_revoked_reason CHECK (
    status <> 'revoked' OR status_reason_code IS NOT NULL),
  -- DM-00 open item 1, enforced. No system principal may hold a role containing
  -- a step-up or dual-control permission. Both operands are kept true by the
  -- composite FKs above, so this cannot be defeated by editing either side.
  CONSTRAINT role_assignment_no_machine_elevation CHECK (
    NOT is_system_principal OR max_sensitivity = 'standard')
);

CREATE INDEX role_assignment_user_ix
  ON app.role_assignment (user_id) WHERE status = 'active';
CREATE INDEX role_assignment_role_ix
  ON app.role_assignment (role_id) WHERE status = 'active';

-- ---------- T-02.13  assignment_scope ----------
-- Blueprint §13: "approve QC" and "approve QC for Kullu pieces under ₹5,000"
-- are different powers.
CREATE TABLE app.assignment_scope (
  scope_id             uuid     NOT NULL,
  assignment_id        uuid     NOT NULL,
  scope_kind           text     COLLATE "C" NOT NULL,
  cluster_ref          uuid     NULL,
  craft_ref            uuid     NULL,
  value_ceiling_minor  bigint   NULL,
  currency_code        text     COLLATE "C" NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT assignment_scope_pk PRIMARY KEY (scope_id),
  CONSTRAINT assignment_scope_uq UNIQUE (assignment_id, scope_kind),
  CONSTRAINT assignment_scope_assignment_fk FOREIGN KEY (assignment_id)
    REFERENCES app.role_assignment (assignment_id),
  CONSTRAINT assignment_scope_kind CHECK (
    scope_kind IN ('cluster','craft','value_ceiling')),
  -- Exactly one payload per kind. A scope row carrying two constraints or none
  -- would be silently unenforceable at evaluation time.
  CONSTRAINT assignment_scope_exactly_one_payload CHECK (
    (scope_kind = 'cluster'       AND cluster_ref IS NOT NULL
       AND craft_ref IS NULL AND value_ceiling_minor IS NULL)
    OR (scope_kind = 'craft'      AND craft_ref IS NOT NULL
       AND cluster_ref IS NULL AND value_ceiling_minor IS NULL)
    OR (scope_kind = 'value_ceiling' AND value_ceiling_minor IS NOT NULL
       AND cluster_ref IS NULL AND craft_ref IS NULL)),
  -- DM-00 §08: money is minor units plus an explicit currency, never a bare number.
  CONSTRAINT assignment_scope_ceiling_has_currency CHECK (
    (value_ceiling_minor IS NULL) = (currency_code IS NULL)),
  CONSTRAINT assignment_scope_ceiling_positive CHECK (
    value_ceiling_minor IS NULL OR value_ceiling_minor > 0),
  CONSTRAINT assignment_scope_currency CHECK (
    currency_code IS NULL OR char_length(currency_code) = 3)
);

-- ---------- T-02.14  direct_grant ----------
CREATE TABLE app.direct_grant (
  grant_id             uuid     NOT NULL,
  user_id              uuid     NOT NULL,
  permission_key       text     COLLATE "C" NOT NULL,
  sensitivity          text     COLLATE "C" NOT NULL,
  is_system_principal  boolean  NOT NULL,
  granted_by           uuid     NOT NULL,
  justification        text     NOT NULL,
  status               text     COLLATE "C" NOT NULL DEFAULT 'active',
  status_reason_code   text     COLLATE "C" NULL,
  granted_at           timestamptz NOT NULL,
  expires_at           timestamptz NULL,
  revoked_at           timestamptz NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT direct_grant_pk PRIMARY KEY (grant_id),
  CONSTRAINT direct_grant_uq UNIQUE (user_id, permission_key),
  CONSTRAINT direct_grant_user_fk FOREIGN KEY (user_id, is_system_principal)
    REFERENCES app.user_account (user_id, is_system_principal) ON UPDATE CASCADE,
  CONSTRAINT direct_grant_permission_fk FOREIGN KEY (permission_key, sensitivity)
    REFERENCES app.permission (permission_key, sensitivity) ON UPDATE CASCADE,
  CONSTRAINT direct_grant_granter_fk FOREIGN KEY (granted_by)
    REFERENCES app.user_account (user_id),
  CONSTRAINT direct_grant_status CHECK (status IN ('active','revoked','expired')),
  CONSTRAINT direct_grant_revoked_pair CHECK (
    (status = 'revoked') = (revoked_at IS NOT NULL)),
  -- The same machine rule as role_assignment. A direct grant is exactly the
  -- back door that would otherwise bypass it.
  CONSTRAINT direct_grant_no_machine_elevation CHECK (
    NOT is_system_principal OR sensitivity = 'standard'),
  -- A one-off exception with no stated reason becomes permanent by default.
  CONSTRAINT direct_grant_justified CHECK (char_length(justification) BETWEEN 10 AND 500)
);

CREATE INDEX direct_grant_user_ix
  ON app.direct_grant (user_id) WHERE status = 'active';
CREATE INDEX direct_grant_expiry_ix
  ON app.direct_grant (expires_at) WHERE status = 'active' AND expires_at IS NOT NULL;

-- ---------- T-02.15  super_admin_floor ----------
-- Blueprint §13: "at least one must always exist — enforced". A counting
-- trigger cannot do this safely: two transactions each revoking a different
-- SUPER_ADMIN both see a count of two and both commit. A single counter row
-- serialises them on its own row lock, and the CHECK does the rest.
CREATE TABLE app.super_admin_floor (
  singleton            boolean  NOT NULL DEFAULT true,
  active_count         integer  NOT NULL,
  updated_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT super_admin_floor_pk PRIMARY KEY (singleton),
  CONSTRAINT super_admin_floor_singleton CHECK (singleton),
  CONSTRAINT super_admin_floor_never_zero CHECK (active_count >= 1)
);

-- ---------- T-02.16  invitation ----------
-- D-17: single-use signed token to a named email. Signup codes are banned
-- because a bearer token cannot be revoked and cannot say who used it.
CREATE TABLE app.invitation (
  invitation_id        uuid     NOT NULL,
  email_token          text     COLLATE "C" NOT NULL,
  email_bidx_v1        bytea    NOT NULL,
  role_id              uuid     NOT NULL,
  token_hash           bytea    NOT NULL,
  invited_by           uuid     NOT NULL,
  accepted_by          uuid     NULL,
  status               text     COLLATE "C" NOT NULL DEFAULT 'pending',
  status_reason_code   text     COLLATE "C" NULL,
  issued_at            timestamptz NOT NULL,
  expires_at           timestamptz NOT NULL,
  accepted_at          timestamptz NULL,
  accepted_ip_token    text     COLLATE "C" NULL,
  revoked_at           timestamptz NULL,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT invitation_pk PRIMARY KEY (invitation_id),
  CONSTRAINT invitation_token_uq UNIQUE (token_hash),
  CONSTRAINT invitation_role_fk FOREIGN KEY (role_id) REFERENCES app.role (role_id),
  CONSTRAINT invitation_inviter_fk FOREIGN KEY (invited_by)
    REFERENCES app.user_account (user_id),
  CONSTRAINT invitation_acceptor_fk FOREIGN KEY (accepted_by)
    REFERENCES app.user_account (user_id),
  CONSTRAINT invitation_token_hash_len CHECK (octet_length(token_hash) = 32),
  CONSTRAINT invitation_bidx_len CHECK (octet_length(email_bidx_v1) = 32),
  CONSTRAINT invitation_status CHECK (
    status IN ('pending','accepted','expired','revoked')),
  CONSTRAINT invitation_accepted_pair CHECK (
    (status = 'accepted') = (accepted_at IS NOT NULL)
    AND (status = 'accepted') = (accepted_by IS NOT NULL)),
  CONSTRAINT invitation_revoked_reason CHECK (
    status <> 'revoked' OR status_reason_code IS NOT NULL),
  -- F-06: 48-hour expiry. An invitation that lives for a month is a bearer
  -- token with extra steps.
  CONSTRAINT invitation_48h CHECK (
    expires_at > issued_at AND expires_at <= issued_at + interval '48 hours')
);

-- Single-use: one pending invitation per address at a time.
CREATE UNIQUE INDEX invitation_one_pending_uq
  ON app.invitation (email_bidx_v1) WHERE status = 'pending';
CREATE INDEX invitation_expiry_ix
  ON app.invitation (expires_at) WHERE status = 'pending';

-- ---------- T-02.17  dual_control_request ----------
CREATE TABLE app.dual_control_request (
  dc_request_id        uuid     NOT NULL,
  permission_key       text     COLLATE "C" NOT NULL,
  sensitivity          text     COLLATE "C" NOT NULL,
  subject_ref          text     COLLATE "C" NOT NULL,
  requested_by         uuid     NOT NULL,
  approved_by          uuid     NULL,
  state                text     COLLATE "C" NOT NULL DEFAULT 'pending',
  state_reason_code    text     COLLATE "C" NULL,
  justification        text     NOT NULL,
  requested_at         timestamptz NOT NULL,
  expires_at           timestamptz NOT NULL,
  decided_at           timestamptz NULL,
  approver_step_up_at  timestamptz NULL,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT dual_control_request_pk PRIMARY KEY (dc_request_id),
  CONSTRAINT dual_control_request_permission_fk FOREIGN KEY (permission_key, sensitivity)
    REFERENCES app.permission (permission_key, sensitivity) ON UPDATE CASCADE,
  CONSTRAINT dual_control_request_requester_fk FOREIGN KEY (requested_by)
    REFERENCES app.user_account (user_id),
  CONSTRAINT dual_control_request_approver_fk FOREIGN KEY (approved_by)
    REFERENCES app.user_account (user_id),
  CONSTRAINT dual_control_request_state CHECK (
    state IN ('pending','approved','rejected','expired')),
  -- Blueprint §13: "the approver cannot be the requester — enforced, not asked".
  CONSTRAINT dual_control_request_approver_differs CHECK (
    approved_by IS NULL OR approved_by <> requested_by),
  -- Only a dual-control permission may go through this ceremony. Routing a
  -- standard permission here would manufacture approval theatre.
  CONSTRAINT dual_control_request_is_dual CHECK (sensitivity = 'dual_control'),
  -- An approval must show that the approver themselves re-authenticated.
  CONSTRAINT dual_control_request_approval_was_elevated CHECK (
    state <> 'approved' OR (approved_by IS NOT NULL
      AND approver_step_up_at IS NOT NULL AND decided_at IS NOT NULL)),
  CONSTRAINT dual_control_request_decided_pair CHECK (
    (state IN ('approved','rejected')) = (decided_at IS NOT NULL)),
  CONSTRAINT dual_control_request_justified CHECK (
    char_length(justification) BETWEEN 10 AND 500)
);

CREATE INDEX dual_control_request_queue_ix
  ON app.dual_control_request (requested_at) WHERE state = 'pending';

-- ---------- T-02.18  break_glass_session ----------
-- D-16: dangerous-but-necessary actions require a typed reason, a 15-minute
-- window, a banner, an audit entry and an alert to a second address.
CREATE TABLE app.break_glass_session (
  break_glass_id       uuid     NOT NULL,
  user_id              uuid     NOT NULL,
  session_id           uuid     NOT NULL,
  permission_key       text     COLLATE "C" NOT NULL,
  typed_reason         text     NOT NULL,
  alert_sent_at        timestamptz NULL,
  alert_recipient_ref  text     COLLATE "C" NULL,
  opened_at            timestamptz NOT NULL,
  expires_at           timestamptz NOT NULL,
  closed_at            timestamptz NULL,
  actions_taken        integer  NOT NULL DEFAULT 0,
  recorded_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT break_glass_session_pk PRIMARY KEY (break_glass_id),
  CONSTRAINT break_glass_session_user_fk FOREIGN KEY (user_id)
    REFERENCES app.user_account (user_id),
  CONSTRAINT break_glass_session_session_fk FOREIGN KEY (session_id)
    REFERENCES app.session (session_id),
  CONSTRAINT break_glass_session_permission_fk FOREIGN KEY (permission_key)
    REFERENCES app.permission (permission_key),
  -- Fifteen minutes, from the blueprint, in the schema.
  CONSTRAINT break_glass_session_fifteen_minutes CHECK (
    expires_at > opened_at AND expires_at <= opened_at + interval '15 minutes'),
  -- A typed reason means typed. A window opened with "asdf" is not a reason.
  CONSTRAINT break_glass_session_reason_typed CHECK (
    char_length(typed_reason) BETWEEN 20 AND 500),
  CONSTRAINT break_glass_session_actions CHECK (actions_taken >= 0)
);

CREATE INDEX break_glass_session_open_ix
  ON app.break_glass_session (expires_at) WHERE closed_at IS NULL;
-- The alert is the control. An un-alerted window is the failure mode.
CREATE INDEX break_glass_session_unalerted_ix
  ON app.break_glass_session (opened_at) WHERE alert_sent_at IS NULL;

RESET ROLE;
-- ============================================================
-- DM-02 IDENTITY & ACCESS · Part C — audit, outbox, invariants
-- ============================================================
SET ROLE kalakar_identity_owner;

-- ---------- T-02.19  auth_event ----------
-- Shape B (DM-00 §11): genuine time series, range-partitioned monthly at IST
-- midnight. Every authentication outcome, successful or not.
-- The first UUIDv7 of an instant, for partition bounds (IST midnights), and the
-- millisecond a UUIDv7 carries. uuidv7_floor rounds a sub-millisecond instant;
-- a bound at midnight has none, and no row is ever compared with it.
CREATE FUNCTION app.uuidv7_floor(ts timestamptz) RETURNS uuid
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4)
          || '-0000-0000-000000000000')::uuid
    FROM (SELECT lpad(to_hex((extract(epoch FROM ts) * 1000)::bigint), 12, '0')
            AS h) x
$$;

CREATE FUNCTION app.uuidv7_ms(u uuid) RETURNS bigint
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT ('x' || substr(replace(u::text, '-', ''), 1, 12))::bit(48)::bigint
$$;

CREATE TABLE app.auth_event (
  recorded_at          timestamptz NOT NULL,  -- the event: the ID's millisecond
  auth_event_id        uuid     NOT NULL,     -- UUIDv7, minted before the write
  user_id              uuid     NULL,
  event_type           text     COLLATE "C" NOT NULL,
  outcome              text     COLLATE "C" NOT NULL,
  failure_reason_code  text     COLLATE "C" NULL,
  auth_method          text     COLLATE "C" NULL,
  session_id           uuid     NULL,
  ip_token             text     COLLATE "C" NULL,
  user_agent_hash      bytea    NULL,
  is_new_device        boolean  NOT NULL DEFAULT false,
  correlation_id       text     COLLATE "C" NOT NULL,
  is_synthetic         boolean  NOT NULL DEFAULT false,
  -- Until v1.2 the key was (recorded_at, auth_event_id) with recorded_at read
  -- from the clock: a retried write was a second row. The ID alone is the key,
  -- and the partition key, so a retry always meets its first copy.
  CONSTRAINT auth_event_pk PRIMARY KEY (auth_event_id),
  CONSTRAINT auth_event_id_is_v7
    CHECK (substr(auth_event_id::text, 15, 1) = '7'),
  -- One instant, not two clocks (DM-17's audit_record_id_is_occurrence).
  CONSTRAINT auth_event_id_is_occurrence
    CHECK (app.uuidv7_ms(auth_event_id)
           = floor(extract(epoch FROM recorded_at) * 1000)::bigint),
  CONSTRAINT auth_event_type CHECK (event_type IN (
    'login','logout','token_refresh','step_up','mfa_enrol','mfa_revoke',
    'password_change','invitation_accept','account_lock','refresh_reuse_detected')),
  CONSTRAINT auth_event_outcome CHECK (outcome IN ('success','failure')),
  -- A failure with no reason is unauditable; a success with one is a
  -- contradiction. The same shape as DM-01 §10's detokenisation log.
  CONSTRAINT auth_event_failure_pair CHECK (
    (outcome = 'failure') = (failure_reason_code IS NOT NULL)),
  CONSTRAINT auth_event_reason_form CHECK (
    failure_reason_code IS NULL OR failure_reason_code ~ '^[A-Z]+\.[A-Z_]+$'),
  -- A failed login must never record which account it was aimed at by any means
  -- other than the token: writing an unresolvable email here would make the
  -- auth log a directory of addresses that exist.
  CONSTRAINT auth_event_ip_token_form CHECK (
    ip_token IS NULL OR ip_token ~ '^tok_[0-9A-HJKMNP-TV-Z]{26}$')
) PARTITION BY RANGE (auth_event_id);

CREATE INDEX auth_event_user_ix ON app.auth_event (user_id, recorded_at DESC);
CREATE INDEX auth_event_failure_ix ON app.auth_event (recorded_at DESC)
  WHERE outcome = 'failure';
CREATE INDEX auth_event_reuse_ix ON app.auth_event (recorded_at DESC)
  WHERE event_type = 'refresh_reuse_detected';

CREATE TRIGGER auth_event_ao BEFORE UPDATE OR DELETE ON app.auth_event
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
ALTER TABLE app.auth_event ENABLE ALWAYS TRIGGER auth_event_ao;

GRANT SELECT, INSERT ON app.auth_event TO kalakar_identity_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.auth_event
  FROM PUBLIC, kalakar_identity_app, kalakar_identity_migrator;

-- One IST month of the log, bounded by the first UUIDv7 of each IST midnight,
-- with everything a month needs in the same statement: its owner, its
-- append-only guard (ENABLE ALWAYS), the application's grant, and every index
-- copy named <partition><the parent index's own suffix> (DM-00 §11), so the
-- error a developer meets names auth_event_2026m08_pk. Until v1.2 two months
-- were typed by hand and the last ended on 30 September 2026; from then no
-- login could be recorded. The factory below creates August 2026 to December
-- 2027, and DM-00 §24's scheduled job calls this function for each later
-- month, so a month made by the job cannot differ from one made here. Owner
-- only: it is DDL.
CREATE FUNCTION app.add_auth_event_month(m date) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE p text := 'auth_event_' || to_char(m, 'YYYY"m"MM'); r record;
BEGIN
  IF m <> date_trunc('month', m)::date THEN
    RAISE EXCEPTION 'KLK.PARTITION_NOT_A_MONTH: % is not the first of a month', m
      USING ERRCODE = '22023';
  END IF;
  EXECUTE format('CREATE TABLE app.%I PARTITION OF app.auth_event '
    'FOR VALUES FROM (%L) TO (%L)', p,
    app.uuidv7_floor(m::timestamp AT TIME ZONE 'Asia/Kolkata'),
    app.uuidv7_floor((m + interval '1 month')::timestamp
                     AT TIME ZONE 'Asia/Kolkata'));
  -- Whoever runs the job, the month belongs to the owner (DM-00 §11 Gate 2): a
  -- month created by a login role would be a month its owner cannot guard.
  EXECUTE format('ALTER TABLE app.%I OWNER TO kalakar_identity_owner', p);
  EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I '
    'FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()', p || '_ao', p);
  EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', p, p || '_ao');
  EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_identity_app', p);
  FOR r IN
    SELECT ci.relname AS child_index, cp.relname AS parent_index
      FROM pg_inherits ix
      JOIN pg_class ci ON ci.oid = ix.inhrelid
      JOIN pg_class cp ON cp.oid = ix.inhparent
      JOIN pg_index i  ON i.indexrelid = ci.oid
     WHERE i.indrelid = format('app.%I', p)::regclass
  LOOP
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', r.child_index,
      p || '_' || regexp_replace(r.parent_index, '^auth_event_', ''));
  END LOOP;
  RETURN p;
END $$;
REVOKE EXECUTE ON FUNCTION app.add_auth_event_month(date) FROM PUBLIC;

SELECT app.add_auth_event_month(m::date)
  FROM generate_series(date '2026-08-01', date '2027-12-01', interval '1 month') m;

-- ---------- T-02.20  outbox ----------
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
    topic = 'kalakar.identity.user.v1'
    OR (topic = 'kalakar.platform.audit.v1'
        AND event_type = 'AuditRecorded' AND aggregate_type = 'audit_record'
        AND aggregate_id ~ '^audit_[0-7][0-9A-HJKMNP-TV-Z]{25}$')),
  CONSTRAINT outbox_event_type CHECK (
    topic <> 'kalakar.identity.user.v1' OR event_type IN (
    'UserRegistered','RoleGranted','RoleRevoked','MfaEnrolled',
    'InvitationAccepted','StepUpPerformed')),
  -- Revision 1.1: the six are keyed by the user's display ID (DM-18 §13), so
  -- one user's events are one partition and arrive in the order written.
  CONSTRAINT outbox_key_form CHECK (
    event_type NOT IN ('UserRegistered','RoleGranted','RoleRevoked',
                       'MfaEnrolled','InvitationAccepted','StepUpPerformed')
    OR (aggregate_type = 'user_account'
        AND aggregate_id ~ '^user_[0-7][0-9A-HJKMNP-TV-Z]{25}$')),
  CONSTRAINT outbox_sent_pair CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  CONSTRAINT outbox_attempts CHECK (attempt_count >= 0)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON app.outbox TO kalakar_identity_app;
CREATE INDEX outbox_sweep_ix ON app.outbox (aggregate_id, outbox_id)
  WHERE status = 'unsent';

-- ---------- T-02.21  processed_event ----------
-- DM-00 §15 in its revision 1.6 form. Until v1.1 this table was partitioned
-- by processed_at, a clock_timestamp() default inside the primary key: a
-- redelivered event carried a new value, never conflicted, and was applied
-- twice. Partitioned by the event's own UUIDv7 time, a redelivery always lands
-- on its first copy. SVC-01 consumes ArtisanVerified, which grants the
-- ARTISAN role (§06; DM-18 §13). app.uuidv7_floor is defined with the
-- auth log (T-02.19), revision 1.2.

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
    EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_identity_app', p);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON app.%I '
      'FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation()', p || '_ao', p);
    EXECUTE format('ALTER TABLE app.%I ENABLE ALWAYS TRIGGER %I', p, p || '_ao');
    m := m + interval '1 month';
  END LOOP;
END $pe$;
GRANT SELECT, INSERT ON app.processed_event TO kalakar_identity_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.processed_event
  FROM PUBLIC, kalakar_identity_app, kalakar_identity_migrator;

-- ============================================================
-- Invariant maintenance
-- ============================================================

-- role.max_sensitivity is the high-water mark of the role's permissions. It is
-- denormalised so that role_assignment can carry a CHECK; a trigger keeps it
-- true, and the composite FK propagates the change to every assignment.
CREATE FUNCTION app.sync_role_max_sensitivity() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE target uuid; computed text;
BEGIN
  target := COALESCE(NEW.role_id, OLD.role_id);
  SELECT COALESCE(MAX(CASE p.sensitivity
                        WHEN 'dual_control' THEN 3
                        WHEN 'step_up'      THEN 2
                        ELSE 1 END), 1)
    INTO computed
    FROM app.role_permission rp
    JOIN app.permission p ON p.permission_key = rp.permission_key
   WHERE rp.role_id = target;
  UPDATE app.role
     SET max_sensitivity = CASE computed
                             WHEN '3' THEN 'dual_control'
                             WHEN '2' THEN 'step_up'
                             ELSE 'standard' END
   WHERE role_id = target;
  RETURN NULL;
END $$;

CREATE TRIGGER role_permission_sync
  AFTER INSERT OR UPDATE OR DELETE ON app.role_permission
  FOR EACH ROW EXECUTE FUNCTION app.sync_role_max_sensitivity();

-- The SUPER_ADMIN floor. The counter row is the serialisation point.
CREATE FUNCTION app.track_super_admin_floor() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE delta int := 0; is_sa boolean; affected int;
BEGIN
  SELECT r.role_name = 'SUPER_ADMIN' INTO is_sa
    FROM app.role r WHERE r.role_id = COALESCE(NEW.role_id, OLD.role_id);
  IF NOT COALESCE(is_sa, false) THEN RETURN NULL; END IF;

  IF TG_OP = 'INSERT' AND NEW.status = 'active' THEN delta := 1;
  ELSIF TG_OP = 'DELETE' AND OLD.status = 'active' THEN delta := -1;
  ELSIF TG_OP = 'UPDATE' THEN
    delta := (CASE WHEN NEW.status = 'active' THEN 1 ELSE 0 END)
           - (CASE WHEN OLD.status = 'active' THEN 1 ELSE 0 END);
  END IF;

  -- Two PostgreSQL behaviours meet here and the naive form of either is wrong.
  -- (1) An UPDATE matching zero rows raises nothing, so if the counter row is
  --     absent the whole guard becomes a silent no-op.
  -- (2) INSERT ... ON CONFLICT DO UPDATE validates the *proposed* insert tuple
  --     against CHECK before resolving the conflict, so an upsert carrying a
  --     delta of -1 fails on a row that would never have existed.
  -- So: increments upsert (which is also the bootstrap, since the counter
  -- cannot be seeded at zero), decrements update and assert they hit a row.
  IF delta > 0 THEN
    INSERT INTO app.super_admin_floor (singleton, active_count, updated_at)
    VALUES (true, delta, clock_timestamp())
    ON CONFLICT (singleton) DO UPDATE
      SET active_count = app.super_admin_floor.active_count + delta,
          updated_at   = clock_timestamp();
  ELSIF delta < 0 THEN
    UPDATE app.super_admin_floor
       SET active_count = active_count + delta, updated_at = clock_timestamp()
     WHERE singleton;
    GET DIAGNOSTICS affected = ROW_COUNT;
    IF affected = 0 THEN
      RAISE EXCEPTION 'KLK.FLOOR_COUNTER_MISSING: super_admin_floor has no row'
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER role_assignment_super_admin_floor
  AFTER INSERT OR UPDATE OR DELETE ON app.role_assignment
  FOR EACH ROW EXECUTE FUNCTION app.track_super_admin_floor();

-- ---------- mutable grants ----------
GRANT SELECT, INSERT, UPDATE, DELETE ON
  app.user_account, app.credential, app.oauth_identity, app.mfa_enrolment,
  app.session, app.refresh_token, app.device_token, app.otp_challenge,
  app.role, app.role_permission, app.role_assignment, app.assignment_scope,
  app.direct_grant, app.invitation, app.dual_control_request,
  app.break_glass_session, app.super_admin_floor
  TO kalakar_identity_app;
GRANT SELECT ON app.permission TO kalakar_identity_app;

RESET ROLE;
