# 0167 · Private video previews for one staff session

31 December 2026 · Codex · **To be confirmed** · 1.63, 0135 and 0147

The isolated test host used to sign a direct storage link to the HD
recording. Consent could change during the lookup, and the browser could
continue to use that link after withdrawal. Replace only the video part
of the review link in 0147. Keep image previews and public playback separate.

Issue an opaque random ticket after rechecking the awaiting-review asset,
receipt, policy, gates and current grant around the private storage lookup.
Keep the ten-minute maximum. Bind the ticket to the staff session, actor,
delegation, asset revision, grant sequence, notice and current HD object
version. Keep at most 1,024 tickets in memory on the single test host.
This is a resource bound for disposable tests. An old ticket can be evicted.
A restart loses all tickets. Refresh the queue to obtain a fresh preview.

Serve only a same-origin admin path. The gateway authenticates each GET.
Check the reviewer or original uploader's access again before and after
reading bytes. A recording must still qualify for review. A grant change,
fence, rejection, publication, expiry or replacement blocks later reads.
Never retrieve an older version by its ID. Check the version returned by
the current storage read. Allow full playback or one inclusive byte range.
Return no storage address or key. Forbid caching and cross-origin use.
Preserve the independent reviewer and sound checks on publication.

Bytes already delivered to the browser cannot be recalled. A read can
only check the latest consent known to Media. This does not establish
cross-host ordering, legal consent, storage isolation at deployment or
capacity for real recordings. Keep video restricted to the disposable
synthetic host. No real rule, approval, identity or deletion is involved.
Keep 1.61–1.64, 2.51 and 4.17 open.
