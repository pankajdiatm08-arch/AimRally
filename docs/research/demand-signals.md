# Demand Research — Real Signals vs. Your 150 Scenarios

## Method, and its honest limits

I could not do actual fieldwork — no phone calls, no doorstep interviews, no survey panel. What I did instead is the desk equivalent: go where real learners and mentors are already complaining, paying, and quitting in public, and pull the signals. Sources were Trustpilot reviews of the incumbent, CCPA regulatory orders, education research (EEF), coaching-industry pricing analyses, aspirant forums and Q&A, and platform teardowns.

That means: **treat this as strong secondary evidence, not primary validation.** It tells you what the market is already doing and complaining about. It does not replace ten conversations with BHU/BPSC aspirants, which remain worth more than this whole document.

One thing to note before the findings: the strongest evidence I found does not support the features you've spent most time on. Details below.

---

## Part 1 — The signal that should reorder your priorities

On Topmate, the incumbent closest to your model:

> **"Most creators earn virtually nothing. Success requires an existing social media following... Nearly everyone making ₹5,000+ monthly was already successful elsewhere. They're micro-influencers, recognized engineers at FAANG, or established consultants. Topmate didn't create their income, it just gave them another distribution channel."**

Read that twice, because it cuts two ways.

**The bad news:** if your platform is fundamentally a place where mentors list sessions and wait, then mentors without an audience will earn nothing, they will leave, and your supply — already your bottleneck — collapses. Every "booking page" feature you build inherits this problem.

**The good news, and it's big:** your **peer-invite demand-aggregation mechanic is the direct answer to this.** In your model, the *learner* assembles the group and brings the demand; the mentor is recruited to a pre-formed paying pool. A mentor with zero followers can still earn ₹7,000 because seven learners found each other and then found them. That is a structural difference from Topmate, not a cosmetic one.

**Implication:** Feature 16 (peer-invite pooling) is not a nice-to-have you flagged as `@p1` among many. On this evidence it is **the single most defensible thing in your entire 150 scenarios**, and everything else should be judged by whether it supports that mechanic.

---

## Part 2 — Signals by theme

### A. Trust and verification: strongest signal in the entire scan, with regulatory tailwind

The Indian exam-prep market has a documented, actively-prosecuted credibility crisis:

- CCPA fined **IQRA IAS ₹1 lakh** for hosting testimonials from toppers (Tina Dabi AIR 1, and others from 2015 and 2017) when the institute was only founded in 2018.
- CCPA fined **Vision IAS ₹3 lakh** for claiming "10 in Top 10" while concealing which courses those candidates actually took.
- CCPA fined **two more institutes ₹8 lakh combined**, after successful candidates complained their **names and photographs were used without consent**. One case involved AIR 175 (2022), who had only received a question-bank based on her application form — not full coaching.
- **Dikshant IAS** claimed "200+ results" but could produce only 116 enrolment forms.
- The **UP government** is running an active crackdown on coaching centres for "fake success stories, manipulated rankings, and exaggerated results," with FIRs.
- **UPSC itself** is moving to pull candidate certificates through **DigiLocker** to guarantee authenticity, and has introduced facial authentication at exam centres.

**What this validates:** your entire verification stack (Feature 2), the "exact qualification shown / no guaranteed results" positioning, and mentor-controlled consent over their own profile. Buyers in this market have been burned by fake credentials *specifically*, and the regulator is now punishing it. A platform whose core promise is "this qualification was verified, and this mentor consented to being listed" is selling directly into an open wound.

**Concrete action:** investigate **DigiLocker integration** for result verification. If UPSC is standardising on it, it's the cheapest credible verification rail you could build, and "verified via DigiLocker" is a far stronger claim than "we looked at a PDF."

### B. The documented failure your milestone-payout design prevents

A real Topmate buyer's account:

> Paid **€302** for a listing that said "Video meeting · 120 mins" — a live 1:1 mentorship session. Received **a link to a pre-recorded video sent over WhatsApp**. The seller never showed up for any call. On raising a dispute, it was **auto-routed to the seller, who marked the session "completed" and declined the refund herself.**

That is precisely the scenario your Features 21–24 were written to prevent: mentor no-show triggering a real refund path, escrow released only per delivered milestone, and disputes adjudicated by an admin rather than by the accused party.

**What this validates:** milestone-based payouts, admin-adjudicated disputes, and the mentor-no-show refund carve-out. You didn't over-engineer those — you designed against a failure mode that is actively happening and actively driving people off the incumbent.

### C. Mentor payout pain: your cheapest supply-acquisition wedge

Repeated, independent complaints about the incumbent:

- "Worst platform when it comes to withdrawing your money as a creator. Withdrawals are never processed within their published SLA of 5–7 working days."
- Multiple creators report **payouts of 30+ days instead of the promised 7**, **accounts closed without warning**, and **hidden fee structures**.
- One mentor delivered a paid session and was still unpaid two weeks later due to an ID-verification process with "no clear timeline and no real communication."
- Another had an account closed with pending funds inside and lost access entirely.

