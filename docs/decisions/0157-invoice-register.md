# 0157 · The invoice register and credit notes

26 December 2026 · Codex · **To be confirmed** · 0082, 0085, 0129, 0143

Use the supplemental Invoices layout with a register, a separate list of
rates and a form for authorised issuers. Distinguish a missing rate list
from a failed request. Mark each rate's confirmation status. A missing
rate continues to receive the service's specific refusal under 0085.
The accountant's answers are still needed for 2.22 and 2.46.

## Finding a document

Open the consumer register in the current April–March financial year,
using India time. Allow staff to type either part of the year before
submitting the filter. Validate consecutive years. Keep the series and
year of the actual results visible while editing the next selection.
Changing filters clears the old results and their actions. Load earlier
documents below the last serial in one request. A failed page leaves
the last successful list in place.

Open a row to inspect the order, place of supply, amounts, rate, lines
and any linked credit or original. Keep company references collapsed
until selected. Use exact decimal paise and the register's signed values
for lines, tax and totals. Do not recompute the service's allocations.

## Issuing and crediting

Check issuing and credit permissions separately. Only an original
invoice with no prior credit offers a full reversal, with the document
number, order and amount available for review. Keep the existing
step-up and explicit retry. Reuse one request ID per open form across
retries. A successful response names the new document and opens its
series and year. If the read then fails, retry the read only.

No tax schedule, issuer identity, numbering, invoice trigger or credit
policy has changed. Printed documents, final numbering and multiple
rates on one order remain subject to 0082 and the accountant's answers.
