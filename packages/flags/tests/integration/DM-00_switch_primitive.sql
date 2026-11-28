-- DM-00 2.5 §19 · the switch primitive, executed. Run as a superuser in an
-- empty database; it creates its own roles and prints PASS/FAIL per check.
CREATE ROLE kalakar_campaign_owner NOLOGIN; CREATE ROLE kalakar_campaign_app NOLOGIN;
CREATE SCHEMA app AUTHORIZATION kalakar_campaign_owner;
GRANT USAGE ON SCHEMA app TO kalakar_campaign_app;
SET ROLE kalakar_campaign_owner;
-- ===== the listing: from here =====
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

-- Fail closed: a switch with no row reads as engaged.
CREATE FUNCTION app.switch_engaged(k text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT is_engaged FROM app.kill_switch
                    WHERE switch_key = k), true)
$$;

-- Flipped, never created or removed, by the service.
GRANT SELECT ON app.kill_switch TO kalakar_campaign_app;
GRANT UPDATE (is_engaged, engaged_reason, changed_by, changed_at)
  ON app.kill_switch TO kalakar_campaign_app;
-- ===== the listing: to here =====
RESET ROLE;

CREATE TABLE r (id text, pass boolean, got text);
CREATE FUNCTION t_no(i text, expect text, q text, role text DEFAULT 'kalakar_campaign_app') RETURNS void
LANGUAGE plpgsql AS $$
DECLARE c text; m text;
BEGIN
  BEGIN
    EXECUTE format('SET LOCAL ROLE %I', role); EXECUTE q;
    RESET ROLE; INSERT INTO r VALUES (i, false, 'accepted'); RETURN;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS c = CONSTRAINT_NAME, m = MESSAGE_TEXT;
    RESET ROLE;
    INSERT INTO r VALUES (i, expect IN (coalesce(c, ''), sqlstate, split_part(m, ':', 1)),
                          coalesce(nullif(c, ''), sqlstate) || ' ' || m);
  END;
END $$;
CREATE FUNCTION t_ok(i text, q text, role text DEFAULT 'kalakar_campaign_app') RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('SET LOCAL ROLE %I', role); EXECUTE q; RESET ROLE;
  INSERT INTO r VALUES (i, true, 'ok');
EXCEPTION WHEN OTHERS THEN RESET ROLE; INSERT INTO r VALUES (i, false, SQLERRM);
END $$;
GRANT INSERT ON r TO kalakar_campaign_app, kalakar_campaign_owner;

SELECT t_ok('S01 seeded off', $q$DO $d$ BEGIN IF app.switch_engaged('consumer_coupons')
  THEN RAISE EXCEPTION 'x'; END IF; END $d$$q$);
SELECT t_ok('S02 a missing switch reads engaged', $q$DO $d$ BEGIN
  IF NOT app.switch_engaged('support_assistant') THEN RAISE EXCEPTION 'x'; END IF; END $d$$q$);
SELECT t_ok('S03 a person engages it, with a reason', $$UPDATE app.kill_switch
  SET is_engaged = true, engaged_reason = 'margin guard tripped', changed_at = clock_timestamp(),
      changed_by = 'user_0' || repeat('0', 25) WHERE switch_key = 'consumer_coupons'$$);
SELECT t_no('S04 engaged needs a reason', 'kill_switch_engaged_reason_present',
  $$UPDATE app.kill_switch SET engaged_reason = NULL, changed_at = clock_timestamp(),
    changed_by = 'user_0' || repeat('0', 25)$$);
SELECT t_no('S05 nor a blank one', 'kill_switch_engaged_says_why',
  $$UPDATE app.kill_switch SET engaged_reason = '  ', changed_at = clock_timestamp(),
    changed_by = 'user_0' || repeat('0', 25)$$);
SELECT t_no('S06 off is silent', 'kill_switch_disengaged_is_silent',
  $$UPDATE app.kill_switch SET is_engaged = false, changed_at = clock_timestamp(),
    changed_by = 'user_0' || repeat('0', 25)$$);
SELECT t_no('S07 a change is a person''s', 'KLK.SWITCH_CHANGE_UNATTRIBUTED',
  $$UPDATE app.kill_switch SET is_engaged = false, engaged_reason = NULL,
    changed_at = clock_timestamp(), changed_by = 'seed:DM-14'$$);
SELECT t_no('S08 and moves the clock', 'KLK.SWITCH_CHANGE_UNATTRIBUTED',
  $$UPDATE app.kill_switch SET is_engaged = false, engaged_reason = NULL,
    changed_by = 'user_0' || repeat('0', 25)$$);
SELECT t_no('S09 the service cannot add a switch', '42501',
  $$INSERT INTO app.kill_switch VALUES ('x', false, NULL, 'seed:DM-14')$$);
SELECT t_no('S10 nor remove one', '42501', $$DELETE FROM app.kill_switch$$);
SELECT t_no('S11 nor rename one', '42501',
  $$UPDATE app.kill_switch SET switch_key = 'coupons'$$);
SELECT t_no('S12 an unknown switch is refused, even by a migration', 'kill_switch_known',
  $$INSERT INTO app.kill_switch VALUES ('consumer_coupon', false, NULL, 'seed:DM-14')$$, 'kalakar_campaign_owner');
SELECT t_no('S13 a changer that is no one', 'kill_switch_changer_format',
  $$DELETE FROM app.kill_switch;
    INSERT INTO app.kill_switch VALUES ('consumer_coupons', false, NULL, 'system:migration')$$,
  'kalakar_campaign_owner');
SELECT t_ok('S14 a re-run seed does not flip what a person set', $q$
  INSERT INTO app.kill_switch (switch_key, is_engaged, engaged_reason, changed_by)
  VALUES ('consumer_coupons', false, NULL, 'seed:DM-14') ON CONFLICT (switch_key) DO NOTHING;
  DO $d$ BEGIN IF NOT app.switch_engaged('consumer_coupons') THEN RAISE EXCEPTION 'x';
  END IF; END $d$$q$, 'kalakar_campaign_owner');

SELECT id, CASE WHEN pass THEN 'PASS' ELSE 'FAIL' END, got FROM r;
SELECT format('RESULT switch primitive pass=%s fail=%s', count(*) FILTER (WHERE pass),
              count(*) FILTER (WHERE NOT pass)) FROM r;
