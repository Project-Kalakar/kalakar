# 0160 · Writing and reviewing sample notification templates

26 December 2026 · Codex · **To be confirmed** · 0084, 0088, 0105, 0143, 0158, 0159

## Where this works

Sample staff sessions outside production can exercise the editor once
the [1.3 upgrade](../runbooks/notification-1.3.md) has been verified and
a sample delivery rule is effective. Keep the existing registers readable
on 1.2. Before creating any document require both new invariant records.
The database operator must check validators, indexes and grants separately.
The work here does not apply an upgrade to Atlas, enable providers,
install a policy or authorise a real message.

## Composition

Choose a channel and English or Hindi. Use only events the current
consumer can actually turn into messages. For this exercise associate
MFA with account security, scheduled and released payouts with payouts,
and artisan status, batch and hub work with operational order updates.
These associations need confirmation before live use. The policy must
treat each as transactional. Offer a channel only if it is in the
corresponding recipients' chain. Discrepancies go to staff, payouts to
makers. Keep channels in the same language as the source in-app message.

A template may name a subset of the fields which that event always
provides. The server derives their names from the exact wording, in
first-use order. Keep amounts in paise. Channel values can only come
from fields saved by the matching in-app version. Publish the in-app
message first. Revise or withdraw dependent channel messages before
removing their fields. Keep withdrawal versions bare.

Show field names in brackets as examples. Use a literal first nonblank
email line so substitution cannot truncate the subject. Show the sender's
actual split, including its one-line fallback. Bound the editor to 4,000
characters. Reject malformed fields, contact patterns, links, hidden
control characters and likely identifiers. Never enter a person's name,
address or genuine figures. Automated screening cannot recognise every
personal detail. A human review is still essential.

## Two people

The subject commits to the author, scope, exact words, parameter list,
rendered sample, key, category, language, channel, target version and
delivery rule version. Identity receives a digest and a fixed reason.
The writer may inspect a pending or approved request. Only a different
reviewer on a pending request records a reading. Proof of that first
reading is retained even when the reviewer opens the preview again.

The staff edge accepts a request, subject and rendered digest. SVC-15
checks them against the reading and the live Identity request. Only
then does it supply the internal reviewed subject to Identity. A generic
approval cannot supply that field. Rejection still works without it.
Identity requires the existing step-up ceremony. When the requesting
writer spends the approval, Identity returns the actual decision time.
Verify the approver, expiry and ordering against the stored review in
the publication transaction. Keep that time separate from the instant
the writer puts the version in force.

Use one sample host. Reject overlapping publications before spending the
second ticket. Otherwise two transactions could each see an earlier
snapshot while one removes a field and another starts using it. MongoDB
uniqueness covers competing versions of the same channel. Coordination
across hosts is required before scaling or enabling real publication.

Keep publication and audit together. No text in audit or Identity, no
recipient supplied to the editor and no message sent for preview.
Use the request ID as the version document ID to recognise a completed
activation after a lost response, even after the draft expires. Never
restore a spent ticket. An interrupted transaction that did not commit
requires a new request. If Identity created a ticket but the draft write
failed, the same author can submit the exact proposal again to complete
the pending request. The reviewer cannot approve a missing draft.

Swayam operates both distinct accounts in development under 0105. Real
wording and approvals, the delivery rule, payment events, contacts and
provider verification are separate launch work. Keep 2.36 open.
