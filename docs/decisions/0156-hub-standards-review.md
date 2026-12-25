# 0156 · Review hub standards against the exact approval request

26 December 2026 · Codex · **To be confirmed** · 0075, 0081, 0105, 0129, 0131, 0143

Use the supplemental Hub standards layout in the staff console. Keep the
four fragility classes together and the per-craft QC checklists separate.
Show the current text and the full contents of a draft, including the
scope and severity of each finding. A missing packing specification
blocks packing. A missing craft checklist blocks inspection of that craft.
No sample content becomes a default. Preserve the version currently in
force until another one is activated.

Staff with hub access can still view standards. With no catalogue access,
skip the catalogue request and explain the limit on listing by craft.
Split larger directories at the existing 200-craft API limit. Identify the
100-draft limit when the list is full. Only show the writing forms with
the rule approval permission, and require an explicit craft selection.

## Matching approvals

Replace the device lookup in 0081 with a read of the existing Identity
queues. Leave old device data untouched and ignore it. Hub computes the
same approval subject from the rule set, version and exact stored text
that it uses for authorisation. Display it alongside the draft. Match
the permission, subject and author to a single request. This lets the
writer use a second device without transferring a local approval ID.

Reviewers see requests assigned to them in Approvals. They can compare
the request ID and subject with the exact text on Hub standards. Never
infer another writer's approval from a missing inbox entry. Show
activation only to the writer with a single matching, unexpired approval.
Identity still verifies step-up, distinct people and single use. The hub
still checks the author and the exact text. Refreshing after a confirmed
change only rereads data. Never repeat a write automatically.

## Shared standards

Check hub access and reject synthetic writers in production before
requesting or spending an approval. Under the hub's rule lock, refuse
to replace a newer active version with an older draft. A refused
activation can consume the ticket once Identity has authorised it.
Never restore a spent ticket. Write a fresh version and have it
reviewed if necessary.

No operational checklist, finding, packing value, approval or activation
is supplied by this change. Swayam handles both distinct accounts in
development under 0105.
