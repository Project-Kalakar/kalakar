# 0026 · Staff invitations are handed over by the inviter

- **Date:** 3 December 2026
- **Decided by:** the founder, in the session 6 brief
- **Asked for:** stage 1, admin console (tasks 1.20–1.21)

## Decision

Until email is available in stage 2, a newly created invitation link is shown once to the inviter,
who sends it to the intended staff member. The link has SVC-01's existing single-use and expiration
checks.

The browser reads the invitation secret from the link fragment, clears the fragment and submits the
secret in the request body. An address or name does not travel in the link.
