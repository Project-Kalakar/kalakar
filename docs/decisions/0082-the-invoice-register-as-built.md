# 0082 · The invoice register as built

- **Date:** 14 December 2026
- **Decided by:** Claude Code, at the founder's request to work without stopping; **confirmed by the founder** on 14 December 2026 ("confirm all for now";
  changes, if any, to follow)
- **Asked for:** tasks 2.23, 2.24 and 2.25 (DM-04 §05 to §08, §11)

## Choices made

1. **The printed number is DM-04's:** `KLK/B2C/26-27/1` for a consumer, `KLK/B2B/…` for a company, `KLK/CN/…` for a
   consumer's credit note. DM-04 names no form for a company's credit note, so it is `KLK/CNB/…`. **This form runs
   out at 99 invoices in a year** (request R-0035); the accountant should choose the final one before the first
   real invoice.
2. **Who issues one.** Until orders are built (stage 3) a person issues it, with `order.invoice.issue` (daily work).
   A credit note needs `order.invoice.credit`, which asks for step-up. These are new permissions (catalogue 15),
   inside DM-02's existing `order` group. Run `--seed` after taking this version.
3. **A credit note reverses the whole invoice.** DM-04 allows one credit note for an invoice, so a part would leave
   the rest uncreditable.
4. **A piece is on one invoice at a time,** until that invoice is credited: DM-04 does not say so, and nothing else
   would stop the same object being billed twice.
5. **The tax is worked out on the whole invoice** and shared among the lines, so the lines add up to it to the
   paisa. A line's share can then differ by a paisa from what the rate gives on that line alone.
6. **One rate for an invoice** (R-0037). Two rates are two invoices.
7. **A real invoice uses only a rate the accountant confirmed** (`confirmed_by_ca`). No rate is in the database: that
   is task 2.22, which waits for the accountant. Tests use invented rates under invented codes.
8. **In production a test account issues nothing,** because its invoice would take a number from the real, gapless
   series.
9. **Counters are seeded for twelve financial years,** 2026-27 to 2037-38: DM-04 §12 makes it a deployment step,
   because a missing counter on 1 April stops all invoicing.
10. **The time on an invoice is taken once its number is held,** so within a year a later number is never dated
    earlier. One that waits across midnight on 31 March keeps the year it was counted in.
11. **The events' key,** until there is a gateway, is the invoice's own ID in the `pay_` form (R-0036).

## Left for later

- **The printed document.** DM-04 §11 says it is drawn from the register when asked for. No stage 2 task asks for it,
  and it needs the business's own name, address and GSTIN.
- **`OrderCancelled`, `ReturnReceived` and the two corporate events** DM-04 consumes: nobody publishes them until
  stages 3 and 5.
- **CGST, SGST and IGST:** DM-04 §13 item 2 leaves the split to the accountant. The place of supply is kept as the
  two-digit state code.
