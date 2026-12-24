# 0108 · Reach payout day in the isolated browser journey

19 December 2026 · Codex · **Option C for payout testing confirmed by Swayam on 24 December 2026** · 2.45 and 2.47

First verify that the test rejects an early payout. Then simulate seven days passing
after delivery and verify that the payout becomes eligible. This choice applies only
to the test and leaves live payment rules unchanged.

Use Ledger's existing injected business clock for payout eligibility, recording the synthetic transfer
and proving the books. The browser test host alone supplies the function in memory. Refuse it outside
the test environment. Move forward seven days after the delivery, having proved that an earlier start
is refused. The authentication clock, one-time codes, storage links and browser sessions keep real time.
There is no HTTP control or database date rewrite.

The existing two distinct synthetic identities in the disposable journey exercise the normal console
permissions. Nothing runs against development accounts or a bank. A confirmed return in this journey
still pays the maker in full under DM-12. Check payment against the piece, reserve and trial balance.
The invoice (2.46) and WhatsApp (2.48) still need an accountant and a provider respectively.

## Related implementation detail outside the payout testing decision

Decision 0073 predates Order. For a sold or fulfilling village piece, ask Order for its confirmed paid
parcel at selection, addition, display and sealing. Match synthetic scope and pin the order on DM-08's
sold_piece line. A changed or missing order blocks sealing. A cart hold still cannot travel.
