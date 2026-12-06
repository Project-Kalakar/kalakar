# 0050 · How long a buyer stays signed in

- **Date:** 6 December 2026
- **Decided by:** the founder
- **Asked for:** task 1.12, Google sign-in for buyers

## Questions

1. Buyers sign in with Google and stay signed in through a session that renews itself while they keep
   visiting (plan §B2: rotating refresh tokens). How long may a buyer stay away before signing in
   again?
2. Should a buyer who visits often also sign in again after some time?

## Answers

1. **30 days.** A buyer who has not visited for 30 days signs in again.
2. **Yes, every 90 days.** A buyer always signs in again within 90 days of signing in, however often
   they visit.

## Consequences

- DM-02 holds both: each refresh token's `expires_at` is 30 days after it is issued, and the session's
  `absolute_expiry` is 90 days after it starts. The schema sets no upper limit on either.
- These two figures are the founder's, recorded here, like the staff sign-in limits (decision 0024).
- 1.12 still waits for the Google OAuth client.
