# Two Questions Answered + What's Still Open

I researched both instead of sending you to someone. **I'm not a lawyer** — what follows is what the published rules and reputable law-firm commentary say, which is enough to make a design decision now and to walk into a professional's office already knowing the question. One finding is time-sensitive.

---

# Part 1 — "Would you invite six friends to unlock a session?"

## The mechanism is proven at enormous scale. The application to mentoring is not.

**Proven, in commerce:**

- **Pinduoduo** built its entire business on exactly this — deals unlock when users invite friends to participate. Its name translates roughly to "join together more more." It reached **882 million active buyers** and around **$12 billion revenue in the first half of 2023 alone**. The key mechanic: viral sharing *within trusted social circles* increases consumer trust, making people more likely to join and complete the transaction.
- Culturally relevant to you: this worked hardest in **lower-tier cities with collectivist purchasing norms**, where people routinely buy alongside family and friends. Bihar and Tier-2/3 India have similar social density. Your market is closer to Pinduoduo's than to metro India's.
- **India-specific referral data:** Meesho scaled to ~50 million users partly on a dead-simple **₹50 per successful referral** — no tiers, no expiry, instant. Groww's "refer your parents" campaign reached **40% of new signups** because it mapped onto a conversation people were already having.

**Design rules that emerged from the Indian referral research, which apply directly to you:**
1. **Double-sided incentives** work best — something for the inviter *and* the invitee.
2. **Show the incentive before signup**, not after. Meesho's numbers improved when they moved from "refer and earn later" to "get it right now."
3. **Keep it simple.** Flat and instant beat tiered and delayed — no cognitive overhead for the referrer.
4. **Ask on day 3, not day 1.** Let them experience something first.
5. **Expect fraud** — phone-number spoofing to farm rewards is the standard attack. You already have invite limits; add phone verification.

## But here's the honest gap, and it matters

Pinduoduo's invites ask people to **share a discount on something they already wanted to buy**. Your invite asks people to **help bring into existence something that doesn't exist yet, at full price, with no mentor attached, for a topic they may not have heard of.**

That's a materially harder ask. It's closer to **crowdfunding** than group-buying — and crowdfunding has far lower conversion than group-buying. Nobody in the evidence base has proven invite-to-unlock for *paid education* specifically.

**So the verdict:** the mechanism is real and enormous, the cultural fit for your market is good, but your specific application is unproven. Two things make it more likely to work: (a) it must be a topic the inviter *already urgently wants*, so the invite is "help me get this" rather than "want to buy this," and (b) the first invites should go to people already discussing the topic — a WhatsApp group of BPSC aspirants, not a broadcast.

**This also means your six-month free onboarding period is a good time to test it cheaply.** Invite-to-unlock a *free* session tests the social mechanic without the price variable confounding it. If people won't invite friends to a free verified-qualifier session, they certainly won't for a paid one — and you'd know in weeks, not months.

---

# Part 2 — The licensing questions, answered

## 2A. Payment aggregator authorisation: solvable by design. Don't hold the money.

The current rule is the **RBI (Regulation of Payment Aggregators) Directions, 2025, issued 15 September 2025**, which replaced the 2020/2021 guidelines and took effect immediately.

**What triggers PA authorisation:** collecting payments from customers, **pooling funds**, and settling to multiple merchants. Law-firm commentary is explicit — to stay outside the aggregator definition, an intermediary must ensure it does not facilitate "the collection of payments from customers, pooling of funds, or settlement of funds to merchants."

**What this means for you, concretely:**

| If you do this | Result |
|---|---|
| Learner pays → money lands in **your** company bank account → you later pay mentors from it | **You are acting as a payment aggregator.** Needs RBI authorisation. Not realistic for you. |
| Learner pays → money is held by a **licensed PA** (e.g. Razorpay) in its regulated escrow → PA settles directly to the mentor's account on your instruction (split settlement / Route-style) | **You are a merchant/marketplace using a licensed PA.** No authorisation needed. This is the standard structure. |

Note also that the 2025 Directions **bar PAs from carrying on marketplace business** — the regulator wants those two roles separated. That confirms the design: you be the marketplace, let the licensed PA be the PA.

**Practical instruction for your build:** your escrow and milestone-release logic must instruct the *gateway* to hold and split, not move money through your own account. Your `payment_orders` table stays the source of truth for *state*; the licensed PA holds the *funds*. If your current design has funds landing with you first, that's the one thing to change.

## 2B. The wallet: this is the risky one, and the rules are being rewritten right now

**Current position (PPI Master Directions, 2021):** a **closed-system PPI** — value issued and redeemed only by the same entity, no third-party payments, no cash withdrawal, no transfers — is **not regulated by RBI and needs no authorisation.** Refunds, credits and in-app balances can move inside your own platform freely. On today's rules, your wallet probably qualifies.

