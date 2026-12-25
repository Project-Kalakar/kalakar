# 0149 · Provenance lookup and the GI register

25 December 2026 · Codex · **To be confirmed** · 0061, 0062, 0118, 0129, 0143

## Provenance

Follow the supplied Provenance page and broken-record state. Accept either a
piece display ID or a typed verification code in the staff endpoint. Reuse
the existing public code reader for case, grouping, ambiguous characters
and the check symbol. Resolve to the piece and apply the same scoped
permission and account partition as a piece lookup. A code confers no
permission. Keep the query in the form and out of the URL.

Read the entries, database verification and claim history from a single
read-only snapshot. Display the time the staff API finished the check,
the maker's reference and the buyer path without assuming a public domain.
Use real stored hash prefixes to help staff follow the entries. The database
verifier and sequence check from the daily walk determine the earliest
broken or missing position, including a missing first entry. Block new GI
claims and verifications on such a record. Leave refusals and withdrawals
available so staff can keep an unsupported claim off the shop. Never infer the outcome
from prefixes. Preserve the full actor reference, any delegation, reported
observations, reason codes and asset references. Show a visible P1 warning
and highlight only the first break. Follow the existing incident runbook.
The console cannot freeze the CDN or assert that the shop has done so.

## GI registrations and claims

Use a separate GI page with Registrations and Claims tabs. Show the
Registry’s recorded facts, including proprietor and territory on phones.
Use the latest row per piece and registration, with pending decisions
first. Keep the original waiting queue API and full record on the piece.
Require an unscoped provenance view for the whole register of claims.
Keep real and synthetic claims apart. The basis code is the available
evidence. Do not invent supporting documents. Identify a withdrawal's
actor as the person who withdrew it.

Preserve the separate permissions to file, withdraw, decide and edit
registrations. Require a second person and step-up on decisions. Refuse
self-review on the server and omit its controls. Keep a stable request
reference on a failed submission. Require explicit resubmission after
step-up. Keep synthetic reasons labelled and the real code lists empty.

Apply 0061’s validity check to both ends of the India calendar interval.
Recheck before a pending claim can be verified. Hold a shared row lock
while filing or verifying so an edit cannot cross that check. Let another
person refuse a stale claim. Leave previously verified claims alone when
a registration lapses. The standing policy question in 0061 remains open.
No schema change, new permission, real claim, live approval or deployment.
