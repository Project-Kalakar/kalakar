# KALAKAR — BUSINESS MODEL REVIEW v2

**Is the model right, where should it change, and is "corporate first" the way to the most profit?**

19 November 2026 (v1: 17 November) · **Status: adopted by the founder.** Companion to `KALAKAR_SEED_BUILD_PLAN_v2.md`. Together they replace `KALAKAR_LAUNCH_PLAN_v1.md`.

**What changed from v1:**
- The data model was checked: it has the trader benchmark price but no artisan capacity field (§3.1).
- The GST and data-protection dates were confirmed against current sources (§3.5, §6).
- Hosting costs now match build plan v2 (§5).
- The corporate margin needs a check against its packaging and delivery costs (§5).
- The artisan share must be one figure everywhere (§6).
- A CA question was added on selling to other states before GST registration (§6).
- Corporate orders never wait for the software (§7).

**Read for this review:** Cost & Revenue Model v1.0 in full; Startup Plan (business model, revenue channels, market history, differentiation, go-to-market, Mitra model, payouts, unit economics, roadmap, risks, budget); System Blueprint r1.1 decisions; the table registers of DM-03, DM-04, DM-05, DM-09 and DM-13.
**Assumption:** no orders have been taken yet. If Phase 0 selling has started, tell me the numbers and several conclusions below get firmer or change.
**Limits:** I am not a chartered accountant or a lawyer. Tax points are flagged as questions to confirm. All rupee figures are your Cost Model's illustrative numbers, rearranged; none has been tested against a real sale.

---

## 1 · Verdict

1. **The model is sound. It is not proven.** Managed, consignment, seller of record, hub check on every piece, rupee payouts within seven days, no paid ads: each choice is right for a small budget. The risk is not in the design. It is that every number in it is still an assumption, starting with the price the trader pays, which your Cost Model says "must be found in the field".
2. **You are right about corporate.** On your own figures, about two-thirds of year-one contribution comes from ten corporate orders and one-third from 480 consumer orders. Lead with corporate.
3. **But "corporate first" changes three things you have not yet changed:** which pieces you source, how you fund them, and how much volume you are allowed to accept. Section 3 covers each.
4. **The consumer website still comes first in build order**, because it is the showroom and the proof a corporate buyer checks before replying. It does not need to earn much in year one.
5. **Several decisions your Cost Model set for "week 1" in July are still open in the documents.** They cost nothing and everything else depends on them (section 6).

---

## 2 · The arithmetic behind corporate first

From the Cost Model's year-one table, with its variable costs allocated to each channel (parcels by count, gateway and returns by sales value):

| | Consumer | Corporate + fees |
|---|---|---|
| Orders | 480 | 10 |
| Sales | ₹8.64 lakh | ₹9.80 lakh |
| Contribution after variable costs | ≈ ₹2.16 lakh | ≈ ₹4.33 lakh |
| Share of contribution | 33% | 67% |
| Contribution per order | ≈ ₹450 | ≈ ₹43,300 |

What follows from it:

- **One average corporate order is worth about 96 consumer orders.**
- **Two corporate orders cover a full year of fixed costs** (₹72,000). The consumer channel needs about 160 orders to do the same.
- **It cuts both ways.** Each corporate order won or lost moves the year by about ₹43,000. Miss three of ten and the surplus falls by roughly a quarter. Ten orders is a thin base.

So the instinct is correct. The rest of this document is about doing it without breaking the things that make Kalakar worth buying from.

---

## 3 · What corporate first changes

### 3.1 Sourcing: unique pieces do not fill 150 boxes

The consumer catalogue is built on one-of-a-kind pieces. A hamper order needs 50 to 150 near-identical ones, on a date. That is a different sourcing job.

- Define a short list of **hamper-grade pieces**, six to ten to start. Criteria: under about 500 g, not fragile, repeatable in runs of 50–200 within four to six weeks, made by at least two artisans, strong origin story, and in the 5% GST slab.
- Your Cost Model already identified where the margin is: embroidery, painting, jewellery and hampers carry 2.0–2.8× markup and are the lightest to ship. Heavy carved wood and metal is "the hardest way to earn a rupee". Corporate first makes that choice for you.
- Record each artisan's **monthly capacity** on their record, next to the trader benchmark price. The Cost Model treats both as essential. **Checked against the data model:** DM-05 has the benchmark price (`payout_rate.trader_benchmark_minor`) but **no capacity field**. Build plan v2 schedules a small DM-05 revision before the corporate desk; until then, keep capacity per artisan per piece type in a spreadsheet.
- In the data model these are sibling sets (DM-06), not individual listings. The software needs them for the corporate desk (build stage 5). The first pilots run by hand, so they need them only on paper.
- **Made-to-order runs and the commission engine.** In the data model, an advance to an artisan for pieces still to be made is commanded by the commission engine (ENG-06), which is switched off. Before the corporate desk is built, decide whether to bring a minimal path of it forward or to quote only pieces already made (build plan v2, §B14).

