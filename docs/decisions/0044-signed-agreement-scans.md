# 0044 · Signed agreements are kept in a private bucket of their own

- **Date:** 6 December 2026
- **Decided by:** the founder
- **Asked for:** task 1.74, the artisan screens (sessions 10 and 11)

## Questions

1. Recording a signed agreement needs a `document_ref` (DM-05, `agreement`): where the signed
   agreement is kept. Media's model (DM-15) has no usage for agreements. Where should they be kept?
2. A scan shows the artisan's name and signature. Who may open one in the console?

## Answers

1. **In a private storage bucket of their own**, separate from Media's, used only by Artisan
   (SVC-02). `document_ref` is the scan's key in it.
2. **Only the two founders**, one scan at a time, after step-up, with each opening recorded in the
   audit trail.

## Consequences

- In development and tests this bucket is on MinIO. At deploy it is an S3 bucket in Mumbai, which
  needs the AWS account (a small monthly fee). It is added to 1.65's list.
- DM-05 §08 says `document_hash` pins "the exact rendered PDF". Which file is hashed for a paper
  agreement (the PDF that was printed, or its scan) is settled from DM-05 when this part is built,
  and asked if DM-05 does not settle it.
- No real agreement is recorded until the lawyer has written the agreement's wording. Tests use
  synthetic documents.
- How long a scan is kept, and what an erasure does to it, is counsel's question (in Open questions).
