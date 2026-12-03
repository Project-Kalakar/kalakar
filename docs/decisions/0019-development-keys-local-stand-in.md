# 0019 · Keys in development: a local stand-in behind an adapter

- **Date:** 3 December 2026
- **Decided by:** the founder
- **Asked for:** stage 1, privacy vault (task 1.05), before it is built

## Question

The privacy vault encrypts every person's data under AWS KMS keys, and AWS is connected only at
deploy (decision 0008). How should keys work in development and CI?

## Answer

**A local stand-in.** A key adapter with two implementations: real AWS KMS, and a development one
whose master keys live in `.env` and which refuses to start in production.

## Consequences

- No cost, and it works offline and in CI.
- The real KMS implementation is written with the vault but can only be tested once an AWS account
  exists. **It must be tested against real KMS before any real personal data is stored** (stage 1,
  go live).
- The stand-in must refuse to start in production on its own check, not by convention, and nothing
  it encrypted is ever carried into production.