### 3.2 Funding: corporate orders are not consignment

Consignment works because stock is paid for after it sells. A hamper run is made to order, and your payout rules say the artisan gets an advance on confirmation and the balance on dispatch.

- Take the Cost Model's 150-hamper example. At ₹850 margin on a price near ₹1,770, the makers and suppliers are owed about **₹1.38 lakh before the boxes leave**. Your lean setup budget is ₹1.4 lakh in total.
- So the buyer's advance must fund the run. **Terms: 50% with the purchase order, balance before dispatch.** For a first order from a new account, do not offer credit. DM-13 already models an advance and a balance on every corporate order, and DM-03 already has advances netted at delivery, so the system expects this.
- Companies with formal procurement often pay 30–60 days after invoice and will ask for vendor paperwork. Decide in advance which accounts you will decline rather than finance.

### 3.3 Volume: the order you should refuse

Your Startup Plan studied why the best-funded attempt at this idea failed: when it needed growth, resellers were the only supply that could keep up, and it stopped being a craft business. It then commits in writing: "We will not add supply we have not physically verified."

A 500-hamper order with a three-week deadline is exactly that pressure, arriving as good news.

- **Cap every quote at verified capacity.** If the artisans on the list can make 80 in the time, the quote says 80.
- **No rush orders.** Publish a lead time (four to six weeks) and hold it. The rule that every piece passes through the hub has no corporate exception; your Cost Model says so in bold.
- A missed festival deadline loses the account permanently. A declined order does not.

### 3.4 The offer itself

Keep what the Cost Model designed: three tiers near ₹800, ₹1,500 and ₹3,000; branding and curation fees; lead with the impact report. Add:

- **A minimum order** (25 units is a reasonable start) so small orders do not consume a founder's week.
- **A scannable tag on every piece** leading to its provenance page. The data model already has this (DM-06 tags, DM-07 chains). It is what makes the impact report believable, and no ordinary gifting vendor can copy it.
- **Year-round occasions, not only Diwali.** Onboarding kits, work anniversaries and client thank-yous arrive in small steady batches, which suits handmade supply far better than one October peak. Industry reporting describes the market moving the same way, from festival gifting toward programmes that run all year.
- **Start with smaller companies and agencies.** A founder or HR head at a 30–100 person firm decides in days and pays quickly. Three to five such pilots give you photographs, a delivered-on-time record and references. Then approach the 100–500 employee list.

### 3.5 Tax points that change hamper pricing (confirm each with the CA)

- **The buyer cannot claim GST credit on gifts.** Section 17(5)(h) of the CGST Act blocks input credit on goods given away as gifts, so the GST on a hamper is a real cost to the company. Quote and compare tiers on the GST-inclusive price.
- **Keep every component in the 5% slab.** Most handcrafted items moved from 12% to 5% GST from 22 September 2025 (CBIC notifications of 17 September 2025, confirmed 19 November 2026), with listed exceptions, so check each HSN code. Ask the CA specifically about the mixed-supply rule: a box of different goods sold at one price can be taxed at the highest rate of anything inside it. One 18% item could put the whole hamper at 18%.
- **Food in a hamper** (tea, oils) very likely needs FSSAI registration.

---

## 4 · What the consumer channel is for

Do not drop it. Reposition it.

| Job | Why it matters to corporate sales |
|---|---|
| Showroom | The link in every outreach email. A buyer sees named artisans, villages and prices before the first call. |
| Proof | Provenance lookup works publicly, so the claim can be checked by anyone. |
| Search presence | Craft pages are the only demand channel you are funding. They take months to rank, so publish early. |
| Rehearsal | Small orders exercise the hub, the packing and the payout before a 100-box order depends on them. |
| Home for unique pieces | One-of-a-kind and high-value work that can never go in a hamper. |

Year-one target for the consumer side: cover its own variable costs, keep returns under 8%, and keep the average order above ₹1,500. Do not spend build or founder time optimising it beyond that.

---

## 5 · Costs

Your Cost Model's seven spending rules are right and I would keep all of them. Four additions:

1. **Hosting.** The Cost Model allows ₹1,200 a month for cloud, email and software. A system holding money records and personal data needs a backed-up server and a key-management service for the privacy vault. Build plan v2 puts that at about ₹4,600–6,000 a month (an 8 GB server, encryption keys, storage and backups), which is ₹40,000–58,000 a year above your line. It is still small beside the alternative: the blueprint's full launch infrastructure, which I estimate at ₹1–2.5 lakh a month. Update the Cost Model's line.
2. **Corporate payments by bank transfer** avoid the 2.4% gateway fee. On ₹9 lakh that is about ₹21,600.
3. **Build order follows revenue.** No corporate portal, no coupons engine, no analytics warehouse until orders justify them. The build plan sequences this.
4. **Check what the corporate margin includes.** The ₹850 hamper margin in §3.2 must already cover sample kits, branded boxes and inserts, delivery to several office sites, and founder travel for the sale. If the Cost Model counts any of these elsewhere or not at all, recompute the margin per tier before quoting. Otherwise the two-thirds share in §2 is overstated.

