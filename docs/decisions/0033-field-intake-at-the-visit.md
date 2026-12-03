# 0033 · Field intake is one step at the visit, and a visit is at most 30 days old

- **Date:** 4 December 2026
- **Decided by:** the founder
- **Asked for:** the verification of Codex's work (session 9), tasks 1.25

## Question

Blueprint F-04 says nobody verifies their own intake. As built, one person could capture an
application, have a colleague record the visit, and then approve it. A visit dated 1970 was accepted.

## Answer

1. **On the field path the record is captured at the visit.** The person who fills the form is
   recorded as the visitor in the same step, and only someone else may approve or reject.
2. **A visit may be dated at most 30 days back**, and never in the future.

## Consequences

- There is no separate "record a visit" command for field intake. The audit action `visited` stays
  registered for F-05 (self-registration), which is idle.
- The same form sent again is the same visit: a different visit time under one form ID is refused.
- No data-model change: `artisan.intake_by` is the visitor, who is the person who captured.
- The 30 days is a constant in SVC-02 with this record as its source: DM-05 has no rule set for it.
