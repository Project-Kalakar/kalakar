# 0150 · Complete GitHub checks during temporary public visibility

25 December 2026 · Swayam's instruction · 0001, 0002 and 0012

Swayam changed visibility to retry checks that had been blocked before
checkout. He initially requested local commits only. Before the next
commit he explicitly replaced that instruction. Continue the normal
0012 pushes to main while public and work through the outstanding GitHub
checks before he restores private visibility.

Visibility, billing, limits and access remain Swayam's responsibility.
No agent changes any of these settings. The contents identified in 0002
travel with the repository. The founder was alerted. Keep credentials,
temporary files, raw test output and personal data out of commits.

Retry the existing blocked runs in order, checking each SHA and both
jobs. Avoid cancelling an active run with a push or a retry on the same
workflow. Keep tests on past commits separate from checks on new work.
When private again the normal 0012 rule continues. If Actions cannot
start, preserve the evidence and continue local work without ticking.
