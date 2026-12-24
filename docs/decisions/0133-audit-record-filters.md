# 0133 · Audit trail by India day

24 December 2026 · Codex · **to be confirmed** · admin design §7

Keep the existing server searches by entity, person with a specific relationship
or correlation ID. Preserve the current permission, redaction and paging rules.
Never issue an unscoped query. Keep the submitted search visible with its
results. Fetch older records with that same search even if the inputs have
since changed. On failure keep the current rows and let the reader retry.

Filter the records in memory by exact action and inclusive India dates of
occurrence. Display the number matching, the number loaded and whether another
page is available. Keep access to the next page even when every loaded row was
filtered out. These counts cannot establish a total outside the records loaded.
Clear filters restores the loaded set. Clear removes the search and its results.

Use the handoff’s eight columns on wide screens and labelled fields on smaller
screens. Abbreviate long references in the row and keep each complete value
in its details. Display the before and after values returned
by the service, with a dash for an absent or null value. Use each row's disclosure
to inspect the service, event, role, session, elevation and recording time.
Retain the sample marker. Offer no edit or deletion.
