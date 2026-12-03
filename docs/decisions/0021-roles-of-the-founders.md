# 0021 · Roles: what each founder holds, the second approver, and what the shipped roles contain

- **Date:** 3 December 2026
- **Decided by:** the founder (Swayam), after being shown every role DM-02 ships, what each allows, and
  which actions need two people
- **Asked for:** stage 1, identity (task 1.14; plan §B14)

## Answers

1. **Swayam holds SUPER_ADMIN.** The founder first asked that it also bypass the checks. After the
   explanation below the founder confirmed it **on the documented terms**: every permission, and no
   bypass of the authenticator code (step-up), of the second person, or of the four impossible acts.
2. **The other founder holds a new role, `FOUNDER`:** all business work, payouts included, and approval
   as the second person; no managing roles, settings, kill-switches or retention, and no power over a
   stronger account.
3. **Each founder approves what the other asks for.** Nobody approves their own.
4. **ADMIN is seeded for future staff and held by nobody:** daily work only.

## Why SUPER_ADMIN bypasses nothing

The checks are in the data models, which are not edited (rule 2), and in decision D-16 ("no god mode"):
`detokenisation_log_success_was_elevated`, `dual_control_request_approver_differs` and its sisters on
each owning row, `audit_record_approver_not_actor`, and the absence of any permission for the four
impossible acts. They also limit what a stolen password can do.

## What each role holds

| Role | Permissions |
|---|---|
| SUPER_ADMIN | Every permission a person can hold (all but the five marked "system only") |
| FOUNDER | The same, less: `system.role.create`, `system.role.edit`, `system.role.assign`, `system.settings.edit`, `system.flags.edit`, `privacy.retention.edit`, `privacy.budget.raise`, `audit.disposal.request` |
| ADMIN | Daily work in artisans, pieces, hub, stock, batches, orders, corporate, campaigns, catalogue, media, GI claims and support tickets. Nothing that needs step-up or a second person; nothing of people's data, staff, roles, settings or the audit trail; payouts to look at only |
| ARTISAN, BUYER, CORPORATE_BUYER | Their own account. What else is theirs is added with the features that need it |

FOUNDER is a composed role, not a system one. It keeps `system.super_admin.grant` and
`system.dr.failover.execute` so that its holder can be the second signature; making a SUPER_ADMIN also
needs `system.role.assign`, which it lacks, so its holder can approve one but not ask for one.

## Rules that follow

- Nobody gives a role, or invites to one, holding a permission they do not hold themselves (blueprint
  §13). Nobody suspends an account holding a permission they do not hold.
- Nobody is invited to SUPER_ADMIN: a person is invited to another role first, and made SUPER_ADMIN with
  a second person's approval.
- The first SUPER_ADMIN is made by a command on the server, once, while there is none. If the only
  SUPER_ADMIN loses their authenticator, only a command on the server helps.
- Four keys are in the catalogue that DM-02, DM-01 and the blueprint do not list: `account.self.manage`,
  `system.super_admin.grant`, `privacy.principal.register` and `account.erasure.apply` (why:
  `packages/permissions/src/catalogue.ts`).
