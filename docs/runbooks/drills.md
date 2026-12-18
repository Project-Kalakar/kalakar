# Running the stage 3 drills by hand on the development stack

The two drills (tasks 3.31 and 3.32; decision 0104) run on every push in the journey. This page is for a
person who wants to watch them on the laptop's own stack, through the stand-ins. Nothing here is real: no
money moves, and every account the stand-ins make is a test account.

## Before the first run (Swayam's own steps, once)

The stack starts empty of people. In development Swayam holds both accounts the two-person rules need
(decision 0105). Claude Code and Codex never do these steps:

1. Swayam's account and the second approver's account, as `docs/runbooks/accounts-on-the-laptop.md` says.
2. Not yet done:
   - **Two accounts:** the hold rules (Pieces), the hub's QC checklist for the craft and the packing
     specification (Hub standards), and the pricing rule (Pricing). In each, one account writes and the other
     approves.
4. An artisan with their consent and agreement (Artisans), a hub-held piece of theirs with its picture
   (Pictures; the other founder approves it), its price, its payout, its documentation, and a published
   listing (Catalogue).
5. In the hub console (http://127.0.0.1:3300): an intake bin, a ready bin, a dispatch bin and a quarantine
   bin (Bins).

## 3.31 · The late-capture drill

1. On the shop (http://127.0.0.1:3100), sign in through the stand-in for Google, add the piece to the bag,
   choose an address and press **Pay**.
2. On the stand-in's page, choose **Pay: the bank declines**. Checkout shows the payment failed.
3. Within two hours, open the stand-in's page again (the browser's Back, or its address from the history:
   `/api/buyer/pay/stand-in?order=order_…`). Under "The bank, later", choose **The bank takes the failed
   payment after all (the late-capture drill)**.
4. The order page follows:
   - **The piece was still free:** the order is paid, and the piece is no longer in the bag.
   - **The piece had been held again** (checkout holds it again for the buyer after a failure, so this is
     the usual case when checkout stayed open): the order is cancelled and refunded in full, and ENG-01
     records the apology credit as left to a person (`manual_required`, decision 0102).

Both are the encoded path (ENG-01, decision 0097). The journey takes the first branch by leaving checkout
before the failure is told.

## 3.32 · The QC-fail refund drill

1. Buy a hub-held piece alone and pay with **Pay: the payment is taken**.
2. In the hub console, receive it (Intake scan, "Dropped directly"), then inspect it (QC): tick an item, choose
   a major finding, take the photo, choose **Failed (major)** and record it. It goes to quarantine, and an
   exception is raised.
3. Within a few seconds, ENG-01 cancels the order (`ORDER.QC_FULL_REFUND`) and refunds it through the
   stand-in. The buyer's order page says the amount has been refunded.

## If something does not happen

The relay delivers events every second and the stand-in tells its refunds every two seconds: wait a moment
and reload. The host's log (`docker logs kalakar-host-seed-1`) names any event that was parked.
