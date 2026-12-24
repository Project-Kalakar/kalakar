# 0110 · The buyer’s operational clock after an order closes

19 December 2026 · Codex · **Option C confirmed by Swayam on 24 December 2026** · 1.10, DM-01 §12, DM-12 amendment 45

Automatically check the retention deadline for the buyer's operational data when each order
closes. Extend it only if the new deadline is later. If this affects a pending deletion,
require a fresh request, assessment and approval. The duration remains subject to legal review.

Order already publishes OrderClosed. Keep the event as delivered. A narrow internal read in Order
verifies the order reference, closed state, exact closure time and synthetic scope before returning
the buyer reference. Only the buyer has an operational address on a Seed order. No buyer identity
goes into the event. The vault resolves the existing buyer under its person lock.

Use the operational class's configured floor in calendar months from the India date of closure.
A later deadline extends the binding and any already deferred live operational key. An older event
cannot lower it. A duplicate has no effect. A missing order or buyer fails for retry. Never recreate
a destroyed key. Nothing here authorises key destruction or sets a new retention duration.

An intervening extension makes an earlier erasure assessment stale. Refuse approval or execution of
that scope. Keep the existing requirement for two distinct people and suppression before destruction.
A new assessment requires a fresh request. The separate per-return note key still disappears at
decision time under 0109. The operational clock cannot recover that key.
