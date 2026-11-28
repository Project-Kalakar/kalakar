-- =====================================================================
-- DM-14 · Campaign & Merchandising · SVC-19 · kalakar_campaign · revision 1.2
-- Executed against PostgreSQL 16 in a clean database, as a superuser
-- connected to kalakar_campaign. Instantiates DM-00 revision 2.4 (1.0
-- instantiated 1.9). Revision 1.1: processed_event has partitions to December
-- 2027 (1.0's ran out on 1 July 2027) and names the three topics it consumes;
-- the outbox carries this service's own AuditRecorded; every display ID it
-- checks decodes to a UUID; and a banner's image is Media's approved asset,
-- recorded with Media's later withdrawal or erasure (DM-15 §11, DM-18 §13).
-- Revision 1.2: the kill-switch is DM-00 2.5 §19's primitive — kill_switch_known,
-- the changer's format, the guard ENABLE ALWAYS, and the seed's changer
-- seed:DM-14. Conventions: DM-00 2.5.
-- =====================================================================

-- 1 · Bootstrap (DM-00 §11) -------------------------------------------
CREATE ROLE kalakar_campaign_owner    NOLOGIN NOINHERIT;
CREATE ROLE kalakar_campaign_migrator LOGIN NOINHERIT IN ROLE kalakar_campaign_owner;
CREATE ROLE kalakar_campaign_app      LOGIN NOINHERIT;

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE SCHEMA app AUTHORIZATION kalakar_campaign_owner;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO kalakar_campaign_app, kalakar_campaign_migrator;
ALTER DEFAULT PRIVILEGES FOR ROLE kalakar_campaign_owner IN SCHEMA app
  REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE kalakar_campaign_owner IN SCHEMA app
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

SET ROLE kalakar_campaign_owner;

-- 2 · Machines as data -------------------------------------------------
CREATE TABLE app.campaign_transition (
  machine     text COLLATE "C" NOT NULL,
  from_state  text COLLATE "C" NOT NULL,
  to_state    text COLLATE "C" NOT NULL,
  CONSTRAINT campaign_transition_pk PRIMARY KEY (machine, from_state, to_state),
  CONSTRAINT campaign_transition_machine CHECK (machine IN ('coupon',
    'coupon_redemption', 'theme', 'theme_schedule', 'banner',
    'collection_feature', 'banner_asset')),
  CONSTRAINT campaign_transition_not_a_loop CHECK (from_state <> to_state)
);

INSERT INTO app.campaign_transition (machine, from_state, to_state) VALUES
  ('coupon',             'draft',     'published'),
  ('coupon',             'draft',     'discarded'),
  ('coupon',             'published', 'ended'),
  ('coupon_redemption',  'reserved',  'confirmed'),
  ('coupon_redemption',  'reserved',  'released'),
  ('coupon_redemption',  'confirmed', 'released'),
  ('theme',              'draft',     'ready'),
  ('theme_schedule',     'scheduled', 'active'),
  ('theme_schedule',     'scheduled', 'cancelled'),
  ('theme_schedule',     'active',    'cancelled'),
  ('banner',             'draft',     'scheduled'),
  ('banner',             'draft',     'cancelled'),
  ('banner',             'scheduled', 'cancelled'),
  ('collection_feature', 'scheduled', 'cancelled'),
  -- Revision 1.1: Media's decisions about a banner's image, forward only.
  ('banner_asset',       'approved',  'withdrawn'),
  ('banner_asset',       'approved',  'erased'),
  ('banner_asset',       'withdrawn', 'erased')
ON CONFLICT DO NOTHING;

CREATE FUNCTION app.assert_edge(p_machine text, p_from text, p_to text, p_ref text)
RETURNS void LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF p_from = p_to THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.campaign_transition t
                  WHERE t.machine = p_machine AND t.from_state = p_from) THEN
    RAISE EXCEPTION 'KLK.%_TERMINAL: % is %', upper(p_machine), p_ref, p_from;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app.campaign_transition t
                  WHERE t.machine = p_machine AND t.from_state = p_from
                    AND t.to_state = p_to) THEN
    RAISE EXCEPTION 'KLK.%_TRANSITION: % -> % for %',
      upper(p_machine), p_from, p_to, p_ref;
  END IF;
END $$;

CREATE FUNCTION app.deny_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'KLK.APPEND_ONLY_VIOLATION: % on %', TG_OP, TG_TABLE_NAME;
END $$;

-- 3 · The kill-switch (D-43) -------------------------------------------
CREATE TABLE app.kill_switch (
  switch_key     text        COLLATE "C" NOT NULL,
  is_engaged     boolean     NOT NULL,
  engaged_reason text        NULL,
  changed_by     text        COLLATE "C" NOT NULL,
  changed_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kill_switch_pk PRIMARY KEY (switch_key),
  -- The service's own switches, by name; a new one is a migration.
  CONSTRAINT kill_switch_known CHECK (switch_key IN ('consumer_coupons')),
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

INSERT INTO app.kill_switch (switch_key, is_engaged, engaged_reason, changed_by)
VALUES ('consumer_coupons', false, NULL, 'seed:DM-14')
ON CONFLICT (switch_key) DO NOTHING;
ALTER TABLE app.kill_switch ENABLE ALWAYS TRIGGER kill_switch_guard;

-- Fail closed: a missing row reads as engaged. DM-00 §19's
-- switch_engaged('consumer_coupons'), under the name the guards already call.
CREATE FUNCTION app.coupons_suspended() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT is_engaged FROM app.kill_switch
                    WHERE switch_key = 'consumer_coupons'), true)
$$;

