# 0058 · Condition notes and ready reports are built before the condition codes exist

- **Date:** 11 December 2026
- **Decided by:** the founder
- **Asked for:** task 1.38 (DM-06 §15 item 5: nobody has written the condition-code namespace)

## Answer

**Build 1.38 now.** Tests use clearly labelled synthetic reason codes only (§B14). The real codes are added
when operations writes them, reviewed with the QC checklists (DM-06 §15). Until then, the console offers no
code list, so no real condition note can be recorded.