---

## 6 · Decisions still open

These were on the Cost Model's 60-day list in July. I cannot tell from the documents whether they were done.

| Decision | Why it cannot wait |
|---|---|
| Artisan payout at 55–60% of retail, agreed as a rupee figure per piece | The Startup Plan still says 65–70%. The Cost Model shows ₹5.77 lakh at 58% against ₹2.90 lakh at 70%. **Choose one figure and use it everywhere:** the Startup Plan, the website, artisan agreements and the corporate impact report. The artisan's share is part of what a corporate buyer is paying for, so a mismatch between documents becomes a credibility problem, not just a typo. |
| Trademark search for the name | The Cost Model flags it as a common word. Do it before any packaging or sample kits are printed. |
| CA consultation | GST per HSN, input credit with unregistered artisans, goods on approval, plus section 3.5 above and the questions below. |
| Trader price per artisan, per piece type | It sets the payout floor, the shop price and the margin. "Right now we are guessing at it." |

**More questions for the CA:**
- Consignment stock moving from unregistered artisans in Himachal to a hub in Delhi NCR: registration and e-way bill position.
- Whether Kalakar is principal or the artisan's agent while the artisan still owns the piece.
- Which state the GST registration belongs in, with the hub in existing premises.
- **Before the first sale to a buyer in another state** (Instagram and WhatsApp selling starts now): must Kalakar be GST-registered first, and what must the invoice show?

**One for a lawyer:** the substantive duties under India's data protection rules (notices, consent, rights requests, breach reporting) apply from 13 May 2027 (DPDP Rules notified 13 November 2025, confirmed 19 November 2026), which is about when the site launches. The build plan includes the minimum; the privacy notice and artisan consent wording need legal review before then.

---

## 7 · Sequence

| When | Do |
|---|---|
| Now – December 2026 | Close the section 6 decisions. First cluster visit with trader prices and capacity recorded. Choose the hamper-grade list. Five sample kits. Start selling pieces on Instagram and WhatsApp with payment links. |
| December – March | Twenty to thirty conversations with small companies and agencies. Aim for three to five paid pilots of 25–60 units, run by hand. Public catalogue goes live from the build (stage 1). |
| March – May 2027 | Consumer checkout live. Corporate desk in the admin console. Case studies written from the pilots. If the build runs part-time, these move to roughly May–August. |
| June – August 2027 | Diwali outreach to the 200-company list, with references, a working site and a lead time you have already met. |
| September – October 2027 | Deliver. Refuse what exceeds capacity. |

**Corporate orders never wait for the software.** Pilots, and the Diwali 2027 orders if the desk isn't ready, run by hand: quotes in a document, bank transfers, a spreadsheet of capacity and commitments, and the hub's normal intake and QC. The software automates a working process; it doesn't gate one.

**A gate I would set:** if 60 conversations and five kits produce no paid pilot by the end of March, the offer or the price is wrong. Change it before more is built for corporate.

---

## 8 · What to watch

The Cost Model's four numbers stay (average order value, return rate, days to dispatch, artisans supplying reliably). For a corporate-led year add:

- Quotes sent and share won.
- Average corporate order size and units.
- **On-time delivery: must be 100%.**
- Days from invoice to money received.
- Accounts that order a second time.
- Share of each artisan's capacity committed. Above about 70%, stop quoting that piece.

---

## 9 · Risks of a corporate-led plan

| Risk | Handling |
|---|---|
| Ten orders carry two-thirds of the year | More, smaller accounts; year-round occasions; keep the consumer channel alive |
| Buyer pays late and the payout reserve funds the gap | Advance and balance-before-dispatch terms; no credit on first orders |
| Volume pressure pulls supply toward traders | Capacity cap on every quote; the written no-unverified-supply rule |
| A deadline is missed | Published lead time; corporate stock held at the hub from confirmation; buffer week |
| Two founders, part-time | Pilots first; refuse orders that need more hands than you have |
| Hamper taxed at a higher rate than priced | CA review of every hamper definition before it is quoted |

---

## Sources

- Cost & Revenue Model v1.0 and Startup Plan (project files) — all rupee figures.
- [GST on corporate Diwali gifting: output tax and blocked credit](https://taxguru.in/?p=1097308)
- [CBIC reduced GST rates on handcrafted items from 22 September 2025](https://a2ztaxcorp.net/cbic-notifies-reduced-gst-rates-on-handcrafted-items-with-effect-from-22nd-september-2025/) · [notification text and exceptions](https://taxguru.in/?p=987622)
- [DPDP Rules 2025: enforcement timeline](https://www.barandbench.com/view-point/meity-notifies-final-digital-personal-data-protection-rules-2025)
- [IMARC, India gifting market: shift to year-round corporate programmes](https://www.imarcgroup.com/india-gifting-market)

Published market-size figures for Indian corporate gifting disagree with each other by orders of magnitude, so none is used here.