**But — and this is the finding that matters — RBI has released a draft Master Direction on PPIs, 2026, and it specifically removes that exemption for marketplaces.**

Law-firm commentary on the draft: marketplaces intending to offer PPIs **will have to approach RBI for authorisation**. The draft defines a marketplace as "an e-commerce entity which provides an information technology platform on a digital or electronic network to facilitate transactions between buyer(s) and seller(s)" — and the commentary flags that this scope "is very wide since it could potentially include all online platforms... which enable sale and purchase of goods/services and which intend to offer wallet services on their platform."

**That is a precise description of your business.** A platform connecting learner-buyers with mentor-sellers, offering a wallet.

Two further facts that close the door: non-bank PPI issuance has historically required substantial net worth (in the ₹5 crore region), and PPI issuers **cannot keep unused balances** — the money must be returned to the user, claimable only after three years of dormancy and refundable even then on request. So the wallet doesn't even give you float.

**⚠️ Status check needed:** the draft's public comment window closed **22 May 2026**. Today is 30 July 2026, so a final direction may already have been issued and I could not confirm its status. **Verify the current position before building the wallet** — this is exactly the kind of thing that changed while you were spec'ing features.

## My recommendation, on this evidence

**Drop the wallet from launch. Refund to source instead.**

Reasons, in order of weight:
1. It removes you entirely from a regulatory question that is *actively being tightened against your exact business model.*
2. It's better for the customer anyway — people prefer their money back over store credit, and "we refund to your bank" is a stronger trust claim than "we'll credit your wallet," in a market with a documented trust problem.
3. It's less to build, and it deletes the reconciliation burden.
4. You can add it later *if* the final rules permit and *if* customers actually ask for it. Nobody has asked for it yet.

Keep the *grievance and refund workflow* you designed — that part is good and necessary. Just make the destination the original payment method, not an internal balance.

---

# Part 3 — What's still open

Grouped by whether it can stop you, slow you, or surprise you.

## A. Could stop you — resolve before real money moves

| # | Open item | Why it matters |
|---|---|---|
| 1 | **Your own employment contract** | You're a salaried engineer at ₹29L. Most Indian IT contracts have exclusivity, non-compete, or prior-permission clauses. Running a revenue-generating platform may breach it — and edtech/marketplace isn't obviously "unrelated." Read your contract. This is the risk closest to home and the one you've never raised. |
| 2 | **Final PPI status** (see 2B) | Rules mid-revision against marketplaces with wallets. Verify before building. |
| 3 | **GST** | Coaching/education services attract 18%; your ₹99 becomes ~₹117, and platform commission is separately taxable. Registration threshold for services is ₹20 lakh turnover, but marketplace/e-commerce-operator rules can pull you in earlier. Affects pricing *and* break-even. |
| 4 | **TDS on mentor payouts** | Paying professionals triggers withholding obligations. Get the section and rate right from payout one — retrospective fixes are painful. |
| 5 | **DPDP compliance** | You're collecting **government IDs and rank cards** — plus behavioural signals if you build the feed. Needs a consent notice, stated purpose, retention limits, a grievance officer, and deletion rights. Storing govt IDs makes a breach materially worse. |
| 6 | **Entity structure** | Sole proprietor vs LLP vs Pvt Ltd. Affects personal liability, PA/gateway onboarding (gateways prefer registered entities), and mentor contracts. |
| 7 | **Serving-govt-employee sanction** | You flagged it in the specs but the per-mentor process is undefined: what document proves sanction, who checks it, what happens if it's absent. |
| 8 | **Who is the supplier on the invoice — FOR THE CA (raised 9 Oct 2026)** | The document is issued under the platform's name and number series, yet says "Collected on behalf of your Learning Partner by a licensed payment aggregator. [Platform] does not hold learner funds." Both cannot describe the same supplier. The CA must decide: (a) the platform is the supplier of the class (it invoices the learner; the partner invoices the platform), (b) the partner is the supplier (the platform issues only a receipt or invoices on the partner's behalf, naming the partner and their GSTIN when registered), or (c) the platform invoices only its own commission. The answer decides the document's title, whose GSTIN and address appear, and whether section 9(5) e-commerce-operator rules apply. **Until then the product shows no GST at all** (`enableTaxOnInvoices` OFF: no "Tax invoice" title, no GSTIN, no SAC, no tax line) and nothing new is invented on the document. |
| 10 | **Store credit may be a wallet — FOR LEGAL REVIEW (raised 9 Oct 2026)** | `enableStoreCreditRail` (OFF everywhere, `rollout='none'`) lets a refund be "kept as balance" and spent automatically on a later seat — i.e. paid to independent partners — but never withdrawn as cash. A balance usable only with the issuer is a closed system; one spent with other merchants is generally a **semi-closed prepaid payment instrument, which needs RBI authorisation**. It also contradicts the invoice line that the platform does not hold learner funds, and the founding "no wallet" decision. **Until a lawyer answers, it stays off**: every refund goes back to how the learner paid, and the admin console shows a "Legal review required" warning on the switch. The code is kept, not deleted, so the answer — either way — is a switch, not a rebuild. |
| 9 | **Invoice number series — FOR THE CA (changed 9 Oct 2026, migration 263)** | New documents are numbered `IN/2627/0000001` (invoices) and `CN/2627/0000001` (credit notes): brand-neutral, because the name is not settled, and within the 16-character limit of CGST Rule 46(b) — the old `MP/2026-27/000001` was 17 characters and its credit note 20. Issued numbers are never changed. The CA should confirm that a new prefix mid-financial-year, continuing the same counter, is acceptable. No real invoice has been issued in production. |

