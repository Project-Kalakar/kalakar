# 0008 · Local S3: Chainguard's MinIO build

- **Date:** 28 November 2026
- **Decided by:** the founder
- **Asked for:** stage 0, task 0.11 (plan §B8 stage 0 step 3: "MinIO (S3 for development)")

## Question

MinIO stopped publishing free Docker images in October 2025 and put its community edition in
maintenance mode in December 2025. What runs as S3 in development?

## Answer

- Development uses **Chainguard's free MinIO image**, built from MinIO's source and maintained.
  It has the S3 features the data models rely on: versioning (DM-15's erasure) and Object Lock
  (DM-17's evidence).
- The founder connects the real AWS services (S3, KMS, SES) when the website is deployed.

## Consequences

- Same role as the plan's MinIO; only the image's publisher differs.
- Chainguard's free tier publishes the `latest` tag only. The image is pinned by digest in
  Docker Compose (decision 0003) and updated on purpose.
- **Stage 1 needs a key-management service before deploy:** the privacy vault cannot run
  without one (plan §A2 item 1). How it runs in development is asked at stage 1.
