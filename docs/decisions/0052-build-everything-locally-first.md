# 0052 · The whole website is built locally first; deployment comes last

- **Date:** 6 December 2026
- **Decided by:** the founder
- **Asked for:** the founder's own instruction (session 11)

## Decision

The founder: "I just want to completely make this website locally first, finalise everything, and
then I will deploy and move further with the startup plan." Three questions followed from it:

1. **When is a stage done?** When every task not waiting for deploy passes CI and the founder has seen
   it working locally. Deploy tasks stay in their stages, marked "waits for: deploy", and are all done
   together at the end.
2. **Outside companies during development?** They may be connected (Google sign-in, Razorpay's test
   mode, the WhatsApp, SMS and courier providers). What the founder does not want is anything that
   costs real money in development, such as AWS. AWS stays behind its local stand-ins until deploy:
   MinIO for S3, the local keys and secrets (decisions 0019, 0023) and the stand-in CDN (0040).
   An outside service that would charge money is asked about first.
3. **MongoDB?** Atlas's free tier, which the founder connects during development. Decision 0004 stands.

## Tasks marked "waits for: deploy"

In both checklist lists:
- **Stage 1:** 1.05 (the real KMS test), 1.65 (the server), 1.66 (the release pipeline), 1.67 (the
  domain), 1.69 ("the public catalogue is live"), and 1.71 (the search on the live site; it runs
  locally in the host test).
- **Stage 2:** 2.34 (the real SES) and 2.51 (its second region only).
- **Stage 3:** 3.30 (a real paid order; a test-mode order runs locally).
- **Stage 4:** 4.03 and 4.04 (backups off the server, a restore), 4.15 (live payments), 4.16 (the
  launch switches) and 4.18 (orders from strangers).

## Disagreement with the plan

The plan puts deployment inside the stages: stage 1 ends by going live (1.65–1.67, exit test 1.69),
and stage 4 is launch. The founder moves all of it to the end. The work itself (§B13) does not change,
only when it is done.

## Consequences

- The AWS account is needed only at deploy. Every AWS adapter is tested against the real service then,
  before any real person's data (decision 0019). Anything that differs from its stand-in is found only
  then, so deploy is a stage of work in itself, not a switch.
- Development holds only synthetic people (`KALAKAR_ENV`), on Atlas's free tier as well.
- What the free tier allows (users and roles, R-0002; multi-document transactions) is checked when the
  founder connects it.
