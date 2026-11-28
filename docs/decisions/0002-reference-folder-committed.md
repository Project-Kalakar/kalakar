# 0002 · `kalakar-reference/` is committed in full

- **Date:** 28 November 2026
- **Decided by:** the founder
- **Asked for:** stage 0, task 0.01

## Question

Should `kalakar-reference/` be committed to the repository? It contains confidential business
documents.

## Answer

Commit everything in it: the build plan, the data models, the blueprint, the data-model history
and the business documents (`04_business/`).

## Consequences

- A fresh clone carries the source of truth, so the copies in the services can always be
  checked against it.
- The business documents travel with the code, so the GitHub repository must be private
  (decision 0001).
- `kalakar-reference/` is still never edited (rule 1). `.gitattributes` keeps it byte-exact
  (`kalakar-reference/** -text`, decision 0006).
- About 12 MB, mostly PDFs and HTML sources.
