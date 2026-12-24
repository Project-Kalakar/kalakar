# 0135 · Picture review and upload progress

24 December 2026 · Codex · **Option C confirmed by Swayam on 25 December 2026** · admin design §9, 0031, 0039, 0105

Show upload progress and review status. Use private, expiring previews and check consent
before publication. Require a reviewer other than the uploader and a reason for rejection.
If a status check fails, retry only that check to avoid a duplicate upload.

Split Pictures into the review queue, upload form, personal uploads,
withdrawal of a published picture and intake rules. Only offer the views
allowed by the caller's permissions. A withdrawal-only session has no
reason to load an intake rule. Do not suggest the withdrawal form lists
every published picture. The service has no such listing.

Show the current rule when available. Keep the server's two-person proposal
and publication path and the pre-existing defaults from 0031. Validate the
saved proposal before showing a publish action. An unreadable local draft
must not break the screen. Keep the response in the current view and warn
if the browser cannot save it. Never resubmit an approval automatically.

Use private review previews without a referrer. Drop the review grid on
leaving that view. Do not offer publication for one's own upload, for a
different state, or until a current preview has loaded. Hide expired
previews and refresh manually. Keep the existing location warning, gate
results and likeness check at publication. There is no claim of current
consent from an image alone. Rejecting requires a reason. Keep the
work-in-progress upload disabled under 0039.

An interrupted status read shows a retry for that asset. Retry only the
read, never open or confirm another upload. Retain the selected file and
progress when changing picture views within the desk. No changes to Media,
storage permissions, data models, review authority or consent policy.
