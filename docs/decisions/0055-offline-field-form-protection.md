# 0055 · The offline field form: how an applicant is kept on the phone

- **Date:** 11 December 2026
- **Decided by:** Claude Code, while the founder was away; **confirmed by the founder** on 11 December
  2026, as built (no PIN, 30 days).
- **Asked for:** task 1.76 (decision 0053: "how it is protected there is designed, and asked where it
  needs a decision, when the task is built")

## What was needed

At a visit with no signal, the visitor captures an applicant's name and phone on their own phone and
sends it later (DM-05 F-04: "an offline-capable form that syncs idempotently"). Until it is sent, the
phone holds personal data, and a phone can be lost, shared or stolen.

## Design chosen

1. **The phone cannot read what it keeps.** Each applicant is sealed the moment it is captured, to a
   key only Artisan (SVC-02) holds: a fresh ECDH P-256 key for that one entry, HKDF-SHA-256, then
   AES-256-GCM. The phone keeps the sealed entry and drops the key it sealed with. A lost phone gives
   away no name or number, not even to someone who can unlock it and open the console. Only the
   applicant's new ID is in the clear (it is bound to the ciphertext), so that a retry is the same
   applicant. Nobody needs to remember a PIN.
2. **A kit, taken while online.** In the Artisans section, someone who may capture applicants in a
   cluster prepares the phone: it keeps Artisan's public key, the cluster, and whose phone it is. A kit
   lasts **30 days**, the oldest visit Artisan accepts (decision 0033), so nothing it seals can be too
   old to keep when it is sent.
3. **Only the person who captured it sends it** (decision 0033): online and signed in, the console
   offers to send the entries that person captured; Artisan refuses an entry sent by anyone else. Sent
   entries are kept as if captured online, under the same rules (work seen, a visit of the last 30
   days), and a retry never makes a second applicant.
4. **The console opens with no signal.** A small service worker (written here, no new package) keeps
   the console's own page, scripts and styles on the phone. It never keeps anything from the API.
5. **Artisan's field key** is `ARTISAN_FIELD_KEY` (an ECDH P-256 private key). In development and tests
   it is a key made for the purpose; at deploy it is a secret like the others (1.65). Without it,
   capturing with no signal is off, which the health page says. If the key is ever changed, entries
   sealed to the old key are refused with words telling the visitor to capture the applicant again.

## Consequences

- A refusal of a sealed entry (an old visit, a phone already registered) is shown to the visitor with
  the time it was captured and the reason, never the applicant's details, which the phone does not have.
- The founder may prefer a different kit lifetime, or a PIN in addition; either is a small change.
