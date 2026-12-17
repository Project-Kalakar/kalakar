-- ============================================================
-- DM-01 PRIVACY VAULT · kalakar_vault · SVC-20
-- Migration 1.2 -> 1.3: a buyer reads their own values.
-- Written by Claude Code under decision 0094 (items 6 and 12) and recorded in decision
-- 0101; revision 1.2's files are unchanged beside it. Run after DM-01_schema.sql, on a
-- fresh database or on a 1.2 one holding rows: it adds a nullable column, widens one
-- list, and changes no row.
--
-- Revision 1.2's detokenisation_log_success_was_elevated requires every value read back to
-- show the step-up that permitted it: a member of staff re-authenticates before reading a
-- person's address. A buyer looking at their own saved addresses, or their own name on
-- their own account page, is a different read: the person is the subject, the value is
-- theirs, and what proves who they are is the sign-in that opened their session, not a
-- second factor they do not have. Revision 1.2 could record that read only by calling it a
-- step-up, which would make the log say something untrue. Revision 1.3 gives it its own
-- name, subject_self, and makes the database hold it to what the name claims: the row
-- names the subject who read, that subject is the buyer the token's principal is, and
-- nobody read it for them. step_up_at, still required, is the instant the buyer signed in.
-- ============================================================

SET ROLE kalakar_vault_owner;

ALTER TABLE app.detokenisation_log
  ADD COLUMN self_subject_ref uuid NULL;

-- The fifth way a read may be allowed: by the subject, of their own value.
ALTER TABLE app.detokenisation_log DROP CONSTRAINT detokenisation_log_elevation;
ALTER TABLE app.detokenisation_log ADD CONSTRAINT detokenisation_log_elevation CHECK (
  elevation IN ('none','step_up','dual_control','break_glass','subject_self'));

-- A subject's own read names the subject, and only such a read does.
ALTER TABLE app.detokenisation_log ADD CONSTRAINT detokenisation_log_self_names_subject CHECK (
  (elevation = 'subject_self') = (self_subject_ref IS NOT NULL));

-- Nobody reads a person's values for them as that person, and the token's principal is known.
ALTER TABLE app.detokenisation_log ADD CONSTRAINT detokenisation_log_self_alone CHECK (
  elevation <> 'subject_self' OR (on_behalf_of IS NULL AND principal_id IS NOT NULL));

-- The subject named is the buyer the principal is. Checked as the row is written, against
-- the principal register: a self read of someone else's value is refused, whatever the
-- application believed. A row trigger on the parent is cloned to every month, those the
-- scheduled job adds included (verified by the 1.3 suite, S09).
CREATE FUNCTION app.detokenisation_self_is_subject() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- A row naming no principal or no subject is the checks' to refuse, by their names.
  IF NEW.elevation = 'subject_self' AND NEW.principal_id IS NOT NULL
     AND NEW.self_subject_ref IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM app.principal p
        WHERE p.principal_id = NEW.principal_id
          AND p.subject_type = 'buyer'
          AND p.subject_ref = NEW.self_subject_ref) THEN
    RAISE EXCEPTION 'KLK.SELF_READ_NOT_SUBJECT: detokenisation % names a subject who is not the token''s buyer',
      NEW.detokenisation_id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER detokenisation_log_self_bi
  BEFORE INSERT ON app.detokenisation_log
  FOR EACH ROW EXECUTE FUNCTION app.detokenisation_self_is_subject();
ALTER TABLE app.detokenisation_log ENABLE ALWAYS TRIGGER detokenisation_log_self_bi;

RESET ROLE;
