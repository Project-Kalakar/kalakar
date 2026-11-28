-- DM-13 Corporate · SVC-14 · kalakar_corporate · revision 1.1
-- Instantiates DM-00 revision 2.4 (1.0 instantiated 1.8). Revision 1.1:
-- processed_event has partitions to December 2027 (1.0's ran out on 1 January
-- 2027); the outbox carries this service's own AuditRecorded, keyed by IDs that
-- decode; a quote version pins the volume-tier rule it was priced under; an
-- earmark cites the stock movements that hold and release its lot (DM-09 1.1);
-- a production run names its commission by UUIDv7; and an order cannot be
-- confirmed on or after its own deadline (DM-18 §07, §15).
-- Executed against PostgreSQL 16 in an empty database, as a superuser.
-- Every table is created under SET ROLE, so the owner is a role that cannot log in.

CREATE ROLE kalakar_corporate_owner NOLOGIN;
CREATE ROLE kalakar_corporate_migrator LOGIN NOINHERIT;
CREATE ROLE kalakar_corporate_app LOGIN NOINHERIT;
GRANT kalakar_corporate_owner TO kalakar_corporate_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE SCHEMA app AUTHORIZATION kalakar_corporate_owner;
GRANT USAGE ON SCHEMA app TO kalakar_corporate_app;

SET ROLE kalakar_corporate_owner;

-- ===================================================================== §03
-- T-13.01 · the four machines as data. The app reads; it cannot add an edge.
CREATE TABLE app.corporate_transition (
  machine     text COLLATE "C" NOT NULL,
  from_state  text COLLATE "C" NOT NULL,
  to_state    text COLLATE "C" NOT NULL,
  CONSTRAINT corporate_transition_pk PRIMARY KEY (machine, from_state, to_state),
  CONSTRAINT corporate_transition_machine CHECK (machine IN ('quote',
    'corporate_order', 'corporate_allocation', 'corporate_delivery', 'sample_kit')),
  CONSTRAINT corporate_transition_not_a_loop CHECK (from_state <> to_state)
);
INSERT INTO app.corporate_transition (machine, from_state, to_state) VALUES
  ('quote', 'requested', 'issued'),          ('quote', 'requested', 'withdrawn'),
  ('quote', 'issued', 'accepted'),           ('quote', 'issued', 'declined'),
  ('quote', 'issued', 'expired'),            ('quote', 'issued', 'withdrawn'),
  ('corporate_order', 'confirmed', 'advance_received'),
  ('corporate_order', 'advance_received', 'assembling'),
  ('corporate_order', 'assembling', 'dispatched'),
  ('corporate_order', 'dispatched', 'delivered'),
  ('corporate_order', 'delivered', 'closed'),
  ('corporate_order', 'confirmed', 'cancelled'),
  ('corporate_order', 'advance_received', 'cancelled'),
  ('corporate_order', 'assembling', 'cancelled'),
  ('corporate_allocation', 'awaiting_confirmation', 'confirmed'),
  ('corporate_allocation', 'awaiting_confirmation', 'superseded'),
  ('corporate_allocation', 'awaiting_confirmation', 'released'),
  ('corporate_allocation', 'confirmed', 'superseded'),
  ('corporate_allocation', 'confirmed', 'released'),
  ('corporate_delivery', 'preparing', 'dispatched'),
  ('corporate_delivery', 'preparing', 'cancelled'),
  ('corporate_delivery', 'dispatched', 'delivered'),
  ('corporate_delivery', 'dispatched', 'failed'),
  ('sample_kit', 'prepared', 'sent'),        ('sample_kit', 'prepared', 'cancelled'),
  ('sample_kit', 'sent', 'returned'),        ('sample_kit', 'sent', 'retained')
ON CONFLICT DO NOTHING;

-- One edge check for every guard: an unlisted move is refused by name.
CREATE FUNCTION app.assert_edge(p_machine text, p_from text, p_to text, p_ref text)
RETURNS void LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF p_from = p_to THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.corporate_transition t
                  WHERE t.machine = p_machine AND t.from_state = p_from) THEN
    RAISE EXCEPTION 'KLK.%_TERMINAL: % is %', upper(p_machine), p_ref, p_from;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app.corporate_transition t
                  WHERE t.machine = p_machine AND t.from_state = p_from
                    AND t.to_state = p_to) THEN
    RAISE EXCEPTION 'KLK.%_TRANSITION: % -> % for %',
      upper(p_machine), p_from, p_to, p_ref;
  END IF;
END $$;

-- T-13.02 · DM-00 §19's primitive, verbatim, with this service's namespace.
CREATE TABLE app.rule_version (
  rule_version_id uuid        NOT NULL,
  rule_set        text        NOT NULL,
  version_no      integer     NOT NULL,
  effective_from  timestamptz NOT NULL,
  effective_to    timestamptz NULL,
  body            jsonb       NOT NULL,
  status          text        NOT NULL DEFAULT 'draft',
  created_by      text        NOT NULL,
  approved_by     text        NULL,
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
  ) WHERE (status <> 'draft'),
  -- Local: this service's namespace, and the one body shape it reads.
  CONSTRAINT rule_version_namespace CHECK (rule_set = 'corporate.self_serve_ceiling'),
  CONSTRAINT rule_version_ceiling_body CHECK (
    jsonb_typeof(body -> 'ceiling_minor') = 'string'
    AND (body ->> 'ceiling_minor') ~ '^[1-9][0-9]*00$')
);
-- No version is seeded. D-24 names a ceiling and no source gives its figure.

