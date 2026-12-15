# 0088 · E-mail through Amazon SES at deploy, and a local stand-in until then

- **Date:** 16 December 2026
- **Decided by:** Claude Code, at the founder's request to work without stopping; **to be confirmed by the
  founder**
- **Asked for:** task 2.34 ("Email adapter (SES) — waits for: deploy (decision 0052): the real SES; a local
  stand-in until then"); plan §B10 ("every outbound call goes through an adapter with an idempotency key").

## What exists now

SVC-15's e-mail channel, `services/notification/src/infrastructure/email.ts`, chosen by
`NOTIFICATION_EMAIL` (`.env.example`):

- **Unset:** no e-mail channel, as before.
- **`ses`:** Amazon SES (v2, `@aws-sdk/client-sesv2` 3.1183.0, the version of the rest of the AWS SDK here),
  in `NOTIFICATION_SES_REGION` (Mumbai unless set), from `NOTIFICATION_EMAIL_FROM`, with the server's own
  role's credentials: no secret in `.env`. A refusal of the message itself (`MessageRejected`, an unverified
  sender, a bad request) is `NOTIFY.PROVIDER_REJECTED`; throttling, a paused account, a server error or a
  timeout is "may have gone", tried again under the same key (DM-16 §08).
- **`local`, development only (production refuses it):** each message is written as a plain-text e-mail to
  a development bucket (`mail/<send key>.eml`, MinIO locally), only if absent, so a retry writes nothing
  twice. Nothing leaves the laptop. No paid service in development (0052).

## Choices made

1. **SES keeps no idempotency key.** A send tried again after a timeout may reach the person twice; the send
   key travels as an SES tag (`send_key`), so the two can be found. The local stand-in does deduplicate.
2. **The subject is the first line** of the rendered words, the rest the body: DM-16's templates have no
   subject (request R-0042).
3. **Nothing is sent yet.** The dispatcher still has no reader of contact points (R-0009), and nothing is
   queued without `notification.delivery` v1 (0084). The channel is wired so that, once both exist, e-mail
   works with no other change.

## At deploy

- An SES identity (the domain, 1.67) verified in Mumbai, production access out of SES's sandbox, and the
  server's role allowed `ses:SendEmail` from that identity only. Bounces and complaints into DM-16's
  receipts and suppression (a webhook, with 2.33 to 2.35's).
