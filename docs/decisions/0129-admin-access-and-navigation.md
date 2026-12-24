# 0129 · Apply the admin design to access, navigation and Monitoring

24 December 2026 · Codex · **Option C confirmed by Swayam on 25 December 2026** · 0051, 0094, 0105, 0124–0126

Use a responsive admin layout with light and dark modes, adjustable display density,
permission-based navigation and personalised summaries. Follow the supplied console
designs and [extend their patterns for missing screens](0143-console-design-coverage.md).

Use the supplied admin tokens unchanged, the thread mark, locally served Jost,
Bodoni Moda and DM Mono, and light/dark and density choices. Store only an
explicit choice on the device. Share the existing controls through @kalakar/ui.
Use the desktop rail from 960 px, a modal drawer below it, and the split sign-in
layout from 820 px. Keep the offline path for prepared devices. Do not put an
invitation token into a new route, local storage, a screenshot or a log.

Group the existing pages under the handoff's headings. Preserve the permission
tests, the existing names used in the account instructions and the capabilities
staff already have, including hub standards, returns, invoices and the inbox.
The session reports permissions and a sample flag. It does not supply a role
label or establish that a non-sample account is on the production site. Never
infer either. Keep the first administrator setup entry available without testing
for an existing administrator from the public page. Only Swayam uses this path.

Use a native modal for identity verification. Keep explicit retry by the user
after verification. Automatically resubmitting a form could repeat a sensitive
write or act on a draft that has since changed. Signing in, session renewal,
the approval lifecycle and server authority are unchanged.

Plot the current counts by record type and stage. Keep a text legend, separate
counts and the sample and reporting-off states. A company may have more than
one record. The design's trend lines, comparisons and time-range controls need
more history than the current reporting contract supplies. Do not draw invented
trends, display fictitious alarms or offer retries on read-only evidence. The
other pages inherit the shared styles. Individual layouts remain further work.

Overview checks the current session on the server and returns only counts.
It shows approval requests waiting for this person, their own usable approvals,
the complete picture review queue and own uploads, payouts due in 48 hours
including overdue payouts, and the first page of returns to decide (0130).
Count pictures in one aggregation without issuing preview links. Omit an
unauthorised source and distinguish unavailable from zero. Cards open the
corresponding desk without acting. No automatic refresh or background polling.
Applicant counts still need a cluster selection. Rights requests, recent
activity and switches remain outside this summary.
