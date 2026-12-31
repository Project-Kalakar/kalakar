# 0166 · Proposed boundary for a notification contact read

29 December 2026 · Codex · **To be confirmed** · R-0009, 0084, 0109, 0159, 0165

Design only. R-0009 stays open. No change to a grant, vault response,
provider configuration or schema. The dispatch host still has no contact
reader. SVC-15 has a read grant on the phone and email classes under the
identity retention clock. That grant alone cannot authorise a send.
DM-01 requires human elevation for a successful log row and DM-02
disallows machine elevation.

## Separate authority for one send

Keep ordinary detokenisation, human step-up, dual control and emergency
access exactly as they are. Propose a distinct machine-only permission
for the notification dispatcher to request one contact for a specific
send. Give it no generic token lookup and no ability to issue, list or
search tokens. Deny a human, proxy, delegated actor or different service
even if it has the same token-class grant. Never construct a user session
or write a fictitious step-up timestamp.

Extend the existing contact port with a channel and a stable send key.
Derive them from the persisted chain and pinned wording. Require a
current dispatching notification, same recipient, scope, channel, purpose,
rule and template version. Validate the active attempt on retries. The
same send key may retry the same delivery after a timeout. It must never
become authority for a new recipient or a different contact. Bind the
contact version on first use. If it changes, withhold and flag the
uncertain delivery for reconciliation.

## Current destination

Resolve the principal through the vault. Have the owning service identify
the current contact token using a narrow internal contract. For a buyer
require the active matching account in Identity. For a maker require the
matching verified profile in Artisan, including the offline case. Withhold
an unsupported recipient, an unverified or ambiguous contact, a mismatch,
or a missing binding. Never pick the newest token of a class, infer an
address from an invitation, or read an order's delivery address. Check
recipient, token ownership, class, scope, grant, erasure and key status
again in the vault.

## Evidence and refusal

A versioned DM-01 change must distinguish service delivery from every
human elevation. Require the exact service, actor, permission, single
contact, identity clock, notification, send binding and channel together.
Reject a null or contradictory field explicitly. Keep existing checks on
old rows, append-only protection, partitions, budgets and grants. Log a
permitted read before returning the value. Record refusals without an
address. A failed evidence write releases nothing. No cross-service call
inside a database transaction.

Return the contact and its suppression digest in memory only. Before
each attempt check current consent and suppression where required,
including retries. Keep the current separately governed transactional
path. If the contact is withheld, retain the in-app item. A transient
vault outage defers the attempt. Keep the existing escalation clock
and do not record an external acceptance without provider evidence.

## Work needed before any activation

1. Specify the send binding and concurrent revocation behaviour in
   DM-01 and the owning contracts. Add the permission through the
   machine-only path. Apply 0094, including independent migration tests,
   manifest, counts, old and new suites, both clocks and restore tests.
2. Test forged notification IDs, changed principals, stale bindings, wrong
   channels, scope swaps, multi-token requests, human privilege substitution,
   withheld and erased mappings, revoked consent, clock expiry, key failure,
   lost responses and concurrent retries. Prove there is no token, contact,
   text or suppression digest in application logs or event payloads.
3. Test the full worker with isolated sample providers, including refusal
   and timeout after acceptance. Verify the production guard. Real policy,
   wording, provider accounts, legal clearance and activation remain separate.
