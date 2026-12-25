# 0153 · Settings and artisan self-registration

25 December 2026 · Codex · **To be confirmed** · 0021, 0052, 0105, 0129, 0143

## Scope

Follow admin brief §16 and its Settings and switches design. Use the
installed DM-05 control for `artisan_self_registration`. The switch
label describes the feature, so a stopped feature shows Off and the
database guard is engaged. Read the effective state through
`app.switch_engaged`. If the seed row is missing, show Off and prevent
changes. Keep field visits independent. This work does not open a
public application form.

The plan defers the commission service. Show `custom_builds` as
unavailable until its service is installed. The rest of the sample
keys do not establish controls in the current application. Keep launch
task 4.16 open. No new flags, launch setting, role or authority.

## Authority and recovery

Use `system.audit.view` to read and `system.flags.edit` to change.
The seeded FOUNDER lacks edit access. Keep the server checks independent
of which buttons the console shows. Accept test users only in development
or test, and real staff only in production. The setting is global to one
database. Ask Identity for a fresh code at the staff endpoint on every
submission. Clear the code on each attempt. Never pass the code to Artisan,
store it in the browser or include it in the switch audit.

Require a short single-line reason of 5–240 characters, without personal
details. Lock the row and compare the timestamp seen by the writer,
including all six decimal places. A stale form cannot overwrite another
edit even after a round trip back to its original state. Refuse an
unchanged state. Never create a missing switch or automatically retry a
change. On conflict reload and review the latest record first.

Record the actor and both states and reasons through the existing audit
outbox in the same transaction. An audit refusal rolls back the switch.
DM-05 clears the stored reason on reopening. After a reload use the audit
entry for the matching actor, action, service and exact change time.
While the relay catches up, show that the reason is unavailable. Never
substitute a previous reason. Include the new audit action in the normal
seed refresh before using this screen on an existing stack.
