# 0091 · Buyer sign-in with Google, as built

- **Date:** 16 December 2026
- **Decided by:** Claude Code, at the founder's request to build task 1.12 "as decision 0050 says", with a
  stand-in until the client exists; **to be confirmed by the founder**
- **Asked for:** task 1.12; DM-02 §03 (buyers: Google OAuth, buyers only, D-19); decision 0050 (30 days
  away, 90 at most); plan §B10 (the Google OAuth client's secret in `.env`).

## What exists now

1. **SVC-01 does the whole exchange** (`services/identity`): an OpenID Connect client with PKCE (S256),
   its own state and nonce, the code traded at Google's token endpoint with the client secret, and the ID
   token checked against Google's keys (signature RS256, issuer, audience, expiry, nonce). The client secret
   is read by SVC-01 only (`GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`); the buyer BFF only sets
   cookies.
2. **Who the buyer is:** found by Google's own ID first (an address Google later changes is not a new
   person); else by the address, when Google has verified it, and a buyer account found that way is linked
   to Google; else a buyer is made: the address as a vault token under the buyer's own subject, its blind
   index, the BUYER role, `UserRegistered` (kind buyer), DM-17 audit records (`user_account.registered`,
   `role_assignment.granted`, and the new `oauth_identity.linked`). Two first sign-ins at once make one buyer.
3. **Refused, by name:** an address Google has not verified (`AUTH.EMAIL_NOT_VERIFIED`); a member of
   staff's, an artisan's or a corporate contact's address (`AUTH.NOT_A_BUYER`: Google is for buyers only,
   D-19); a buyer already linked to another Google account (`AUTH.GOOGLE_ACCOUNT_DIFFERS`); a suspended or
   closed buyer; an answer to another browser's request, or after ten minutes (`AUTH.GOOGLE_STATE`).
4. **Sessions:** `client_kind` `web`, `auth_method` `google_oauth`; the session ends 90 days after it began,
   and each refresh token lapses 30 days after it was issued, never after the session (decision 0050). A
   staff console's refresh token never renews a buyer's session, nor the reverse.
5. **Cookies** on the buyer site's own address, Secure and HttpOnly: the access token on `/api/buyer`, the
   refresh token on `/api/buyer/auth`, the ten minutes at Google on `/api/buyer/auth/google`. **SameSite=Lax,
   not Strict** as the staff consoles have (0025): Google's answer arrives as a navigation from Google's own
   site, which a Strict cookie would not follow, and a buyer arriving from a link stays signed in. Every
   change (refresh, sign-out) must come from the buyer site's own origin (`BUYER_SITE_ORIGIN`).
6. **The buyer site** passes its sign-in routes to the BFF through route handlers (cookies and redirects
   included), asks once per page load who is signed in, and renews the session when the access cookie (15
   minutes) has lapsed.
7. **Without a client:** in development and tests a stand-in page of the buyer BFF plays Google ("Development
   stand-in for Google"); every account it makes is a test account. In production without a client, buyer
   sign-in is refused by name and the sign-in page says it is not available yet.

## Choices made, for the founder to confirm

1. **Only `openid email` is asked of Google**, not the profile (name, photo). An account needs nothing else,
   and the name a parcel needs is asked with the delivery address. **Visible to buyers:** the design's header
   shows the buyer's first name and initial, and its signed-in page their name and address "via Google".
   The header says **"Account"** instead, and the signed-in page **"Welcome."** with no name or address. To
   show them, Google's profile would be asked for and a buyer allowed to read their own name and address
   from the vault, which today only staff with `privacy.token.detokenize` may.
2. **A buyer account found by its address is linked to Google** when Google has verified the address. Every
   buyer is made through Google today, so this happens only to an account whose link was removed.
3. **The words on the sign-in page** when a sign-in comes back without succeeding (in
   `apps/web-buyer/src/components/sign-in-panel.tsx`): cancelled at Google, too long or another tab, Google
   could not confirm, Google unreachable, address not verified, a staff address, another Google account,
   not available yet.
4. **The stand-in's page** is plain on purpose, so it is never taken for Google's.
5. **Not yet:** the IP address recorded at sign-in is the buyer site's server's, not the buyer's: the site's
   server would have to be a trusted proxy of the host (`HOST_HTTP_TRUSTED_PROXIES`), decided at deploy.

## For the founder

- Create a Google OAuth **web** client. Its authorised redirect URI is
  `<buyer site origin>/api/buyer/auth/google/callback` (in development `http://localhost:3100/...`), and its
  consent screen asks for `openid` and `email` only. Put its ID and secret in `.env` as
  `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET`; nothing else changes.