**What this validates:** your payout-schedule transparency, itemised fees, and clear tranche timing (Feature 24). Remember your bottleneck is *supply*. "You will know exactly what you earn and when, and you can see it before you accept" is a genuinely differentiating pitch to mentors — and it costs you nothing but discipline.

### D. Group format: validated on both sides, on evidence, not vibes

- The UK's **Education Endowment Foundation** rates **small group tuition (2–5 pupils) as having high evidence of impact**, producing roughly **four additional months of progress per year**, with strong evidence across settings. Group tutoring typically costs **50–75% less** than 1:1.
- Coaching-industry analysis: group coaching delivers **3–5× the revenue per hour** of 1:1 with only a modest reduction in personalisation — a coach at $200/hour 1:1 can serve 10 people at $100 each.
- And notably: **some clients prefer group sessions even when they can afford 1:1**, because peer learning and community are themselves the value. The advice is explicit — *price group sessions on what they deliver, not as a discount off your private rate.*

**What this validates:** the pooled-session core. Group isn't a compromise you're selling because it's cheap; it's a format with independent evidence of better outcomes and far better mentor economics. That's a much stronger story than "it's cheaper."

### E. Why "human touch" is the right thesis — and it's emotional, not informational

From an aspirant Q&A that captures it better than any market report:

> "Coaching is not a must, but a mentor/teacher is a must... an aspirant faces much more problems at psychological/emotional level than at intellectual level. Repeated failures, difficulty coping with competitors, alienation from family and friends... What coaching institutes do is attempt to solve these issues as well. They create a community of aspirants, a place to grow, an atmosphere for group study, and it helps you find your mentor. Education is a blend of technology with human touch."

Your BHU PhD contact told you the same thing. This is why ChatGPT isn't your competitor: the unmet need is **isolation, doubt, and accountability**, and a free chatbot addresses none of it. It's also why *group* beats *1:1* here — the peer group *is* part of the product.

### F. Network effects confirm the invite mechanic is the right acquisition path

Research on student platform choice: students gravitate to wherever their classmates already are — *"Most of my classmates are on Telegram already. It's easier to follow the discussion when everyone is there."* Real-time responsiveness was the other decisive factor.

**What this validates:** growth via peer invitation rather than advertising. Given the edtech graveyard's #1 cause of death was CAC exceeding LTV, an invite-driven growth loop isn't just cheaper — it's the survival strategy.

---

## Part 3 — The warnings. These matter more than the validations.

### Warning 1: You are not selling "a group." Free groups are everywhere.

WhatsApp and Telegram groups are described as "a cornerstone of India's evolving educational landscape," with peer motivation and accountability as their stated benefits. They are free, abundant, and already occupied by your customers.

But their weakness is equally documented: *"Open Telegram groups tend to be noisy, motivational, and frequently spam-ridden. Doubt-clearing in an open group rarely produces correct answers — the loudest voice is not the most accurate one."*

**Positioning consequence:** never pitch "join a study group" — that's free. Pitch **"a verified qualifier, a small structured session, a specific outcome"** — the three things free groups structurally cannot deliver. Your product is *signal in a market full of noise*.

### Warning 2: Group isn't universally wanted

In one peer-learning study, **37% of students would choose individual work over group work given the choice.** Keep the 1:1 option (you have it) and don't assume everyone prefers pooled. Roughly a third won't.

### Warning 3 — the serious one: your wallet may need a licence

The Topmate teardown notes an unresolved question about **payment-aggregator licensing**, warning that enforcement action could cause exactly the withdrawal delays creators report. Your design now holds learner money in escrow *and* keeps balances in a wallet — that is closer to stored value than simple checkout.

**Do this before taking real money at any volume:** ask a CA or fintech lawyer two questions — (1) do we need payment-aggregator authorisation to hold these balances, or must we use a licensed escrow/PA provider, and (2) does our wallet constitute a prepaid instrument under RBI's PPI rules? Getting this wrong is the difference between a business and a shutdown notice. It's a one-hour conversation and it's the highest-value hour available to you right now.

### Warning 4: Your ₹99 anchor is right for exams and wrong for FDE

Coaching-pricing sources are blunt: pricing below roughly ₹8,000 signals low value, and *"people don't buy things because they are cheap, they buy things they find valuable."* Meanwhile the Indian mass market is genuinely price-sensitive — PhysicsWallah's online ARPU is about ₹3,700 *per year*.

Both are true because they describe different markets. **₹99 is correct as a trial price for exam aspirants.** But do not carry ₹99 logic into the professional tier — for FDE, price on value delivered, not as a discount. Career-mentoring analysis puts an active job-seeker's realistic total spend at €200–600 across 2–4 sessions, which is a completely different willingness-to-pay band.

### Warning 5: high-intent windows are narrow, and this corroborates the result-day timing

Career-mentoring analysis notes willingness-to-pay **compresses into roughly a 3-month recruiting window**, and identifies the "active recruiting" phase as the highest-ROI moment to sell into. That's the same pattern as the post-result BPSC window I flagged earlier, from an unrelated market. **Sell into windows, not continuously.**

---

## Part 4 — Feature-by-feature evidence rating

