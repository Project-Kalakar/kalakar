# 0142 · Email invitations for artisan accounts

24 December 2026 · Requirement confirmed by Swayam · 0115, 0141, L.02, R-0045

Authorised staff must be able to send an artisan an email invitation to create an
account. The recipient completes registration and receives only ARTISAN permissions
for their own verified profile. An artisan can still work offline without an account.

## Proposed flow to be confirmed

1. In the admin console, open a verified artisan's profile, choose **Invite by email**,
   enter the recipient's address and confirm the intended profile and address.
2. Send an expiring, single-use link bound to that recipient and profile. Sending it
   grants no access. Allow staff to revoke an unused invite. Resending invalidates
   the previous link. Keep secrets and contact details out of logs.
3. Let the recipient accept the invitation and complete the planned phone verification
   for artisan sign-in. Recheck the profile and account before linking. Never infer a
   link from shared contact details, replace a link or restore revoked access.
4. Publish the verified link through 0115. Grant only ARTISAN. Keep the staff invitation
   and role selection paths separate. Availability updates for the artisan's own pieces
   are tracked under 0141.

## Delivery and checks

Pending under L.02. The staff flow creates staff accounts. Resolve
[R-0045](../data-model/REQUESTS.md#r-0045--artisan-invitations) before enabling acceptance.
Use the local mail stand-in (0088) in development. Real email requires deployed delivery.
Test the full invitation and acceptance using fictional data. Check wrong recipients,
cross-profile attempts, expired and revoked links, simultaneous acceptance, retries
and attempts to obtain staff permissions. Confirm offline records remain usable.
