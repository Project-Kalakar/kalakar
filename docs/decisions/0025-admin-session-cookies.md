# 0025 · Admin console session cookies

- **Date:** 3 December 2026
- **Decided by:** the founder
- **Asked for:** stage 1, admin console (task 1.20)

## Question

May the admin console keep both session tokens in secure, HTTP-only cookies with
`SameSite=Strict`?

## Answer

Yes. The access and refresh tokens both use `Secure`, `HttpOnly` and `SameSite=Strict` cookies.

## Consequences

- The browser sends the cookies with same-site requests. Browser JavaScript cannot read them.
- Identity continues to govern token expiry, refresh rotation, session revocation and step-up.
