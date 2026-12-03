# 0024 · Staff sign-in limits, and the leaked-password check

- **Date:** 3 December 2026
- **Decided by:** the founder
- **Asked for:** stage 1, identity (tasks 1.11, 1.13, 1.15)

## Answers

| Limit | Figure | Source |
|---|---|---|
| Access token | 15 minutes | DM-02 §16 |
| Staff session, and its refresh tokens | 8 hours | DM-02 §16 |
| Step-up | 15 minutes | Blueprint §13 |
| Invitation | 48 hours | DM-02 `invitation_48h` |
| Wrong tries before the account locks | 5 | Founder |
| How long it stays locked | 15 minutes | Founder |
| Shortest password | 12 characters | Founder |
| How long an approval request stays open, and an approval can be used | 24 hours | Founder |

**Leaked passwords** (blueprint §18) are refused through the free Have I Been Pwned range service: it is
sent the first five characters of the password's SHA-1 and nothing else. **If it cannot be reached, the
password is refused.**

## Consequences

- The figures are constants in SVC-01 with this record as their source: DM-02 has no rule set for them.
- A buyer's session length is asked when Google sign-in is built (1.12).