-- ===================================================================== §04
-- GSTIN check digit (DM-00 §05). Declines what is not its own question: a
-- string of the wrong shape is the format CHECK's to refuse, not this one's.
CREATE FUNCTION app.gstin_checksum_ok(g text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE cs constant text := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  s int := 0; v int;
BEGIN
  IF g IS NULL OR g !~ '^[0-9A-Z]{15}$' THEN RETURN true; END IF;
  FOR i IN 1..14 LOOP
    v := (strpos(cs, substr(g, i, 1)) - 1) * (CASE WHEN i % 2 = 0 THEN 2 ELSE 1 END);
    s := s + v / 36 + v % 36;
  END LOOP;
  RETURN substr(cs, (36 - s % 36) % 36 + 1, 1) = substr(g, 15, 1);
END $$;

-- T-13.03 · corporate_account — a company, never a person (v1)
CREATE TABLE app.corporate_account (
  corporate_account_id uuid        NOT NULL,
  account_ref          text        COLLATE "C" NOT NULL,
  legal_name           text        COLLATE "en-IN-x-icu" NOT NULL,
  entity_kind          text        COLLATE "C" NOT NULL,
  pipeline_stage       text        COLLATE "C" NOT NULL DEFAULT 'lead',
  owner_principal_id   uuid        NOT NULL,  -- cross-service → SVC-01, no FK
  is_synthetic         boolean     NOT NULL DEFAULT false,
  created_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT corporate_account_pk PRIMARY KEY (corporate_account_id),
  CONSTRAINT corporate_account_ref_uq UNIQUE (account_ref),
  CONSTRAINT corporate_account_ref_format
    CHECK (account_ref ~ '^corp_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  CONSTRAINT corporate_account_name_present CHECK (length(btrim(legal_name)) > 0),
  CONSTRAINT corporate_account_entity_kind CHECK (entity_kind IN ('company', 'llp',
    'partnership', 'trust', 'society', 'government', 'proprietorship')),
  -- A sole proprietor's legal name is a person's name. v1 does not hold one in
  -- the clear; admitting them is a vault-token column and this CHECK dropped.
  CONSTRAINT corporate_account_not_a_person_v1
    CHECK (entity_kind <> 'proprietorship'),
  -- Outreach stages, not a machine: a lost lead is legitimately re-approached.
  CONSTRAINT corporate_account_stage CHECK (pipeline_stage IN ('lead', 'contacted',
    'sample_sent', 'negotiating', 'customer', 'dormant', 'lost'))
);

-- T-13.04 · corporate_contact — three vault tokens and a blind index
CREATE TABLE app.corporate_contact (
  corporate_contact_id uuid        NOT NULL,
  corporate_account_id uuid        NOT NULL,
  principal_id         uuid        NULL,      -- cross-service → SVC-01, no FK
  name_token           text        COLLATE "C" NOT NULL,
  email_token          text        COLLATE "C" NOT NULL,
  email_bidx_v1        bytea       NULL,      -- computed by the vault
  phone_token          text        COLLATE "C" NULL,
  contact_role         text        COLLATE "C" NOT NULL,
  status               text        COLLATE "C" NOT NULL DEFAULT 'active',
  created_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT corporate_contact_pk PRIMARY KEY (corporate_contact_id),
  CONSTRAINT corporate_contact_account_pin_uq
    UNIQUE (corporate_contact_id, corporate_account_id),
  CONSTRAINT corporate_contact_account_fk FOREIGN KEY (corporate_account_id)
    REFERENCES app.corporate_account (corporate_account_id),
  CONSTRAINT corporate_contact_token_shape CHECK (
    name_token ~ '^tok_[0-9A-HJKMNP-TV-Z]{26}$'
    AND email_token ~ '^tok_[0-9A-HJKMNP-TV-Z]{26}$'
    AND (phone_token IS NULL OR phone_token ~ '^tok_[0-9A-HJKMNP-TV-Z]{26}$')),
  CONSTRAINT corporate_contact_bidx_length
    CHECK (email_bidx_v1 IS NULL OR octet_length(email_bidx_v1) = 32),
  CONSTRAINT corporate_contact_role CHECK (contact_role IN
    ('procurement', 'approver', 'finance', 'recipient')),
  CONSTRAINT corporate_contact_status CHECK (status IN ('active', 'departed'))
);
CREATE UNIQUE INDEX corporate_contact_email_once ON app.corporate_contact
  (corporate_account_id, email_bidx_v1) WHERE email_bidx_v1 IS NOT NULL;

-- T-13.05 · corporate_site — where a hamper goes, and whose GSTIN it bills
CREATE TABLE app.corporate_site (
  corporate_site_id    uuid        NOT NULL,
  corporate_account_id uuid        NOT NULL,
  address_token        text        COLLATE "C" NOT NULL,  -- vault: lines, attention
  pincode              text        COLLATE "C" NOT NULL,  -- a postal area
  state_code           text        COLLATE "C" NOT NULL,  -- GST state code
  gstin                text        COLLATE "C" NULL,      -- a company's registration
  status               text        COLLATE "C" NOT NULL DEFAULT 'active',
  created_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT corporate_site_pk PRIMARY KEY (corporate_site_id),
  CONSTRAINT corporate_site_account_pin_uq
    UNIQUE (corporate_site_id, corporate_account_id),
  CONSTRAINT corporate_site_gstin_pin_uq
    UNIQUE (corporate_site_id, corporate_account_id, gstin),
  CONSTRAINT corporate_site_account_fk FOREIGN KEY (corporate_account_id)
    REFERENCES app.corporate_account (corporate_account_id),
  CONSTRAINT corporate_site_token_shape
    CHECK (address_token ~ '^tok_[0-9A-HJKMNP-TV-Z]{26}$'),
  CONSTRAINT corporate_site_pincode_shape CHECK (pincode ~ '^[1-9][0-9]{5}$'),
  CONSTRAINT corporate_site_state_code_shape
    CHECK (state_code ~ '^(0[1-9]|[12][0-9]|3[0-8])$'),
  CONSTRAINT corporate_site_gstin_format CHECK (gstin IS NULL
    OR gstin ~ '^(0[1-9]|[12][0-9]|3[0-8])[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]{3}$'),
  CONSTRAINT corporate_site_gstin_checksum CHECK (app.gstin_checksum_ok(gstin)),
  -- A registration belongs to one state; a site in Haryana bills a 06 GSTIN.
  CONSTRAINT corporate_site_gstin_in_state
    CHECK (gstin IS NULL OR left(gstin, 2) = state_code),
  -- Characters 3–12 are a PAN, and a P in its fourth place is an individual.
  CONSTRAINT corporate_site_gstin_not_a_person_v1
    CHECK (gstin IS NULL OR substr(gstin, 6, 1) <> 'P'),
  CONSTRAINT corporate_site_status CHECK (status IN ('active', 'retired'))
);

-- T-13.06 · hamper_definition — a tier, a packing spec, a brand
CREATE TABLE app.hamper_definition (
  hamper_definition_id     uuid        NOT NULL,
  corporate_account_id     uuid        NOT NULL,
  title                    text        NOT NULL,
  tier                     integer     NOT NULL,
  packing_spec_version_id  uuid        NOT NULL,  -- cross-service → SVC-12, no FK
  logo_asset_id            uuid        NULL,      -- cross-service → SVC-07, no FK
  card_text                text        NULL,      -- the company's copy
  status                   text        COLLATE "C" NOT NULL DEFAULT 'draft',
  supersedes_definition_id uuid        NULL,
  created_at               timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT hamper_definition_pk PRIMARY KEY (hamper_definition_id),
  CONSTRAINT hamper_definition_account_pin_uq
    UNIQUE (hamper_definition_id, corporate_account_id),
  CONSTRAINT hamper_definition_account_fk FOREIGN KEY (corporate_account_id)
    REFERENCES app.corporate_account (corporate_account_id),
  CONSTRAINT hamper_definition_supersedes_fk
    FOREIGN KEY (supersedes_definition_id, corporate_account_id)
    REFERENCES app.hamper_definition (hamper_definition_id, corporate_account_id),
  CONSTRAINT hamper_definition_title_present
    CHECK (title IS NOT NULL AND length(btrim(title)) > 0),
  -- Blueprint §10 and F-09: three tiers. Named by number; no source names them.
  CONSTRAINT hamper_definition_tier CHECK (tier BETWEEN 1 AND 3),
  CONSTRAINT hamper_definition_status
    CHECK (status IN ('draft', 'active', 'retired')),
  CONSTRAINT hamper_definition_not_self
    CHECK (supersedes_definition_id <> hamper_definition_id)
);

-- T-13.07 · hamper_component — the BOM. A coefficient, never a stock count.
CREATE TABLE app.hamper_component (
  hamper_component_id  uuid        NOT NULL,
  hamper_definition_id uuid        NOT NULL,
  component_no         integer     NOT NULL,
  component_kind       text        COLLATE "C" NOT NULL,
  craft_id             uuid        NULL,      -- cross-service → SVC-05, no FK
  sibling_set_id       uuid        NULL,      -- cross-service → SVC-03, no FK
  supply_item_id       uuid        NULL,      -- cross-service → SVC-12, no FK
  description          text        NOT NULL,
  units_per_hamper     integer     NOT NULL,
  CONSTRAINT hamper_component_pk PRIMARY KEY (hamper_component_id),
  CONSTRAINT hamper_component_no_uq UNIQUE (hamper_definition_id, component_no),
  CONSTRAINT hamper_component_kind_pin_uq
    UNIQUE (hamper_component_id, hamper_definition_id, component_kind),
  CONSTRAINT hamper_component_definition_fk FOREIGN KEY (hamper_definition_id)
    REFERENCES app.hamper_definition (hamper_definition_id),
  CONSTRAINT hamper_component_kind CHECK (component_kind IN ('craft', 'supply')),
  -- D-05: a craft component names a craft and resolves to pieces; a supply
  -- component names a SupplyItem and resolves to lots. Never both.
  CONSTRAINT hamper_component_craft_shape CHECK (component_kind <> 'craft'
    OR (craft_id IS NOT NULL AND supply_item_id IS NULL)),
  CONSTRAINT hamper_component_supply_shape CHECK (component_kind <> 'supply'
    OR (supply_item_id IS NOT NULL AND craft_id IS NULL AND sibling_set_id IS NULL)),
  CONSTRAINT hamper_component_no_positive CHECK (component_no >= 1),
  CONSTRAINT hamper_component_units_positive CHECK (units_per_hamper >= 1),
  CONSTRAINT hamper_component_described
    CHECK (description IS NOT NULL AND length(btrim(description)) > 0)
);

-- A definition is drafted, then frozen: a quote that cited it must keep
-- meaning what the buyer read. A changed hamper is a new definition.
CREATE FUNCTION app.hamper_definition_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'KLK.DEFINITION_BIRTH: a definition is born draft, not %',
        NEW.status;
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'KLK.DEFINITION_FROZEN: % is %', OLD.hamper_definition_id,
        OLD.status;
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'retired'
     OR (OLD.status = 'active' AND NEW.status NOT IN ('active', 'retired'))
     OR (OLD.status <> 'draft' AND (to_jsonb(NEW) - 'status')
                                   IS DISTINCT FROM (to_jsonb(OLD) - 'status')) THEN
    RAISE EXCEPTION 'KLK.DEFINITION_FROZEN: % is %', OLD.hamper_definition_id,
      OLD.status;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER hamper_definition_guard
  BEFORE INSERT OR UPDATE OR DELETE ON app.hamper_definition
  FOR EACH ROW EXECUTE FUNCTION app.hamper_definition_guard();

CREATE FUNCTION app.hamper_component_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE d uuid; s text;
BEGIN
  IF TG_OP = 'DELETE' THEN d := OLD.hamper_definition_id;
  ELSE d := NEW.hamper_definition_id; END IF;
  SELECT status INTO s FROM app.hamper_definition WHERE hamper_definition_id = d;
  IF s IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'KLK.DEFINITION_FROZEN: % is %', d, s;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.hamper_definition_id <> NEW.hamper_definition_id THEN
    SELECT status INTO s FROM app.hamper_definition
     WHERE hamper_definition_id = OLD.hamper_definition_id;
    IF s IS DISTINCT FROM 'draft' THEN
      RAISE EXCEPTION 'KLK.DEFINITION_FROZEN: % is %', OLD.hamper_definition_id, s;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER hamper_component_guard
  BEFORE INSERT OR UPDATE OR DELETE ON app.hamper_component
  FOR EACH ROW EXECUTE FUNCTION app.hamper_component_guard();

-- T-13.08 · sample_kit — what was sent to a prospect, and what came of it
CREATE TABLE app.sample_kit (
  sample_kit_id        uuid        NOT NULL,
  corporate_account_id uuid        NOT NULL,
  hamper_definition_id uuid        NOT NULL,
  recipient_contact_id uuid        NOT NULL,
  state                text        COLLATE "C" NOT NULL DEFAULT 'prepared',
  sent_at              timestamptz NULL,
  closed_at            timestamptz NULL,
  close_reason_code    text        COLLATE "C" NULL,
  CONSTRAINT sample_kit_pk PRIMARY KEY (sample_kit_id),
  CONSTRAINT sample_kit_definition_fk
    FOREIGN KEY (hamper_definition_id, corporate_account_id)
    REFERENCES app.hamper_definition (hamper_definition_id, corporate_account_id),
  CONSTRAINT sample_kit_recipient_fk
    FOREIGN KEY (recipient_contact_id, corporate_account_id)
    REFERENCES app.corporate_contact (corporate_contact_id, corporate_account_id),
  CONSTRAINT sample_kit_state CHECK (state IN
    ('prepared', 'sent', 'returned', 'retained', 'cancelled')),
  CONSTRAINT sample_kit_sent_has_time CHECK (state NOT IN
    ('sent', 'returned', 'retained') OR sent_at IS NOT NULL),
  CONSTRAINT sample_kit_closed_is_explained CHECK (state NOT IN
    ('returned', 'retained', 'cancelled')
    OR (closed_at IS NOT NULL AND close_reason_code IS NOT NULL)),
  CONSTRAINT sample_kit_open_is_unexplained CHECK (state NOT IN ('prepared', 'sent')
    OR (closed_at IS NULL AND close_reason_code IS NULL)),
  CONSTRAINT sample_kit_reason_format
    CHECK (close_reason_code ~ '^SAMPLE\.[A-Z_]+$')
);

CREATE FUNCTION app.sample_kit_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'prepared' THEN
      RAISE EXCEPTION 'KLK.SAMPLE_KIT_BIRTH: a kit is born prepared, not %',
        NEW.state;
    END IF;
    RETURN NEW;
  END IF;
  PERFORM app.assert_edge('sample_kit', OLD.state, NEW.state,
                          OLD.sample_kit_id::text);
  RETURN NEW;
END $$;
CREATE TRIGGER sample_kit_guard BEFORE INSERT OR UPDATE ON app.sample_kit
  FOR EACH ROW EXECUTE FUNCTION app.sample_kit_guard();

-- ===================================================================== §05
-- T-13.09 · quote — the deal under negotiation, display ID quote_
CREATE TABLE app.quote (
  quote_id                uuid        NOT NULL,
  quote_ref               text        COLLATE "C" NOT NULL,
  corporate_account_id    uuid        NOT NULL,
  channel                 text        COLLATE "C" NOT NULL,
  requested_by_contact_id uuid        NULL,
  state                   text        COLLATE "C" NOT NULL,
  requested_at            timestamptz NOT NULL,
  closed_at               timestamptz NULL,
  close_reason_code       text        COLLATE "C" NULL,
  is_synthetic            boolean     NOT NULL DEFAULT false,
  CONSTRAINT quote_pk PRIMARY KEY (quote_id),
  CONSTRAINT quote_ref_uq UNIQUE (quote_ref),
  CONSTRAINT quote_account_pin_uq UNIQUE (quote_id, corporate_account_id),
  CONSTRAINT quote_ref_format
    CHECK (quote_ref ~ '^quote_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  CONSTRAINT quote_account_fk FOREIGN KEY (corporate_account_id)
    REFERENCES app.corporate_account (corporate_account_id),
  CONSTRAINT quote_requester_fk
    FOREIGN KEY (requested_by_contact_id, corporate_account_id)
    REFERENCES app.corporate_contact (corporate_contact_id, corporate_account_id),
  -- D-24's self-serve path is the portal; outbound CRM is the sales path.
  CONSTRAINT quote_channel CHECK (channel IN ('portal', 'sales')),
  CONSTRAINT quote_portal_names_contact
    CHECK (channel <> 'portal' OR requested_by_contact_id IS NOT NULL),
  CONSTRAINT quote_state CHECK (state IN ('requested', 'issued', 'accepted',
    'declined', 'expired', 'withdrawn')),
  CONSTRAINT quote_closed_has_time CHECK (state IN ('requested', 'issued')
    OR closed_at IS NOT NULL),
  CONSTRAINT quote_open_has_no_close CHECK (state NOT IN ('requested', 'issued')
    OR closed_at IS NULL),
  CONSTRAINT quote_lost_is_explained CHECK (state NOT IN
    ('declined', 'expired', 'withdrawn') OR close_reason_code IS NOT NULL),
  CONSTRAINT quote_reason_only_when_lost CHECK (state IN
    ('declined', 'expired', 'withdrawn') OR close_reason_code IS NULL),
  CONSTRAINT quote_reason_format CHECK (close_reason_code ~ '^QUOTE\.[A-Z_]+$')
);

-- T-13.10 · quote_version — DM-12's promise chain, frozen harder
CREATE TABLE app.quote_version (
  quote_version_id        uuid        NOT NULL,
  quote_id                uuid        NOT NULL,
  corporate_account_id    uuid        NOT NULL,  -- pinned from the quote
  version_no              integer     NOT NULL,
  supersedes_version_id   uuid        NULL,
  supersedes_version_no   integer     NULL,
  revision_reason_code    text        COLLATE "C" NULL,
  hamper_definition_id    uuid        NOT NULL,
  hamper_count            integer     NOT NULL,
  unit_price_minor        bigint      NOT NULL,
  service_fee_minor       bigint      NOT NULL,
  total_minor             bigint      NOT NULL,
  currency_code           text        COLLATE "C" NOT NULL,
  pricing_rule_ref        text        COLLATE "C" NOT NULL,  -- ENG-03's version
  feasibility_ref         uuid        NOT NULL,  -- ENG-02's plan preview, no FK
  required_by_date        date        NOT NULL,  -- IST calendar day
  valid_until_date        date        NOT NULL,  -- IST calendar day
  approval_mode           text        COLLATE "C" NOT NULL,
  prepared_by             text        COLLATE "C" NOT NULL,
  approved_by             text        COLLATE "C" NULL,
  ceiling_rule_version_id uuid        NULL,
  ceiling_minor           bigint      NULL,      -- pinned from that version
  issued_at               timestamptz NOT NULL,
  accepted_at             timestamptz NULL,
  accepted_by_contact_id  uuid        NULL,
  -- Revision 1.1 (DM-14 §08): the campaign.volume_tiers version ENG-03 priced
  -- under, pinned; null where no tier applied. Cross-service → SVC-19, no FK.
  volume_tier_rule_version_id uuid    NULL,
  CONSTRAINT quote_version_pk PRIMARY KEY (quote_version_id),
  CONSTRAINT quote_version_no_uq UNIQUE (quote_id, version_no),
  CONSTRAINT quote_version_chain_pin_uq
    UNIQUE (quote_version_id, quote_id, version_no),
  CONSTRAINT quote_version_order_pin_uq UNIQUE (quote_version_id, quote_id,
    hamper_definition_id, hamper_count, total_minor, required_by_date, accepted_at),
  CONSTRAINT quote_version_quote_fk FOREIGN KEY (quote_id, corporate_account_id)
    REFERENCES app.quote (quote_id, corporate_account_id),
  CONSTRAINT quote_version_definition_fk
    FOREIGN KEY (hamper_definition_id, corporate_account_id)
    REFERENCES app.hamper_definition (hamper_definition_id, corporate_account_id),
  CONSTRAINT quote_version_acceptor_fk
    FOREIGN KEY (accepted_by_contact_id, corporate_account_id)
    REFERENCES app.corporate_contact (corporate_contact_id, corporate_account_id),
  CONSTRAINT quote_version_ceiling_fk FOREIGN KEY (ceiling_rule_version_id)
    REFERENCES app.rule_version (rule_version_id),
  CONSTRAINT quote_version_supersedes_fk
    FOREIGN KEY (supersedes_version_id, quote_id, supersedes_version_no)
    REFERENCES app.quote_version (quote_version_id, quote_id, version_no),
  -- The chain: version 1 stands alone; every later one names its
  -- immediate predecessor of the same quote, and says why it exists.
  CONSTRAINT quote_version_no_positive CHECK (version_no >= 1),
  CONSTRAINT quote_version_first_stands_alone CHECK (version_no <> 1
    OR (supersedes_version_id IS NULL AND revision_reason_code IS NULL)),
  CONSTRAINT quote_version_revision_is_explained CHECK (version_no = 1
    OR (supersedes_version_id IS NOT NULL AND revision_reason_code IS NOT NULL)),
  CONSTRAINT quote_version_previous_revision
    CHECK (supersedes_version_no = version_no - 1),
  CONSTRAINT quote_version_reason_format
    CHECK (revision_reason_code ~ '^QUOTE\.[A-Z_]+$'),
  -- A hamper price is a shop price: whole rupees. The total is recomputed.
  CONSTRAINT quote_version_count_positive CHECK (hamper_count >= 1),
  CONSTRAINT quote_version_volume_tier_is_v7 CHECK (volume_tier_rule_version_id
    IS NULL OR substr(volume_tier_rule_version_id::text, 15, 1) = '7'),
  CONSTRAINT quote_version_price_whole_rupees
    CHECK (unit_price_minor > 0 AND unit_price_minor % 100 = 0),
  CONSTRAINT quote_version_fee_whole_rupees
    CHECK (service_fee_minor >= 0 AND service_fee_minor % 100 = 0),
  CONSTRAINT quote_version_total_recomputed CHECK (total_minor
    = hamper_count::bigint * unit_price_minor + service_fee_minor),
  CONSTRAINT quote_version_currency CHECK (currency_code = 'INR'),
  CONSTRAINT quote_version_deadline_after_issue CHECK (required_by_date
    >= (issued_at AT TIME ZONE 'Asia/Kolkata')::date),
  CONSTRAINT quote_version_validity_after_issue CHECK (valid_until_date
    >= (issued_at AT TIME ZONE 'Asia/Kolkata')::date),
  -- D-24: auto-approved under the ceiling, ops-reviewed above it.
  CONSTRAINT quote_version_approval_mode
    CHECK (approval_mode IN ('auto_under_ceiling', 'ops_reviewed')),
  CONSTRAINT quote_version_review_names_reviewer
    CHECK (approval_mode <> 'ops_reviewed' OR approved_by IS NOT NULL),
  CONSTRAINT quote_version_reviewer_is_not_preparer
    CHECK (approved_by IS NULL OR approved_by <> prepared_by),
  CONSTRAINT quote_version_review_cites_no_ceiling
    CHECK (approval_mode <> 'ops_reviewed'
    OR (ceiling_rule_version_id IS NULL AND ceiling_minor IS NULL)),
  -- An auto-approval has no approver. It has a rule, pinned with its figure.
  CONSTRAINT quote_version_auto_has_no_reviewer
    CHECK (approval_mode <> 'auto_under_ceiling' OR approved_by IS NULL),
  CONSTRAINT quote_version_auto_cites_ceiling
    CHECK (approval_mode <> 'auto_under_ceiling'
    OR (ceiling_rule_version_id IS NOT NULL AND ceiling_minor IS NOT NULL)),
  CONSTRAINT quote_version_within_ceiling
    CHECK (ceiling_minor IS NULL OR total_minor <= ceiling_minor),
  -- Acceptance: by a named contact, after issue, before the offer lapsed.
  CONSTRAINT quote_version_acceptance_names_contact
    CHECK (accepted_at IS NULL OR accepted_by_contact_id IS NOT NULL),
  CONSTRAINT quote_version_acceptor_has_time
    CHECK (accepted_by_contact_id IS NULL OR accepted_at IS NOT NULL),
  CONSTRAINT quote_version_accepted_after_issue
    CHECK (accepted_at IS NULL OR accepted_at >= issued_at),
  CONSTRAINT quote_version_accepted_while_valid CHECK (accepted_at IS NULL
    OR (accepted_at AT TIME ZONE 'Asia/Kolkata')::date <= valid_until_date)
);
CREATE UNIQUE INDEX quote_version_accepted_once ON app.quote_version (quote_id)
  WHERE accepted_at IS NOT NULL;

-- An offer the buyer has seen is never altered. Only acceptance is written
-- afterwards, once, and only on the latest version of a quote still open.
CREATE FUNCTION app.quote_version_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE qs text; rv app.rule_version%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'KLK.QUOTE_VERSION_FROZEN: % v% was shown', OLD.quote_id,
      OLD.version_no;
  END IF;
  SELECT state INTO qs FROM app.quote WHERE quote_id = NEW.quote_id;
  IF TG_OP = 'INSERT' THEN
    IF qs NOT IN ('requested', 'issued') THEN
      RAISE EXCEPTION 'KLK.QUOTE_NOT_OPEN: % is %', NEW.quote_id, qs;
    END IF;
    IF NEW.accepted_at IS NOT NULL OR NEW.accepted_by_contact_id IS NOT NULL THEN
      RAISE EXCEPTION 'KLK.QUOTE_VERSION_BIRTH: a version is accepted after issue';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM app.hamper_definition d
                    WHERE d.hamper_definition_id = NEW.hamper_definition_id
                      AND d.status = 'active') THEN
      RAISE EXCEPTION 'KLK.DEFINITION_NOT_ACTIVE: % cannot be quoted',
        NEW.hamper_definition_id;
    END IF;
    IF NEW.ceiling_rule_version_id IS NOT NULL THEN
      SELECT * INTO rv FROM app.rule_version
       WHERE rule_version_id = NEW.ceiling_rule_version_id;
      IF rv.status <> 'active' OR rv.effective_from > NEW.issued_at
         OR (rv.effective_to IS NOT NULL AND rv.effective_to <= NEW.issued_at)
         OR (rv.body ->> 'ceiling_minor')::bigint
            IS DISTINCT FROM NEW.ceiling_minor THEN
        RAISE EXCEPTION 'KLK.CEILING_MISMATCH: % is not the ceiling in force at %',
          NEW.ceiling_minor, NEW.issued_at;
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - 'accepted_at' - 'accepted_by_contact_id')
     IS DISTINCT FROM (to_jsonb(OLD) - 'accepted_at' - 'accepted_by_contact_id')
     OR OLD.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'KLK.QUOTE_VERSION_FROZEN: % v% was shown', OLD.quote_id,
      OLD.version_no;
  END IF;
  IF NEW.accepted_at IS NOT NULL THEN
    IF qs <> 'issued' THEN
      RAISE EXCEPTION 'KLK.QUOTE_NOT_OPEN: % is %', NEW.quote_id, qs;
    END IF;
    IF EXISTS (SELECT 1 FROM app.quote_version v WHERE v.quote_id = NEW.quote_id
                AND v.version_no > NEW.version_no) THEN
      RAISE EXCEPTION 'KLK.QUOTE_VERSION_NOT_LATEST: % v% was revised',
        NEW.quote_id, NEW.version_no;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER quote_version_guard
  BEFORE INSERT OR UPDATE OR DELETE ON app.quote_version
  FOR EACH ROW EXECUTE FUNCTION app.quote_version_guard();

CREATE FUNCTION app.quote_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'requested' THEN
      RAISE EXCEPTION 'KLK.QUOTE_BIRTH: a quote is born requested, not %', NEW.state;
    END IF;
    RETURN NEW;
  END IF;
  PERFORM app.assert_edge('quote', OLD.state, NEW.state, OLD.quote_ref);
  IF (to_jsonb(NEW) - 'state' - 'closed_at' - 'close_reason_code')
     IS DISTINCT FROM
     (to_jsonb(OLD) - 'state' - 'closed_at' - 'close_reason_code') THEN
    RAISE EXCEPTION 'KLK.QUOTE_IMMUTABLE: % changed more than its state',
      OLD.quote_ref;
  END IF;
  IF NEW.state = 'issued' AND OLD.state <> 'issued' AND NOT EXISTS (
       SELECT 1 FROM app.quote_version v WHERE v.quote_id = NEW.quote_id) THEN
    RAISE EXCEPTION 'KLK.QUOTE_NOTHING_ISSUED: % has no version', OLD.quote_ref;
  END IF;
  IF NEW.state = 'accepted' AND NOT EXISTS (
       SELECT 1 FROM app.quote_version v WHERE v.quote_id = NEW.quote_id
          AND v.accepted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'KLK.QUOTE_ACCEPTANCE_UNRECORDED: % names no accepted version',
      OLD.quote_ref;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER quote_guard BEFORE INSERT OR UPDATE ON app.quote
  FOR EACH ROW EXECUTE FUNCTION app.quote_guard();

-- T-13.11 · purchase_order — the buyer's document, by the buyer's number
CREATE TABLE app.purchase_order (
  purchase_order_id    uuid        NOT NULL,
  corporate_account_id uuid        NOT NULL,
  buyer_po_number      text        COLLATE "C" NOT NULL,  -- the buyer's identifier
  po_date              date        NOT NULL,
  amount_minor         bigint      NOT NULL,
  currency_code        text        COLLATE "C" NOT NULL,
  document_asset_id    uuid        NOT NULL,  -- cross-service → SVC-07, no FK
  status               text        COLLATE "C" NOT NULL DEFAULT 'received',
  received_at          timestamptz NOT NULL,
  CONSTRAINT purchase_order_pk PRIMARY KEY (purchase_order_id),
  CONSTRAINT purchase_order_number_uq UNIQUE (corporate_account_id, buyer_po_number),
  CONSTRAINT purchase_order_account_pin_uq
    UNIQUE (purchase_order_id, corporate_account_id),
  CONSTRAINT purchase_order_account_fk FOREIGN KEY (corporate_account_id)
    REFERENCES app.corporate_account (corporate_account_id),
  -- Kept as the buyer wrote it, so the invoice quotes it back exactly.
  CONSTRAINT purchase_order_number_as_written CHECK (length(buyer_po_number) > 0
    AND buyer_po_number = btrim(buyer_po_number)
    AND buyer_po_number !~ '[[:cntrl:]]'),
  CONSTRAINT purchase_order_amount_positive CHECK (amount_minor > 0),
  CONSTRAINT purchase_order_currency CHECK (currency_code = 'INR'),
  CONSTRAINT purchase_order_status
    CHECK (status IN ('received', 'superseded', 'cancelled'))
);

-- ===================================================================== §06
-- T-13.12 · corporate_order — display ID corpord_ (DM-00 revision 1.8)
CREATE TABLE app.corporate_order (
  corporate_order_id        uuid        NOT NULL,
  corporate_order_ref       text        COLLATE "C" NOT NULL,
  corporate_account_id      uuid        NOT NULL,
  quote_id                  uuid        NOT NULL,
  quote_version_id          uuid        NOT NULL,
  version_accepted_at       timestamptz NOT NULL,  -- pinned: it was accepted
  hamper_definition_id      uuid        NOT NULL,  -- pinned from the version
  hamper_count              integer     NOT NULL,  -- pinned from the version
  total_minor               bigint      NOT NULL,  -- pinned from the version
  required_by_date          date        NOT NULL,  -- pinned from the version
  currency_code             text        COLLATE "C" NOT NULL,
  purchase_order_id         uuid        NOT NULL,
  billing_site_id           uuid        NOT NULL,
  billing_gstin             text        COLLATE "C" NOT NULL,  -- pinned from the site
  delivery_site_id          uuid        NOT NULL,
  advance_bp                integer     NOT NULL,
  advance_minor             bigint      NOT NULL,
  balance_minor             bigint      NOT NULL,
  balance_basis             text        COLLATE "C" NOT NULL,
  terms_requested_by        text        COLLATE "C" NOT NULL,
  terms_approved_by         text        COLLATE "C" NULL,
  escalation_trigger_date   date        NOT NULL,  -- ENG-02, computed backwards
  state                     text        COLLATE "C" NOT NULL,
  advance_payment_intent_id uuid        NULL,      -- cross-service → SVC-10, no FK
  advance_capture_event_id  uuid        NULL,
  advance_received_at       timestamptz NULL,
  balance_payment_intent_id uuid        NULL,      -- cross-service → SVC-10, no FK
  balance_capture_event_id  uuid        NULL,
  balance_received_at       timestamptz NULL,
  confirmed_at              timestamptz NOT NULL,
  dispatched_at             timestamptz NULL,
  delivered_at              timestamptz NULL,
  closed_at                 timestamptz NULL,
  cancelled_at              timestamptz NULL,
  cancel_reason_code        text        COLLATE "C" NULL,
  is_synthetic              boolean     NOT NULL DEFAULT false,
  CONSTRAINT corporate_order_pk PRIMARY KEY (corporate_order_id),
  CONSTRAINT corporate_order_ref_uq UNIQUE (corporate_order_ref),
  CONSTRAINT corporate_order_one_per_quote_uq UNIQUE (quote_id),
  CONSTRAINT corporate_order_bom_pin_uq
    UNIQUE (corporate_order_id, hamper_definition_id),
  CONSTRAINT corporate_order_definition_pin_uq
    UNIQUE (corporate_order_id, hamper_definition_id, hamper_count),
  CONSTRAINT corporate_order_deadline_pin_uq
    UNIQUE (corporate_order_id, required_by_date),
  CONSTRAINT corporate_order_destination_pin_uq
    UNIQUE (corporate_order_id, delivery_site_id),
  CONSTRAINT corporate_order_delivery_pin_uq
    UNIQUE (corporate_order_id, delivered_at),
  CONSTRAINT corporate_order_ref_format
    CHECK (corporate_order_ref ~ '^corpord_[0-7][0-9A-HJKMNP-TV-Z]{25}$'),
  CONSTRAINT corporate_order_quote_fk FOREIGN KEY (quote_id, corporate_account_id)
    REFERENCES app.quote (quote_id, corporate_account_id),
  -- The order is the accepted version, pinned: count, money, deadline, BOM.
  CONSTRAINT corporate_order_version_fk FOREIGN KEY (quote_version_id, quote_id,
    hamper_definition_id, hamper_count, total_minor, required_by_date,
    version_accepted_at) REFERENCES app.quote_version (quote_version_id, quote_id,
    hamper_definition_id, hamper_count, total_minor, required_by_date, accepted_at),
  CONSTRAINT corporate_order_purchase_order_fk
    FOREIGN KEY (purchase_order_id, corporate_account_id)
    REFERENCES app.purchase_order (purchase_order_id, corporate_account_id),
  -- Blueprint §15: the B2B series carries a GSTIN. The site's, pinned.
  CONSTRAINT corporate_order_billing_site_fk
    FOREIGN KEY (billing_site_id, corporate_account_id, billing_gstin)
    REFERENCES app.corporate_site (corporate_site_id, corporate_account_id, gstin),
  CONSTRAINT corporate_order_delivery_site_fk
    FOREIGN KEY (delivery_site_id, corporate_account_id)
    REFERENCES app.corporate_site (corporate_site_id, corporate_account_id),
  CONSTRAINT corporate_order_currency CHECK (currency_code = 'INR'),
  -- The advance is a share of the total in basis points, rounded half up;
  -- the balance is the remainder, so the two always sum to the whole.
  CONSTRAINT corporate_order_advance_bp CHECK (advance_bp BETWEEN 1 AND 10000),
  CONSTRAINT corporate_order_advance_recomputed CHECK (advance_minor
    = (total_minor * advance_bp + 5000) / 10000),
  CONSTRAINT corporate_order_balance_recomputed
    CHECK (balance_minor = total_minor - advance_minor),
  CONSTRAINT corporate_order_balance_basis
    CHECK (balance_basis IN ('before_dispatch', 'on_dispatch')),
  -- Blueprint §18: balance-on-dispatch terms need dual control above a
  -- threshold no source names. Until it is named, all of them do.
  CONSTRAINT corporate_order_credit_terms_approved
    CHECK (balance_basis <> 'on_dispatch' OR terms_approved_by IS NOT NULL),
  CONSTRAINT corporate_order_terms_second_person
    CHECK (terms_approved_by IS NULL OR terms_approved_by <> terms_requested_by),
  CONSTRAINT corporate_order_escalation_before_deadline
    CHECK (escalation_trigger_date < required_by_date),
  -- Revision 1.1 (DM-18 §07): an order whose deadline is today, or past, is
  -- refused at confirmation by a rule that says so, not only by the date
  -- ENG-02 would compute for it.
  CONSTRAINT corporate_order_confirmed_before_deadline
    CHECK ((confirmed_at AT TIME ZONE 'Asia/Kolkata')::date < required_by_date),
  CONSTRAINT corporate_order_state CHECK (state IN ('confirmed', 'advance_received',
    'assembling', 'dispatched', 'delivered', 'closed', 'cancelled')),
  CONSTRAINT corporate_order_advance_has_capture
    CHECK (state IN ('confirmed', 'cancelled')
      OR advance_capture_event_id IS NOT NULL),
  CONSTRAINT corporate_order_advance_capture_complete
    CHECK (advance_capture_event_id IS NULL
      OR (advance_payment_intent_id IS NOT NULL AND advance_received_at IS NOT NULL)),
  CONSTRAINT corporate_order_advance_time_has_capture
    CHECK (advance_received_at IS NULL OR advance_capture_event_id IS NOT NULL),
  CONSTRAINT corporate_order_balance_capture_complete
    CHECK (balance_capture_event_id IS NULL
      OR (balance_payment_intent_id IS NOT NULL AND balance_received_at IS NOT NULL)),
  CONSTRAINT corporate_order_balance_time_has_capture
    CHECK (balance_received_at IS NULL OR balance_capture_event_id IS NOT NULL),
  -- F-09: balance before dispatch, unless credit terms were dual-approved.
  CONSTRAINT corporate_order_dispatch_needs_balance CHECK (state NOT IN
    ('dispatched', 'delivered', 'closed') OR balance_minor = 0
    OR balance_basis = 'on_dispatch' OR balance_capture_event_id IS NOT NULL),
  CONSTRAINT corporate_order_closed_is_paid CHECK (state <> 'closed'
    OR balance_minor = 0 OR balance_capture_event_id IS NOT NULL),
  CONSTRAINT corporate_order_dispatched_has_time CHECK (state NOT IN
    ('dispatched', 'delivered', 'closed') OR dispatched_at IS NOT NULL),
  CONSTRAINT corporate_order_delivered_has_time
    CHECK (state NOT IN ('delivered', 'closed') OR delivered_at IS NOT NULL),
  CONSTRAINT corporate_order_delivery_only_when_delivered
    CHECK (state IN ('delivered', 'closed') OR delivered_at IS NULL),
  CONSTRAINT corporate_order_delivered_after_dispatch
    CHECK (delivered_at IS NULL OR delivered_at >= dispatched_at),
  CONSTRAINT corporate_order_closed_has_time
    CHECK (state <> 'closed' OR closed_at IS NOT NULL),
  CONSTRAINT corporate_order_cancel_is_explained CHECK (state <> 'cancelled'
    OR (cancelled_at IS NOT NULL AND cancel_reason_code IS NOT NULL)),
  CONSTRAINT corporate_order_cancel_only_when_cancelled CHECK (state = 'cancelled'
    OR (cancelled_at IS NULL AND cancel_reason_code IS NULL)),
  CONSTRAINT corporate_order_reason_format
    CHECK (cancel_reason_code ~ '^CORP\.[A-Z_]+$')
);

CREATE FUNCTION app.corporate_order_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE c text; qs text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'confirmed' THEN
      RAISE EXCEPTION 'KLK.CORPORATE_ORDER_BIRTH: an order is born confirmed, not %',
        NEW.state;
    END IF;
    SELECT state INTO qs FROM app.quote WHERE quote_id = NEW.quote_id;
    IF qs IS DISTINCT FROM 'accepted' THEN
      RAISE EXCEPTION 'KLK.QUOTE_NOT_ACCEPTED: % is %', NEW.quote_id, qs;
    END IF;
    RETURN NEW;
  END IF;
  PERFORM app.assert_edge('corporate_order', OLD.state, NEW.state,
                          OLD.corporate_order_ref);
  FOREACH c IN ARRAY ARRAY['corporate_order_id', 'corporate_order_ref',
      'corporate_account_id', 'quote_id', 'quote_version_id', 'version_accepted_at',
      'hamper_definition_id', 'hamper_count', 'total_minor', 'required_by_date',
      'currency_code', 'purchase_order_id', 'billing_site_id', 'billing_gstin',
      'delivery_site_id', 'advance_bp', 'advance_minor', 'balance_minor',
      'balance_basis', 'terms_requested_by', 'terms_approved_by', 'confirmed_at',
      'is_synthetic'] LOOP
    IF to_jsonb(NEW) -> c IS DISTINCT FROM to_jsonb(OLD) -> c THEN
      RAISE EXCEPTION 'KLK.CORPORATE_ORDER_IMMUTABLE: % on %', c,
        OLD.corporate_order_ref;
    END IF;
  END LOOP;
  -- Evidence is written once: a capture cannot be swapped for another.
  FOREACH c IN ARRAY ARRAY['advance_payment_intent_id', 'advance_capture_event_id',
      'advance_received_at', 'balance_payment_intent_id', 'balance_capture_event_id',
      'balance_received_at'] LOOP
    IF to_jsonb(OLD) ->> c IS NOT NULL
       AND to_jsonb(NEW) -> c IS DISTINCT FROM to_jsonb(OLD) -> c THEN
      RAISE EXCEPTION 'KLK.CORPORATE_ORDER_EVIDENCE_SET: % on %', c,
        OLD.corporate_order_ref;
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
CREATE TRIGGER corporate_order_guard BEFORE INSERT OR UPDATE ON app.corporate_order
  FOR EACH ROW EXECUTE FUNCTION app.corporate_order_guard();

-- ===================================================================== §07
-- T-13.13 · plan_line — where each component will come from, in counts
CREATE TABLE app.plan_line (
  plan_line_id         uuid        NOT NULL,
  corporate_order_id   uuid        NOT NULL,
  hamper_definition_id uuid        NOT NULL,  -- pinned from the order
  hamper_component_id  uuid        NOT NULL,
  component_kind       text        COLLATE "C" NOT NULL,  -- pinned from the BOM
  source_kind          text        COLLATE "C" NOT NULL,
  sibling_set_id       uuid        NULL,      -- cross-service → SVC-03, no FK
  artisan_id           uuid        NULL,      -- cross-service → SVC-02, no FK
  commission_ref       uuid        NULL,      -- ENG-06's commission_id (comm_)
  planned_units        integer     NOT NULL,
  CONSTRAINT plan_line_pk PRIMARY KEY (plan_line_id),
  CONSTRAINT plan_line_draw_pin_uq UNIQUE (plan_line_id, corporate_order_id,
    hamper_component_id, hamper_definition_id, component_kind),
  -- Blueprint §05: per-artisan volume splits. One line per source per maker.
  CONSTRAINT plan_line_source_once_uq UNIQUE NULLS NOT DISTINCT (corporate_order_id,
    hamper_component_id, source_kind, sibling_set_id, artisan_id),
  CONSTRAINT plan_line_order_fk FOREIGN KEY (corporate_order_id, hamper_definition_id)
    REFERENCES app.corporate_order (corporate_order_id, hamper_definition_id),
  CONSTRAINT plan_line_component_fk
    FOREIGN KEY (hamper_component_id, hamper_definition_id, component_kind)
    REFERENCES app.hamper_component (hamper_component_id, hamper_definition_id,
                                     component_kind),
  -- Blueprint §05's three piece sources, in policy order, and the lot source.
  CONSTRAINT plan_line_source_kind CHECK (source_kind IN
    ('hub_stock', 'sibling_set', 'production_run', 'supply_lot')),
  CONSTRAINT plan_line_craft_from_pieces CHECK (component_kind <> 'craft'
    OR source_kind IN ('hub_stock', 'sibling_set', 'production_run')),
  CONSTRAINT plan_line_supply_from_lots
    CHECK (component_kind <> 'supply' OR source_kind = 'supply_lot'),
  CONSTRAINT plan_line_set_names_set
    CHECK (source_kind <> 'sibling_set' OR sibling_set_id IS NOT NULL),
  CONSTRAINT plan_line_set_only_for_sets
    CHECK (sibling_set_id IS NULL OR source_kind = 'sibling_set'),
  CONSTRAINT plan_line_run_names_maker CHECK (source_kind <> 'production_run'
    OR (artisan_id IS NOT NULL AND commission_ref IS NOT NULL)),
  CONSTRAINT plan_line_maker_only_for_runs CHECK (source_kind = 'production_run'
    OR (artisan_id IS NULL AND commission_ref IS NULL)),
  -- Revision 1.1 (DM-18 §11): the commission's UUIDv7, whose display form is
  -- comm_ (DM-00 §09: a cross-service reference is the UUID).
  CONSTRAINT plan_line_commission_is_v7 CHECK (commission_ref IS NULL
    OR substr(commission_ref::text, 15, 1) = '7'),
  CONSTRAINT plan_line_units_positive CHECK (planned_units >= 1)
);

-- T-13.14 · hamper_unit — one box, one packing record (DM-09's open item)
CREATE TABLE app.hamper_unit (
  hamper_unit_id       uuid        NOT NULL,
  corporate_order_id   uuid        NOT NULL,
  hamper_definition_id uuid        NOT NULL,  -- pinned from the order
  hamper_count         integer     NOT NULL,  -- pinned from the order
  unit_no              integer     NOT NULL,
  is_assembled         boolean     NOT NULL DEFAULT false,
  assembled_at         timestamptz NULL,
  packing_record_id    uuid        NULL,      -- cross-service → SVC-12, no FK
  CONSTRAINT hamper_unit_pk PRIMARY KEY (hamper_unit_id),
  CONSTRAINT hamper_unit_no_uq UNIQUE (corporate_order_id, unit_no),
  CONSTRAINT hamper_unit_packed_once_uq UNIQUE (packing_record_id),
  CONSTRAINT hamper_unit_box_pin_uq
    UNIQUE (hamper_unit_id, corporate_order_id, hamper_definition_id),
  CONSTRAINT hamper_unit_assembly_pin_uq
    UNIQUE (hamper_unit_id, corporate_order_id, is_assembled),
  CONSTRAINT hamper_unit_order_fk
    FOREIGN KEY (corporate_order_id, hamper_definition_id, hamper_count)
    REFERENCES app.corporate_order (corporate_order_id, hamper_definition_id,
                                    hamper_count),
  CONSTRAINT hamper_unit_no_in_range CHECK (unit_no BETWEEN 1 AND hamper_count),
  CONSTRAINT hamper_unit_assembled_is_packed CHECK (NOT is_assembled
    OR (assembled_at IS NOT NULL AND packing_record_id IS NOT NULL)),
  CONSTRAINT hamper_unit_unassembled_is_unpacked CHECK (is_assembled
    OR (assembled_at IS NULL AND packing_record_id IS NULL))
);

CREATE FUNCTION app.hamper_unit_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.is_assembled THEN
      RAISE EXCEPTION 'KLK.UNIT_BIRTH: box % is born empty', NEW.unit_no;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.is_assembled OR (to_jsonb(NEW) - 'is_assembled' - 'assembled_at'
       - 'packing_record_id') IS DISTINCT FROM (to_jsonb(OLD) - 'is_assembled'
       - 'assembled_at' - 'packing_record_id') THEN
    RAISE EXCEPTION 'KLK.UNIT_IMMUTABLE: box % of %', OLD.unit_no,
      OLD.corporate_order_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER hamper_unit_guard BEFORE INSERT OR UPDATE ON app.hamper_unit
  FOR EACH ROW EXECUTE FUNCTION app.hamper_unit_guard();

-- T-13.15 · corporate_allocation — DM-12's allocation, inside a box
CREATE TABLE app.corporate_allocation (
  corporate_allocation_id uuid        NOT NULL,
  corporate_order_id      uuid        NOT NULL,
  hamper_unit_id          uuid        NOT NULL,
  hamper_definition_id    uuid        NOT NULL,  -- pinned twice: box and plan
  hamper_component_id     uuid        NOT NULL,
  plan_line_id            uuid        NOT NULL,
  component_kind          text        COLLATE "C" NOT NULL,  -- pinned from plan
  piece_id                uuid        NOT NULL,  -- cross-service → SVC-03, no FK
  reservation_id          uuid        NOT NULL,  -- cross-service → SVC-08, no FK
  intake_event_id         uuid        NOT NULL,  -- SVC-12's ItemReceived
  at_hub_since            timestamptz NOT NULL,
  committed_at            timestamptz NOT NULL,
  state                   text        COLLATE "C" NOT NULL,
  confirmation_event_id   uuid        NULL,      -- the ReservationConfirmed
  confirmed_at            timestamptz NULL,
  replaces_allocation_id  uuid        NULL,
  replaced_piece_id       uuid        NULL,      -- pinned from the row replaced
  closed_at               timestamptz NULL,
  close_reason_code       text        COLLATE "C" NULL,
  CONSTRAINT corporate_allocation_pk PRIMARY KEY (corporate_allocation_id),
  -- DM-11 §09: an allocation binds the pair, and the pair binds once.
  CONSTRAINT corporate_allocation_pair_uq UNIQUE (reservation_id, piece_id),
  CONSTRAINT corporate_allocation_replaced_once_uq UNIQUE (replaces_allocation_id),
  CONSTRAINT corporate_allocation_replacement_pin_uq UNIQUE
    (corporate_allocation_id, hamper_unit_id, hamper_component_id, piece_id),
  CONSTRAINT corporate_allocation_unit_fk
    FOREIGN KEY (hamper_unit_id, corporate_order_id, hamper_definition_id)
    REFERENCES app.hamper_unit (hamper_unit_id, corporate_order_id,
                                hamper_definition_id),
  CONSTRAINT corporate_allocation_plan_fk FOREIGN KEY (plan_line_id,
    corporate_order_id, hamper_component_id, hamper_definition_id, component_kind)
    REFERENCES app.plan_line (plan_line_id, corporate_order_id,
      hamper_component_id, hamper_definition_id, component_kind),
  -- A substitute goes into the same box, for the same component.
  CONSTRAINT corporate_allocation_replaces_fk FOREIGN KEY (replaces_allocation_id,
    hamper_unit_id, hamper_component_id, replaced_piece_id)
    REFERENCES app.corporate_allocation (corporate_allocation_id, hamper_unit_id,
      hamper_component_id, piece_id),
  -- D-05: pieces fill craft components; supply is lots, never a piece.
  CONSTRAINT corporate_allocation_craft_only CHECK (component_kind = 'craft'),
  -- F-09: corporate stock is never village-held. Committed after it arrived.
  CONSTRAINT corporate_allocation_at_hub_first CHECK (committed_at >= at_hub_since),
  CONSTRAINT corporate_allocation_state CHECK (state IN
    ('awaiting_confirmation', 'confirmed', 'superseded', 'released')),
  CONSTRAINT corporate_allocation_confirmed_has_evidence CHECK (state <> 'confirmed'
    OR (confirmation_event_id IS NOT NULL AND confirmed_at IS NOT NULL)),
  CONSTRAINT corporate_allocation_awaiting_has_no_evidence
    CHECK (state <> 'awaiting_confirmation'
    OR (confirmation_event_id IS NULL AND confirmed_at IS NULL)),
  CONSTRAINT corporate_allocation_closed_is_explained
    CHECK (state NOT IN ('superseded', 'released')
      OR (closed_at IS NOT NULL AND close_reason_code IS NOT NULL)),
  CONSTRAINT corporate_allocation_live_is_unexplained
    CHECK (state NOT IN ('awaiting_confirmation', 'confirmed')
      OR (closed_at IS NULL AND close_reason_code IS NULL)),
  CONSTRAINT corporate_allocation_reason_format
    CHECK (close_reason_code ~ '^ALLOC\.[A-Z_]+$'),
  CONSTRAINT corporate_allocation_replacement_names_piece
    CHECK (replaces_allocation_id IS NULL OR replaced_piece_id IS NOT NULL),
  CONSTRAINT corporate_allocation_replaced_piece_names_row
    CHECK (replaced_piece_id IS NULL OR replaces_allocation_id IS NOT NULL),
  CONSTRAINT corporate_allocation_substitution_changes_piece
    CHECK (replaced_piece_id IS NULL OR piece_id <> replaced_piece_id)
);
-- One-of-one, on this side: a piece is live in at most one corporate box.
CREATE UNIQUE INDEX corporate_allocation_piece_live_once
  ON app.corporate_allocation (piece_id)
  WHERE state IN ('awaiting_confirmation', 'confirmed');

CREATE FUNCTION app.corporate_allocation_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE os text; c text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state NOT IN ('awaiting_confirmation', 'confirmed') THEN
      RAISE EXCEPTION 'KLK.ALLOCATION_BIRTH: born %, not awaiting or confirmed',
        NEW.state;
    END IF;
    SELECT state INTO os FROM app.corporate_order
     WHERE corporate_order_id = NEW.corporate_order_id;
    IF os NOT IN ('advance_received', 'assembling') THEN
      RAISE EXCEPTION 'KLK.COMMIT_BEFORE_ADVANCE: % is %', NEW.corporate_order_id, os;
    END IF;
    RETURN NEW;
  END IF;
  PERFORM app.assert_edge('corporate_allocation', OLD.state, NEW.state,
                          OLD.corporate_allocation_id::text);
  FOREACH c IN ARRAY ARRAY['corporate_allocation_id', 'corporate_order_id',
      'hamper_unit_id', 'hamper_definition_id', 'hamper_component_id',
      'plan_line_id', 'component_kind', 'piece_id', 'reservation_id',
      'intake_event_id', 'at_hub_since', 'committed_at', 'replaces_allocation_id',
      'replaced_piece_id'] LOOP
    IF to_jsonb(NEW) -> c IS DISTINCT FROM to_jsonb(OLD) -> c THEN
      RAISE EXCEPTION 'KLK.ALLOCATION_IMMUTABLE: % on %', c,
        OLD.corporate_allocation_id;
    END IF;
  END LOOP;
  IF OLD.confirmation_event_id IS NOT NULL
     AND NEW.confirmation_event_id IS DISTINCT FROM OLD.confirmation_event_id THEN
    RAISE EXCEPTION 'KLK.ALLOCATION_IMMUTABLE: confirmation_event_id on %',
      OLD.corporate_allocation_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER corporate_allocation_guard
  BEFORE INSERT OR UPDATE ON app.corporate_allocation
  FOR EACH ROW EXECUTE FUNCTION app.corporate_allocation_guard();

-- T-13.16 · supply_commitment — lots earmarked at confirmation
CREATE TABLE app.supply_commitment (
  supply_commitment_id uuid        NOT NULL,
  plan_line_id         uuid        NOT NULL,
  corporate_order_id   uuid        NOT NULL,
  hamper_component_id  uuid        NOT NULL,
  hamper_definition_id uuid        NOT NULL,
  component_kind       text        COLLATE "C" NOT NULL,  -- pinned from plan
  required_by_date     date        NOT NULL,  -- pinned from the order
  supply_lot_id        uuid        NOT NULL,  -- cross-service → SVC-12, no FK
  lot_expires_on       date        NULL,      -- copied from SVC-12's lot
  quantity             integer     NOT NULL,
  committed_at         timestamptz NOT NULL,
  released_at          timestamptz NULL,
  release_reason_code  text        COLLATE "C" NULL,
  -- Revision 1.1 (DM-09 1.1): the stock movements that hold the lot and give it
  -- back. Cross-service → SVC-12 stock_movement, no FK; SVC-12's movement names
  -- this row in turn (its commitment_id).
  commit_movement_id   uuid        NOT NULL,
  release_movement_id  uuid        NULL,
  CONSTRAINT supply_commitment_pk PRIMARY KEY (supply_commitment_id),
  CONSTRAINT supply_commitment_plan_fk FOREIGN KEY (plan_line_id,
    corporate_order_id, hamper_component_id, hamper_definition_id, component_kind)
    REFERENCES app.plan_line (plan_line_id, corporate_order_id,
      hamper_component_id, hamper_definition_id, component_kind),
  CONSTRAINT supply_commitment_deadline_fk
    FOREIGN KEY (corporate_order_id, required_by_date)
    REFERENCES app.corporate_order (corporate_order_id, required_by_date),
  CONSTRAINT supply_commitment_supply_only CHECK (component_kind = 'supply'),
  CONSTRAINT supply_commitment_quantity_positive CHECK (quantity >= 1),
  -- Tea that expires before the festival is stock that does not exist.
  CONSTRAINT supply_commitment_outlives_deadline
    CHECK (lot_expires_on IS NULL OR lot_expires_on > required_by_date),
  CONSTRAINT supply_commitment_release_is_explained
    CHECK (released_at IS NULL OR release_reason_code IS NOT NULL),
  CONSTRAINT supply_commitment_reason_has_release
    CHECK (release_reason_code IS NULL OR released_at IS NOT NULL),
  CONSTRAINT supply_commitment_reason_format
    CHECK (release_reason_code ~ '^CORP\.[A-Z_]+$'),
  -- A release gives the hold back in SVC-12's ledger, and cites that movement;
  -- two one-directional rules, never one biconditional.
  CONSTRAINT supply_commitment_released_cites_movement
    CHECK (released_at IS NULL OR release_movement_id IS NOT NULL),
  CONSTRAINT supply_commitment_movement_only_when_released
    CHECK (release_movement_id IS NULL OR released_at IS NOT NULL),
  CONSTRAINT supply_commitment_release_is_another_movement
    CHECK (release_movement_id <> commit_movement_id)
);

CREATE FUNCTION app.supply_commitment_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE os text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT state INTO os FROM app.corporate_order
     WHERE corporate_order_id = NEW.corporate_order_id;
    IF os NOT IN ('confirmed', 'advance_received', 'assembling') THEN
      RAISE EXCEPTION 'KLK.ORDER_NOT_SOURCING: % is %', NEW.corporate_order_id, os;
    END IF;
    IF NEW.released_at IS NOT NULL THEN
      RAISE EXCEPTION 'KLK.COMMITMENT_BIRTH: a commitment is born live';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.released_at IS NOT NULL
     OR (to_jsonb(NEW) - 'released_at' - 'release_reason_code'
                       - 'release_movement_id')
        IS DISTINCT FROM (to_jsonb(OLD) - 'released_at' - 'release_reason_code'
                       - 'release_movement_id') THEN
    RAISE EXCEPTION 'KLK.COMMITMENT_IMMUTABLE: %', OLD.supply_commitment_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER supply_commitment_guard
  BEFORE INSERT OR UPDATE ON app.supply_commitment
  FOR EACH ROW EXECUTE FUNCTION app.supply_commitment_guard();

-- ===================================================================== §08
-- T-13.17 · corporate_delivery — the buyer-facing dispatch, forward only
CREATE TABLE app.corporate_delivery (
  corporate_delivery_id uuid        NOT NULL,
  corporate_order_id    uuid        NOT NULL,
  corporate_site_id     uuid        NOT NULL,
  delivery_mode         text        COLLATE "C" NOT NULL,
  courier_id            uuid        NULL,      -- cross-service → SVC-11, no FK
  awb                   text        COLLATE "C" NULL,
  carrier_name          text        NULL,
  consignment_note_no   text        COLLATE "C" NULL,  -- the LR number
  state                 text        COLLATE "C" NOT NULL,
  dispatched_at         timestamptz NULL,
  delivered_at          timestamptz NULL,
  evidence_event_id     uuid        NULL,      -- ConsignmentStatusChanged
  receipt_asset_id      uuid        NULL,      -- signed receipt, SVC-07
  closed_reason_code    text        COLLATE "C" NULL,
  created_at            timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT corporate_delivery_pk PRIMARY KEY (corporate_delivery_id),
  CONSTRAINT corporate_delivery_state_pin_uq
    UNIQUE (corporate_delivery_id, corporate_order_id, state),
  CONSTRAINT corporate_delivery_order_fk FOREIGN KEY (corporate_order_id)
    REFERENCES app.corporate_order (corporate_order_id),
  -- D-28, v1: every dispatch goes to the order's one site. Multi-address
  -- corporate shipping is this one constraint, dropped.
  CONSTRAINT corporate_delivery_v1_single_destination_fk
    FOREIGN KEY (corporate_order_id, corporate_site_id)
    REFERENCES app.corporate_order (corporate_order_id, delivery_site_id),
  CONSTRAINT corporate_delivery_mode
    CHECK (delivery_mode IN ('courier', 'freight', 'buyer_collection')),
  CONSTRAINT corporate_delivery_courier_names_awb CHECK (delivery_mode <> 'courier'
    OR (courier_id IS NOT NULL AND awb IS NOT NULL)),
  CONSTRAINT corporate_delivery_awb_only_by_courier CHECK (delivery_mode = 'courier'
    OR (courier_id IS NULL AND awb IS NULL)),
  CONSTRAINT corporate_delivery_awb_shape CHECK (awb ~ '^[A-Z0-9-]{6,24}$'),
  CONSTRAINT corporate_delivery_freight_names_note CHECK (delivery_mode <> 'freight'
    OR (carrier_name IS NOT NULL AND consignment_note_no IS NOT NULL)),
  CONSTRAINT corporate_delivery_note_only_by_freight CHECK (delivery_mode = 'freight'
    OR (carrier_name IS NULL AND consignment_note_no IS NULL)),
  CONSTRAINT corporate_delivery_state CHECK (state IN
    ('preparing', 'dispatched', 'delivered', 'failed', 'cancelled')),
  CONSTRAINT corporate_delivery_dispatched_has_time CHECK (state IN
    ('preparing', 'cancelled') OR dispatched_at IS NOT NULL),
  CONSTRAINT corporate_delivery_delivered_has_time
    CHECK (state <> 'delivered' OR delivered_at IS NOT NULL),
  CONSTRAINT corporate_delivery_delivery_only_when_delivered
    CHECK (state = 'delivered' OR delivered_at IS NULL),
  CONSTRAINT corporate_delivery_delivered_after_dispatch
    CHECK (delivered_at IS NULL OR delivered_at >= dispatched_at),
  -- Delivery starts revenue and the payout clock. It cites evidence.
  CONSTRAINT corporate_delivery_courier_cites_scan CHECK (state <> 'delivered'
    OR delivery_mode <> 'courier' OR evidence_event_id IS NOT NULL),
  CONSTRAINT corporate_delivery_handover_cites_receipt CHECK (state <> 'delivered'
    OR delivery_mode = 'courier' OR receipt_asset_id IS NOT NULL),
  CONSTRAINT corporate_delivery_terminal_is_explained CHECK (state NOT IN
    ('failed', 'cancelled') OR closed_reason_code IS NOT NULL),
  CONSTRAINT corporate_delivery_reason_only_when_terminal CHECK (state IN
    ('failed', 'cancelled') OR closed_reason_code IS NULL),
  CONSTRAINT corporate_delivery_reason_format
    CHECK (closed_reason_code ~ '^SHIP\.[A-Z_]+$')
);

CREATE FUNCTION app.corporate_delivery_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE os text; c text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'preparing' THEN
      RAISE EXCEPTION 'KLK.CORPORATE_DELIVERY_BIRTH: born %, not preparing',
        NEW.state;
    END IF;
    SELECT state INTO os FROM app.corporate_order
     WHERE corporate_order_id = NEW.corporate_order_id;
    IF os NOT IN ('assembling', 'dispatched') THEN
      RAISE EXCEPTION 'KLK.ORDER_NOT_SHIPPABLE: % is %', NEW.corporate_order_id, os;
    END IF;
    RETURN NEW;
  END IF;
  PERFORM app.assert_edge('corporate_delivery', OLD.state, NEW.state,
                          OLD.corporate_delivery_id::text);
  FOREACH c IN ARRAY ARRAY['corporate_delivery_id', 'corporate_order_id',
      'corporate_site_id', 'delivery_mode', 'courier_id', 'awb', 'carrier_name',
      'consignment_note_no', 'created_at'] LOOP
    IF to_jsonb(NEW) -> c IS DISTINCT FROM to_jsonb(OLD) -> c THEN
      RAISE EXCEPTION 'KLK.CORPORATE_DELIVERY_IMMUTABLE: % on %', c,
        OLD.corporate_delivery_id;
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
CREATE TRIGGER corporate_delivery_guard
  BEFORE INSERT OR UPDATE ON app.corporate_delivery
  FOR EACH ROW EXECUTE FUNCTION app.corporate_delivery_guard();

-- T-13.18 · delivery_unit — which boxes travel, carrying the dispatch's state
CREATE TABLE app.delivery_unit (
  corporate_delivery_id uuid        NOT NULL,
  hamper_unit_id        uuid        NOT NULL,
  corporate_order_id    uuid        NOT NULL,
  delivery_state        text        COLLATE "C" NOT NULL,
  unit_assembled        boolean     NOT NULL,
  CONSTRAINT delivery_unit_pk PRIMARY KEY (corporate_delivery_id, hamper_unit_id),
  CONSTRAINT delivery_unit_delivery_fk
    FOREIGN KEY (corporate_delivery_id, corporate_order_id, delivery_state)
    REFERENCES app.corporate_delivery (corporate_delivery_id, corporate_order_id,
                                       state) ON UPDATE CASCADE,
  CONSTRAINT delivery_unit_unit_fk
    FOREIGN KEY (hamper_unit_id, corporate_order_id, unit_assembled)
    REFERENCES app.hamper_unit (hamper_unit_id, corporate_order_id, is_assembled),
  -- Only a packed box boards. The flag is pinned, so it cannot be claimed.
  CONSTRAINT delivery_unit_box_is_packed CHECK (unit_assembled)
);
-- A box is in at most one dispatch that can still reach the buyer.
CREATE UNIQUE INDEX delivery_unit_live_once ON app.delivery_unit (hamper_unit_id)
  WHERE delivery_state NOT IN ('failed', 'cancelled');

-- ===================================================================== §09
-- T-13.19 · impact_report — a claim to a buyer, checked against its evidence
CREATE TABLE app.impact_report (
  impact_report_id     uuid        NOT NULL,
  corporate_order_id   uuid        NOT NULL,
  order_delivered_at   timestamptz NOT NULL,  -- pinned from the order
  report_no            integer     NOT NULL,
  supersedes_report_id uuid        NULL,
  supersedes_report_no integer     NULL,
  piece_count          integer     NOT NULL,
  artisan_count        integer     NOT NULL,
  village_count        integer     NOT NULL,
  craft_count          integer     NOT NULL,
  artisan_paid_minor   bigint      NOT NULL,
  currency_code        text        COLLATE "C" NOT NULL,
  provenance_as_of     timestamptz NOT NULL,
  document_asset_id    uuid        NOT NULL,  -- cross-service → SVC-07, no FK
  issued_by            text        COLLATE "C" NOT NULL,
  issued_at            timestamptz NOT NULL,
  withdrawn_at         timestamptz NULL,
  withdraw_reason_code text        COLLATE "C" NULL,
  CONSTRAINT impact_report_pk PRIMARY KEY (impact_report_id),
  CONSTRAINT impact_report_no_uq UNIQUE (corporate_order_id, report_no),
  CONSTRAINT impact_report_chain_pin_uq
    UNIQUE (impact_report_id, corporate_order_id, report_no),
  CONSTRAINT impact_report_order_fk FOREIGN KEY (corporate_order_id,
    order_delivered_at) REFERENCES app.corporate_order (corporate_order_id,
    delivered_at),
  CONSTRAINT impact_report_supersedes_fk
    FOREIGN KEY (supersedes_report_id, corporate_order_id, supersedes_report_no)
    REFERENCES app.impact_report (impact_report_id, corporate_order_id, report_no),
  CONSTRAINT impact_report_no_positive CHECK (report_no >= 1),
  CONSTRAINT impact_report_first_stands_alone
    CHECK (report_no <> 1 OR supersedes_report_id IS NULL),
  CONSTRAINT impact_report_correction_names_original
    CHECK (report_no = 1 OR supersedes_report_id IS NOT NULL),
  CONSTRAINT impact_report_previous_report
    CHECK (supersedes_report_no = report_no - 1),
  -- The numbers must be able to be true of each other.
  CONSTRAINT impact_report_makers_within_pieces
    CHECK (artisan_count BETWEEN 1 AND piece_count),
  CONSTRAINT impact_report_villages_within_makers
    CHECK (village_count BETWEEN 1 AND artisan_count),
  CONSTRAINT impact_report_crafts_within_pieces
    CHECK (craft_count BETWEEN 1 AND piece_count),
  -- Payouts are agreed in whole rupees, so their sum is whole rupees.
  CONSTRAINT impact_report_paid_whole_rupees
    CHECK (artisan_paid_minor > 0 AND artisan_paid_minor % 100 = 0),
  CONSTRAINT impact_report_currency CHECK (currency_code = 'INR'),
  -- "Rupees paid" is said only once the payout promise has fallen due.
  CONSTRAINT impact_report_after_payout_due
    CHECK (issued_at >= order_delivered_at + interval '7 days'),
  CONSTRAINT impact_report_read_after_delivery CHECK (provenance_as_of
    >= order_delivered_at AND provenance_as_of <= issued_at),
  CONSTRAINT impact_report_withdrawal_is_explained
    CHECK (withdrawn_at IS NULL OR withdraw_reason_code IS NOT NULL),
  CONSTRAINT impact_report_reason_has_withdrawal
    CHECK (withdraw_reason_code IS NULL OR withdrawn_at IS NOT NULL),
  CONSTRAINT impact_report_reason_format
    CHECK (withdraw_reason_code ~ '^IMPACT\.[A-Z_]+$')
);
CREATE UNIQUE INDEX impact_report_one_standing ON app.impact_report
  (corporate_order_id) WHERE withdrawn_at IS NULL;

CREATE FUNCTION app.impact_report_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'KLK.IMPACT_REPORT_FROZEN: report % was issued',
      OLD.impact_report_id;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.withdrawn_at IS NOT NULL THEN
      RAISE EXCEPTION 'KLK.IMPACT_REPORT_BIRTH: a report is born standing';
    END IF;
    -- The verdict checked against its own evidence: every object it counts
    -- is a confirmed allocation in a box that was delivered.
    SELECT count(*) INTO n FROM app.corporate_allocation a
     WHERE a.corporate_order_id = NEW.corporate_order_id AND a.state = 'confirmed'
       AND EXISTS (SELECT 1 FROM app.delivery_unit d
                    WHERE d.hamper_unit_id = a.hamper_unit_id
                      AND d.delivery_state = 'delivered');
    IF n <> NEW.piece_count THEN
      RAISE EXCEPTION 'KLK.IMPACT_COUNT_DISAGREES: report says %, delivered %',
        NEW.piece_count, n;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.withdrawn_at IS NOT NULL
     OR (to_jsonb(NEW) - 'withdrawn_at' - 'withdraw_reason_code')
        IS DISTINCT FROM
        (to_jsonb(OLD) - 'withdrawn_at' - 'withdraw_reason_code') THEN
    RAISE EXCEPTION 'KLK.IMPACT_REPORT_FROZEN: report % was issued',
      OLD.impact_report_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER impact_report_guard
  BEFORE INSERT OR UPDATE OR DELETE ON app.impact_report
  FOR EACH ROW EXECUTE FUNCTION app.impact_report_guard();

-- ===================================================================== §07
-- The commit-time check: the order's numbers agree with its rows.
CREATE FUNCTION app.corporate_order_complete() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE oid uuid; o app.corporate_order%ROWTYPE; n bigint; bad text;
BEGIN
  IF TG_OP = 'DELETE' THEN oid := OLD.corporate_order_id;
  ELSE oid := NEW.corporate_order_id; END IF;
  SELECT * INTO o FROM app.corporate_order WHERE corporate_order_id = oid;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- 1 · a count of hampers became exactly that many boxes
  SELECT count(*) INTO n FROM app.hamper_unit WHERE corporate_order_id = oid;
  IF n <> o.hamper_count THEN
    RAISE EXCEPTION 'KLK.UNITS_DISAGREE: % has % boxes for % hampers',
      o.corporate_order_ref, n, o.hamper_count;
  END IF;
  -- 2 · the plan covers the BOM exactly: units per hamper × hampers
  SELECT c.component_no::text INTO bad FROM app.hamper_component c
    LEFT JOIN app.plan_line p ON p.hamper_component_id = c.hamper_component_id
                             AND p.corporate_order_id = oid
   WHERE c.hamper_definition_id = o.hamper_definition_id
   GROUP BY c.hamper_component_id, c.component_no, c.units_per_hamper
  HAVING coalesce(sum(p.planned_units), 0)
         <> c.units_per_hamper::bigint * o.hamper_count
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'KLK.PLAN_DISAGREES: component % of %', bad,
      o.corporate_order_ref;
  END IF;
  -- 3 · no source is drawn beyond what was planned from it
  SELECT p.plan_line_id::text INTO bad FROM app.plan_line p
   WHERE p.corporate_order_id = oid AND p.planned_units < (
     SELECT count(*) FROM app.corporate_allocation a
      WHERE a.plan_line_id = p.plan_line_id
        AND a.state IN ('awaiting_confirmation', 'confirmed'))
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'KLK.PLAN_LINE_OVERDRAWN: % of %', bad, o.corporate_order_ref;
  END IF;
  -- 4 · no box holds more of a component than its BOM names
  SELECT u.unit_no::text INTO bad FROM app.corporate_allocation a
    JOIN app.hamper_unit u ON u.hamper_unit_id = a.hamper_unit_id
    JOIN app.hamper_component c ON c.hamper_component_id = a.hamper_component_id
   WHERE a.corporate_order_id = oid
     AND a.state IN ('awaiting_confirmation', 'confirmed')
   GROUP BY u.unit_no, c.hamper_component_id, c.units_per_hamper
  HAVING count(*) > c.units_per_hamper
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'KLK.UNIT_OVERFILLED: box % of %', bad, o.corporate_order_ref;
  END IF;
  IF o.state = 'cancelled' THEN RETURN NULL; END IF;
  -- 5 · supply lots earmarked in full from confirmation (blueprint §05)
  SELECT p.plan_line_id::text INTO bad FROM app.plan_line p
   WHERE p.corporate_order_id = oid AND p.component_kind = 'supply'
     AND p.planned_units <> (SELECT coalesce(sum(s.quantity), 0)
                               FROM app.supply_commitment s
                              WHERE s.plan_line_id = p.plan_line_id
                                AND s.released_at IS NULL)
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'KLK.SUPPLY_UNCOMMITTED: % of %', bad, o.corporate_order_ref;
  END IF;
  -- 6 · a packed box, or any box once assembly begins, holds its BOM, confirmed
  SELECT u.unit_no::text INTO bad FROM app.hamper_unit u
    JOIN app.hamper_component c ON c.hamper_definition_id = u.hamper_definition_id
   WHERE u.corporate_order_id = oid AND c.component_kind = 'craft'
     AND (u.is_assembled
          OR o.state IN ('assembling', 'dispatched', 'delivered', 'closed'))
     AND c.units_per_hamper <> (SELECT count(*) FROM app.corporate_allocation a
                                 WHERE a.hamper_unit_id = u.hamper_unit_id
                                   AND a.hamper_component_id = c.hamper_component_id
                                   AND a.state = 'confirmed')
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'KLK.UNIT_INCOMPLETE: box % of %', bad, o.corporate_order_ref;
  END IF;
  -- 7 · dispatched means every box packed and aboard; delivered, every box there
  IF o.state IN ('dispatched', 'delivered', 'closed') THEN
    SELECT u.unit_no::text INTO bad FROM app.hamper_unit u
     WHERE u.corporate_order_id = oid AND (NOT u.is_assembled OR NOT EXISTS (
       SELECT 1 FROM app.delivery_unit d WHERE d.hamper_unit_id = u.hamper_unit_id
          AND d.delivery_state IN ('dispatched', 'delivered')))
     LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'KLK.ORDER_NOT_DISPATCHED: box % of %', bad,
        o.corporate_order_ref;
    END IF;
  END IF;
  IF o.state IN ('delivered', 'closed') THEN
    SELECT u.unit_no::text INTO bad FROM app.hamper_unit u
     WHERE u.corporate_order_id = oid AND NOT EXISTS (
       SELECT 1 FROM app.delivery_unit d WHERE d.hamper_unit_id = u.hamper_unit_id
          AND d.delivery_state = 'delivered')
     LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'KLK.ORDER_UNDELIVERED: box % of %', bad,
        o.corporate_order_ref;
    END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER corporate_order_complete_on_order
  AFTER INSERT OR UPDATE ON app.corporate_order DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION app.corporate_order_complete();
CREATE CONSTRAINT TRIGGER corporate_order_complete_on_unit
  AFTER INSERT OR UPDATE OR DELETE ON app.hamper_unit
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION app.corporate_order_complete();
CREATE CONSTRAINT TRIGGER corporate_order_complete_on_plan
  AFTER INSERT OR UPDATE OR DELETE ON app.plan_line DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION app.corporate_order_complete();
CREATE CONSTRAINT TRIGGER corporate_order_complete_on_allocation
  AFTER INSERT OR UPDATE ON app.corporate_allocation DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION app.corporate_order_complete();
CREATE CONSTRAINT TRIGGER corporate_order_complete_on_supply
  AFTER INSERT OR UPDATE ON app.supply_commitment DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION app.corporate_order_complete();
CREATE CONSTRAINT TRIGGER corporate_order_complete_on_delivery
  AFTER INSERT OR UPDATE OR DELETE ON app.delivery_unit
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION app.corporate_order_complete();

-- ===================================================================== §10
-- T-13.20 · outbox — DM-00 §15 verbatim, with one topic and its events
CREATE TABLE app.outbox (
  outbox_id      bigint      GENERATED ALWAYS AS IDENTITY,
  event_id       uuid        NOT NULL,
  aggregate_type text        NOT NULL,
  aggregate_id   text        NOT NULL,
  event_type     text        NOT NULL,
  event_version  integer     NOT NULL DEFAULT 1,
  topic          text        NOT NULL,
  envelope       jsonb       NOT NULL,
  status         text        NOT NULL DEFAULT 'unsent',
  attempt_count  integer     NOT NULL DEFAULT 0,
  last_error     text        NULL,
  created_at     timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at        timestamptz NULL,
  CONSTRAINT outbox_pk PRIMARY KEY (outbox_id),
  CONSTRAINT outbox_event_uq UNIQUE (event_id),
  CONSTRAINT outbox_status CHECK (status IN ('unsent','sent','parked')),
  CONSTRAINT outbox_sent_at CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  -- Local: one topic, its seven events, and the aggregate each is keyed by.
  -- Revision 1.1: and the audit topic for AuditRecorded alone (DM-00 2.2 §15);
  -- revision 1.0's closed rule refused the one event every service must write.
  CONSTRAINT outbox_topic CHECK (
    topic = 'kalakar.demand.corporate.v1'
    OR (topic = 'kalakar.platform.audit.v1'
        AND event_type = 'AuditRecorded' AND aggregate_type = 'audit_record'
        AND aggregate_id ~ '^audit_[0-7][0-9A-HJKMNP-TV-Z]{25}$')),
  -- The audit topic is outbox_topic's question, so the four below decline it.
  CONSTRAINT outbox_event_type CHECK (topic <> 'kalakar.demand.corporate.v1'
    OR event_type IN ('QuoteRequested',
    'QuoteApproved', 'CorporateOrderConfirmed', 'ComponentsCommitted',
    'CorporateOrderDelivered', 'CorporateOrderCancelled', 'ImpactReportGenerated')),
  CONSTRAINT outbox_aggregate_type CHECK (topic <> 'kalakar.demand.corporate.v1'
    OR aggregate_type IN ('quote', 'corporate_order')),
  CONSTRAINT outbox_quote_events_by_quote CHECK (aggregate_type = 'quote'
    OR event_type NOT IN ('QuoteRequested', 'QuoteApproved')),
  CONSTRAINT outbox_order_events_by_order CHECK (
    topic <> 'kalakar.demand.corporate.v1' OR aggregate_type = 'corporate_order'
    OR event_type IN ('QuoteRequested', 'QuoteApproved')),
  -- Revision 1.1: a whole display ID, whose first symbol is 0–7 (DM-00 2.2 §06).
  CONSTRAINT outbox_aggregate_id_shape CHECK (
    (aggregate_type <> 'quote'
         OR aggregate_id ~ '^quote_[0-7][0-9A-HJKMNP-TV-Z]{25}$')
    AND (aggregate_type <> 'corporate_order'
         OR aggregate_id ~ '^corpord_[0-7][0-9A-HJKMNP-TV-Z]{25}$'))
);
CREATE INDEX outbox_sweep ON app.outbox (aggregate_id, outbox_id)
  WHERE status = 'unsent';

-- T-13.21 · processed_event — DM-00 §15, revision 1.6, verbatim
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
  CONSTRAINT processed_event_uuidv7 CHECK (substr(event_id::text, 15, 1) = '7')
) PARTITION BY RANGE (event_id);
-- Revision 1.1: October 2026 to December 2027. Revision 1.0 typed three
-- months by hand, so from 1 January 2027 every consumer insert would have
-- failed with "no partition found". A scheduled migration adds each month
-- ahead, and pages when the newest bound is within sixty days.
DO $$ DECLARE m date; n text; BEGIN
  FOR m IN SELECT generate_series(date '2026-10-01', date '2027-12-01',
                                  interval '1 month')
  LOOP
    n := format('processed_event_%s', to_char(m, 'YYYY_MM'));
    EXECUTE format('CREATE TABLE app.%I PARTITION OF app.processed_event
                    FOR VALUES FROM (%L) TO (%L)', n,
      app.uuidv7_floor((m::text || ' 00:00:00+05:30')::timestamptz),
      app.uuidv7_floor(((m + interval '1 month')::date::text
                        || ' 00:00:00+05:30')::timestamptz));
    EXECUTE format('GRANT SELECT, INSERT ON app.%I TO kalakar_corporate_app', n);
  END LOOP; END $$;

-- DM-00 §11's naming block, instantiated for the one partitioned table here.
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
    nm := p.child_table || '_'
          || regexp_replace(p.parent_index, '^processed_event_', '');
    EXECUTE format('ALTER INDEX app.%I RENAME TO %I', p.child_index, nm);
  END LOOP;
END $$;

-- ===================================================================== §11
-- Indexes, each named for the question it answers.
CREATE INDEX corporate_account_pipeline ON app.corporate_account
  (pipeline_stage, legal_name);
CREATE INDEX quote_by_account ON app.quote (corporate_account_id, requested_at DESC);
CREATE INDEX quote_awaiting_review ON app.quote (requested_at)
  WHERE state = 'requested';
CREATE INDEX corporate_order_by_account ON app.corporate_order
  (corporate_account_id, confirmed_at DESC);
CREATE INDEX corporate_order_escalation_due ON app.corporate_order
  (escalation_trigger_date) WHERE state IN ('confirmed', 'advance_received',
  'assembling');
CREATE INDEX plan_line_by_order ON app.plan_line (corporate_order_id);
CREATE INDEX corporate_allocation_by_box ON app.corporate_allocation
  (hamper_unit_id, hamper_component_id);
CREATE INDEX corporate_allocation_awaiting_by_reservation
  ON app.corporate_allocation (reservation_id)
  WHERE state = 'awaiting_confirmation';
CREATE INDEX supply_commitment_by_lot ON app.supply_commitment (supply_lot_id)
  WHERE released_at IS NULL;
CREATE INDEX supply_commitment_by_plan ON app.supply_commitment (plan_line_id);
CREATE INDEX corporate_delivery_by_order ON app.corporate_delivery
  (corporate_order_id);
CREATE INDEX corporate_delivery_in_flight ON app.corporate_delivery (dispatched_at)
  WHERE state = 'dispatched';

-- Every guard and every commit-time check fires under replication too.
ALTER TABLE app.hamper_definition ENABLE ALWAYS TRIGGER hamper_definition_guard;
ALTER TABLE app.hamper_component ENABLE ALWAYS TRIGGER hamper_component_guard;
ALTER TABLE app.sample_kit ENABLE ALWAYS TRIGGER sample_kit_guard;
ALTER TABLE app.quote ENABLE ALWAYS TRIGGER quote_guard;
ALTER TABLE app.quote_version ENABLE ALWAYS TRIGGER quote_version_guard;
ALTER TABLE app.corporate_order ENABLE ALWAYS TRIGGER corporate_order_guard;
ALTER TABLE app.hamper_unit ENABLE ALWAYS TRIGGER hamper_unit_guard;
ALTER TABLE app.corporate_allocation ENABLE ALWAYS TRIGGER corporate_allocation_guard;
ALTER TABLE app.supply_commitment ENABLE ALWAYS TRIGGER supply_commitment_guard;
ALTER TABLE app.corporate_delivery ENABLE ALWAYS TRIGGER corporate_delivery_guard;
ALTER TABLE app.impact_report ENABLE ALWAYS TRIGGER impact_report_guard;
ALTER TABLE app.corporate_order
  ENABLE ALWAYS TRIGGER corporate_order_complete_on_order;
ALTER TABLE app.hamper_unit ENABLE ALWAYS TRIGGER corporate_order_complete_on_unit;
ALTER TABLE app.plan_line ENABLE ALWAYS TRIGGER corporate_order_complete_on_plan;
ALTER TABLE app.corporate_allocation
  ENABLE ALWAYS TRIGGER corporate_order_complete_on_allocation;
ALTER TABLE app.supply_commitment
  ENABLE ALWAYS TRIGGER corporate_order_complete_on_supply;
ALTER TABLE app.delivery_unit
  ENABLE ALWAYS TRIGGER corporate_order_complete_on_delivery;

-- Grants. Reference tables are read; column grants where a row is an edit
-- only in one or two places; DELETE only where a row may truly go.
GRANT SELECT ON app.corporate_transition, app.rule_version
  TO kalakar_corporate_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.corporate_account, app.hamper_definition,
  app.hamper_component, app.sample_kit, app.quote, app.plan_line, app.delivery_unit,
  app.outbox TO kalakar_corporate_app;
GRANT SELECT, INSERT, UPDATE ON app.corporate_order, app.hamper_unit,
  app.corporate_allocation, app.supply_commitment, app.corporate_delivery
  TO kalakar_corporate_app;
GRANT SELECT, INSERT ON app.corporate_site, app.corporate_contact,
  app.purchase_order, app.quote_version, app.impact_report, app.processed_event
  TO kalakar_corporate_app;
GRANT UPDATE (status) ON app.corporate_site, app.purchase_order
  TO kalakar_corporate_app;
GRANT UPDATE (principal_id, email_bidx_v1, contact_role, status)
  ON app.corporate_contact TO kalakar_corporate_app;
GRANT UPDATE (accepted_at, accepted_by_contact_id) ON app.quote_version
  TO kalakar_corporate_app;
GRANT UPDATE (withdrawn_at, withdraw_reason_code) ON app.impact_report
  TO kalakar_corporate_app;

RESET ROLE;
