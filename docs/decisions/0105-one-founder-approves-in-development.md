# 0105 · In development, Swayam alone makes the accounts and approves, with two accounts

- **Date:** 18 December 2026
- **Decided by:** the founder (Swayam), after session 23
- **Changes:** decision 0021 (each founder approves the other's two-person actions) and 0102's item 7, for
  development only

## The founder's words

"This is running locally so only I can make accounts, and the other co-founder is my sister and she has no idea
about technical things, so only I will approve everything in this website till development. And only I can make
accounts currently."

## What it means

1. **Until deployment, Swayam is the only person who makes accounts or approves anything,** on the laptop's
   stack and in any local stack. The co-founder takes no step, and no plan, runbook or prompt may need her.
2. **The two-person rules stay exactly as built.** The data models refuse an approval by the account that asked
   for it (DM-02, DM-18), and nothing in the code or the schemas is weakened. Swayam holds **two staff
   accounts** on the stack:
   - their own, made with `--first-admin`, with the role SUPER_ADMIN;
   - a second, invited from the admin console with the role FOUNDER, under an address of its own that sends
     nothing. The suggested address is `second-approver@example.test`; e-mail in development is a stand-in, and
     an invitation's link is shown to the inviter (decision 0026).

   One account writes or asks; the other, signed in in a separate private browser window, approves.
3. **Everything on such a stack is a test account's.** `KALAKAR_ENV=development` makes every person synthetic,
   and nothing made there reaches production, whose databases start empty at deploy (decision 0052).
4. **Production is not decided here.** At launch the two-person rules need two different real people, each with
   their own account, authenticator and password. Who holds the second account then (the co-founder, shown the
   one screen she needs, or another trusted person) is an open question for the founder before launch.
5. **Claude Code and Codex still never approve, and never make or hold either account.** They give the steps
   (`docs/runbooks/accounts-on-the-laptop.md`); Swayam takes them.
