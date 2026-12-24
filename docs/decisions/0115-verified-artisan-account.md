# 0115 · Verified artisans with linked accounts

21 December 2026 · Codex · **Option C confirmed by Swayam on 24 December 2026** · 1.17, R-0015

Offline registration remains available. Grant artisan access only to an active account
explicitly linked to the verified artisan. Swayam also requested
[email invitations for account creation](0142-artisan-email-invitations.md).

Use the existing nullable DM-05 artisan.user_ref. Version 2 of ArtisanVerified adds this
UUID to the event. It is optional on read for version 1. Verification publishes the value
returned by the insert. A field visit has no link. SVC-01 makes no grant or processed-event
claim for that case or for old unlinked events. A later verified link needs a fresh event.
Never infer one from a name, a phone number or the artisan identifier.

A dedicated machine permission allows only assignment of the seeded ARTISAN role. Refuse
a different role or permissions beyond managing the artisan’s own account. The ordinary
staff assignment and approval paths stay separate. Lock the linked active artisan account,
require the same synthetic status, and preserve any existing or revoked assignment. Leave
closed accounts closed. Fail missing, suspended or mismatched references for relay retry
and investigation. The dedup row, grant, RoleGranted and audit share one transaction.

This change adds no account creation, authentication or linking flow. Those belong to the
later artisan sign-in work. The original DM-02 and DM-05 tables and suites are unchanged.
