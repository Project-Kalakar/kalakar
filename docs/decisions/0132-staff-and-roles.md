# 0132 · Staff list and permission levels

24 December 2026 · Codex · **Option C confirmed by Swayam on 25 December 2026** · admin design §5, 0032, 0105, 0129

Let authorised staff search by account ID, filter by status, review permission levels,
manage invitations and suspend eligible accounts. Keep personal details hidden by default
and record each authorised reveal. Existing approval rules remain in force.

Use the existing staff list for ID and state filters. Match only the account
reference, ignoring case and outer spaces. Keep the complete reference on
screen so two accounts with similar prefixes remain distinguishable. Stack
the table fields on phones. Revealing a name remains an individual, recorded
read. No search index of names. Do not infer an activation date or lock
reason. The current list contains neither. There is no unlock operation.

Group permissions by the first part of their key. The admin service adds the
catalogue sensitivity for each permission on that role. Retain the original
list. An older response without a level shows “Level unavailable”. The server
still decides what the caller may do.

Keep the Manage control so someone selects an account before any role or
suspension form is displayed. Exclude the caller and closed accounts. Changing
either filter closes that form. Keep SUPER_ADMIN grants in Approvals. Show the
invitation form and pending invitations separately, only when authorised.
Discard a one-time link on leaving the form. Handle a denied clipboard by
leaving manual copying available. No automatic sending, assigning or retry.

Browser fixtures are intercepted. The existing disposable journey still uses
its own isolated identities. Only Swayam handles the two development logins.
