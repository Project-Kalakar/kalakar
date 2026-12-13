# 0074 · Parcels, their tracking, and couriers' calls to us

- **Date:** 13 December 2026
- **Decided by:** Claude Code, while the founder was away; **confirmed by the founder** on 13
  December 2026 (0079)
- **Asked for:** tasks 2.03, 2.04 and 2.05 (DM-08 §08, §10, §11; plan §B7's rule for inbound webhooks)

## Choices made

1. **A parcel (a "consignment")** is recorded with its label: its courier and tracking number, its box and
   weight, whose it is, and the freight the courier quoted. The service computes the volumetric weight from the
   rate card in force and pins the card and the latest serviceability check on it, so a later card never
   re-prices it. It needs the hub's `hub.dispatch` permission. Nothing real can be recorded until the founder
   has rate cards (2.06) and an aggregator (2.07): both stay "waits for".
2. **Couriers' calls** arrive at `POST /api/courier/<provider>/scans`. Nothing in one is believed before its
   signature (HMAC-SHA-256 over the exact bytes) is checked. A signature more than **five minutes** from our
   clock is refused, so a copied call cannot be played again later; within the five minutes, and for ever
   after, the same scan is kept once.
3. **The aggregator is not chosen,** so its own signature form is not known. Everything after the signature is
   built, with a labelled **sample provider** for development (`COURIER_SAMPLE_SECRET`); production refuses to
   start with it. The real one is a small adapter, written with 2.07.
4. **Nothing is guessed** (DM-08 §11). A courier's words that the status map does not hold, or a parcel we do
   not know, change nothing: the sender is answered 422, so it still holds the scan, and an alarm in the log
   says how many. DM-08 has nowhere to keep such a scan (request R-0030).
5. **A parcel moves forward only:** label, handed over, in transit, delivered. A scan that arrives late is kept
   and marked out of order. When a courier says "returned" or "lost" it is kept on the timeline, and a
   **person** ends the parcel, for a `SHIP.` reason. None is written (DM-08 §15 item 3), so real accounts have
   none and test accounts a synthetic one.
6. **A label cancelled before handover cannot be recorded** (request R-0029): DM-08's check would have it carry a
   handover time, which would be untrue.
7. **The village leg** says two things only: the batch left its cluster, by name, and it reached the hub
   (F-02: "a fabricated GPS dot on a bus parcel is exactly the small dishonesty that erodes it").

## Consequences

- New machine `system:logistics.courier_feed` with `batch.track` (permission catalogue 13): run `--seed`.
- The program keeps each request's exact bytes beside the parsed body, up to the body limit it already had.
- When the real status map is loaded, scans the sender could not deliver are fetched again by the adapter
  (2.07); until then the parcel's last known status stands.