## B. Could slow you — resolve before scale

| # | Open item | The question |
|---|---|---|
| 8 | **Verification throughput** | You verify rank cards manually. At what volume does that break — 10 mentors a week? 50? What's the plan at that point? (DigiLocker, if UPSC standardises on it, is the answer worth investigating.) |
| 9 | **Mentor KYC and bank collection** | The gateway will require mentor KYC for split settlement. That's onboarding friction on your scarce side. Design it before you recruit. |
| 10 | **Session infrastructure** | Build or use Zoom/Meet/Jitsi? Your ACs promise video, audio, chat and whiteboard. Third-party is faster and more reliable; decide now because it shapes cost per session. |
| 11 | **Recording consent and storage** | Recordings are promised for hop-on catch-up. That needs all-participant consent, storage cost, retention policy, and a decision on who owns the recording — you or the mentor. |
| 12 | **Support SLA** | Who answers at 11pm when a session fails mid-delivery? You, alone, with a day job. Define the response window you can actually honour — the incumbent's biggest complaints are about unanswered support. |
| 13 | **Terms of service** | Cancellation policy, no-refund-on-drop-out, dispute process — all must be written, versioned, and accepted at checkout. Your own ACs require the accepted version be stored; the document itself doesn't exist yet. |

## C. Could surprise you — still genuinely unknown

| # | Open question | Status |
|---|---|---|
| 14 | **Willingness to pay** | One stranger, ₹99. Real but a single data point. Six months of free onboarding won't advance this — see the note below. |
| 15 | **Invite-to-unlock for education** | Mechanism proven in commerce, unproven for paid learning (Part 1). Testable *free* during onboarding. |
| 16 | **Mentor retention across six unpaid months** | Genuinely worrying. Topmate mentors leave over *slow* payment; yours would face *no* payment for half a year. What keeps a verified qualifier engaged that long? |
| 17 | **Unit economics post-GST and post-fees** | ₹99 → ~₹117 with GST, minus gateway ~2%, minus payout fees, minus mentor share. Never modelled. Edtech stabilises at 10–20% EBITDA; you need to know your number. |
| 18 | **Which three verticals** | Should be answered by "where can I recruit five verified qualifiers this month," not by market size. |
| 19 | **Real cost of "free" acquisition** | Organic isn't free — it's your weekends. Worth tracking hours per mentor onboarded so you know your actual CAC in time. |

---

## One honest note on the six-month zero-revenue plan

It's defensible, and for a good reason: **supply is your bottleneck**, so spending six months recruiting verified qualifiers attacks the real constraint. It also conveniently defers the whole PA/PPI question — no money flow, no licensing exposure. That's a genuine advantage.

But two risks come with it:

**Mentor churn is the obvious one.** The evidence shows mentors abandon platforms over *delayed* payment. Six months of *zero* payment is a harder ask. You'll need something else to hold them — early-mover status, a guaranteed first cohort, co-designing the product, visible pipeline. Decide what that is before you start onboarding, or you'll rebuild the same supply twice.

**The subtler one:** at month six you'd have a fully built platform, a roster of mentors, 132 specced scenarios — and still exactly one data point on whether anyone pays. That's the same unanswered question, just six months older. So run a small number of paid sessions *in parallel* with free onboarding. Not instead of it — alongside. Free onboarding builds supply; a handful of paid sessions keeps the one question that matters alive.

---

*Sources: RBI (Regulation of Payment Aggregators) Directions 2025 as analysed by Khaitan & Co, Trilegal, AZB Partners, Lexology and AuthBridge; RBI Master Directions on PPIs 2021 and the draft MD-PPIs 2026 as analysed by Nishith Desai Associates, Lexology and EnKash; PhonePe Business on nodal/escrow accounts; UXmatters, Econsultancy and Appscrip on Pinduoduo group-buying; ProductGrowth on Indian referral programme design; Meesho referral programme documentation. Retrieved July 2026. Regulatory positions change — the draft PPI direction in particular needs a status check. Not legal advice.*
