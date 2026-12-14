# 0080 · The hub console as built: the founder's design on bff-ops, and where it had to wait

- **Date:** 13 December 2026
- **Decided by:** Claude Code, while the founder slept; **confirmed by the founder** on 14 December 2026 ("confirm all for now";
  changes, if any, to follow)
- **Asked for:** tasks 2.17 to 2.21 and 2.50, from the founder's hub console design
  (`docs/design/hub-console/`, README and CLAUDE_CODE_PROMPT), on `bff-ops` (decision 0078)

## Choices made

1. **Where and how.** `apps/web-ops`: Vite and React 19, like the admin console, with no CSS framework: the design
   is inline styles over its own tokens, so `hub-tokens.css` is copied byte for byte and every value is ported from
   the `.dc.html` files. Hover and focus rules are a small stylesheet beside it. The three faces are served by the
   console itself (Fontsource; Bodoni Moda and Jost as variable files under the design's own family names).
2. **Addresses.** `/` Today, `/intake`, `/qc`, `/packing`, `/dispatch`, `/batches`, `/batches/<batch_…>`, `/bins`,
   `/pieces/<piece_…>`, `/supplies`, `/shipments`, `/exceptions`, `/sign-in`; anything else is the design's
   not-found page.
3. **One door.** The console talks only to `/api/ops`, with its own cookies and header (0078). It uses the first
   active hub the deployment seeds.
4. **Scanning** as README §4: the input takes focus back, a handheld scanner's Enter submits, the code is made one
   form (O→0, I and L→1, upper case, no separators; a `piece_…` ID keeps its prefix), and after every scan the card,
   the flash, the sound and the vibration, each switchable in Display (kept on the device). The camera uses the
   browser's own QR reader where there is one, with no library; where there is none the person types the ID.
5. **The design's prototype aids are not built:** "Sample tags", "Simulate a scan", and the viewer's real or
   synthetic switch. A test account is shown as the session says, in the top bar's synthetic badge.
6. **What the server decides is not decided again here.** The verdict follows from the findings (0075): the one a
   person chooses must agree with them, as the design asks, and the reason code shown is the one recorded. A
   refusal shows the server's own code (`HUB.NOT_PASSED`, `LOGISTICS.OWN_DISCREPANCY`); only checks the page makes
   before sending have the console's own (`QC.VERDICT_MISMATCH`, `QC.VERDICT_REQUIRED`). The design's codes
   (`PACK.QC_NOT_PASSED`, `INTAKE.ALREADY_RECEIVED`, …) were the prototype's.
7. **After a verdict or a pack, the piece is moved** to the bin its outcome needs, when one has room: ready, a QC shelf
   for rework, quarantine for a major failure, the dispatch cage once packed. A move is a recorded step (audited),
   so the console says "Every move is recorded in the audit trail" where the design says "nothing is edited".
8. **What DM-09 keeps against each finding:** the item it was found on. The design's finding chips have no item, so
   each chosen finding gets a small "found on" choice under the chips.
9. **Packing:** the fragility class is chosen at the bench (DM-09 keeps it on the packing record; no piece holds
   one). The specification's steps are its layers, corner blocks and void fill (0075). The care instructions are on
   the story card's back (0076), so one print gives both, and the page says what the card left out.

## Where the design had to wait, so that nothing on a page is untrue today

- **Supplies and stock** (stage 5, 0075): the page is the design's frame with empty lists and a notice; Today's
  "Supply lots expiring soon" says none is recorded.
- **Labels, couriers, AWBs and pickups** (2.06, 2.07): Dispatch shows no label preview, a disabled "Print label" and
  a notice; a packed piece is handed to whoever collects it, by the ID they give. "Courier pickup 16:30" is not
  shown. Shipments is empty until there are parcels.
- **Orders** (stage 3): the Order columns show "—".
- **Photos of the piece** on QC and the piece page are not shown: the ops contract does not carry them yet.
- **A photograph at intake** (R-0033) and **overriding a QC result** (R-0034): not built.
- **A tag reprint** is not in the ops contract; the piece page says reprints are recorded in the admin console.
- **"Take it"** moves an exception to in progress; DM-09 keeps its owner, so the page says "You took it: it is in
  progress", not "You're now the owner".
- **Codes not yet written** (`DISC.`, `BATCH.`, `HUB.`): real accounts get none, so resolving, closing and recording an
  unexpected piece say so instead of offering a code (0072 to 0075).
- **Step-up lasts 15 minutes** (Identity), so the panel says 15 where the design says 10.
- **Wording that would claim what is not there:** the top bar shows the hub's name, not "Production · Hub 01"; a
  reference is shown only when the server gave one; the sign-in kicker says "Kalakar hub".

## Added where the design has nothing

- **Starting a batch** on a planned departure from the calendar, and **adding a piece to an open batch's manifest**
  (piece, declared weight, paper receipt): DM-08 needs both, and the design shows only what follows.

## Consequences

- The browser journey signs in to the hub console with the same staff account, adds a bin, receives a piece,
  refuses inspection while its craft has no checklist, raises an unscannable-tag exception, opens the piece by
  scanning, and checks every page at 390 px.
- The founder should compare each page with the prototype at 390, 1024 and 1440 and say what differs.