This is the part to act on. Rated purely on evidence found, not on how much work it took to spec.

| Feature area | Evidence | Verdict |
|---|---|---|
| **F16 Peer-invite demand pooling** | **Strongest** — directly solves the documented "mentors without an audience earn nothing" failure; network-effect research supports invite-led growth | **Lead with this. It's your moat.** |
| **F2 Mentor verification** | **Strongest** — CCPA fines, UP crackdown, UPSC moving to DigiLocker, toppers' consent violations | **Launch. Add DigiLocker.** |
| **F22–24 Milestone payouts** | **Strong** — the €302 no-show case, repeated payout complaints, dispute auto-routed to the accused | **Launch.** |
| **F5 Pooled sessions + flexible floor** | **Strong** — EEF small-group evidence, 3–5× mentor revenue per hour, some prefer group over 1:1 | **Launch.** |
| **F21 No-show / non-delivery refunds** | **Strong** — same €302 case; regulator active on consumer protection | **Launch.** |
| **F24 Payout transparency** | **Strong** — hidden fees and SLA breaches are the incumbent's top complaint | **Launch. Cheap differentiator.** |
| **F13 Search, filters, pagination** | Table stakes — no validation needed, absence would be a defect | **Launch, keep basic.** |
| **F6 Session modes (video/audio/chat/board)** | Moderate — real-time interaction valued; whiteboard matches incumbent norms | **Launch video + chat only.** Add others later. |
| **F14 Student-created campaigns** | Moderate-strong — same logic as F16, less directly evidenced | **Launch (it's the same mechanic).** |
| **F3 Hyper-profile: credentials & stats** | Moderate — credibility display matters given the trust crisis | **Launch the credential half.** |
| **F19 Volume tiers** | Moderate — tiering captures more revenue and aids self-selection | **Defer to `@p3` as planned.** |
| **F20 No-refund on drop-out** | Standard practice, no counter-signal | **Launch with policy consent.** |
| **F7 Dormant verticals / flags** | Internal architecture — needs no market signal | **Keep. Costs nothing.** |
| **F8 Wallet** | **Mixed + regulatory risk** — solves refund friction but may need PA/PPI licensing | **Legal check before launch.** |
| **F3 Demo reels (Instagram-style)** | **Weak** — credential display is evidenced; short-form reels are not | **Defer.** |
| **F9–12 Feed, like/dislike, watch-signal ranking** | **Weakest — and there is a counter-signal.** No evidence anyone wants an algorithmic feed for exam prep. Aspirant guidance actively warns that compulsive app-checking is *"anxiety-soothing, not studying."* An engagement-optimised feed may work against the user's goal and your own conversion | **Defer most of it.** Keep interest-based sorting and recent-searches. Drop the like/dislike/watch-signal engine until you have volume that makes ratings meaningful. |
| **F6 360 / immersive sessions** | **Zero signal found** | **Drop from roadmap.** |

---

## Part 5 — What I'd actually launch, on this evidence

**Launch set (roughly 45 of the 150 scenarios):** verification with DigiLocker ambition · pooled sessions with the flexible floor · peer-invite demand aggregation · milestone payouts with transparent schedules · non-delivery refunds · basic search with filters and pagination · video and chat modes · credential-based profiles · dormant-vertical flags.

**Defer:** volume tiers · demo reels · the engagement-feed engine · whiteboard · additional verticals.

**Drop:** 360 sessions.

**Do before any real money moves:** the licensing conversation with a CA or fintech lawyer about the wallet and escrow.

---

## Part 6 — The five questions this research cannot answer

Everything above is other people's behaviour. These need actual humans in your market, and ten conversations would settle them:

1. Would you pay ₹99 for a 45-minute session with a verified qualifier of your exact exam? If not ₹99, what?
2. If no mentor existed for your topic, would you invite six friends to unlock a session? *(This tests your moat. If the answer is no, F16 collapses and so does the strategy.)*
3. Would you rather have 45 minutes alone with a mentor or 90 minutes in a group of eight for the same money?
4. What did ChatGPT fail to help you with in the last month?
5. Mentors: what would make you leave your current platform? *(Watch whether they say payouts. The evidence says they will.)*

Question 2 is the important one. This entire report says peer-invite aggregation is your strongest asset — but that conclusion is inferred from Topmate's failure mode, not from your customers saying yes. One afternoon of asking would either confirm your moat or save you from building on a wrong assumption.

---

*Sources: Trustpilot reviews of topmate.io (2025–2026); EximPe and Swadeshi Apps platform teardowns; CCPA orders reported by Careers360, Deccan Herald, Indian Masterminds (2023–2025); UP government enforcement coverage (2026); UPSC virtual town hall coverage (Oct 2025); Education Endowment Foundation via Tugo Tutors; Ruzuku, Talkspresso, Heights Platform and Vocacia pricing analyses (2024–2026); Careers360 aspirant Q&A; arXiv studies on student platform preference and peer assessment; Oliveboard and BharatNotes on Telegram study groups. Figures and quotes are as reported at retrieval and should be re-checked before external use.*
