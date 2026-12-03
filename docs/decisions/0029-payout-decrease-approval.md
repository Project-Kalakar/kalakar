# 0029 · Dedicated approval for a payout decrease

- **Date:** 4 December 2026
- **Task:** 1.28
- **Decision:** Swayam approved a dedicated permission for payout decreases.

Give `artisan.payout_rate.decrease` to SUPER_ADMIN and FOUNDER through their existing role
definitions. Both founders step up and the second founder decides through the Identity approval
inbox. Each approval covers the proposed terms and the previous rate version. The requesting
founder uses the approval once. An initial rate, increase, or correction that leaves the amount
unchanged uses the existing `artisan.payout_rate.edit` permission and one person's step-up.
