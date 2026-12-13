# Draft · `notification.delivery` version 1: which messages exist, and how each is sent

**For:** both founders, to correct and approve (decision 0079, answer 10). **Status:** draft, written by Claude
Code on 13 December 2026. **No message is sent to anyone until two founders approve a version** (DM-16 §04).

DM-16 lets you name up to six kinds of message. For each: what it is for (transactional, lifecycle or marketing),
whether it is urgent, whether people can turn it off, and, for each kind of person, the channels to try in order.
The rules the system already enforces: a transactional message can't be turned off; a marketing message can, and
is never urgent; WhatsApp is used only for artisans, and is always followed by SMS if it fails (after ten minutes).
An empty chain means the in-app inbox only.

| # | Name | Purpose | Urgent | Can be turned off | Buyer | Artisan | Staff | Corporate contact |
|---|---|---|---|---|---|---|---|---|
| 1 | `order_updates` | transactional | no | no | email | WhatsApp, SMS | — | email |
| 2 | `piece_sold` | transactional | no | no | — | WhatsApp, SMS | — | — |
| 3 | `payouts` | transactional | no | no | — | WhatsApp, SMS | — | — |
| 4 | `account_security` | transactional | yes | no | email | SMS | email | email |
| 5 | `care_and_followup` | lifecycle | no | yes | email | — | — | email |
| 6 | `new_pieces` | marketing | no | yes | email | — | — | — |

What each is for:

1. **order_updates**: order placed, packed, dispatched with tracking, delivered; for an artisan, that a made-to-order
   or village-held piece is needed.
2. **piece_sold**: tells the maker their piece sold and when it will be collected (Startup Plan: "When something
   sells, they receive a message on WhatsApp").
3. **payouts**: the payout amount in rupees and the date it was paid, with the bank reference.
4. **account_security**: sign-in codes, a new device, a password change.
5. **care_and_followup**: a note after delivery on caring for the piece; needs the buyer's lifecycle consent.
6. **new_pieces**: new pieces from makers the buyer follows; opt-in only.

**Quiet hours (optional).** If wanted: no non-urgent message between 21:00 and 08:00 in the recipient's own time.
This is a choice for you, not a rule from any document.

**Throttle (optional).** If wanted: at most one `new_pieces` message a week per buyer.

**What it needs before anything is sent:** the WhatsApp Business account, an SMS provider and the email sender
(stage 2 tasks 2.33 to 2.35), and the consent and privacy notices from the lawyer for buyers' lifecycle and
marketing messages.
