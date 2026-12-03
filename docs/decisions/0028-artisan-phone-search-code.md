# 0028 · Artisan can request the phone search code

- **Date:** 4 December 2026
- **Task:** 1.25
- **Decision:** Swayam approved the phone-only lookup for SVC-02.

Extend decision 0022 to let SVC-02 ask the vault for the phone search code before issuing any
tokens for a field application. SVC-02 can compare it to its own application and artisan rows.
The lookup stores nothing. The scope of Identity's lookup and all detokenisation grants stay
the same. R-0007 records the change for the next DM-01 revision.
