# Console design coverage

25 December 2026 · [Decision 0143](../../decisions/0143-console-design-coverage.md)

Open the [admin previews](admin.html) or [hub preview](hub.html) directly in a browser
from the checkout. The admin menu switches between five screens. These static layouts
use fictional data and local fonts from the installed workspace. They have no backend
connections. Sending, approval, receipt and financial actions are disabled.

## Where to look first

Each of the three original folders contains its brief and a design system ZIP. Start
with the viewer inside the archive. The 70 HTML files include shared parts and viewers.

| Site | Viewer in the archive | Return workflow |
|---|---|---|
| [Buyer](../buyers-console/buyer-site-brief.md) · 18 files | Kalakar Prototype.dc.html | Account.dc.html includes the request form and status views. |
| [Admin](../admin-console/admin-console-brief.md) · 29 files | Admin Console.dc.html | Admin Orders.dc.html opens the returns queue with `?view=returns`. |
| [Hub](../hub-console/hub-console-brief.md) · 23 files | Hub Console.dc.html | Intake covers courier arrival. Inspection needs its own Follow-up view. |

The buyer viewer also groups category, collection, search and sold pieces under Listing.
Craft includes the atlas, Verify includes both lookup and result, and Info covers
privacy and errors. These existing screens have references in the buyer handoff.

## Additional layouts

| Preview | Supplied patterns | What to preserve when integrating |
|---|---|---|
| [Admin returns](admin.html#returns) | Admin Orders, Approvals, Reveal | Keep the existing Returns entry. Use the supplied table and add the decision panel. Show the note only on authorised request. Start with no decision selected. Require a reason and hide unavailable actions. |
| [Hub returns](hub.html) | Hub Exceptions, Shipments, Data Table | Separate receiving from intake. Show piece and order IDs, claim and approval time. Keep both inspection outcomes explicit. On phones, show the selected inspection beside its row or scroll it into view. |
| [Staff inbox](admin.html#messages) | Admin Messages, Approvals, Notice | The supplied Messages view is for templates. The personal inbox needs unread status, timestamps and Mark read. Keep the original message language. |
| [Hub standards](admin.html#standards) | Admin Pieces hold rules, Approvals | Keep packing and QC drafts separate. Show active, pending and approved states. Preserve the separate writer and approver. |
| [Invoice register](admin.html#invoices) | Admin Orders, Payouts, Data Table | Show the rate-pending state. When available, group by series and financial year, with line detail and eligible credit actions. |
| [Artisan invitation](admin.html#invite) | Admin Artisan, Staff, Notice | Open from a verified profile. The preview menu is for navigation only. Fix the role to ARTISAN. Account creation remains pending under 0142 and R-0045. |

These previews show selected states. Use the original console shell, controls, display
settings and permission checks in the applications. Keep loading, empty, error, retry
and restricted states distinct. Do not copy sample claims, dates or success promises
from the prototypes into live screens.
