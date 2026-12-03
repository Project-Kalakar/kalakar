# 0027 · Reserve the artisan ID at field intake

- **Date:** 4 December 2026
- **Task:** 1.25
- **Decision:** Swayam delegated the choice for the implementation.

Use the offline submission's UUIDv7 as the applicant ID and the reserved artisan ID. The vault
uses that ID for the applicant's identity-class phone and name from the first capture. Approval
creates the artisan at that same reference, so privacy requests can use one vault subject across
both records. The application database keeps the two records distinct. Only approval creates
an artisan, and the field path leaves the Identity account reference empty under R-0015.

Real rejected-applicant retention follows the policy work in DM-05 §13. The reserved ID
introduces no new retention period.
