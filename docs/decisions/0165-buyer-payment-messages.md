# 0165 · Buyer messages for three payment events

29 December 2026 · Codex · **To be confirmed** · 0084, 0097, 0104, 0159, 0160, R-0041

## Which events

After both DM-16 1.3 invariant markers are present at startup, register
`notification.payment` for the three events DM-18 §13 assigns to SVC-15.
Keep the payment topic off on the previous model. Apply the upgrade and
restart under the existing runbook. The markers are a compatibility check.
The operator still has to verify the actual validators and grants. Do not
replay historical messages or apply a database upgrade as part of this change.

| Event | Template | Check before looking up a principal |
|---|---|---|
| InvoiceIssued | invoice.issued | Consumer order and B2C series, invoice UUID encoded in the aggregate, gross equal to the order total |
| PaymentFailed | payment.failed | Linked intent still failed with nothing captured |
| RefundCompleted | refund.completed | Linked intent shows a partial or full refund covering the event amount |

The invoice publisher keys the event by the invoice UUID in display form.
Only failure and refund events use the intent ID. Resolve the consumer
order within the event's sample scope. For the latter two, verify the
persisted intent ID, order, scope and exact amount against Payment.
Use the same read-only view as the register. Never ask the gateway.
A failure can be superseded by a late capture. Phrase any eventual
approved wording as a dated event, never as a guarantee about the bank.

## Recipient and content

Use only the buyer role for the user recorded by Order. Never use the
event actor as the recipient. A missing link, inconsistent record or
unavailable principal gives no recipient. A failed dependency call propagates
to the worker for retry. Corporate invoices await the separate corporate
recipient and access decisions in Stage 5.

Use the transactional order_updates category for the sample editor.
Expose only order and event_date (India date). Omit failure classifications,
numbers of invoices, amounts, reasons, addresses and gateway data. Offer
only channels in the buyer chain with matching in-app wording. Keep the
two-person review, version checks, deduplication and suppression rules.

No rule, template or provider is activated here. R-0009 remains open.
There is no unattended contact read or outbound delivery. Keep 2.36
open through actual approvals and verification of the deployed channels.
