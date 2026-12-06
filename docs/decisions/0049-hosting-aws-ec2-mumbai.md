# 0049 · Hosting: AWS EC2 in Mumbai

- **Date:** 6 December 2026
- **Decided by:** the founder
- **Asked for:** plan §B14, "Hosting provider and region"; task 1.65

## Question

The plan's server is one 8 GB Linux VM in Mumbai running Docker Compose (§B13). The vault's keys
(KMS) and the picture storage (S3) are already planned on AWS in Mumbai (`ap-south-1`). Who should
provide the VM?

## Answer

**AWS EC2, in Mumbai (`ap-south-1`)**, in the same account as the keys, storage, Secrets Manager and
CloudFront.

## Consequences

- 1.65 now waits for the AWS account. The instance type and its monthly cost are settled with the
  founder at 1.65.
