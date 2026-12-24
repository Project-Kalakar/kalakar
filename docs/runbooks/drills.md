# Running the stage 3 drills by hand on the development stack

The two drills (tasks 3.31 and 3.32; decision 0104) run on every push in the journey. This page is for a
person who wants to watch them on the laptop's own stack, through the stand-ins. Nothing here is real: no
money moves, and every account the stand-ins make is a test account.

## Before the first run (Swayam's own steps, once)

Swayam operates both development accounts (0105). Use the normal window for
the SUPER_ADMIN account and a separate private window for the FOUNDER account.
Use synthetic people, documents and pieces. Check what is already in force
before requesting anything. Never repeat an approval just to start a drill.

1. Follow [account setup](accounts-on-the-laptop.md) for any missing login.
2. Check the hold rules in **Pieces**, the craft QC checklist and packing
   specification in **Hub standards**, and the pricing rule in **Pricing**.
   Where approval is needed, the requesting account writes the proposal.
   The second account reviews it in **Approvals**. The requester then returns
   to the relevant desk to put the approved version in force.
3. In **Artisans**, choose the cluster. If a sample maker is needed, use
   **Capture at a visit**. The other account reviews **Applicants waiting**.
   The visitor cannot decide. Under **Verified artisans**, open the maker
   to check their craft, consents, agreement and payout rate.
4. In **Pieces**, use **Create a piece** for a hub-held sample. Select the
   applicable manual rules. Check its physical location separately from its
   sale state. In **Pictures**, use **Upload** for its primary photograph.
   The other account checks the preview in **To review**. To check the price,
   agree the payout or complete documentation, open the piece under
   **Show pieces** and select **Reports and notes**. Check the published
   listing in **Catalogue**.
5. In the [hub console](http://127.0.0.1:3300), check **Bins** for an intake
   bin, a ready bin, a dispatch bin and a quarantine bin.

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
