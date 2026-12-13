# 0076 · The story card: a plain A6 card from words already public, until the founder designs one

- **Date:** 13 December 2026
- **Decided by:** Claude Code, while the founder was away; **confirmed by the founder** on 13
  December 2026 (0079), who will design the card
- **Asked for:** task 2.13 (Startup Plan; plan stage 2, packing)

## Choices made

1. **What it says.** Face: the mark, the piece's title, its craft, and the maker with the village and story they
   agreed to show. Back: the craft's summary, how to care for it, and the piece's certificate number. All of it
   is what the shop already shows; nothing is written for the card. A maker who withdrew or never agreed is left
   out, and whatever else is missing is left out too and told to the person printing.
2. **How it looks.** There is no design for it, so it is plain: A6 (two sides), white, the shop's own fonts and
   lac red, with no picture. **A design of the founder's replaces it.**
3. **The QR code** to the certificate is printed only once the shop has an address (`PUBLIC_SITE_URL`, task 1.67).
   Until then the card carries the number alone: a printed code cannot be corrected.
4. **It is made when printed and never kept,** so a maker who takes their words back is not left in a file.
5. **Hindi and accented names** are drawn in faces that have them. Other scripts are not yet: one typed in Tamil,
   say, would print as empty boxes. It needs its own face when the first such maker is taken on.
6. **A test account's piece** prints "Sample card. Not for a real parcel."
7. **Libraries:** pdfkit 0.21.0 and uqr 0.1.3 (MIT), and four fonts from Fontsource (SIL Open Font License), in the
   hub service only.

## Consequences

- Only a piece that passed inspection has a card, under `hub.pack`.
- The care text is the craft's (Catalogue's `care`); a craft without one prints a card without care, and says so.
