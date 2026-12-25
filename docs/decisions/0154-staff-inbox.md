# 0154 · Staff Messages and reliable paging

26 December 2026 · Codex · **To be confirmed** · 0084, 0129, 0143

Use the [inbox preview](../design/supplement/admin.html#messages) under
Workspace for each staff member’s personal Messages. Keep the supplied
Admin Messages layout for the separate template and delivery rule work.
No new sending path, provider, rule, staff permission or approval.

Keep the original in-app wording and language, India timestamps and
test labels. Show the unread total from the service and distinguish
the first unread message in the loaded list. A person explicitly marks
each message read. Opening the inbox leaves every message unchanged.

In DM-16, several messages can share a millisecond. Order by creation
time and then notification ID, both descending. Keep the existing
display ID as the cursor. Look it up within the signed-in recipient’s
records and continue strictly after both parts of the sort key.
Keep the delivered inbox index and the existing page limit.

Fetch one page per request for older messages. Preserve the last good
list on failure. After a confirmed write, reload from the first page
until the previous last row is found, with at most one extra page for
new arrivals. The service supplies the read time and count. If refreshing
fails, hide the stale count, pause actions on those rows and offer a
read-only refresh. Further history remains available through paging.
