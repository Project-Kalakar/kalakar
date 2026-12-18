# 0102 · The founder's answers, session 23

- **Date:** 18 December 2026
- **Decided by:** the founder (Swayam), answering the session's questions at its start
- **Asked for:** the questions open at the end of session 22 (CLAUDE.md, Open questions), and the handover to
  Codex after this session

## Answers

1. **Decisions 0097 to 0101 are confirmed** as built: payment against a Razorpay stand-in, DM-04 revision
   1.3, shipments and delivery, returns, the buyer's own name and addresses with DM-01 revision 1.3.
2. **Returns follow DM-12 (F-14).** Natural variation and a changed mind are declined. Only damage in
   transit and a piece not as described may be taken back. The return page keeps its present words
   (decision 0100, choice 1), and no DM-12 version is written for this.
3. **The apology credit is a person's decision each time.** `fulfilment.policy`'s `apology_credit_minor`
   stays null. After a late capture or a QC refund the credit is logged `manual_required` and staff decide
   case by case, as now.
4. **Availability's confidence weights (task 3.05)** are built now with **labelled synthetic weights**,
   usable in development and tests only and refused in production. The real weights are the founders' to
   give before launch.
5. **A checkpoint for the handover to Codex:** a tag on GitHub at the start of the session
   (`checkpoint/session-23-start` on `9cbdc01`), and at its end a final tag and an `AGENTS.md` that sends
   Codex to `CLAUDE.md`, the plan and the same rules. No offline backup bundle.
6. **The checklist while Codex works:** `BUILD_CHECKLIST.md` is the list that counts. The next Claude session
   copies its ticks to the online page (which only Claude's tools can write).
7. **The drafts in `docs/proposals/`** (QC checklists, packing specification, reason codes,
   `notification.delivery` v1) **are approved**, the founder says. *What Claude Code found* (18 Dec 2026): the
   laptop's development databases hold none of them in force: `kalakar_hub`'s `app.rule_version` is empty, and
   `kalakar_identity` has no staff account (14 system accounts and one buyer), so no console has been signed
   in to on this stack. Read as: the founders approve the drafts' words; entering them in the console, one
   founder writing and the other approving, is still the founders' own act (DM-18's two-person rule). Claude
   Code and Codex never do it for them. It stays on the open list. *Changed by 0105:* in development Swayam
   alone enters and approves them, with two accounts.
8. **The Atlas password and the Google client secret** have **not** been changed yet. Both stay on the open
   list, needed before launch.
