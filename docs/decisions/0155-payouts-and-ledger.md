# 0155 · Payouts and ledger

26 December 2026 · Codex · **To be confirmed** · 0083, 0086, 0105, 0108, 0129, 0143

## Staff view

Use the supplied Payouts layout for the due list, maker balances,
manual payments and daily proof. Keep reserve movements on a separate
tab for people with the reserve permission. Show the current chart
of accounts separately from the recorded daily proof. A broken posting
chain requires attention even when debits equal credits.

The engine’s 48 hours describe the look-ahead list, including overdue
items. The payout remains due on the seventh India day after delivery.
Keep the manual bank rail and amount agreed for each piece under 0083.
Match the engine’s entries to the open payouts by order and piece.
If a match is missing, leave the corresponding amount and due total
unavailable. Never interpret a lagging read as a zero payment.

Use INR accounts, including those with no current debt, for the maker
balances. Count paid transfers by release time from the start of the
current India month up to, but excluding, the next. Use the ledger clock,
integer paise and the caller's data partition. The reserve and the daily
proofs are system-wide. Restrict shared financial records to real staff
in production and synthetic staff on the isolated development and test
systems. Keep the existing service checks on each operation.

## Manual transfer safety

The approving founder cannot start the payment or record either outcome.
Keep the attempt ID through a failed start request. Only the current
submitted attempt can acknowledge that retry. Bind success and failure
forms to the transfer attempt number that the member of staff saw.
Compare it under the payout lock so an old tab cannot settle a later
attempt. Repeating the same successful reference for that attempt remains
idempotent. Refresh the ledger after recording a change.

No transfer is initiated by the site. Check the bank before retrying
any payment. This work does not authorise a bank action, change the
release rule, enable advances or introduce an automated payout rail.
