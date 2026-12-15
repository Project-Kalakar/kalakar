# 0085 · The invoices screen in the admin console

- **Date:** 15 December 2026
- **Decided by:** Claude Code, at the founder's request to work without stopping; **to be confirmed by the
  founder**
- **Asked for:** "an invoices screen in the admin console" (CLAUDE.md, Next), for the register of decision 0082

## Choices made

1. **Where.** A section "Invoices" of the admin console, for staff who may see invoices
   (`order.invoice.view`). It shows one series of one financial year at a time, newest first, a hundred to a
   page, with each invoice's buyer, lines, tax and rate when opened; and the GST rates in force today, each
   marked when the accountant has not confirmed it.
2. **Issuing.** Until orders exist (stage 3), a person with `order.invoice.issue` issues one here: a consumer's
   order or a company's (with its GSTIN and purchase order), the state code of the place of supply, and its
   lines (what it is, its HSN code, the quantity, what was charged with tax, and the piece if it is one). The
   console makes the invoice's ID once, so a second press of the button gives the same invoice.
3. **Crediting.** A person with `order.invoice.credit` issues the credit note of a whole invoice, after step-up,
   as decision 0082 has it.
4. **The words are SVC-10's refusals**, each in plain language; what SVC-10 would refuse is refused by the
   admin backend first, by the same rules.
5. **Nothing can be issued yet.** No GST rate is in the database until the accountant confirms one (task 2.22),
   so every invoice is refused by name ("No GST rate is in force for that HSN code today"), and no number is
   taken. The browser journey shows exactly that.

## Left for later

- The printed invoice (DM-04 §11), which needs the business's own name, address and GSTIN.
- Searching invoices by order or by piece.