-- 4 · Coupons ----------------------------------------------------------
CREATE TABLE app.coupon (
  coupon_id            uuid        NOT NULL,
  coupon_ref           text COLLATE "C" NOT NULL,
  code                 text COLLATE "C" NOT NULL,
  benefit_kind         text COLLATE "C" NOT NULL,
  benefit_value        bigint      NOT NULL,   -- bp, or minor units; see §04
  eligibility          text COLLATE "C" NOT NULL,
  referrer_principal_id uuid       NULL,       -- cross-service → SVC-01, no FK
  is_auto_applied      boolean     NOT NULL,
  max_redemptions      integer     NOT NULL,
  per_customer_limit   integer     NOT NULL,
  valid_from           timestamptz NOT NULL,
  valid_to             timestamptz NOT NULL,
  scope_count          integer     NOT NULL DEFAULT 0,  -- derived by the guard
  definition_version   integer     NOT NULL DEFAULT 1,  -- derived by the guard
  margin_simulation_id uuid        NULL,
  margin_verdict       text COLLATE "C" NULL,
  state                text COLLATE "C" NOT NULL DEFAULT 'draft',
  created_by           text COLLATE "C" NOT NULL,
  published_by         text COLLATE "C" NULL,
  published_at         timestamptz NULL,
  closed_at            timestamptz NULL,
  close_reason_code    text COLLATE "C" NULL,
  currency_code        text COLLATE "C" NOT NULL DEFAULT 'INR',
  is_synthetic         boolean     NOT NULL DEFAULT false,
  created_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT coupon_pk PRIMARY KEY (coupon_id),
  CONSTRAINT coupon_ref_uq UNIQUE (coupon_ref),
  CONSTRAINT coupon_code_uq UNIQUE (code),
  CONSTRAINT coupon_terms_uq UNIQUE (coupon_id, benefit_kind, benefit_value,
    eligibility, scope_count),
  CONSTRAINT coupon_referrer_uq UNIQUE (coupon_id, referrer_principal_id),
  CONSTRAINT coupon_limit_uq UNIQUE (coupon_id, max_redemptions),
  CONSTRAINT coupon_customer_limit_uq UNIQUE (coupon_id, per_customer_limit),
  CONSTRAINT coupon_ref_format
    CHECK (coupon_ref ~ '^coupon_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  CONSTRAINT coupon_code_format CHECK (code ~ '^[A-Z0-9]{4,32}$'),
  CONSTRAINT coupon_benefit_kind CHECK (benefit_kind IN
    ('percentage', 'fixed_amount', 'bundle_price', 'free_shipping')),
  -- DM-12's order has no shipping charge to discount. Free shipping is this
  -- one constraint, dropped, on the day an order can carry one.
  CONSTRAINT coupon_v1_no_free_shipping CHECK (benefit_kind <> 'free_shipping'),
  CONSTRAINT coupon_percentage_range CHECK (benefit_kind <> 'percentage'
    OR (benefit_value > 0 AND benefit_value < 10000)),
  CONSTRAINT coupon_amount_whole_rupees
    CHECK (benefit_kind NOT IN ('fixed_amount', 'bundle_price')
    OR (benefit_value > 0 AND benefit_value % 100 = 0)),
  CONSTRAINT coupon_eligibility
    CHECK (eligibility IN ('open', 'first_order', 'referral')),
  CONSTRAINT coupon_referral_names_referrer
    CHECK (eligibility <> 'referral' OR referrer_principal_id IS NOT NULL),
  CONSTRAINT coupon_referrer_only_on_referral
    CHECK (referrer_principal_id IS NULL OR eligibility = 'referral'),
  CONSTRAINT coupon_referral_is_typed
    CHECK (NOT is_auto_applied OR eligibility <> 'referral'),
  CONSTRAINT coupon_limits_positive
    CHECK (max_redemptions >= 1 AND per_customer_limit >= 1),
  CONSTRAINT coupon_customer_within_coupon
    CHECK (per_customer_limit <= max_redemptions),
  CONSTRAINT coupon_first_order_once
    CHECK (eligibility <> 'first_order' OR per_customer_limit = 1),
  CONSTRAINT coupon_window CHECK (valid_to > valid_from),
  CONSTRAINT coupon_state CHECK (state IN
    ('draft', 'published', 'discarded', 'ended')),
  -- D-22: a published coupon cites the simulation that passed.
  CONSTRAINT coupon_published_cites_simulation
    CHECK (state NOT IN ('published', 'ended')
    OR (margin_simulation_id IS NOT NULL AND margin_verdict IS NOT NULL)),
  CONSTRAINT coupon_published_names_publisher
    CHECK (state NOT IN ('published', 'ended')
    OR (published_by IS NOT NULL AND published_at IS NOT NULL)),
  CONSTRAINT coupon_draft_is_unpublished
    CHECK (state NOT IN ('draft', 'discarded')
    OR (published_by IS NULL AND published_at IS NULL)),
  CONSTRAINT coupon_verdict_is_pass
    CHECK (margin_verdict IS NULL OR margin_verdict = 'pass'),
  CONSTRAINT coupon_simulation_has_verdict
    CHECK (margin_simulation_id IS NULL OR margin_verdict IS NOT NULL),
  CONSTRAINT coupon_verdict_has_simulation
    CHECK (margin_verdict IS NULL OR margin_simulation_id IS NOT NULL),
  CONSTRAINT coupon_closed_says_why
    CHECK (state NOT IN ('discarded', 'ended')
    OR (closed_at IS NOT NULL AND close_reason_code IS NOT NULL)),
  CONSTRAINT coupon_open_is_not_closed
    CHECK (state IN ('discarded', 'ended')
    OR (closed_at IS NULL AND close_reason_code IS NULL)),
  CONSTRAINT coupon_close_reason_format
    CHECK (close_reason_code IS NULL OR close_reason_code ~ '^CPN\.[A-Z_]+$'),
  CONSTRAINT coupon_counts_nonnegative
    CHECK (scope_count >= 0 AND definition_version >= 1),
  CONSTRAINT coupon_currency CHECK (currency_code = 'INR')
);

CREATE TABLE app.coupon_scope (
  coupon_scope_id uuid        NOT NULL,
  coupon_id       uuid        NOT NULL,
  scope_kind      text COLLATE "C" NOT NULL,
  target_id       uuid        NULL,   -- cross-service → SVC-05 / SVC-03, no FK
  CONSTRAINT coupon_scope_pk PRIMARY KEY (coupon_scope_id),
  CONSTRAINT coupon_scope_coupon_fk FOREIGN KEY (coupon_id)
    REFERENCES app.coupon (coupon_id),
  CONSTRAINT coupon_scope_once_uq UNIQUE NULLS NOT DISTINCT
    (coupon_id, scope_kind, target_id),
  CONSTRAINT coupon_scope_kind CHECK (scope_kind IN ('catalogue', 'category',
    'craft', 'cluster', 'collection', 'piece')),
  CONSTRAINT coupon_scope_names_target
    CHECK (scope_kind = 'catalogue' OR target_id IS NOT NULL),
  CONSTRAINT coupon_scope_catalogue_has_no_target
    CHECK (scope_kind <> 'catalogue' OR target_id IS NULL)
);

-- 5 · Margin evidence (D-22) — append-only ------------------------------
CREATE TABLE app.margin_simulation (
  margin_simulation_id      uuid        NOT NULL,
  subject_kind              text COLLATE "C" NOT NULL,
  coupon_id                 uuid        NULL,
  definition_version        integer     NULL,
  rule_version_id           uuid        NULL,
  pricing_rule_ref          text COLLATE "C" NOT NULL,  -- ENG-03's version
  items_simulated           integer     NOT NULL,
  worst_item_ref            text COLLATE "C" NOT NULL,
  worst_item_headroom_minor bigint      NOT NULL,
  worst_item_discount_minor bigint      NOT NULL,
  verdict                   text COLLATE "C" NOT NULL,
  simulated_by              text COLLATE "C" NOT NULL,
  simulated_at              timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT margin_simulation_pk PRIMARY KEY (margin_simulation_id),
  CONSTRAINT margin_simulation_pin_uq UNIQUE (margin_simulation_id, coupon_id,
    definition_version, verdict),
  CONSTRAINT margin_simulation_subject_kind
    CHECK (subject_kind IN ('coupon', 'volume_tiers')),
  CONSTRAINT margin_simulation_coupon_subject CHECK (subject_kind <> 'coupon'
    OR (coupon_id IS NOT NULL AND definition_version IS NOT NULL
        AND rule_version_id IS NULL)),
  CONSTRAINT margin_simulation_tiers_subject CHECK (subject_kind <> 'volume_tiers'
    OR (rule_version_id IS NOT NULL AND coupon_id IS NULL
        AND definition_version IS NULL)),
  CONSTRAINT margin_simulation_rule_ref_format
    CHECK (pricing_rule_ref ~ '^pricing\.bands@[1-9][0-9]*$'),
  CONSTRAINT margin_simulation_covers_items CHECK (items_simulated >= 1),
  CONSTRAINT margin_simulation_worst_item_format
    CHECK (worst_item_ref ~ '^(listing|piece)_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  CONSTRAINT margin_simulation_headroom_nonnegative
    CHECK (worst_item_headroom_minor >= 0),
  CONSTRAINT margin_simulation_discount_positive
    CHECK (worst_item_discount_minor > 0),
  CONSTRAINT margin_simulation_verdict CHECK (verdict IN ('pass', 'fail')),
  -- The verdict must agree with its own numbers: one direction each.
  CONSTRAINT margin_simulation_pass_is_within_headroom CHECK (verdict <> 'pass'
    OR worst_item_discount_minor <= worst_item_headroom_minor),
  CONSTRAINT margin_simulation_fail_is_beyond_headroom CHECK (verdict <> 'fail'
    OR worst_item_discount_minor > worst_item_headroom_minor),
  CONSTRAINT margin_simulation_coupon_fk FOREIGN KEY (coupon_id)
    REFERENCES app.coupon (coupon_id)
);

ALTER TABLE app.coupon ADD CONSTRAINT coupon_simulation_fk
  FOREIGN KEY (margin_simulation_id, coupon_id, definition_version, margin_verdict)
  REFERENCES app.margin_simulation (margin_simulation_id, coupon_id,
    definition_version, verdict);

-- 6 · The counters: serialisation points, derived by trigger only -------
CREATE TABLE app.coupon_counter (
  coupon_id        uuid    NOT NULL,
  max_redemptions  integer NOT NULL,
  active_count     integer NOT NULL,
  CONSTRAINT coupon_counter_pk PRIMARY KEY (coupon_id),
  CONSTRAINT coupon_counter_coupon_fk FOREIGN KEY (coupon_id, max_redemptions)
    REFERENCES app.coupon (coupon_id, max_redemptions) ON UPDATE CASCADE,
  CONSTRAINT coupon_counter_not_negative CHECK (active_count >= 0),
  CONSTRAINT coupon_counter_within_limit CHECK (active_count <= max_redemptions)
);

CREATE TABLE app.coupon_customer_counter (
  coupon_id          uuid    NOT NULL,
  buyer_principal_id uuid    NOT NULL,   -- cross-service → SVC-01, no FK
  per_customer_limit integer NOT NULL,
  active_count       integer NOT NULL,
  CONSTRAINT coupon_customer_counter_pk PRIMARY KEY (coupon_id, buyer_principal_id),
  CONSTRAINT coupon_customer_counter_coupon_fk
    FOREIGN KEY (coupon_id, per_customer_limit)
    REFERENCES app.coupon (coupon_id, per_customer_limit) ON UPDATE CASCADE,
  CONSTRAINT coupon_customer_counter_not_negative CHECK (active_count >= 0),
  CONSTRAINT coupon_customer_counter_within_limit
    CHECK (active_count <= per_customer_limit)
);

-- 7 · The redemption machine ------------------------------------------
CREATE TABLE app.coupon_redemption (
  coupon_redemption_id     uuid        NOT NULL,
  coupon_id                uuid        NOT NULL,
  benefit_kind             text COLLATE "C" NOT NULL,  -- pinned
  benefit_value            bigint      NOT NULL,       -- pinned
  eligibility              text COLLATE "C" NOT NULL,  -- pinned
  scope_count              integer     NOT NULL,       -- pinned
  referrer_principal_id    uuid        NULL,           -- pinned
  buyer_principal_id       uuid        NOT NULL,  -- cross-service → SVC-01
  cart_id                  uuid        NOT NULL,  -- cross-service → SVC-09
  origin                   text COLLATE "C" NOT NULL,
  rebinds_redemption_id    uuid        NULL,
  state                    text COLLATE "C" NOT NULL,
  reserved_at              timestamptz NOT NULL,
  expires_at               timestamptz NULL,
  order_id                 uuid        NULL,      -- cross-service → SVC-09
  bound_at                 timestamptz NULL,
  eligible_total_minor     bigint      NULL,
  eligible_line_count      integer     NULL,
  discount_minor           bigint      NULL,
  buyer_prior_order_count  integer     NULL,
  bind_pricing_rule_ref    text COLLATE "C" NULL,
  bind_worst_headroom_minor bigint     NULL,
  bind_worst_discount_minor bigint     NULL,
  payment_intent_id        uuid        NULL,      -- cross-service → SVC-10
  confirmed_at             timestamptz NULL,
  released_at              timestamptz NULL,
  release_reason_code      text COLLATE "C" NULL,
  payment_failure_class    text COLLATE "C" NULL,
  currency_code            text COLLATE "C" NOT NULL DEFAULT 'INR',
  is_synthetic             boolean     NOT NULL DEFAULT false,
  recorded_at              timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT coupon_redemption_pk PRIMARY KEY (coupon_redemption_id),
  CONSTRAINT coupon_redemption_terms_fk FOREIGN KEY (coupon_id, benefit_kind,
    benefit_value, eligibility, scope_count)
    REFERENCES app.coupon (coupon_id, benefit_kind, benefit_value,
      eligibility, scope_count),
  CONSTRAINT coupon_redemption_referrer_fk
    FOREIGN KEY (coupon_id, referrer_principal_id)
    REFERENCES app.coupon (coupon_id, referrer_principal_id),
  CONSTRAINT coupon_redemption_rebinds_fk FOREIGN KEY (rebinds_redemption_id)
    REFERENCES app.coupon_redemption (coupon_redemption_id),
  CONSTRAINT coupon_redemption_state
    CHECK (state IN ('reserved', 'confirmed', 'released')),
  CONSTRAINT coupon_redemption_origin
    CHECK (origin IN ('applied', 'late_capture_rebind')),
  CONSTRAINT coupon_redemption_rebind_names_original
    CHECK (origin <> 'late_capture_rebind' OR rebinds_redemption_id IS NOT NULL),
  CONSTRAINT coupon_redemption_applied_names_none
    CHECK (rebinds_redemption_id IS NULL OR origin = 'late_capture_rebind'),
  CONSTRAINT coupon_redemption_rebind_not_self
    CHECK (rebinds_redemption_id IS DISTINCT FROM coupon_redemption_id),
  -- Referral: pinned by the foreign key above, which MATCH SIMPLE skips when
  -- the referrer is null; this CHECK closes that hole.
  CONSTRAINT coupon_redemption_referral_pinned
    CHECK (eligibility <> 'referral' OR referrer_principal_id IS NOT NULL),
  CONSTRAINT coupon_redemption_referrer_is_not_buyer
    CHECK (referrer_principal_id IS NULL
    OR referrer_principal_id <> buyer_principal_id),
  -- Unbound: a timer. Bound to an order: no timer, by construction.
  CONSTRAINT coupon_redemption_unbound_expires
    CHECK (order_id IS NOT NULL OR expires_at IS NOT NULL),
  CONSTRAINT coupon_redemption_bound_has_no_timer
    CHECK (order_id IS NULL OR expires_at IS NULL),
  CONSTRAINT coupon_redemption_ttl
    CHECK (expires_at IS NULL OR expires_at = reserved_at + interval '15 minutes'),
  CONSTRAINT coupon_redemption_bound_is_complete CHECK (order_id IS NULL
    OR (bound_at IS NOT NULL AND eligible_total_minor IS NOT NULL
        AND eligible_line_count IS NOT NULL AND discount_minor IS NOT NULL
        AND buyer_prior_order_count IS NOT NULL
        AND bind_pricing_rule_ref IS NOT NULL
        AND bind_worst_headroom_minor IS NOT NULL
        AND bind_worst_discount_minor IS NOT NULL)),
  CONSTRAINT coupon_redemption_unbound_is_empty CHECK (order_id IS NOT NULL
    OR (bound_at IS NULL AND eligible_total_minor IS NULL
        AND eligible_line_count IS NULL AND discount_minor IS NULL
        AND buyer_prior_order_count IS NULL AND bind_pricing_rule_ref IS NULL
        AND bind_worst_headroom_minor IS NULL
        AND bind_worst_discount_minor IS NULL)),
  CONSTRAINT coupon_redemption_bind_rule_ref_format
    CHECK (bind_pricing_rule_ref IS NULL
    OR bind_pricing_rule_ref ~ '^pricing\.bands@[1-9][0-9]*$'),
  -- The discount, recomputed from the pinned terms (DM-04's pattern).
  CONSTRAINT coupon_redemption_discount_positive
    CHECK (discount_minor IS NULL OR discount_minor > 0),
  CONSTRAINT coupon_redemption_discount_within_eligible
    CHECK (discount_minor IS NULL OR discount_minor <= eligible_total_minor),
  CONSTRAINT coupon_redemption_percentage_recomputed
    CHECK (benefit_kind <> 'percentage' OR discount_minor IS NULL
    OR discount_minor = eligible_total_minor * benefit_value / 10000),
  CONSTRAINT coupon_redemption_fixed_recomputed
    CHECK (benefit_kind <> 'fixed_amount' OR discount_minor IS NULL
    OR discount_minor = least(benefit_value, eligible_total_minor)),
  CONSTRAINT coupon_redemption_bundle_recomputed
    CHECK (benefit_kind <> 'bundle_price' OR discount_minor IS NULL
    OR discount_minor = eligible_total_minor - benefit_value),
  CONSTRAINT coupon_redemption_bundle_complete
    CHECK (benefit_kind <> 'bundle_price' OR eligible_line_count IS NULL
    OR eligible_line_count = scope_count),
  CONSTRAINT coupon_redemption_lines_positive
    CHECK (eligible_line_count IS NULL OR eligible_line_count >= 1),
  CONSTRAINT coupon_redemption_first_order_attested
    CHECK (eligibility <> 'first_order' OR buyer_prior_order_count IS NULL
    OR buyer_prior_order_count = 0),
  CONSTRAINT coupon_redemption_prior_count_nonnegative
    CHECK (buyer_prior_order_count IS NULL OR buyer_prior_order_count >= 0),
  -- D-22 again, at bind, for the lines actually in the order.
  CONSTRAINT coupon_redemption_margin_holds_at_bind
    CHECK (bind_worst_discount_minor IS NULL
    OR bind_worst_discount_minor <= bind_worst_headroom_minor),
  CONSTRAINT coupon_redemption_worst_line_within_discount
    CHECK (bind_worst_discount_minor IS NULL
    OR (bind_worst_discount_minor > 0
        AND bind_worst_discount_minor <= discount_minor)),
  CONSTRAINT coupon_redemption_confirmed_is_bound CHECK (state <> 'confirmed'
    OR (order_id IS NOT NULL AND payment_intent_id IS NOT NULL)),
  CONSTRAINT coupon_redemption_capture_has_time
    CHECK (payment_intent_id IS NULL OR confirmed_at IS NOT NULL),
  CONSTRAINT coupon_redemption_time_has_capture
    CHECK (confirmed_at IS NULL OR payment_intent_id IS NOT NULL),
  CONSTRAINT coupon_redemption_released_says_why CHECK (state <> 'released'
    OR (released_at IS NOT NULL AND release_reason_code IS NOT NULL)),
  CONSTRAINT coupon_redemption_live_is_unreleased CHECK (state = 'released'
    OR (released_at IS NULL AND release_reason_code IS NULL
        AND payment_failure_class IS NULL)),
  CONSTRAINT coupon_redemption_reason_vocabulary
    CHECK (release_reason_code IS NULL OR release_reason_code IN
    ('REDEEM.EXPIRED', 'REDEEM.REMOVED_FROM_CART', 'REDEEM.PAYMENT_FAILED',
     'REDEEM.ORDER_CANCELLED')),
  CONSTRAINT coupon_redemption_expiry_is_unbound
    CHECK (release_reason_code IS DISTINCT FROM 'REDEEM.EXPIRED'
    OR order_id IS NULL),
  CONSTRAINT coupon_redemption_removal_is_unbound
    CHECK (release_reason_code IS DISTINCT FROM 'REDEEM.REMOVED_FROM_CART'
    OR order_id IS NULL),
  CONSTRAINT coupon_redemption_payment_failure_is_bound_uncaptured
    CHECK (release_reason_code IS DISTINCT FROM 'REDEEM.PAYMENT_FAILED'
    OR (order_id IS NOT NULL AND confirmed_at IS NULL)),
  CONSTRAINT coupon_redemption_cancellation_is_bound
    CHECK (release_reason_code IS DISTINCT FROM 'REDEEM.ORDER_CANCELLED'
    OR order_id IS NOT NULL),
  CONSTRAINT coupon_redemption_payment_failure_cites_class
    CHECK (release_reason_code IS DISTINCT FROM 'REDEEM.PAYMENT_FAILED'
    OR payment_failure_class IS NOT NULL),
  CONSTRAINT coupon_redemption_class_only_on_payment_failure
    CHECK (payment_failure_class IS NULL
    OR release_reason_code = 'REDEEM.PAYMENT_FAILED'),
  CONSTRAINT coupon_redemption_failure_class_vocabulary
    CHECK (payment_failure_class IS NULL OR payment_failure_class IN
    ('user_abandoned', 'user_declined', 'insufficient_funds', 'gateway_timeout',
     'gateway_error', 'fraud_blocked')),
  CONSTRAINT coupon_redemption_timeout_never_releases
    CHECK (payment_failure_class IS DISTINCT FROM 'gateway_timeout'),
  CONSTRAINT coupon_redemption_time_order CHECK (
        (bound_at IS NULL OR bound_at >= reserved_at)
    AND (confirmed_at IS NULL OR confirmed_at >= bound_at)
    AND (released_at IS NULL OR released_at >= reserved_at)),
  CONSTRAINT coupon_redemption_currency CHECK (currency_code = 'INR')
);

-- 8 · Volume tiers: DM-00 §19's primitive, verbatim, plus local rules ---
CREATE TABLE app.rule_version (
  rule_version_id uuid        NOT NULL,
  rule_set        text        NOT NULL,
  version_no      integer     NOT NULL,
  effective_from  timestamptz NOT NULL,
  effective_to    timestamptz NULL,       -- null = currently open-ended
  body            jsonb       NOT NULL,   -- the rule content, shape per rule_set
  status          text        NOT NULL DEFAULT 'draft',
  created_by      text        NOT NULL,
  approved_by     text        NULL,       -- required before activation
  created_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT rule_version_pk PRIMARY KEY (rule_version_id),
  CONSTRAINT rule_version_no_uq UNIQUE (rule_set, version_no),
  CONSTRAINT rule_version_status CHECK (status IN ('draft','active','superseded')),
  CONSTRAINT rule_version_window
    CHECK (effective_to IS NULL OR effective_to > effective_from),
  CONSTRAINT rule_version_approval
    CHECK (status <> 'active' OR approved_by IS NOT NULL),
  CONSTRAINT rule_version_no_overlap_ex EXCLUDE USING gist (
    rule_set WITH =,
    tstzrange(effective_from, effective_to) WITH &&
  ) WHERE (status <> 'draft')
);

CREATE FUNCTION app.volume_tiers_well_formed(b jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE t jsonb; prev_units int := 1; prev_bp int := 0; u int; bp int;
BEGIN
  IF jsonb_typeof(b) <> 'object' OR jsonb_typeof(b -> 'tiers') <> 'array'
     OR jsonb_array_length(b -> 'tiers') = 0 THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(b) k WHERE k <> 'tiers') THEN
    RETURN false; END IF;
  FOR t IN SELECT value FROM jsonb_array_elements(b -> 'tiers') LOOP
    IF jsonb_typeof(t) <> 'object'
       OR jsonb_typeof(t -> 'min_units') IS DISTINCT FROM 'number'
       OR jsonb_typeof(t -> 'discount_bp') IS DISTINCT FROM 'number'
       OR (SELECT count(*) FROM jsonb_object_keys(t)) <> 2 THEN RETURN false; END IF;
    IF (t ->> 'min_units') !~ '^[0-9]+$' OR (t ->> 'discount_bp') !~ '^[0-9]+$' THEN
      RETURN false; END IF;
    u := (t ->> 'min_units')::int; bp := (t ->> 'discount_bp')::int;
    -- Strictly more units for strictly more discount, never 100 per cent.
    IF u <= prev_units OR bp <= prev_bp OR bp >= 10000 THEN RETURN false; END IF;
    prev_units := u; prev_bp := bp;
  END LOOP;
  RETURN true;
END $$;

ALTER TABLE app.rule_version
  ADD CONSTRAINT rule_version_campaign_namespace
    CHECK (rule_set = 'campaign.volume_tiers'),
  ADD CONSTRAINT rule_version_approver_is_not_author
    CHECK (approved_by IS NULL OR approved_by <> created_by),
  ADD CONSTRAINT rule_version_tiers_shape
    CHECK (app.volume_tiers_well_formed(body));

ALTER TABLE app.margin_simulation ADD CONSTRAINT margin_simulation_rule_version_fk
  FOREIGN KEY (rule_version_id) REFERENCES app.rule_version (rule_version_id);

-- 9 · Themes, schedules, banners, featuring (eventual) -----------------
CREATE FUNCTION app.tokens_are_inert(t jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_typeof(t) = 'object'
     AND NOT EXISTS (
       SELECT 1 FROM jsonb_path_query(t, 'strict $.**') v
        WHERE jsonb_typeof(v) NOT IN ('object', 'string', 'number')
           OR (jsonb_typeof(v) = 'string'
               AND (v #>> '{}') !~ '^[#A-Za-z0-9 .,%()_-]{0,120}$')
           OR (jsonb_typeof(v) = 'string' AND (v #>> '{}') ~* 'url|expression'))
$$;

CREATE TABLE app.theme (
  theme_id              uuid        NOT NULL,
  theme_ref             text COLLATE "C" NOT NULL,
  name                  text        NOT NULL,
  tokens                jsonb       NOT NULL,
  tokens_schema_version integer     NOT NULL,
  state                 text COLLATE "C" NOT NULL DEFAULT 'draft',
  created_by            text COLLATE "C" NOT NULL,
  readied_by            text COLLATE "C" NULL,
  readied_at            timestamptz NULL,
  is_synthetic          boolean     NOT NULL DEFAULT false,
  created_at            timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT theme_pk PRIMARY KEY (theme_id),
  CONSTRAINT theme_ref_uq UNIQUE (theme_ref),
  CONSTRAINT theme_state_uq UNIQUE (theme_id, state),
  CONSTRAINT theme_ref_format
    CHECK (theme_ref ~ '^theme_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  CONSTRAINT theme_name_present CHECK (length(btrim(name)) > 0),
  CONSTRAINT theme_tokens_inert CHECK (app.tokens_are_inert(tokens)),
  CONSTRAINT theme_tokens_nonempty CHECK (tokens <> '{}'::jsonb),
  CONSTRAINT theme_tokens_schema_positive CHECK (tokens_schema_version >= 1),
  CONSTRAINT theme_state CHECK (state IN ('draft', 'ready')),
  CONSTRAINT theme_ready_names_approver CHECK (state <> 'ready'
    OR (readied_by IS NOT NULL AND readied_at IS NOT NULL)),
  CONSTRAINT theme_draft_is_unapproved CHECK (state <> 'draft'
    OR (readied_by IS NULL AND readied_at IS NULL))
);

CREATE TABLE app.theme_schedule (
  theme_schedule_id  uuid        NOT NULL,
  theme_id           uuid        NOT NULL,
  theme_state        text COLLATE "C" NOT NULL,  -- pinned: 'ready'
  surface            text COLLATE "C" NOT NULL,
  starts_at          timestamptz NOT NULL,
  ends_at            timestamptz NOT NULL,
  state              text COLLATE "C" NOT NULL DEFAULT 'scheduled',
  scheduled_by       text COLLATE "C" NOT NULL,
  activated_by       text COLLATE "C" NULL,
  activated_at       timestamptz NULL,
  cancelled_by       text COLLATE "C" NULL,
  cancelled_at       timestamptz NULL,
  cancel_reason_code text COLLATE "C" NULL,
  created_at         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT theme_schedule_pk PRIMARY KEY (theme_schedule_id),
  CONSTRAINT theme_schedule_theme_fk FOREIGN KEY (theme_id, theme_state)
    REFERENCES app.theme (theme_id, state) ON UPDATE CASCADE,
  CONSTRAINT theme_schedule_theme_is_ready CHECK (theme_state = 'ready'),
  CONSTRAINT theme_schedule_surface
    CHECK (surface IN ('storefront', 'corporate_portal')),
  CONSTRAINT theme_schedule_window CHECK (ends_at > starts_at),
  CONSTRAINT theme_schedule_state
    CHECK (state IN ('scheduled', 'active', 'cancelled')),
  CONSTRAINT theme_schedule_active_was_activated CHECK (state <> 'active'
    OR (activated_by IS NOT NULL AND activated_at IS NOT NULL)),
  CONSTRAINT theme_schedule_scheduled_is_unactivated CHECK (state <> 'scheduled'
    OR (activated_by IS NULL AND activated_at IS NULL)),
  CONSTRAINT theme_schedule_activated_in_window CHECK (activated_at IS NULL
    OR (activated_at >= starts_at AND activated_at < ends_at)),
  CONSTRAINT theme_schedule_activator_is_system CHECK (activated_by IS NULL
    OR activated_by = 'system:campaign.theme_activator'),
  CONSTRAINT theme_schedule_cancel_says_why CHECK (state <> 'cancelled'
    OR (cancelled_by IS NOT NULL AND cancelled_at IS NOT NULL
        AND cancel_reason_code IS NOT NULL)),
  CONSTRAINT theme_schedule_live_is_uncancelled CHECK (state = 'cancelled'
    OR (cancelled_by IS NULL AND cancelled_at IS NULL
        AND cancel_reason_code IS NULL)),
  CONSTRAINT theme_schedule_reason_format CHECK (cancel_reason_code IS NULL
    OR cancel_reason_code ~ '^SCHED\.[A-Z_]+$'),
  -- One theme per surface at any instant.
  CONSTRAINT theme_schedule_no_overlap_ex EXCLUDE USING gist (
    surface WITH =, tstzrange(starts_at, ends_at) WITH &&
  ) WHERE (state <> 'cancelled')
);

CREATE TABLE app.banner (
  banner_id          uuid        NOT NULL,
  slot               text COLLATE "C" NOT NULL,
  locale             text COLLATE "C" NOT NULL,
  headline           text        NOT NULL,
  body               text        NULL,       -- null: a headline-only banner
  image_asset_id     uuid        NULL,       -- cross-service → SVC-07, no FK
  link_kind          text COLLATE "C" NOT NULL,
  link_target_id     uuid        NOT NULL,   -- cross-service → SVC-05, no FK
  starts_at          timestamptz NOT NULL,
  ends_at            timestamptz NOT NULL,
  state              text COLLATE "C" NOT NULL DEFAULT 'draft',
  created_by         text COLLATE "C" NOT NULL,
  scheduled_by       text COLLATE "C" NULL,
  scheduled_at       timestamptz NULL,
  cancelled_by       text COLLATE "C" NULL,
  cancelled_at       timestamptz NULL,
  cancel_reason_code text COLLATE "C" NULL,
  is_synthetic       boolean     NOT NULL DEFAULT false,
  created_at         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT banner_pk PRIMARY KEY (banner_id),
  CONSTRAINT banner_slot_format CHECK (slot ~ '^[a-z][a-z0-9_]{2,40}$'),
  CONSTRAINT banner_locale_format CHECK (locale ~ '^[a-z]{2}(-[A-Z]{2})?$'),
  CONSTRAINT banner_headline_present CHECK (length(btrim(headline)) > 0),
  CONSTRAINT banner_body_present CHECK (body IS NULL OR length(btrim(body)) > 0),
  CONSTRAINT banner_link_kind CHECK (link_kind IN
    ('collection', 'category', 'craft', 'listing')),
  CONSTRAINT banner_window CHECK (ends_at > starts_at),
  CONSTRAINT banner_state CHECK (state IN ('draft', 'scheduled', 'cancelled')),
  CONSTRAINT banner_scheduled_names_publisher CHECK (state <> 'scheduled'
    OR (scheduled_by IS NOT NULL AND scheduled_at IS NOT NULL)),
  CONSTRAINT banner_draft_is_unscheduled CHECK (state <> 'draft'
    OR (scheduled_by IS NULL AND scheduled_at IS NULL)),
  CONSTRAINT banner_cancel_says_why CHECK (state <> 'cancelled'
    OR (cancelled_by IS NOT NULL AND cancelled_at IS NOT NULL
        AND cancel_reason_code IS NOT NULL)),
  CONSTRAINT banner_live_is_uncancelled CHECK (state = 'cancelled'
    OR (cancelled_by IS NULL AND cancelled_at IS NULL
        AND cancel_reason_code IS NULL)),
  CONSTRAINT banner_reason_format CHECK (cancel_reason_code IS NULL
    OR cancel_reason_code ~ '^SCHED\.[A-Z_]+$'),
  CONSTRAINT banner_no_overlap_ex EXCLUDE USING gist (
    slot WITH =, locale WITH =, tstzrange(starts_at, ends_at) WITH &&
  ) WHERE (state = 'scheduled')
);

-- Revision 1.1 (DM-15 §11, DM-18 §13): Media's decision about each image a
-- banner may show, from AssetApproved (usage banner), then AssetWithdrawn or
-- AssetErased. Keyed by the asset; the banner it was approved for is Media's
-- subject. A scheduled banner whose image is later withdrawn keeps its
-- schedule, and the storefront read omits the image (DM-07 1.1's pattern).
CREATE TABLE app.banner_asset (
  asset_id            uuid        NOT NULL,   -- SVC-07's asset _id, no FK
  banner_id           uuid        NOT NULL,   -- the subject Media approved it for
  state               text COLLATE "C" NOT NULL DEFAULT 'approved',
  approved_event_id   uuid        NOT NULL,
  approved_at         timestamptz NOT NULL,
  withdrawn_event_id  uuid        NULL,
  withdrawn_at        timestamptz NULL,
  erased_event_id     uuid        NULL,
  erased_at           timestamptz NULL,
  CONSTRAINT banner_asset_pk PRIMARY KEY (asset_id),
  CONSTRAINT banner_asset_banner_fk FOREIGN KEY (banner_id)
    REFERENCES app.banner (banner_id),
  CONSTRAINT banner_asset_state CHECK (state IN ('approved', 'withdrawn', 'erased')),
  CONSTRAINT banner_asset_events_are_v7 CHECK (
    substr(approved_event_id::text, 15, 1) = '7'
    AND (withdrawn_event_id IS NULL OR substr(withdrawn_event_id::text, 15, 1) = '7')
    AND (erased_event_id IS NULL OR substr(erased_event_id::text, 15, 1) = '7')),
  -- Each later state cites the event that moved it, one direction each.
  CONSTRAINT banner_asset_withdrawn_cites_event
    CHECK (state <> 'withdrawn' OR withdrawn_event_id IS NOT NULL),
  CONSTRAINT banner_asset_erased_cites_event
    CHECK (state <> 'erased' OR erased_event_id IS NOT NULL),
  CONSTRAINT banner_asset_approved_is_bare CHECK (state <> 'approved'
    OR (withdrawn_event_id IS NULL AND erased_event_id IS NULL)),
  CONSTRAINT banner_asset_erasure_only_when_erased
    CHECK (erased_event_id IS NULL OR state = 'erased'),
  CONSTRAINT banner_asset_withdrawal_has_time
    CHECK ((withdrawn_event_id IS NULL) = (withdrawn_at IS NULL)),
  CONSTRAINT banner_asset_erasure_has_time
    CHECK ((erased_event_id IS NULL) = (erased_at IS NULL))
);

CREATE TABLE app.collection_feature (
  collection_feature_id uuid        NOT NULL,
  collection_id         uuid        NOT NULL,  -- cross-service → SVC-05, no FK
  slot                  text COLLATE "C" NOT NULL,
  position              integer     NOT NULL,
  starts_at             timestamptz NOT NULL,
  ends_at               timestamptz NOT NULL,
  state                 text COLLATE "C" NOT NULL DEFAULT 'scheduled',
  scheduled_by          text COLLATE "C" NOT NULL,
  cancelled_by          text COLLATE "C" NULL,
  cancelled_at          timestamptz NULL,
  cancel_reason_code    text COLLATE "C" NULL,
  created_at            timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT collection_feature_pk PRIMARY KEY (collection_feature_id),
  CONSTRAINT collection_feature_slot_format
    CHECK (slot ~ '^[a-z][a-z0-9_]{2,40}$'),
  CONSTRAINT collection_feature_position_positive CHECK (position >= 1),
  CONSTRAINT collection_feature_window CHECK (ends_at > starts_at),
  CONSTRAINT collection_feature_state CHECK (state IN ('scheduled', 'cancelled')),
  CONSTRAINT collection_feature_cancel_says_why CHECK (state <> 'cancelled'
    OR (cancelled_by IS NOT NULL AND cancelled_at IS NOT NULL
        AND cancel_reason_code IS NOT NULL)),
  CONSTRAINT collection_feature_live_is_uncancelled CHECK (state = 'cancelled'
    OR (cancelled_by IS NULL AND cancelled_at IS NULL
        AND cancel_reason_code IS NULL)),
  CONSTRAINT collection_feature_reason_format CHECK (cancel_reason_code IS NULL
    OR cancel_reason_code ~ '^SCHED\.[A-Z_]+$'),
  CONSTRAINT collection_feature_position_ex EXCLUDE USING gist (
    slot WITH =, position WITH =, tstzrange(starts_at, ends_at) WITH &&
  ) WHERE (state = 'scheduled'),
  CONSTRAINT collection_feature_once_ex EXCLUDE USING gist (
    slot WITH =, collection_id WITH =, tstzrange(starts_at, ends_at) WITH &&
  ) WHERE (state = 'scheduled')
);

-- 10 · Guards ---------------------------------------------------------
CREATE FUNCTION app.coupon_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE n int; nonpiece int; has_cat boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'draft' THEN
      RAISE EXCEPTION 'KLK.COUPON_BORN_PUBLISHED: % is born %', NEW.coupon_ref, NEW.state;
    END IF;
    NEW.scope_count := 0;  NEW.definition_version := 1;
    NEW.margin_simulation_id := NULL;  NEW.margin_verdict := NULL;
    RETURN NEW;
  END IF;
  IF NEW.coupon_id <> OLD.coupon_id OR NEW.coupon_ref <> OLD.coupon_ref
     OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at
     OR NEW.is_synthetic <> OLD.is_synthetic OR NEW.currency_code <> OLD.currency_code THEN
    RAISE EXCEPTION 'KLK.COUPON_IMMUTABLE: identity of % is fixed', OLD.coupon_ref;
  END IF;
  -- scope_count is derived, whoever writes the row.
  SELECT count(*) INTO n FROM app.coupon_scope WHERE coupon_id = NEW.coupon_id;
  NEW.scope_count := n;
  IF (NEW.code, NEW.benefit_kind, NEW.benefit_value, NEW.eligibility,
      NEW.referrer_principal_id, NEW.is_auto_applied, NEW.max_redemptions,
      NEW.per_customer_limit, NEW.valid_from, NEW.valid_to, NEW.scope_count)
     IS DISTINCT FROM
     (OLD.code, OLD.benefit_kind, OLD.benefit_value, OLD.eligibility,
      OLD.referrer_principal_id, OLD.is_auto_applied, OLD.max_redemptions,
      OLD.per_customer_limit, OLD.valid_from, OLD.valid_to, OLD.scope_count) THEN
    IF OLD.state <> 'draft' THEN
      RAISE EXCEPTION 'KLK.COUPON_FROZEN: % is %', OLD.coupon_ref, OLD.state;
    END IF;
    -- A changed definition is a new version, and old evidence no longer covers it.
    NEW.definition_version := OLD.definition_version + 1;
    NEW.margin_simulation_id := NULL;  NEW.margin_verdict := NULL;
  ELSIF NEW.definition_version <> OLD.definition_version THEN
    RAISE EXCEPTION 'KLK.COUPON_VERSION_DERIVED: % version is not written', OLD.coupon_ref;
  END IF;
  IF OLD.state <> 'draft' AND (NEW.margin_simulation_id, NEW.margin_verdict,
      NEW.published_by, NEW.published_at)
     IS DISTINCT FROM (OLD.margin_simulation_id, OLD.margin_verdict,
      OLD.published_by, OLD.published_at) THEN
    RAISE EXCEPTION 'KLK.COUPON_FROZEN: % is %', OLD.coupon_ref, OLD.state;
  END IF;
  PERFORM app.assert_edge('coupon', OLD.state, NEW.state, OLD.coupon_ref);
  IF OLD.state = 'draft' AND NEW.state = 'published' THEN
    IF clock_timestamp() >= NEW.valid_to THEN
      RAISE EXCEPTION 'KLK.COUPON_WINDOW_PASSED: % ended at %', OLD.coupon_ref, NEW.valid_to;
    END IF;
    IF n = 0 THEN
      RAISE EXCEPTION 'KLK.COUPON_UNSCOPED: % has no scope', OLD.coupon_ref;
    END IF;
    SELECT count(*) FILTER (WHERE scope_kind <> 'piece'),
           bool_or(scope_kind = 'catalogue')
      INTO nonpiece, has_cat FROM app.coupon_scope WHERE coupon_id = NEW.coupon_id;
    IF has_cat AND n > 1 THEN
      RAISE EXCEPTION 'KLK.SCOPE_CATALOGUE_NOT_ALONE: %', OLD.coupon_ref;
    END IF;
    IF NEW.benefit_kind = 'bundle_price' AND (nonpiece > 0 OR n < 2) THEN
      RAISE EXCEPTION 'KLK.BUNDLE_SHAPE: % names % scopes, % not pieces',
        OLD.coupon_ref, n, nonpiece;
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER coupon_guard BEFORE INSERT OR UPDATE ON app.coupon
  FOR EACH ROW EXECUTE FUNCTION app.coupon_guard();

-- The counter is born with its coupon, so an UPDATE can never miss it.
CREATE FUNCTION app.coupon_counter_birth() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_catalog AS $$
BEGIN
  INSERT INTO app.coupon_counter (coupon_id, max_redemptions, active_count)
  VALUES (NEW.coupon_id, NEW.max_redemptions, 0);
  RETURN NULL;
END $$;

CREATE TRIGGER coupon_counter_birth AFTER INSERT ON app.coupon
  FOR EACH ROW EXECUTE FUNCTION app.coupon_counter_birth();

CREATE FUNCTION app.coupon_scope_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cid uuid; st text; ref text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'KLK.SCOPE_IMMUTABLE: delete and insert instead';
  END IF;
  IF TG_OP = 'INSERT' THEN cid := NEW.coupon_id; ELSE cid := OLD.coupon_id; END IF;
  SELECT state, coupon_ref INTO st, ref FROM app.coupon WHERE coupon_id = cid FOR UPDATE;
  -- No coupon: not this guard's question. The foreign key answers it.
  IF NOT FOUND THEN
    IF TG_OP = 'INSERT' THEN RETURN NEW; ELSE RETURN OLD; END IF;
  END IF;
  IF st <> 'draft' THEN
    RAISE EXCEPTION 'KLK.COUPON_FROZEN: % is %', ref, st;
  END IF;
  IF TG_OP = 'INSERT' THEN RETURN NEW; ELSE RETURN OLD; END IF;
END $$;

CREATE TRIGGER coupon_scope_guard BEFORE INSERT OR UPDATE OR DELETE
  ON app.coupon_scope FOR EACH ROW EXECUTE FUNCTION app.coupon_scope_guard();

-- Touch the coupon so its guard re-derives scope_count and the version.
CREATE FUNCTION app.coupon_scope_touch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE app.coupon SET scope_count = scope_count WHERE coupon_id = NEW.coupon_id;
  ELSE
    UPDATE app.coupon SET scope_count = scope_count WHERE coupon_id = OLD.coupon_id;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER coupon_scope_touch AFTER INSERT OR DELETE ON app.coupon_scope
  FOR EACH ROW EXECUTE FUNCTION app.coupon_scope_touch();

CREATE FUNCTION app.coupon_redemption_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c record; o record; ref text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT state, valid_from, valid_to, coupon_ref INTO c
      FROM app.coupon WHERE coupon_id = NEW.coupon_id FOR SHARE;
    ref := COALESCE(c.coupon_ref, NEW.coupon_id::text);
    NEW.reserved_at := clock_timestamp();
    IF NEW.origin = 'applied' THEN
      IF NEW.state <> 'reserved' OR NEW.order_id IS NOT NULL THEN
        RAISE EXCEPTION 'KLK.REDEMPTION_BORN_RESERVED: an application is born reserved and unbound';
      END IF;
      IF app.coupons_suspended() THEN
        RAISE EXCEPTION 'KLK.COUPONS_SUSPENDED: consumer coupons are switched off';
      END IF;
      IF c.state IS DISTINCT FROM 'published' THEN
        RAISE EXCEPTION 'KLK.COUPON_NOT_REDEEMABLE: % is %', ref, c.state;
      END IF;
      IF NEW.reserved_at < c.valid_from OR NEW.reserved_at >= c.valid_to THEN
        RAISE EXCEPTION 'KLK.COUPON_OUT_OF_WINDOW: % runs % to %',
          ref, c.valid_from, c.valid_to;
      END IF;
      NEW.expires_at := NEW.reserved_at + interval '15 minutes';
    ELSIF NEW.origin = 'late_capture_rebind' THEN
      -- F-16: born confirmed, naming a redemption released on a payment
      -- failure that the gateway later reversed. The terms it was bound under
      -- govern; window, state and switch do not. The limits still do.
      IF NEW.state <> 'confirmed' THEN
        RAISE EXCEPTION 'KLK.REDEMPTION_BORN_CONFIRMED: a rebind is born confirmed';
      END IF;
      SELECT * INTO o FROM app.coupon_redemption
       WHERE coupon_redemption_id = NEW.rebinds_redemption_id;
      IF o.state IS DISTINCT FROM 'released'
         OR o.release_reason_code IS DISTINCT FROM 'REDEEM.PAYMENT_FAILED'
         OR o.coupon_id <> NEW.coupon_id OR o.order_id <> NEW.order_id
         OR o.buyer_principal_id <> NEW.buyer_principal_id
         OR o.cart_id <> NEW.cart_id THEN
        RAISE EXCEPTION 'KLK.REBIND_MISMATCH: % does not rebind %',
          NEW.coupon_redemption_id, NEW.rebinds_redemption_id;
      END IF;
      NEW.bound_at := NEW.reserved_at;  NEW.confirmed_at := NEW.reserved_at;
    END IF;
    RETURN NEW;
  END IF;

  ref := OLD.coupon_redemption_id::text;
  IF (NEW.coupon_redemption_id, NEW.coupon_id, NEW.benefit_kind, NEW.benefit_value,
      NEW.eligibility, NEW.scope_count, NEW.referrer_principal_id,
      NEW.buyer_principal_id, NEW.cart_id, NEW.origin, NEW.rebinds_redemption_id,
      NEW.reserved_at, NEW.currency_code, NEW.is_synthetic, NEW.recorded_at)
     IS DISTINCT FROM
     (OLD.coupon_redemption_id, OLD.coupon_id, OLD.benefit_kind, OLD.benefit_value,
      OLD.eligibility, OLD.scope_count, OLD.referrer_principal_id,
      OLD.buyer_principal_id, OLD.cart_id, OLD.origin, OLD.rebinds_redemption_id,
      OLD.reserved_at, OLD.currency_code, OLD.is_synthetic, OLD.recorded_at) THEN
    RAISE EXCEPTION 'KLK.REDEMPTION_IMMUTABLE: % holder and terms are fixed', ref;
  END IF;
  -- Bind facts are written once.
  IF OLD.order_id IS NOT NULL AND (NEW.order_id, NEW.bound_at,
      NEW.eligible_total_minor, NEW.eligible_line_count, NEW.discount_minor,
      NEW.buyer_prior_order_count, NEW.bind_pricing_rule_ref,
      NEW.bind_worst_headroom_minor, NEW.bind_worst_discount_minor, NEW.expires_at)
     IS DISTINCT FROM (OLD.order_id, OLD.bound_at,
      OLD.eligible_total_minor, OLD.eligible_line_count, OLD.discount_minor,
      OLD.buyer_prior_order_count, OLD.bind_pricing_rule_ref,
      OLD.bind_worst_headroom_minor, OLD.bind_worst_discount_minor, OLD.expires_at) THEN
    RAISE EXCEPTION 'KLK.REDEMPTION_IMMUTABLE: % is bound to its order', ref;
  END IF;
  IF OLD.payment_intent_id IS NOT NULL AND (NEW.payment_intent_id, NEW.confirmed_at)
     IS DISTINCT FROM (OLD.payment_intent_id, OLD.confirmed_at) THEN
    RAISE EXCEPTION 'KLK.REDEMPTION_IMMUTABLE: % capture is recorded', ref;
  END IF;
  PERFORM app.assert_edge('coupon_redemption', OLD.state, NEW.state, ref);

  -- Bind: checkout names the order; the timer stops.
  IF OLD.order_id IS NULL AND NEW.order_id IS NOT NULL THEN
    IF OLD.state <> 'reserved' OR NEW.state <> 'reserved' THEN
      RAISE EXCEPTION 'KLK.BIND_NOT_ALONE: bind is its own step for %', ref;
    END IF;
    IF clock_timestamp() >= OLD.expires_at THEN
      RAISE EXCEPTION 'KLK.REDEMPTION_EXPIRED: % expired at %', ref, OLD.expires_at;
    END IF;
    IF app.coupons_suspended() THEN
      RAISE EXCEPTION 'KLK.COUPONS_SUSPENDED: consumer coupons are switched off';
    END IF;
    SELECT state, coupon_ref INTO c FROM app.coupon WHERE coupon_id = OLD.coupon_id;
    IF c.state <> 'published' THEN
      RAISE EXCEPTION 'KLK.COUPON_NOT_REDEEMABLE: % is %', c.coupon_ref, c.state;
    END IF;
    NEW.bound_at := clock_timestamp();
  ELSIF OLD.order_id IS NULL AND NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
    RAISE EXCEPTION 'KLK.REDEMPTION_IMMUTABLE: % timer is not extended', ref;
  END IF;

  IF OLD.state = 'reserved' AND NEW.state = 'confirmed' THEN
    IF OLD.order_id IS NULL THEN
      RAISE EXCEPTION 'KLK.REDEMPTION_UNBOUND: % confirmed before checkout', ref;
    END IF;
    NEW.confirmed_at := clock_timestamp();
  ELSIF NEW.state = OLD.state AND NEW.payment_intent_id IS DISTINCT FROM OLD.payment_intent_id
  THEN
    RAISE EXCEPTION 'KLK.REDEMPTION_IMMUTABLE: a capture confirms %', ref;
  END IF;

  IF NEW.state = 'released' AND OLD.state <> 'released' THEN
    NEW.released_at := clock_timestamp();
    IF NEW.release_reason_code = 'REDEEM.EXPIRED'
       AND OLD.expires_at IS NOT NULL AND clock_timestamp() < OLD.expires_at THEN
      RAISE EXCEPTION 'KLK.REDEMPTION_NOT_EXPIRED: % runs to %', ref, OLD.expires_at;
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER coupon_redemption_guard BEFORE INSERT OR UPDATE
  ON app.coupon_redemption FOR EACH ROW EXECUTE FUNCTION app.coupon_redemption_guard();

-- The two limits. Increments upsert; decrements update and must find a row.
CREATE FUNCTION app.coupon_redemption_count() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_catalog AS $$
DECLARE n int;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.state IN ('reserved', 'confirmed') THEN
    UPDATE app.coupon_counter SET active_count = active_count + 1
     WHERE coupon_id = NEW.coupon_id;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 1 THEN
      RAISE EXCEPTION 'KLK.COUNTER_MISSING: coupon %', NEW.coupon_id;
    END IF;
    INSERT INTO app.coupon_customer_counter AS k
      (coupon_id, buyer_principal_id, per_customer_limit, active_count)
    SELECT NEW.coupon_id, NEW.buyer_principal_id, c.per_customer_limit, 1
      FROM app.coupon c WHERE c.coupon_id = NEW.coupon_id
    ON CONFLICT (coupon_id, buyer_principal_id)
      DO UPDATE SET active_count = k.active_count + 1;
  ELSIF TG_OP = 'UPDATE' AND OLD.state <> 'released' AND NEW.state = 'released' THEN
    UPDATE app.coupon_counter SET active_count = active_count - 1
     WHERE coupon_id = OLD.coupon_id;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 1 THEN
      RAISE EXCEPTION 'KLK.COUNTER_MISSING: coupon %', OLD.coupon_id;
    END IF;
    UPDATE app.coupon_customer_counter SET active_count = active_count - 1
     WHERE coupon_id = OLD.coupon_id AND buyer_principal_id = OLD.buyer_principal_id;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 1 THEN
      RAISE EXCEPTION 'KLK.COUNTER_MISSING: buyer row, coupon %', OLD.coupon_id;
    END IF;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER coupon_redemption_count AFTER INSERT OR UPDATE OF state
  ON app.coupon_redemption FOR EACH ROW EXECUTE FUNCTION app.coupon_redemption_count();

CREATE FUNCTION app.rule_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'KLK.RULE_BORN_ACTIVE: version % is born draft', NEW.version_no;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'draft' AND (NEW.body, NEW.effective_from, NEW.rule_set,
      NEW.version_no, NEW.created_by, NEW.approved_by)
     IS DISTINCT FROM (OLD.body, OLD.effective_from, OLD.rule_set,
      OLD.version_no, OLD.created_by, OLD.approved_by) THEN
    RAISE EXCEPTION 'KLK.RULE_FROZEN: version % is %', OLD.version_no, OLD.status;
  END IF;
  IF OLD.status = 'superseded' AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'KLK.RULE_FROZEN: version % is superseded', OLD.version_no;
  END IF;
  IF OLD.status = 'active' AND NEW.status = 'draft' THEN
    RAISE EXCEPTION 'KLK.RULE_FROZEN: version % cannot return to draft', OLD.version_no;
  END IF;
  IF OLD.status = 'draft' AND NEW.status = 'active' AND NOT EXISTS (
       SELECT 1 FROM app.margin_simulation s
        WHERE s.rule_version_id = NEW.rule_version_id AND s.verdict = 'pass') THEN
    RAISE EXCEPTION 'KLK.TIERS_UNSIMULATED: version % has no passing simulation',
      NEW.version_no;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER rule_version_guard BEFORE INSERT OR UPDATE ON app.rule_version
  FOR EACH ROW EXECUTE FUNCTION app.rule_version_guard();

CREATE FUNCTION app.theme_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'draft' THEN
      RAISE EXCEPTION 'KLK.THEME_BORN_READY: % is born draft', NEW.theme_ref;
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.theme_id, NEW.theme_ref, NEW.created_by, NEW.created_at, NEW.is_synthetic)
     IS DISTINCT FROM (OLD.theme_id, OLD.theme_ref, OLD.created_by, OLD.created_at,
     OLD.is_synthetic)
     OR (OLD.state = 'ready' AND (NEW.name, NEW.tokens, NEW.tokens_schema_version,
         NEW.readied_by, NEW.readied_at) IS DISTINCT FROM (OLD.name, OLD.tokens,
         OLD.tokens_schema_version, OLD.readied_by, OLD.readied_at)) THEN
    RAISE EXCEPTION 'KLK.THEME_FROZEN: % is %', OLD.theme_ref, OLD.state;
  END IF;
  PERFORM app.assert_edge('theme', OLD.state, NEW.state, OLD.theme_ref);
  RETURN NEW;
END $$;

CREATE TRIGGER theme_guard BEFORE INSERT OR UPDATE ON app.theme
  FOR EACH ROW EXECUTE FUNCTION app.theme_guard();

CREATE FUNCTION app.schedule_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE m text := TG_ARGV[0]; born text := TG_ARGV[1];
        k text; o jsonb; n jsonb; mut text[];
BEGIN
  n := to_jsonb(NEW);
  IF TG_OP = 'INSERT' THEN
    IF n ->> 'state' <> born THEN
      RAISE EXCEPTION 'KLK.SCHEDULE_BORN: % is born %', m, born;
    END IF;
    IF (n ->> 'ends_at')::timestamptz <= clock_timestamp() THEN
      RAISE EXCEPTION 'KLK.SCHEDULE_IN_PAST: % window has already ended', m;
    END IF;
    RETURN NEW;
  END IF;
  o := to_jsonb(OLD);
  -- Only the lifecycle columns may move; a window shown is a window kept.
  mut := ARRAY['state', 'activated_by', 'activated_at', 'cancelled_by',
               'cancelled_at', 'cancel_reason_code', 'scheduled_by', 'scheduled_at',
               'theme_state'];
  IF m = 'banner' AND o ->> 'state' = 'draft' THEN
    mut := mut || ARRAY['slot', 'locale', 'headline', 'body', 'image_asset_id',
                        'link_kind', 'link_target_id', 'starts_at', 'ends_at'];
  END IF;
  FOR k IN SELECT jsonb_object_keys(n) LOOP
    IF NOT (k = ANY (mut)) AND (n -> k) IS DISTINCT FROM (o -> k) THEN
      RAISE EXCEPTION 'KLK.SCHEDULE_IMMUTABLE: % of % is fixed', k, m;
    END IF;
  END LOOP;
  PERFORM app.assert_edge(m, o ->> 'state', n ->> 'state', m);
  IF m = 'theme_schedule' AND o ->> 'state' = 'scheduled' AND n ->> 'state' = 'active'
     AND NOT (clock_timestamp() >= (o ->> 'starts_at')::timestamptz
              AND clock_timestamp() < (o ->> 'ends_at')::timestamptz) THEN
    RAISE EXCEPTION 'KLK.SCHEDULE_NOT_DUE: activation outside % to %',
      o ->> 'starts_at', o ->> 'ends_at';
  END IF;
  -- Revision 1.1: a banner is scheduled with an image only if Media approved
  -- that image for this banner and has not since withdrawn or erased it.
  IF m = 'banner' AND o ->> 'state' = 'draft' AND n ->> 'state' = 'scheduled'
     AND n ->> 'image_asset_id' IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM app.banner_asset a
                      WHERE a.asset_id = (n ->> 'image_asset_id')::uuid
                        AND a.banner_id = (n ->> 'banner_id')::uuid
                        AND a.state = 'approved') THEN
    RAISE EXCEPTION 'KLK.BANNER_IMAGE_NOT_APPROVED: % for banner %',
      n ->> 'image_asset_id', n ->> 'banner_id';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER theme_schedule_guard BEFORE INSERT OR UPDATE ON app.theme_schedule
  FOR EACH ROW EXECUTE FUNCTION app.schedule_guard('theme_schedule', 'scheduled');
CREATE TRIGGER banner_guard BEFORE INSERT OR UPDATE ON app.banner
  FOR EACH ROW EXECUTE FUNCTION app.schedule_guard('banner', 'draft');
CREATE TRIGGER collection_feature_guard BEFORE INSERT OR UPDATE ON app.collection_feature
  FOR EACH ROW EXECUTE FUNCTION app.schedule_guard('collection_feature', 'scheduled');

-- Revision 1.1: born approved; the asset, its banner and each recorded
-- decision are fixed; the state moves only along campaign_transition.
CREATE FUNCTION app.banner_asset_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'approved' THEN
      RAISE EXCEPTION 'KLK.BANNER_ASSET_BORN: asset % is born approved', NEW.asset_id;
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.asset_id, NEW.banner_id, NEW.approved_event_id, NEW.approved_at)
       IS DISTINCT FROM (OLD.asset_id, OLD.banner_id, OLD.approved_event_id,
                         OLD.approved_at)
     OR (OLD.withdrawn_event_id IS NOT NULL
         AND (NEW.withdrawn_event_id, NEW.withdrawn_at)
             IS DISTINCT FROM (OLD.withdrawn_event_id, OLD.withdrawn_at))
     OR (OLD.erased_event_id IS NOT NULL
         AND (NEW.erased_event_id, NEW.erased_at)
             IS DISTINCT FROM (OLD.erased_event_id, OLD.erased_at)) THEN
    RAISE EXCEPTION 'KLK.BANNER_ASSET_IMMUTABLE: asset % records what Media decided',
      OLD.asset_id;
  END IF;
  PERFORM app.assert_edge('banner_asset', OLD.state, NEW.state, OLD.asset_id::text);
  RETURN NEW;
END $$;
CREATE TRIGGER banner_asset_guard BEFORE INSERT OR UPDATE ON app.banner_asset
  FOR EACH ROW EXECUTE FUNCTION app.banner_asset_guard();

CREATE TRIGGER margin_simulation_ao BEFORE UPDATE OR DELETE ON app.margin_simulation
  FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();
CREATE TRIGGER campaign_transition_ro BEFORE INSERT OR UPDATE OR DELETE
  ON app.campaign_transition FOR EACH STATEMENT EXECUTE FUNCTION app.deny_mutation();

-- 11 · Outbox and processed_event (DM-00 §15, revision 1.6 form) -------
CREATE TABLE app.outbox (
  outbox_id      bigint      GENERATED ALWAYS AS IDENTITY,
  event_id       uuid        NOT NULL,   -- the consumer's dedup key (§16)
  aggregate_type text        NOT NULL,
  aggregate_id   text        NOT NULL,   -- display ID = Kafka partition key (§6)
  event_type     text        NOT NULL,
  event_version  integer     NOT NULL DEFAULT 1,
  topic          text        NOT NULL,
  envelope       jsonb       NOT NULL,   -- the complete §16 envelope, ready to publish
  status         text        NOT NULL DEFAULT 'unsent',
  attempt_count  integer     NOT NULL DEFAULT 0,
  last_error     text        NULL,
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at        timestamptz NULL,
  CONSTRAINT outbox_pk PRIMARY KEY (outbox_id),
  CONSTRAINT outbox_event_uq UNIQUE (event_id),
  CONSTRAINT outbox_status CHECK (status IN ('unsent','sent','parked')),
  CONSTRAINT outbox_sent_at CHECK ((status = 'sent') = (sent_at IS NOT NULL))
);

-- Revision 1.1: and the audit topic, for AuditRecorded alone (DM-00 2.2 §15);
-- revision 1.0's closed rule refused the one event every service must write.
ALTER TABLE app.outbox
  ADD CONSTRAINT outbox_campaign_topic CHECK (
    topic = 'kalakar.demand.campaign.v1'
    OR (topic = 'kalakar.platform.audit.v1'
        AND event_type = 'AuditRecorded' AND aggregate_type = 'audit_record'
        AND aggregate_id ~ '^audit_[0-7][0-9A-HJKMNP-TV-Z]{25}$')),
  -- The audit topic is outbox_campaign_topic's question; the next two decline it.
  ADD CONSTRAINT outbox_event_vocabulary CHECK (
    topic <> 'kalakar.demand.campaign.v1'
    OR event_type IN ('CouponPublished',
    'RedemptionReserved', 'RedemptionConfirmed', 'RedemptionReleased',
    'ThemeActivated')),
  ADD CONSTRAINT outbox_coupon_events_keyed_by_coupon
    CHECK (topic <> 'kalakar.demand.campaign.v1' OR event_type = 'ThemeActivated'
    OR (aggregate_type = 'coupon'
        AND aggregate_id ~ '^coupon_[0-7][0-9A-HJKMNP-TV-Z]{25}$')),
  ADD CONSTRAINT outbox_theme_events_keyed_by_theme
    CHECK (event_type <> 'ThemeActivated'
    OR (aggregate_type = 'theme'
        AND aggregate_id ~ '^theme_[0-7][0-9A-HJKMNP-TV-Z]{25}$'));

CREATE INDEX outbox_sweep ON app.outbox (aggregate_id, outbox_id) WHERE status = 'unsent';

CREATE FUNCTION app.uuidv7_floor(ts timestamptz) RETURNS uuid
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT (substr(h, 1, 8) || '-' || substr(h, 9, 4)
          || '-0000-0000-000000000000')::uuid
    FROM (SELECT lpad(to_hex((extract(epoch FROM ts) * 1000)::bigint), 12, '0')
            AS h) x
$$;

CREATE TABLE app.processed_event (
  consumer_group text        COLLATE "C" NOT NULL,
  event_id       uuid        NOT NULL,
  topic          text        COLLATE "C" NOT NULL,
  processed_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT processed_event_pk PRIMARY KEY (consumer_group, event_id),
  CONSTRAINT processed_event_uuidv7 CHECK (substr(event_id::text, 15, 1) = '7'),
  -- Revision 1.1 (DM-07 1.1's rule): the three topics this service consumes, so
  -- a subscription to a misnamed topic fails at its first event.
  CONSTRAINT processed_event_topic_consumed CHECK (topic IN
    ('kalakar.money.payment.v1', 'kalakar.demand.order.v1',
     'kalakar.platform.media.v1'))
) PARTITION BY RANGE (event_id);

-- Revision 1.1: July 2026 to December 2027. Revision 1.0's factory ended in
-- June 2027, so from 1 July 2027 every consumer insert would have failed with
-- "no partition found". A scheduled migration adds each month ahead, and
-- pages when the newest bound is within sixty days.
DO $$ DECLARE m date; n text; BEGIN
  FOR m IN SELECT generate_series(date '2026-07-01', date '2027-12-01',
                                  interval '1 month')::date LOOP
    n := 'processed_event_' || to_char(m, 'YYYY_MM');
    EXECUTE format('CREATE TABLE app.%I PARTITION OF app.processed_event
      FOR VALUES FROM (%L) TO (%L)', n,
      app.uuidv7_floor((m::text || ' 00:00:00+05:30')::timestamptz),
      app.uuidv7_floor(((m + interval '1 month')::date::text
                        || ' 00:00:00+05:30')::timestamptz));
  END LOOP; END $$;

-- DM-00 §11's naming block: partition indexes take the family's names.
DO $$ DECLARE p record; nm text; BEGIN
  FOR p IN
    SELECT ci.relname AS child_index, cp.relname AS parent_index,
           ct.relname AS child_table
      FROM pg_inherits ix
      JOIN pg_class ci ON ci.oid = ix.inhrelid
      JOIN pg_class cp ON cp.oid = ix.inhparent
      JOIN pg_index i  ON i.indexrelid = ci.oid
      JOIN pg_class ct ON ct.oid = i.indrelid
     WHERE cp.relnamespace = 'app'::regnamespace
       AND cp.relname LIKE 'processed_event' || '%'
       AND ci.relname ~ '(_idx|_pkey|_key)$'
  LOOP
    nm := p.child_table || '_' || regexp_replace(p.parent_index, '^processed_event_', '');
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', p.child_index, nm);
  END LOOP;
END $$;

-- 12 · Indexes, each named for its question ------------------------------
CREATE UNIQUE INDEX coupon_redemption_one_live_per_cart
  ON app.coupon_redemption (cart_id) WHERE state <> 'released';
CREATE UNIQUE INDEX coupon_redemption_one_live_per_order
  ON app.coupon_redemption (order_id) WHERE state <> 'released' AND order_id IS NOT NULL;
CREATE UNIQUE INDEX coupon_redemption_rebound_once
  ON app.coupon_redemption (rebinds_redemption_id) WHERE rebinds_redemption_id IS NOT NULL;
CREATE INDEX coupon_redemption_expiry
  ON app.coupon_redemption (expires_at) WHERE state = 'reserved' AND order_id IS NULL;
CREATE INDEX coupon_redemption_by_order ON app.coupon_redemption (order_id);
CREATE INDEX coupon_redemption_by_coupon
  ON app.coupon_redemption (coupon_id, reserved_at);
CREATE INDEX coupon_auto_applied_live ON app.coupon (valid_from, valid_to)
  WHERE state = 'published' AND is_auto_applied;
CREATE INDEX coupon_scope_by_target ON app.coupon_scope (scope_kind, target_id);
CREATE INDEX margin_simulation_by_coupon
  ON app.margin_simulation (coupon_id, definition_version);
CREATE INDEX margin_simulation_by_rule_version
  ON app.margin_simulation (rule_version_id);
CREATE INDEX theme_schedule_due ON app.theme_schedule (starts_at)
  WHERE state = 'scheduled';
CREATE INDEX banner_asset_by_banner ON app.banner_asset (banner_id);

-- 13 · ENABLE ALWAYS: a replica-mode session does not switch a guard off --
ALTER TABLE app.coupon ENABLE ALWAYS TRIGGER coupon_guard;
ALTER TABLE app.coupon ENABLE ALWAYS TRIGGER coupon_counter_birth;
ALTER TABLE app.coupon_scope ENABLE ALWAYS TRIGGER coupon_scope_guard;
ALTER TABLE app.coupon_scope ENABLE ALWAYS TRIGGER coupon_scope_touch;
ALTER TABLE app.coupon_redemption ENABLE ALWAYS TRIGGER coupon_redemption_guard;
ALTER TABLE app.coupon_redemption ENABLE ALWAYS TRIGGER coupon_redemption_count;
ALTER TABLE app.rule_version ENABLE ALWAYS TRIGGER rule_version_guard;
ALTER TABLE app.theme ENABLE ALWAYS TRIGGER theme_guard;
ALTER TABLE app.theme_schedule ENABLE ALWAYS TRIGGER theme_schedule_guard;
ALTER TABLE app.banner ENABLE ALWAYS TRIGGER banner_guard;
ALTER TABLE app.collection_feature ENABLE ALWAYS TRIGGER collection_feature_guard;
ALTER TABLE app.margin_simulation ENABLE ALWAYS TRIGGER margin_simulation_ao;
ALTER TABLE app.campaign_transition ENABLE ALWAYS TRIGGER campaign_transition_ro;
ALTER TABLE app.banner_asset ENABLE ALWAYS TRIGGER banner_asset_guard;

-- 14 · Grants (DM-00 §11) ---------------------------------------------------
GRANT SELECT ON app.campaign_transition TO kalakar_campaign_app;
GRANT SELECT ON app.kill_switch TO kalakar_campaign_app;
GRANT UPDATE (is_engaged, engaged_reason, changed_by, changed_at)
  ON app.kill_switch TO kalakar_campaign_app;
GRANT SELECT, INSERT, UPDATE ON app.coupon TO kalakar_campaign_app;
GRANT SELECT, INSERT, DELETE ON app.coupon_scope TO kalakar_campaign_app;
GRANT SELECT ON app.coupon_counter, app.coupon_customer_counter TO kalakar_campaign_app;
GRANT SELECT, INSERT ON app.margin_simulation TO kalakar_campaign_app;
GRANT SELECT, INSERT, UPDATE ON app.coupon_redemption TO kalakar_campaign_app;
GRANT SELECT, INSERT, UPDATE ON app.rule_version TO kalakar_campaign_app;
GRANT SELECT, INSERT, UPDATE ON app.theme, app.theme_schedule, app.banner,
  app.collection_feature, app.banner_asset TO kalakar_campaign_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.outbox TO kalakar_campaign_app;
GRANT SELECT, INSERT ON app.processed_event TO kalakar_campaign_app;
GRANT EXECUTE ON FUNCTION app.coupons_suspended(), app.uuidv7_floor(timestamptz),
  app.assert_edge(text, text, text, text), app.tokens_are_inert(jsonb),
  app.volume_tiers_well_formed(jsonb) TO kalakar_campaign_app;
REVOKE UPDATE, DELETE, TRUNCATE ON app.margin_simulation
  FROM PUBLIC, kalakar_campaign_app, kalakar_campaign_migrator;

RESET ROLE;
