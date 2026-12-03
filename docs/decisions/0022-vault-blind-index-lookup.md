# 0022 · The vault answers one more question: the search code of an email or phone

- **Date:** 3 December 2026
- **Decided by:** the founder
- **Asked for:** stage 1, privacy vault (1.06) and identity (1.11–1.13)

Number 0021 is kept for the founders' roles.

## Question

DM-01 §02 fixes five operations (tokenise, detokenise, reindex, consent state, rights request) and
"nothing else crosses the boundary". Sign-in by email must find the account holding that email, and
only the vault can compute the code it is found by (the pepper never leaves it). `tokenise` returns
that code but stores the value under a person, and at sign-in there may be no such person. May a sixth
operation be added?

## Answer

**Yes: `blindIndex`, for the identity service (SVC-01) only, `email` and `phone` only.** It normalises
the value, computes the HMAC under the active pepper and returns it. It stores nothing.

## Consequences

- Any other caller or class is refused, and a test holds it.
- It is an equality test and nothing more: it cannot list or read anyone. Guessing through it is
  limited where sign-in is limited (the gateway's rate limits, checklist 4.05, and the account lock).
- Request R-0007 asks DM-01's next revision to name the operation.
