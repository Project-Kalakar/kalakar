# 0101 · The buyer's own name and addresses, and DM-01 revision 1.3

- **Date:** 17 December 2026
- **Decided by:** Claude Code, under decision 0094: item 6 (show the buyer's name and saved addresses
  on the account and checkout pages) and item 12 (new data-model versions written beside the old,
  each with its own decision)
- **Confirmed by:** the founder, 18 December 2026 (decision 0102)

## What was missing

The account page and checkout showed a saved address as its state and pincode only, and the buyer's
name nowhere. Order (SVC-09) keeps an address's words as a vault token it may issue and never read
(decision 0093), and identity asked Google for `openid email` only (decision 0091).

Reading a value back is DM-01 §10's detokenisation, and revision 1.2's
`detokenisation_log_success_was_elevated` requires every value read to show the step-up that
permitted it. A buyer has no second factor: what proves who they are is the Google sign-in that opened
their session. Recording their own read as a "step-up" would make the vault's log say something
untrue.

## DM-01 revision 1.3

Written beside revision 1.2, whose files are unchanged:
`kalakar-reference/02_data-models/DM-01/DM-01_migration_v1_3.sql` and
`DM-01_v1_3_behavioural_tests.sql`, copied byte for byte to
`services/privacy-vault/src/infrastructure/migrations/0002_dm-01_migration_v1_3.sql` and
`services/privacy-vault/tests/integration/DM-01_v1_3_behavioural_tests.sql`, both in `MANIFEST.md`.

1. A fifth elevation, `subject_self`: the subject reading their own value.
2. `detokenisation_log.self_subject_ref uuid NULL`, the subject who read; present exactly on a
   `subject_self` row (`detokenisation_log_self_names_subject`).
3. `detokenisation_log_self_alone`: such a row names its principal, and nobody read it on the
   buyer's behalf.
4. `detokenisation_log_self_bi`, a row trigger on the log, enabled always and cloned to every month
   (those the scheduled job adds later included): the subject named must be the **buyer** the token's
   principal is (`KLK.SELF_READ_NOT_SUBJECT`). The database refuses a self read of someone else's
   value whatever the code believed.
5. `step_up_at` is still required: on a `subject_self` row it is the instant the buyer signed in.

**Proof.** The v1.2 suite runs unchanged first on the upgraded schema: 92 of 92. Then revision 1.3's
ten (S01 to S10): the buyer's own read accepted; a read naming no subject, a staff read claiming to be
the subject's, another buyer's read, an artisan's own read, a read on someone's behalf, a read with no
principal, and a read with no sign-in instant each refused by its own rule; a month added by the job
after the migration refuses another buyer's read too; every month carries the guard, enabled always.
**102 of 102** (`read-suite-results.mjs` expects 102 for DM-01).

## The vault's read for the buyer alone

`VaultContract.readOwn` (and each service's `VaultClient.readOwn`), beside `detokenise`:

- the calling service still needs its grant for the class (`PRIVACY.NO_GRANT`);
- the token's principal must be a buyer whose account is the caller (`user_…` of the same ID), with
  nobody acting on their behalf; otherwise `PRIVACY.NOT_SUBJECT`, a new denial reason, before SVC-01 is
  asked;
- SVC-01 must permit `account.self.manage` for that caller now (a live session, an active account),
  and its authority carries `signedInAt`, the session's `started_at` (a new optional field of
  `Authority`, set by identity for every permit);
- the read is logged as every read is, in the transaction that opens the value, with
  `permission_used = account.self.manage`, `elevation = subject_self`, `step_up_at = signedInAt` and
  `self_subject_ref`.

A staff read of the same value is unchanged: it still needs `privacy.token.detokenize` and a step-up.

**A grant widened:** SVC-09 may now detokenise `postal_address` (operational), named in the vault's
`WIDENED` list. Order calls only `readOwn`, so the grant serves the buyer's own read; no staff path in
Order reads an address.

## The name, from Google

- Identity asks for `openid email profile`. The ID token's `name` is kept when it is words of at most
  256 bytes (DM-01's `full_name` class), composed (NFC), its spaces collapsed; anything else is no name.
  The picture and locale that `profile` also gives are not kept.
- A new buyer's name is tokenised as their `full_name` at registration (`UserRegistered` carries the
  token). A buyer who has none yet (signed up before this, or whose Google account had no name) gets it
  at their next sign-in, audited as `user_account.name_recorded` (a new audit action). A name already
  kept is **not replaced** when it changes at Google: following a change would mean comparing values
  through the vault at every sign-in, and nothing needs it yet.
- The development stand-in's page has an optional name field, carried in its code.

## What the buyer sees

- `BuyerAuthContract.profile` and the buyer BFF's `GET /account` (`no-store, private`) give the
  buyer's own name and address, each read through `readOwn`; null where there is none or the vault
  gives none back (erased, refused).
- Order's `addresses` give each saved address with its words, read through `readOwn` with the purpose
  "shown to the buyer as their saved address"; a refusal, an erased buyer or words Order did not write
  give `words: null`, and the page falls back to the state and pincode.
- The account page shows the design's account card (initial, name, "address · signed in with Google")
  and each saved address as the design writes it: name, `line1, line2, city, State pincode`, phone.
  Checkout's address cards show the same; a first address's form starts from the buyer's own name.
- The site's header still says "Account", not the name (0091): the header is on every page, and the
  name would cost two vault reads on each.

## Not done

- A label for an address ("Home", "Office"), which the design's form has: DM-12 has no column for it
  (a request for a later DM-12 version, recorded when that is written).
- Editing an address: an edit is a new address (0093), as before.
