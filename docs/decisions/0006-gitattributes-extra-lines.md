# 0006 · Extra `-text` lines in `.gitattributes`

- **Date:** 28 November 2026
- **Decided by:** the founder
- **Asked for:** stage 0, task 0.01 (CLAUDE.md rule 3)

## Question

Add the files the planned `.gitattributes` does not protect as `-text`, so git never converts
their line endings and their md5 still matches?

## Answer

Yes. Added beyond the planned lines:

- `DM-17_analytics_tests.py`, `DM-17_merkle_verify.py`, `DM-17_analytics_users.xml`: DM-17's
  ClickHouse and Merkle files, which no planned pattern matches.
- `DM-00_DIGEST.md`: its copy in `docs/data-model/`.
- `0001_dm-*_schema.*`: the plan names each service's schema copy
  `migrations/0001_dm-NN_schema.sql` (§B3), which `DM-*_schema.*` does not match (git
  patterns are case-sensitive on Linux, where CI runs).

## Consequences

Every reference file, and every copy whose md5 is in `docs/data-model/MANIFEST.md`, is stored
and checked out byte for byte (as delivered; they are LF, see CLAUDE.md Lessons). Everything else is LF.
