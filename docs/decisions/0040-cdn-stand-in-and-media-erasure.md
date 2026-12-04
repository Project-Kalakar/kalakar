# 0040 · A stand-in for the CDN until hosting, and Media's erasure with SVC-15

- **Date:** 4 December 2026
- **Decided by:** the founder
- **Asked for:** task 1.34 (session 10)

## Questions

1. When a person withdraws their likeness consent, DM-15 §09 unpublishes every approved picture of
   them and records a CloudFront invalidation ID on the asset. No CDN exists until hosting (task
   1.65), and invalidating CloudFront needs a new package, `@aws-sdk/client-cloudfront`, that cannot
   be tested without AWS. What should Media do until then?
2. DM-15 §09 also erases a person's pictures when the vault announces `ErasureCompleted`: every
   version of every key, in both regions, destroyed by a system principal of its own, with a purge
   record. No checklist task names it. The vault cannot announce an erasure until SVC-15 (stage 2),
   and deleting versions in two regions needs AWS. When should it be built?

## Answers

1. **A stand-in now, CloudFront at 1.65.** Media takes a CDN through an adapter. In development
   and tests a stand-in records an invented invalidation ID; in production Media refuses to start
   until a CDN is configured. The CloudFront client is added at 1.65, when it can be tested.
2. **A new task, built with SVC-15.** Task **2.51** is added to stage 2 in both checklist lists.
   1.34 covers the consent mirror, approval on consent, and withdrawal.

## Consequences

- Until 1.65, a withdrawn picture leaves the `pub/` path at once, but nothing is cached to clear:
  no CDN serves it.
- Until 2.51, a person's erasure in the vault does not reach their pictures in Media. So far Media
  has run only on MinIO and test MongoDB, with test accounts; this is listed in Open questions so
  that it is settled before a real person's picture is uploaded.
