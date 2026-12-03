# 0030 · Who can change an artisan's status

- **Date:** 4 December 2026
- **Task:** 1.30
- **Decision:** Swayam gave both founders this authority and allows it on roles explicitly granted the permission.

Use `artisan.status.edit` for pausing, suspending, retiring and reactivating a verified artisan.
These changes affect whether pieces can be offered, so the implementation requires step-up.
SUPER_ADMIN and FOUNDER receive the permission through their existing role definitions. Other
roles can receive it through the guarded role-assignment process.
