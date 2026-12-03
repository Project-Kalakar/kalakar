# 0023 · Authenticator secrets: AWS Secrets Manager, with a development stand-in

- **Date:** 3 December 2026
- **Decided by:** the founder
- **Asked for:** stage 1, identity (task 1.11)

## Question

DM-02 §04 keeps an authenticator's secret out of the database: the row holds a reference into AWS Secrets
Manager. There is no AWS account yet. How are they kept in development?

## Answer

**As decision 0019:** one adapter, two implementations. AWS Secrets Manager, and a development stand-in:
an encrypted file that refuses to work in production.

## Consequences

- The AWS one is written and **untested** until the account exists. It must be tested before any real
  staff account.
- AWS charges a small monthly fee per stored secret: one per staff member.
- Nothing in the stand-in's file is ever carried into production.
