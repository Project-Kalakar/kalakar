# 0159 · DM-16 1.3 · Template drafts and evidence of review

26 December 2026 · Codex · **To be confirmed** · 0084, 0088, 0094, 0158

## Scope

Under [0094](0094-the-founders-answers-session-21.md), keep the delivered
1.2 schema and all 575 assertions intact. The separately versioned upgrade
and its own probes live beside them. See the [manifest](../data-model/MANIFEST.md)
and [runbook](../runbooks/notification-1.3.md). The plan’s reference
remains unchanged. There is no new customer wording or delivery rule.

## R-0046 · Review before activation

Use two short-lived collections. Identity’s request UUID is the draft ID.
A draft binds one template, channel, locale, target version, rule version,
category, writer and sample flag. The SHA-256 must commit to the exact
words and declared parameters as well as that context. Withdrawals contain
neither words nor parameters and require a previous version. The service
must verify the actual predecessor, compare the current rule, reject
undeclared placeholders and screen the text for personal data before
requesting approval. Never accept a contact point or recipient as a sample.

A review binds the same identity request, author, proposal hash, sample flag
and expiry to one other person, the rendered SHA-256 and the preview instant.
Only the first reading for that person and request can be inserted. The
service must verify the pending request and show the exact server-rendered
wording. For a withdrawal show the precise effect and target. The later
publication must check who actually approved and when, reject missing,
stale or different evidence and consume the precise approval once. Check
all this even when a ticket was approved through a general endpoint.

Both records use the processed-event class of grants from DM-00 §23.
Application access is find and insert. Owner-only maintenance can update
or remove. Each record expires at the Identity ticket deadline by a TTL
index. The service must apply that deadline synchronously. A TTL sweep can
remove the pair in either order. Compare them while both exist. Neither
a single surviving row nor two expired rows confer authority. An approved
version retains its preview evidence permanently under T-16.02. Keep
withdrawn versions bare. Publish the version and its audit together.

## R-0041 and R-0042

Allow the three DM-18 payment events to use the notification processed
event log by admitting its payment topic. The consumer must select the
specific events. This revision neither subscribes nor replays messages.
Keep `payout.scheduled` separate from `payout.released` as in 0084.

Use the first nonblank line for an email subject as in 0088. Keep the
same declared parameters for the complete message. Present the subject
and body separately to the reviewer using the sender's own split.
Reject new wording that would be silently truncated. No existing body
is rewritten.

The model makes the review workflow possible. Application controls,
live account actions, contact resolution and delivery checks remain
separate. No production or development database upgrade here.
