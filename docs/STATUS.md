# MentorPool — Canonical Build Status

> ## 26–27 Nov 2026 — 287–308 ON QA; CONTINUATION MEETINGS (302); HOW A NEW TUTOR JOINS IS A SETTING (306); STARTING-SOON REMINDER (308)
>
> **287–308 applied to QA, QA first** (`qa:anon-surface` 0 undecided of 57; `qa:behaviour` **50/50** before 308).
>
> - **308 — "Your class starts in N minutes".** Reminders were 24 h and 1 h only. A third goes to seated learners and the tutor in the last 15-minute scheduler tick, stating the real minutes left, linking to `/sessions/<id>/live` (the seat-checked gateway, never a provider URL). Behind `enableClassStartingSoonReminder`, **shipped off** (each WhatsApp message is paid). Found while checking: the 1 h reminder's link was a bare path that WhatsApp/email cannot open; all reminder links are now full URLs from `NEXT_PUBLIC_APP_URL`. The timing depends on the scheduler actually ticking every 15 minutes.
>
> - **302 — a long Zoom/Meet class continues in a second meeting.** The tutor adds up to five continuation links before the class opens; part N is live from room-open + (N−1)×(limit−5) min, decided by the database (`external_delivery_part_clock`). One release path (`session_external_delivery_for_server`, service role only): whoever may join part 1 may join every part, a late joiner lands in the live part, the next part is honoured only within 2 minutes of its start. Learners get a "Continue class" prompt. Links never appear in a page, status or audit row. Browser probe found and fixed two bugs: the dialog's Join closed before it submitted, and the dialog reopened after joining.
> - **What it cannot do:** once a learner is inside Zoom/Meet they can copy the meeting link. A tutor-only note on the setup screen says: new meeting each class, waiting room on, admit from the class list, then lock. Only the in-app room (RealtimeKit, built, keys not yet set) removes the shareable link entirely.
> - **306 — owner decision: no proof is mandatory to teach.** `partner_onboarding_settings.mode` = documents (**shipped**, today's rule) / approval (one tap, no documents) / instant (phone-verified, teaches at once), set at `/admin/partner-onboarding` (platform scope, reason, audit). Per track, `verticals.teaching_proof_required` (off by default). `is_verified_mentor` now means "may act as a partner": identical to before in documents mode. Badges: `partner_checks` (identity / result / work experience / certification / qualification), recorded by a verification-scope reviewer, shown on the profile as kinds only; approving a document submission records them; every previously approved partner was backfilled.
> - **Copy:** 21 learner-facing claims that every partner is verified were rewritten to wording true in every mode (brand description, sign-up, trust page, pool messages, landing). The profile shows "✓ Verified" and the title only when a title was checked, and "Teaches BPSC" otherwise.
> - **Page gates follow the setting** (`canTeachAsPartner`): partner home, publish, series, profile links, assessments, local demand. Found by the browser probe: in instant mode these still said "Finish verification".
> - **DigiLocker** is a named profile-link platform (exact official hosts, share-link query kept, look-alikes refused), labelled as shared by the tutor.
> - **307 (other session):** deleting expired recording files needs its own switch, shipped off; recording partial-refund webhooks no longer reach the capture-only recording RPC.
> - **Measured (27 Nov):** unit **3,805 passed / 0 failed** (one test listed 306's new RPC-only table); PGlite chain 304/304; typecheck 0; lint 0; `verify:migrations` 0 errors, redefinitions and anchored edits clean, RLS model matches, copy and brand checks pass. Browser: continuation 25/25, partner onboarding 17/17. Screenshots: `screenshots/20261126-2239/external-continuation/`, `screenshots/20261127-1300/partner-onboarding/`.
> - **Owner, open:** Cloudflare RealtimeKit keys (then switch `enableCloudflareRealtimeKit`); choose the joining mode in admin (Instant for launch).

> ## 14 Oct 2026 — PAGES FOLLOW WHAT THEY KNOW; 282 ON QA; MOBILE CRAFT PASS
>
> **282 applied to QA first** (proof ran; `qa:behaviour` **48/48**, `qa:anon-surface` 0 undecided).
>
> - **One source for examples and chips** (`src/lib/discovery/searchExample.ts`, `popularOutcomesFor`): the learner's track, else the visitor's chosen field, else the admin's featured field (262), enabled tracks only, neutral when nothing is known. A track's example is DATA (`verticals.config.searchExample`, 282). The exam question no longer names GATE (dormant) or CTET (no track). New **`npm run probe:field-examples`**: 54 examples at 320/360/390px as a BPSC learner and signed out — found 10 misfits, now 0.
> - **Mobile craft:** username errors under their own button; short class-visibility labels; landing Search before the four points on phones; compact "Results for …" header after a query; compact footer on login/sign-up/recovery; a peer's own icon in Search.
> - **Search/Discover unchanged:** golden **395/396**, identical to the 12 Oct baseline (the one pre-existing order case, ledger 212).
> - **Measured:** unit **3,541 passed / 0 failed** (one fixture made deterministic, ledger 234); `test:db` **216/216** on PGlite; typecheck 0; lint 0. Screenshots: `screenshots/20261014-0904/fixes-1014/`.
> - **Follow-up (same day):** a taken username via "Save learning profile" now reported under its fields; unit tests for the example logic (`searchExample.test.ts`, 11); flag parity is a permanent test (`flagParity.test.ts`) sharing its code with the script; Advisory and two more single-line boxes shortened; the probe now reads 60 examples, all green.
> - **Owner, later:** Next.js 14 Oct security patch (raise `verify:framework`'s minimum with it); the demo partner's six credentials; flagging unrelated qualifications. Proof is already mandatory (result document AND government ID).


> ## 13 Oct 2026 — 276–281 ON QA: PRIVACY/SCOPE GAPS CLOSED, ONE POLICY BUG FAMILY SWEPT; QA GHERKIN 216/216
>
> **276–280 applied to the Supabase QA project, QA first** — every in-migration
> proof ran on real Supabase; `qa:behaviour` **48/48**, `qa:anon-surface` 0
> undecided (57 decided).
>
> - **276** — granting/revoking a role and changing a flag need the `platform` scope; a block stops all five invite paths with the same answer as "no such person".
> - **277** — NULL consent no longer joins a study; a researcher reads participant CODES through a definer, never `user_id`; the `note-attachments`, `media` and `branding` buckets exist (private) on a fresh project.
> - **278** — a learner reads only their own seat row; the partner, an accepted co-mentor and staff read the roster; every seat count unchanged.
> - **279** — `enableOptionalNotifications`: one admin switch stops every optional notice (ships ON); transactional never affected.
> - **281** — a partner never reads an invited learner's id; four more doors stop saying BLOCKED; people lookup cannot find a blocked person.
> - **280** — (a) two policies compared a column with itself (`sp.session_id = session_id` binds both sides to `sp`), so any seat in ANY class read every class's assessment templates and replacements; fixed, and `policySelfComparison.test.ts` now sweeps every policy. (b) a definer asking about someone else's flag got FORBIDDEN — live in 143's action items, and in 280's own first draft; `flag_on_for_recipient` replaces it. (c) the "partner is free" alert obeys the master and the person's pause (owner, 13 Oct).
>
> **Measured (13 Oct):** unit **3,522 passed / 0 failed**; `test:db` **216/216
> scenarios, 979/979 steps** on real Postgres (PGlite); typecheck 0; lint 0;
> 14 static verifiers green plus `verify:rls-model` (after regenerating);
> 276–280 tests on real Postgres all green, each with a pre-fix case showing the
> defect. **QA, evening run:** Gherkin **216/216** (979 steps); app with Razorpay TEST keys **50/50**; checkout race 1/5 accepted, one order (`probe-race-conditions-qa.mjs`); behaviour 48/48 after 281. **Earlier the QA Gherkin did not complete:** QA's pooler dropped the single
> harness connection twice at different scenarios ("Connection terminated
> unexpectedly"); 137/216 passed before the first drop, and the scenario that
> failed first passed on the rerun. Environment, not code.
>
> **UI (outside review, 12 Oct; COLOUR_DECISIONS #97–107):** "1 of 12 joined"
> no longer runs over the seats — **128 seat rows measured, 20 overlapped with
> the old code, 0 with the fix**; states removed from titles (seed and QA);
> `--secondary` visible on the canvas; the Credit example of an off option
> removed; series checkout no longer links to `/trust` while it 404s. Declined
> with reasons: Devanagari font (258 KB to restyle one word), card track strip
> (owner's colour brief), "Join" on cards, Inter removal. Not changed by owner
> decision: body text size, the recommender default, legal items.
> Screenshots: `screenshots/20261013-1210/fixes/`.
>
> **Tooling defects found on the way:** `generate:rls-model` hung for an hour
> (quadratic splitter, and a WASM parser whose heap is never freed) — now 3 s.

> ## 10–12 Oct 2026 — 263–275 ON QA; 214 GHERKIN SCENARIOS NOW EXECUTE ON BOTH DATABASES
>
> **All of 263–275 applied to the Supabase QA project, QA first** (`qa:behaviour`
> **48/48**, `qa:anon-surface` 0 undecided after each). Fresh chain **272/272
> files**, every proof ran except six that need seed data or a client role.
>
> **Measured on the final code (12 Oct):** unit **3,445 passed / 0 failed**
> (2 opt-in skipped); `test:db` **214/214** on PGlite; the same **214 Gherkin
> scenarios on Supabase QA, all green** after 275 and two QA-only harness fixes
> (ledger 210–211); QA app with the Razorpay TEST keys **51/51**; typecheck 0,
> lint 0, every `verify:*` green; Search/Discover golden 395/396 (the one is the
> seed clock's live window, ledger 212); visual-liveness 17/17; faded-controls
> 0 findings across 104 pages.
>
> - **`@spec` → executing.** 214 database scenarios run on every pass (12 on
>   10 Oct). Each remaining `@spec` row has one outcome in
>   `reports/spec-coverage/*.tsv` — automated, cited, not-automatable, defect
>   or pending (time-boxed). Recipes for the pending discovery rows:
>   `reports/spec-followup-recipes-discovery.md`.
> - **Defects the new scenarios found, now FIXED** (ledger 175–213):
>   - **271** — a released seat is held for the waitlist and the next person is told; cancel closes the waitlist; a paid withdrawal hands its seat on.
>   - **272** — the OTP attempt cap now trips (the raise had rolled the counter back); a block stops a pool invite in either direction; safety / verification / profile-link reviews need their scope.
>   - **273** — a partner is paid what is owed after a partial refund; `payout_eligibility` no longer crashes (22P02) on undelivered milestones; a rejected webhook leaves a forensic row; a reconciliation note needs five words.
>   - **274** — **nobody new could apply to become a partner** on a real database (RLS on the upsert), and an applicant could self-award `verified_title`; both closed. The open track can be published to.
>   - **275** — `gen_random_bytes` reachable from public (payment links could never be created on Supabase).
>   - **269 / 270** — search stays query-first with the new features on; two new tracks (career coaching, personality development) ship DORMANT, and dormant tracks no longer leak into Discover / the landing page / the sitemap / Partner Home.
>   - App-wide: text typed before hydration is kept (iPhone); headings at Anek's NORMAL width and spacing (owner: "font, space is fixed — leave it").
> - **Found, logged, NOT fixed (flag-gated or unproven) — ledger 187–209:** a parent paying for children can double-charge (`enableThirdPartyPayment`, OFF everywhere — fix before enabling); research NULL consent and researcher-visible `user_id` (research OFF); vocational kill switch does not sync tracks; three storage buckets not created by migrations; remaining admin functions without a scope check; sibling invite paths without a block check.
> - **11 diverse personas** (career coach, personality developer, gym trainer, learners seeking each, five core-studies learners) in the seed AND on QA, with QA logins.

> ## 9 Oct 2026, late — THE FEATURED LANDING FIELD IS A SETTING (262); PARTS ON EVERY CARD
>
> **262 applied to QA** (`qa:behaviour` **48/48**, `qa:anon-surface` 0
> undecided of 59). Fresh chain **259/259**, 262's proofs RAN.
>
> - **262** — "government exams first" was a sort order in `page.tsx`. It is
>   now `landing_settings.featured_category` (seeded `exam`, so nothing
>   visible changed; null = neutral), set only by
>   `admin_set_landing_featured_category` (platform scope, reason, audit row),
>   under *Release controls → Featured landing field*. With no choice the hero
>   and the upcoming row LEAD with it and still show other fields; a chosen
>   field still filters. Acceptance criteria written down for the first time:
>   `docs/acceptance-criteria/09-landing-field-choice.md`.
> - **Correction:** an earlier note said the no-choice hero "lands on the FDE
>   pool". Read off the live page it is *BPSC interview panel practice*; FDE
>   was the hero only in the build before the exam-first fix.
> - **Multi-part classes on cards** (owner: "get me this on the home page
>   too"): "Part 7 of 12 is on now · 6 done", "4 parts", "All 5 parts done",
>   as flat segments (never round, so parts cannot read as seats) on `/`, the
>   learner home and `/discover`. One table read per page, then the 119 plan
>   only for classes that have parts.
> - Notices became opaque tints ("You're booked" had rendered grey-teal on
>   the lavender page); a series class says "Class 1 of 5 in a weekly
>   series", so "part" means only a part of one class.
> - The review capture had not switched on learner credentials or public
>   learner profiles, so `/learners/ravi` was a (correct) 404 in the set. Fixed
>   in the capture, not the product.
>
> **Still a rollout decision, not done:** switching `enableLandingFieldChoice`
> ON (reviewer: "switch it on once the probe re-verifies").

> ## 9 Oct 2026, evening — PARTNERS CANNOT REWRITE A CLASS; PUBLISHING NEEDS THE TRACK'S CREDENTIAL (256–261)
>
> **Applied to QA** (`qa:anon-surface` 0 undecided of 59; `qa:behaviour` **48/48**).
> Fresh chain 258/258 files, every proof RAN except three that need seed data.
>
> - **256** — a partner can no longer write `status`, `scheduled_at`,
>   `duration_minutes`, delivery evidence, outcomes, price, owner or visibility
>   straight over REST (`sessions_owner_update` was FOR UPDATE on the row);
>   every sanctioned path is a definer RPC already. **257** — the old 020
>   auto-release sweep (dead on Postgres, live in the mock) releases nothing on
>   both drivers; automatic release exists only behind
>   `enableAutomaticPayoutRelease` (OFF). **258** — "delivered" per PART:
>   `session_deliverables.chapter_id`, marking needs that part begun and the
>   partner present after it.
> - **260 — a real trust gap, not test data:** single-class creation was a
>   direct insert whose policy only asked "a verified partner", never the
>   track (series and pools did check). Now a trigger runs
>   `assert_can_publish_in` on every direct insert and track change; the form
>   offers only the partner's verified tracks plus `general`.
> - **261** — the invite preview says what it knows: "<first name> invited
>   you", an expired or declined link to an open pool offers "Join this pool",
>   an accepted link is "already used".
> - **259** (OFF) — "Need to change something you can't edit here?" goes to
>   the support form pre-filled with the class or pool. Decided against an
>   admin edit queue (it would put staff in the wrong seat).
>
> **The colour pass (owner: "everything still looks faded").** Measured, not
> eyeballed: cards stood out from the page by 1.131:1 and their border by
> 1.32:1. Now a lavender canvas (1.218:1), a visible border (1.70:1), a deeper
> indigo tint, and colour through STRUCTURE on every non-admin page — a solid
> band at the top by purpose (`PageHeader`) and tinted sections that white
> cards sit on (`SectionPanel`); money calm but coloured by meaning; a copy
> pass removing implementation talk. Decisions #77–90 in
> `docs/ui-review/COLOUR_DECISIONS.md`. Unit **3,132 pass / 0 fail**;
> typecheck and lint clean.
>
> **Owner decisions still open:** Advisory for government-exam learners; 70%
> instead of 30% for the learner-acknowledgement accelerator; the QA dangling
> refund-policy row; switching ON 252/254/259. *(Updated 9 Oct, 263/264: the
> refund reason is now optional for the learner (263); the invoice prefix is
> SETTLED — brand-neutral `IN/2627/0000001` / `CN/2627/0000001` (263) — and
> no longer `MP/…`; GST is not printed while `enableTaxOnInvoices` is off
> (264, owner's decision). Still for the CA: the series change mid-year, the
> 16-character reading, credit notes numbered in their invoice's year, and
> the supplier/GST wording for when tax is switched on.)*
>
> **264 (written 9 Oct, not yet applied or run):** GST only while the switch
> is on; the financial year on the Indian calendar; a learner is quoted and
> refunded only for a situation that is TRUE, at the policy's amount, once
> (keyed, net of pending refunds), and a withdrawal gives up the seat even
> with ₹0 back. See `tests/REGRESSION.md` → "Migration 264".

> ## 8–9 Oct 2026 — THE DESIGN SYSTEM ON EVERY PAGE; A MONEY GUARD THAT WAS MISSING (250–255)
>
> **Migrations 250–255, all applied to the Supabase QA project** (QA first;
> `qa:anon-surface` 0 undecided of 59; `qa:behaviour` 47/47 on real roles).
> Fresh chain 252/252 files on PGlite, and the chain runner now uses the real
> shim and prints every SKIPPED proof (it had been silently skipping 223's and
> 254's fixture proofs — ledger 100).
>
> - **255 — a part cannot be "delivered" before its class ran (launch
>   blocker, not a live incident).** `mark_milestone_complete` checked only
>   who called, and a partner could write `completed_at` straight over REST,
>   backdated, with no audit row; `release_payout` trusted a `completed`
>   status that `complete_session` grants at the START. Marking now needs the
>   class to have started, run, and the partner recorded in `live_attendance`
>   after the start — in the function and in a trigger on every write path —
>   and a trigger on `payouts` refuses any release before the class's
>   scheduled end and holds a tranche marked before its class began. Every
>   payment flag is `rollout='none'`, so nothing was reachable; a read-only
>   check of QA found **0 payouts ever made for an early-marked part**.
>   Owner decisions listed in the ledger (row 107).
> - **254 — a referral link can name who sent it** (`enableReferralInviterName`,
>   OFF): first name only, decided in Postgres; the sharer is told on
>   /referrals whenever visitors can see it.
> - **253 — one navigation on a phone:** the learner bottom bar is on, with a
>   fifth "More" sheet; the header hamburger yields only where the bar is
>   actually drawn (it had also hidden itself on live/checkout/exam screens,
>   leaving no Sign out — ledger 97).
> - **252 — "What are you preparing for?"** (`enableLandingFieldChoice`, OFF):
>   a choice FILTERS the landing page and now Discover; Search stays global.
> - 250/251 — AI-off means no AI influence even from a warm cache; one switch
>   pauses every optional notification.
>
> **The design system on every non-admin page.** Indigo + marigold tokens,
> Anek Latin, face + seal, seats that fill, sentence case, nothing faded,
> money screens kept plain. Seven areas redesigned in parallel (profiles,
> creation forms, notes and community, assessments and institutions, the
> partner workspace, money/advisory/support, sign-in and settings) — 96 files
> that still carried raw palette colours, spaced capitals, pastel gradient
> bands or arrows. Every decision and every decline, with reasons, is in
> `docs/ui-review/COLOUR_DECISIONS.md` (#22–76). The milestone page: parts are
> a numbered path (never dashed like seats), seats are boxes only up to 12,
> Materials warns only when something is actually late, auto-split prices are
> whole rupees that still add up exactly.
>
> **Bugs found and fixed this pass** (ledger 80–107): the manage page threw for
> any class with a join request; three creation forms were silent (one stuck)
> on a network failure; `/login/phone` still promised to create accounts; the
> chain runner's stale shim; a referral draft that would have named a sharer
> without telling them; and the delivered-before-the-class guard above.

> ## 7–8 Oct 2026 — THE EXTERNAL REVIEW'S FINDINGS CLOSED; RANKING CONSTRAINTS MADE HONEST (249)
>
> **Migration 249, applied to the Supabase QA project** (ledger 246, head 249;
> `qa:anon-surface` 0 undecided; `qa:behaviour` 47/47 on real roles). It ships
> `enableRecommendationExplicitConstraints` **OFF** (`rollout='none'`, child of
> the hyper flag) and changes only the HYPER path:
>
> - **F-08** — a typed budget, days, daypart, horizon, level and language now
>   follow their own flag instead of the tone flag, which the intended cohort
>   runs off. Tone keeps only its soft words.
> - **A typed budget is a ceiling** (owner decision): nothing over it is a main
>   result; up to three costing ≤1.5× it are shown apart as "Just above your
>   budget"; dearer items are not returned.
> - **Exploration is a cap** (owner decision): at most `exploration_pct` (20%) of
>   the main results come from outside the field, in every prefix; the rest are
>   shown apart as "Also worth a look". The automatic shelf follows the same rule.
> - Section rows are split out of `items` in one place (`sections.ts`), so a
>   surface that does not label them never shows them.
>
> **Journey fixes:** an attended learner now sees the review form (F-02); a
> finished class can no longer say "Join — live now" (F-03, one rule with a 4 h
> overrun allowance, class page and live-room page alike); the personalised
> fallback no longer serves a finished class (found by the extended eval #39).
>
> **Evidence, this build** (fingerprint `reports/build-fingerprint-*.json`):
> unit **2,981 pass / 0 fail**; recommendation eval **HYPER 69/69** with the
> stricter #26/#65 judges (old criteria still reported beside them), tone-off
> identical rankings 36 → 40 of 59; AI-down app path (#40) deterministic with
> three failing providers and nothing written; **unseen holdout (8 cases,
> written before 249 was run): 4 pass · 3 partial · 1 fail** — reported, not
> tuned against (the fail is a retrieval gap: "gate previous year"); golden
> Search/Discover **396/396 identical**; concurrency on QA over separate
> connections **4/4** — one seat, four buyers: `seat | full | full | full`.
>
> **Payments, stated honestly:** the QA money lane is a **simulated
> capture-event integration test** — a real Razorpay test order, then a capture
> event we sign ourselves. No provider-originated capture, refund or settlement
> has been exercised (owner decision: label it, do not build that lane yet).
>
> **UI:** the header wordmark is shown whole or not at all; Discover has one
> filter; Search results are tinted by kind, partners shown as people, "Why this
> matches" reads as a feature, labelled extras sit in quiet panels; the unread
> bell fills; pool cards change edge with their stage; the partner profile's
> identity and stats were regrouped. Judged against two outside visual reviews
> and Gemini — `docs/ui-review/DECISIONS.md` (run 20261007-220423: 6 adopted,
> 24 declined, 9 deferred). Checkout, receipts, trust and admin deliberately
> unchanged. Bugs and fixes: `reports/bug-ledger.md` rows 62–73.
>
> **Open:** classmates can read each other's attendance (`is_session_party`,
> 014) — a product decision; "gate previous year" retrieval; the notification
> master mute and AI-off-with-warm-cache findings (queued); QA has
> `enableEmailPasswordLogin` on for the test logins — restore with
> `node scripts/qa-test-personas.mjs --password-login restore`.

> ## 5–7 Oct 2026 — EVERY OWNER CASE EXECUTED; TWO SECURITY HOLES FOUND AND CLOSED ON QA
>
> **Migrations through 248, all applied to the Supabase QA project** (QA first,
> as always). New and shipped OFF: free AI understanding with its own kill
> switches (241), LeadOps run health (243), recommendation round 4 — "I already
> know this", "Wrong time", a partner who teaches in the pool's language (245),
> Promote insights — place fit and per-place funnel (246, `enablePromoteInsights`).
>
> **The owner's 566-case suite (607 rows with the additions) is a permanent,
> re-runnable suite** (`npm run test:owner-cases -- <url>`): **425 pass · 138
> updated · 0 fail · 0 not executed** (34 not applicable, 10 owned by another
> suite). Evidence cards (real UI at 390 and 1280 px) under `screenshots/`.
> Every bug found, its fix and the re-run that proved it: `reports/bug-ledger.md`
> (rows 1–57).
>
> **TWO SECURITY HOLES, BOTH LIVE ON QA BEFORE THE FIX, BOTH PROVEN CLOSED THERE:**
>
> 1. **A paid seat for free (247).** `participants_self_enrol` was
>    `with check (user_id = auth.uid())` and Supabase's default INSERT grant was
>    never revoked, so any signed-in person could write themselves a CONFIRMED
>    seat on a PAID class with no payment, straight to the REST API — and a seat
>    pre-marked `attended`. `qa:behaviour` G showed "ACCEPTED — a paid seat for
>    free" on the real project; after 247 it refuses both and still allows the
>    app's reserve-then-pay path.
> 2. **A private batch was open to outsiders (248).** Four SECURITY DEFINER seat
>    doors (`create_payment_order`, `create_seat_order`, `admit_to_session`, the
>    waitlist) never applied the roster rule. Now `may_hold_seat` guards each.
>    Same migration: cohort join codes no longer raise 42702 on every valid code
>    (the ambiguous-output-name family again, invisible to `test:bridge`), a
>    removed student cannot rejoin with a code, the centre can open its own
>    batch's classes, only a batch mentor can attach a class, and attach /
>    detach / invite are audited. Deferred: refused join codes are not logged
>    (pinned `it.fails`).
>
> Found by an audit of the owner's coaching-centre scenario
> (`src/lib/db/pglite/coachingCentreBatch.test.ts`, 30 tests). What a centre
> can do today: a private batch, its own mentors, invite and remove students,
> attach classes — **not** schedule classes itself (a mentor creates them) and
> no bulk add. `enableCohorts` ships off for learners and partners.
>
> **Also fixed:** a call left its closed connection alive for 2.5 s after
> hang-up (S5-N10); five unit failures the full suite found — four 239 RPCs had
> no mock twin, and the contract check misread named dollar-quotes.
>
> **UI/UX:** 116 AI review findings (Gemini) each judged in
> `docs/ui-review/DECISIONS.md` — 44 adopted and built (44 px tap targets,
> 14 px for money and class conditions, clearer locked/at-capacity/disabled
> states), 44 declined with reasons, 28 deferred to the design-direction
> decision. The re-review of the changed screens is pending: Gemini's free
> quota and Pollinations were both unavailable on 7 Oct.
>
> **Measured on 7 Oct:** all 2,957 unit tests pass in the release gate's full
> run (1 opt-in eval skipped; a load-sensitive test was fixed, ledger 59); 65/65 UI journeys on a server booted with 247 and
> 248; QA `qa:behaviour` 47/47 on real roles; `qa:anon-surface` 0 undecided;
> fresh migration chain 245/245. **Final QA pass on the PRODUCTION build** (:3300,
> Supabase driver, `PAYMENTS_DRY_RUN=false`, Razorpay test keys):
> `qa-app-journeys --payments` **48/48** — a real Razorpay order, then a
> **simulated** capture: we built and signed the `payment.captured` event
> ourselves (forged copy refused, signed copy accepted, replay moved nothing,
> the receipt shows ₹499). No provider-originated capture, refund or
> settlement was exercised. (Corrected 7 Oct evening: this line said "signed
> webhook captured", which read as more than it was.)
> **Still not verified end to end:** the Razorpay payout leg (Route is not
> enabled on the test account).

> ## 3–4 Oct 2026 — FOUR NEW FEATURES, ALL OFF; THE QA PROJECT AND RAZORPAY TESTED TOGETHER
>
> **Migrations through 233, all applied to the Supabase QA project.** New and shipped
> OFF: personalized ranking with a learner switch (227), Promote a pool in
> public places (228), free in-app calls (229), the mobile bottom bar (232);
> recommendation hardening (230/231). With all of them switched ON, the 396
> frozen Search/Discover cases are identical to OFF.
>
> **First checkout ever driven through the app against REAL Razorpay test
> keys on the real QA database** — and it found a launch bug: an order started
> in test mode could never be paid once the live gateway took over (fixed in
> 233, proven end to end on QA). It also found that a payer was told to pay
> again (fixed). Razorpay **Route is not enabled** on the test account, so
> partner payouts remain untested end to end.
>
> Measured after the freeze: 2,571 unit tests, 65/65 UI journeys, cucumber on
> real Postgres 12/12, QA anon surface 0 undecided, QA behaviour 14/14, real
> concurrency 4/4, cross-tenant 0 leaks. Full table: `reports/test-summary.md`;
> deploy steps: `docs/GO_LIVE.md`. The sections below are older and dated.

> ## ⚠️ 27–28 Sep 2026 — THE FIRST SESSION AGAINST A CONNECTED SUPABASE PROJECT
>
> **210 migrations, 1,768 unit tests, 43 probes.** A QA Supabase project is
> connected for the first time, seeded from `mock-data/`, and reachable over
> an IPv4 pooler — which means **several whole classes of defect became
> observable that this repository had never been able to see.** Six of them
> were live.
>
> **PHONE OTP TOOK ITS CODE HASH FROM THE CALLER, AND `anon` COULD CALL IT.**
> `request_phone_signin` stores whatever hash it is handed; `complete_phone_signin`
> compares against whatever hash it is handed. Both were executable by `anon`,
> measured on the live project. So an unauthenticated caller could plant a
> challenge for ANY number — the RPC does no account check, that lives only in
> the application layer — and complete it, receiving
> `{matched: true, existing_user_id: "<the owner's uuid>"}`. An unauthenticated
> existence-and-identifier oracle for every verified number, plus the ability
> to poison a real user's pending challenge. `consume_rate_limit` was
> anon-callable too, which inverts a rate limiter into a lockout weapon. Fixed
> in **206**, which also took the whole unguarded anon surface from **137 to
> 53**, every one of the 53 documented as a deliberate keep.
>
> **TWO OVERLAPPING SWEEPS PAID ONE MENTOR TWICE.** `payouts_due_for_retry()`
> is a plain SELECT — no lock, no state change — so two cron runs received the
> same payout and both created a gateway transfer. Both existing guards fire
> too late: the adapter's prior-transfer lookup is check-then-act across a
> network, and the database's conflict check protects the row, not the rupees.
> Fixed by `claim_payouts_for_retry` (**207/208**) and **demonstrated on two
> genuinely concurrent connections** — the first time this repository has shown
> a concurrency property rather than reasoned about it.
>
> **AND 207 APPLIED CLEANLY AND COULD NEVER RUN — THE SIXTH TIME.** `for update
> skip locked` over a LEFT JOIN raises `0A000` at EXECUTION time. It shipped
> with a mutation-checked unit test that passed, because that test ran against
> the MOCK, which is TypeScript and cannot surface a Postgres planner rule. The
> sweep would not have caught it either: `0A000` was not in the structural
> SQLSTATE list. Fixed in **208**, which now CALLS the function from inside the
> migration — the cheap guard that would have caught it first.
>
> **A VERIFIED PARTNER COULD NOT SAVE THEIR OWN BIO. AT ALL.** Every valid
> request to `PUT /api/mentor/profile` answered 500. `mentor_profiles` had an
> UPDATE policy and no INSERT policy, and the write is an upsert — which is
> `INSERT … ON CONFLICT DO UPDATE`, so the INSERT policy is checked even when
> the row exists. Invisible on the mock, which has no RLS; 65 browser journeys
> had never typed into that form. **Found by `scripts/monkey.mjs`** on its
> random walk as the `dual` persona — the third time the monkey has caught what
> the deliberate tests could not. Fixed in **210**, with a static guard
> (`upsertRlsGap.test.ts`) that recomputes "tables the app upserts" ∩ "tables
> with no INSERT policy" on every run.
>
> **THE DEPLOY PIPELINE COULD REPORT SUCCESS HAVING SHIPPED NOTHING.** The
> health poll looked for `"status":"up"`, which the PREVIOUS release answers,
> and the Render hook returns 200 when the trigger is ACCEPTED, not when the
> build succeeds. On prod that is worse, because migrations are applied BEFORE
> the deploy: a failed build left production on old code against a moved
> schema, every step green. `/api/health` now reports the commit and both
> workflows require it to match.
>
> **OUR OWN CSP BLOCKED RAZORPAY'S FRAUD DETECTION.** `checkout.js` is a loader
> that injects more scripts from sibling hosts; `cdn.razorpay.com/...risk-detection`
> was refused by our own policy. Blocking it does not fail loudly — it degrades
> the gateway's fraud signals on every transaction. The same mistake was live
> for the RealtimeKit CDN, invisible because that flag has never been switched
> on in a browser. Found by RUNNING checkout, not by reading config.
>
> **A SIGNED-IN STRANGER COULD READ SEVEN THINGS THAT WERE NOT THEIRS** —
> credentials, activity band, account state, reliability, domain evidence,
> refund breakdown and who paid for a seat. **The obvious fix would have broken
> five features**: these helpers are composed by `get_public_mentor`,
> `mentor_opportunity_feed` and `process_deletion_queue` (a sweep where
> `auth.uid()` is NULL). **209** therefore uses two different remedies chosen by
> measuring the callers, not by reading signatures — and `credentials_of` stays
> public on purpose, because it composes the public partner profile.
>
> **SEEDING TAUGHT THE SAME LESSON THREE TIMES.** The loader reported "835 rows
> inserted, 0 refused" while all 17 profiles had a NULL username: inserting
> `auth.users` fires `handle_new_user()`, which creates a husk, and
> `on conflict do nothing` then skipped every real row. It counted rows
> INSERTED, never rows CORRECT. Its integrity check was worse — `alter table …
> validate constraint` is a **no-op on an already-valid constraint**, so "every
> foreign key validates" had examined no rows at all, while the load ran with
> FK triggers disabled. Replaced with a real orphan join, which immediately
> found two. And one CSV in 217 carried a UTF-8 BOM, which silently dropped the
> `id` column from every session row.
>
> **ROUTE IS NOT ENABLED ON THE RAZORPAY ACCOUNT, AND THAT IS THE WHOLE
> ANSWER.** A previous attempt got a bare `400` from the linked-account API
> and stopped there, which left "our payload is wrong" and "we are not
> entitled" indistinguishable. Asked properly (`npm run probe:razorpay-route`):
> `GET /v2/accounts` answers **404 "no Route matched with those values"** —
> Razorpay's router 404, meaning the endpoint does not exist for this key —
> and `/v1/transfers` answers "The requested URL was not found on the server."
> No request body can fix either. Route has to be switched on for the account
> by Razorpay.
>
> That matters beyond a to-do: **rule 10 — money never lands in our own bank
> account — is implemented entirely through Route transfers.** Until Route is
> enabled, the payout half of the product cannot be exercised end to end
> against the real gateway, and the adapter's correctness is unverified
> however green the local suites are.
>
> **NEXT 16 WAS TRIED AND REVERTED — THE ADVISORY IS ACCEPTED, DELIBERATELY.**
> Two `postcss` advisories sit in the production tree, and only Next 16 clears
> them: after the bump `npm audit --omit=dev` reported **0 vulnerabilities**,
> and on 15.5.26 the sole remaining path is Next's own bundled copy, which no
> direct bump can reach (our own postcss is now 8.5.28 and clean). The upgrade
> did not need React 19, and typecheck, lint, the production build and all
> 1,768 unit tests passed on it. **The UI did not**: journeys went from
> 64 passed / 1 failed to 44 / 16 / 5, every failure the same shape — client
> components never becoming interactive. Reproduced on a warm server and under
> `--webpack` as well as Turbopack before concluding. Reverted. A working
> product beats two build-time advisories about processing *untrusted* CSS
> when the CSS is our own and processed at build time. Next 16 needs its own
> migration, not a tail-end bump.
>
> **What this session did NOT settle.** Nothing here has run against a Supabase
> project under load — the concurrency evidence is four scenarios on a handful
> of connections, not a soak. `probe:flag-console` fails on a 90-second
> Playwright wait and is unexplained. And the probe suite still cannot be run
> as one sweep: the probes share a server and several assume a fresh database,
> so six of fourteen "failures" were the harness (each passes individually —
> `purchase` 17/17, `seat-holds` 16/16, `search-by-person` 15/15).
>
> **The thread running through all of it:** every one of these was invisible to
> a green suite, and most were invisible to the mock by construction. Six were
> found by pointing something real at something real — a live gateway, a second
> connection, a random walker, a browser actually loading checkout.


> ## ⚠️ 14 Sep 2026 (later) — A SECOND SCREENSHOT AUDIT, AND THE WIDER-NETWORK SEAM
>
> **198 migrations.** An external review hashed the previous screenshot set
> and found things no test had. Everything below was traced to a cause,
> fixed, and locked.
>
> **The search screenshots were byte-for-byte identical.** `03-search`,
> `34-search-results` and `35-search-partner` produced the same file on
> every device, because the shots used `?query=` and the page reads `?q=`.
> Measured: `/search?q=BPSC` returns 30 relevant options, `?query=BPSC`
> returns "No close match". So the three shots meant to prove mixed results
> and search-by-person had spent a release photographing an empty page.
> Both now carry a `READY` contract asserting the expected result is on
> screen *before* the shutter opens — the same principle as the "0 of 0"
> flag console, applied to the thing Search is supposed to be the moat for.
>
> **A no-show read as FINISHED.** `sessions.status` has carried
> `mentor_no_show` and `not_held` since 015, and `classState` handled
> neither — both fell past the terminal checks to the elapsed-clock branch
> and came back `completed`. Fixing the sales leakage had flattened
> *successful delivery* and *terminal failure* into one presentation, and
> that difference is what a refund, a reliability stat and a dispute rest
> on. New state `did_not_run`.
>
> **And it was still on sale.** Adding the state exposed a second defect:
> `sellableState`'s `switch` had no case for it, so it fell through to
> `sellable: true` — a class the partner never turned up for was still
> offering seats. The header had claimed "the switch below is exhaustive
> and TypeScript fails the build if it is not". **It did not.** An
> unhandled state simply fell past to the most permissive answer, in the
> money path, silently. A `never` assertion now makes the promise real.
>
> **Two pool contradictions, both mine, both in the checklist.** A matched
> pool rendered "A time is confirmed — waiting on this now", because one
> label had to serve as a completed fact and a pending one; steps now carry
> both wordings. An expired pool said "1 of 3 learners joined — waiting on
> this now" about something closed; terminal pools no longer mark a current
> step.
>
> **JSX line breaks were eating spaces.** Discover shipped "learning
> **poolsstill** gathering people" and "invite peers. **A**learning partner
> will accept". JSX strips the newline between `{expression}` and the text
> after it. Found by looking at a PNG; invisible to 1404 tests, because
> none of them reads a sentence. `npm run scan:jsx-space` is the mechanical
> version — narrowed from 1096 false positives to zero, and verified by
> re-introducing the original bug and watching it catch it.
>
> Also: the full marketing footer rendered on every authenticated mobile
> route, routinely taller than the task; `enableAccountRecovery` and seven
> other controls turned **on** (195); the milestone bar stopped painting
> ordinary future parts in `--urgent`, the amber that means "this expires"
> everywhere else; and the irreversible withdraw button stopped wearing the
> ordinary primary style.
>
> ### The wider-network seam (196–198)
>
> Search now resolves against LearnRelay first and then against
> **evidence-backed public entities**, behind `enableWiderNetworkResults`.
> What was built is the seam and the presentation — **not a crawler**.
>
> - `external_entities` / `external_evidence` have **no column** for a
>   phone, an email, an address, or any sensitive or psychological
>   inference. Not "we agreed not to populate them": there is nowhere to
>   put them, so adding one has to survive review.
> - `source_url` is `not null`. An unsourced claim about a real person is a
>   rumour, and every card shows the source, its type, the date observed
>   and the hostname.
> - Reading is **query-scoped** through a security-definer function with a
>   three-character floor and an `auth.uid()` check — there is no call
>   shape that returns the index, because RLS grants whole rows and cannot
>   express "only the rows matching this query".
> - **Discovery and contact are separate flags.** `enableDeepFind` (the
>   wider lookup that would make network calls) and
>   `enableExternalResultInvites` (messaging somebody who never signed up)
>   are both off and both `is_connected = false`. One flag for both would
>   make outbound solicitation an accidental toggle away.
> - Nobody is a member until they claim their own entity. There is no admin
>   override on `claim_external_entity`: an admin claiming on somebody's
>   behalf would manufacture consent.
>
> 25 tests cover the positive, negative and edge paths, and were
> **mutation-tested** — removing the anonymous/length guard fails exactly
> the three cases that should fail. Worth recording that the first draft of
> that file did not `await` an async `callRpc`, so thirteen of them passed
> **vacuously** against a pending Promise, in a file written to prove the
> privacy rules hold.
>
> **On the law, corrected.** An earlier note here said the DPDP Act 2023
> offers "no legitimate-use ground" for public-person discovery. That was
> too categorical: s.3(c)(ii) does not apply to personal data the Data
> Principal has made publicly available themselves. Public discovery is not
> prohibited outright — but "publicly visible" is not a universal
> authorisation either, and source contracts (LinkedIn's user agreement
> forbids scraping outright), combination, inference, retention, accuracy
> and outreach rules all still bind, per source and per use.
>
> ### Still not possible here
>
> **Supabase QA:** the management token is valid (HTTP 200; a bad token
> 401s) but the account holds **zero organisations and zero projects** —
> `[]` for both. There is nothing to connect to until an org and project
> exist. **The Supabase CLI local stack** would remove the `auth.uid()` /
> `auth.users` / `storage.buckets` shim limitation, but it needs Docker,
> which is not installed on this machine.

> ## ⚠️ 14 Sep 2026 — SIX DEFECTS FOUND BY READING SCREENSHOTS AND BY ISOLATING TESTS
>
> Measured today: **1404 unit tests / 109 files**, all green. 194
> migrations. The six findings below were each traced to a cause in code,
> fixed, and locked with a test.
>
> **1. The earnings statement did not add up.** `Gross ₹450 · Platform fee
> ₹50 · TDS ₹0 · Net to you ₹450`. The money was never wrong —
> `payouts.amount_paise` is already net of the platform fee (023), so
> `net = gross − tds` was correct for a definition of "gross" the screen
> never stated while printing the fee underneath it as though it were about
> to be subtracted. **Migration 194** makes the top line "what learners
> paid", so `gross − fee − TDS = net` on its face; `net` is unchanged.
> Reading it also found a genuine miscalculation: the fee was
> `sum(o.platform_fee_paise)` over a payouts⋈orders join — one row per
> PAYOUT, summing the whole ORDER's fee each time — so **any order released
> in two tranches counted its fee twice**. Now attributed proportionally,
> which also puts the right share in the right financial year when tranches
> straddle a year end.
>
> **2. A cancelled class was still recruiting.** `SessionCard.stateOf` had
> its own ladder — live → completed → full → !meetsFloor → upcoming — and
> **no `cancelled` branch at all**, so a called-off class fell through to
> "NEEDS LEARNERS · 10 seats left · Needs 2 more to run · Open →". A mentor
> no-show did the same, and a FINISHED class printed "7 seats left" because
> the capacity line sat outside the state check entirely. The card now
> consumes `classState`, which exists precisely so surfaces stop deciding
> separately. This is the third time that lesson has been learned here.
>
> **3. A notification read "DONE" while asking for ₹1,299.** `session_confirmed`
> is toned by EVENT TYPE, and the event type is identical whether or not the
> learner has paid — so the badge said finished while the sentence asked for
> money. Tone is now payload-aware for that one event: unpaid reads **Action
> needed · "Your class will run"**, paid or free reads **Done · "Your seat is
> confirmed"**. And because a stored payload cannot know about a payment made
> later, `seatState.ts` resolves it at render from the one fact that settles
> it — does this person hold a confirmed seat — deliberately WITHOUT touching
> the payment path.
>
> **4. "Forward Deployment Engineer interview prep" was filed under BPSC.**
> `NewCampaignForm` initialised its track select to `verticals[0]?.key`, and
> BPSC is first in the list, so every pool created without an explicit track
> was born a BPSC pool. Demand filed under the wrong track never aggregates
> with its own kind — it breaks the mechanic the product is built on. The
> form now offers a track only when the title evidences one, **states the
> reason on screen**, and otherwise starts empty and asks. `suggestVertical`
> refuses to guess between two candidates, which is the interesting case for
> a rare-query product.
>
> **5. Twelve clipboard call sites, none handling a rejection.** Found by
> `scripts/monkey.mjs`, which clicked "Copy install link" and got an uncaught
> `pageerror`. Two shapes hid behind it: an unhandled rejection (button does
> nothing, no clue), and — worse — `/install` wrote
> `navigator.clipboard?.writeText(…)` then `setCopied(true)` **unconditionally**,
> so it claimed success on every non-secure origin, where
> `navigator.clipboard` does not exist at all. That is how the product looks
> on a phone pointed at a dev box over http. `lib/sharing/copyText.ts` now
> reports the truth and never throws.
>
> **6. The seat-booked banner never showed on a `confirmed` class.** Gated on
> `status === "scheduled"`; the seeded free class is `confirmed`, an ordinary
> status, so an enrolled learner was shown "Joined 2 of 10 · Seats left 8" and
> never told they were in. Same root cause as (2). Discovery cards now carry
> "You're in" too, from one query rather than one per card.
>
> ### And two things about the harnesses themselves
>
> **A screenshot of "Loading…" is not coverage.** `/admin/flags` was captured
> reading **"0 of 0 controls shown"** on both desktop widths — the console
> redesign is the thing that shot exists to prove, and it photographed an
> empty one. `shoot-screens.mjs` now takes a `READY` contract per shot (a
> selector that must match, text that must be absent) and **fails the run**,
> for the same reason a 404 does: it renders, it looks like evidence, and it
> proves the opposite.
>
> **Parallel test sharding works, and on this machine it is the wrong trade.**
> `scripts/test-parallel.mjs` boots one pglite instance per shard — genuinely
> isolated databases, since pglite lives in the server process. It ran five.
> But a `next dev` process with pglite inside it **grows unboundedly under
> probe load**: measured at **6.5 GB resident** after six money probes. Two
> took a 16 GB machine to 3.6 GB free, five to 1.2 GB. Memory starvation here
> does not look like an out-of-memory error — it looks like product bugs:
> probes receiving Next's HTML error page instead of JSON and reporting `404
> undefined`, suites aborting with "no paid class with spare seats in the
> seed" about a class the same server had just served. **Every one of those
> was investigated as a regression and none was one.** The default is now
> sequential with a fresh database per shard; the concurrency is a documented
> opt-in for a machine with ~4 GB per shard spare.
>
> ### One flag-system change, from external review
>
> A flag reading `enablePayments · ON` did not mean money was live —
> `PAYMENTS_DRY_RUN` is a deploy-time env var an admin cannot reach, so they
> get the mock aggregator. Safe, and the console never said so, which is the
> same family of defect as "0 of 0" and as a stored value disagreeing with a
> resolved one. `/api/admin/flags` now reports `paymentsReadiness` (booleans
> and a sentence; **never any part of a credential**) and the console states
> it once, at the top, where the decision is made.
>
> ### ⚠️ One money question raised today and NOT answered
>
> A contaminated shard run reported `charged 189900, quoted 69800, class
> costs 189900` — a learner quoted ₹698 for two of five parts being asked
> for the full ₹1,899.
>
> **That specific observation was an artifact.** An earlier probe in the
> same shard had already created a full-price order for the same learner,
> and `create_payment_order` is idempotent per (session, learner), so
> checkout correctly returned the order that already existed. It does not
> reproduce on a pristine database — there the chapter-quote route 404s,
> because `enableChapterPurchase` is off and that probe never turns it on.
>
> **But the sequence it stumbled into is one a real learner can perform,
> and it has no coverage:**
>
> ```
> 1. open checkout for the whole class    -> order for ₹1,899
> 2. change your mind, quote 2 of 5 parts -> ₹698
> 3. open checkout again                  -> ?
> ```
>
> Idempotency is RIGHT here and must not be "fixed" — a second click must
> not create a second order (rule 2). The open question is whether the
> product notices the later quote at all, and what it does about an order
> that predates it. The two acceptable answers are that the quote is
> reflected in what is owed, or that the learner is told their existing
> order covers the whole class. Silently presenting ₹1,899 to somebody who
> asked for ₹698 is the one outcome that is not, because they will pay it.
>
> A probe was written for this and **deleted rather than shipped**: it
> assumed a `GET /api/sessions/[id]` that does not exist, and a harness
> that cannot establish its own preconditions produces false green runs,
> which is the failure mode this file spends most of its length on. The
> question is recorded here instead, to be answered before payments go
> live.
>
> ### Also corrected: the feature-flag seed was duplicated
>
> `mock-data/feature_flags.csv` held **every flag twice** — 348 rows, 174
> distinct keys. All pairs were identical so nothing had diverged, which is
> why nothing broke. It still mattered: the pglite loader uses
> `on conflict (key) do update`, so it keeps the **last** copy, while the mock
> driver's `.find()` keeps the **first**. Two drivers resolving opposite ways
> the moment anyone edited one row. Deduped, verified field-by-field lossless.

> ## ⚠️ 5 Sep 2026 — THE PRODUCT HAD NO SIGN-UP, AND NOW IT DOES
>
> The figures below are from **25 Aug** and are stale on the identity
> section. This note supersedes them there and nowhere else.
>
> **There were five ways to sign IN and none to sign UP.** Every route named
> "register" or "join" — `/api/register/learner`, `/api/register/mentor`,
> `/join/learner`, `/join/mentor` — begins with `getIdentity()`; they add a
> ROLE or fill a PROFILE for somebody who already has an account. Accounts
> came into existence only as a **side effect of signing in**: Supabase
> creates a user for an unknown magic-link email (`sendMagicLink` does not
> pass `shouldCreateUser: false`, and the default is true) or a first
> Google/Microsoft sign-in, and `phoneSignIn.ts` created one for any
> unrecognised number.
>
> `signUpWithPassword` exists in `src/lib/auth/browser.ts`, is unit-tested,
> and **is called by no screen.** The Sprint 7 note further down this file
> hardens all four password functions against a flag bypass — treating this
> one as live code — without anyone noticing it had no caller.
>
> **Consequence:** nothing ever asked a new person who they are, so
> `profiles.username` — a column since migration 034, read by eight features
> — was collected by nothing and was null on every account ever created. A
> null username is not cosmetic: every person-picker resolves by it, so such
> a person is signed in and findable by no other human.
>
> **Now:** `/signup` collects name and username BEFORE sending the code (a
> taken handle must not also burn the one-time code), `phoneSignUp.ts` and
> `phoneSignIn.ts` refuse exactly what the other handles, and
> `completePhoneSignupSchema` makes both fields non-optional so the rule
> lives at the boundary rather than in the form.
>
> **Why no test caught any of it:** every unit test, journey and cucumber
> scenario signs in as a **pre-seeded persona** — `mock-signin` hands out a
> cookie for a row that already exists, and the cucumber fixtures insert
> users through the service role. "A new human arrives" had zero coverage.
> `npm run probe:signup` is the first thing in the repository that creates an
> account through the product's own path, and it immediately found that
> **phone sign-in could never work on `pglite`** (gated on `MOCK_DB` when
> there are three drivers) — a pre-existing defect nothing else could see,
> because nothing else ever used the product's own sign-in route.
>
> Measured 5 Sep 2026: **1197 unit tests / 87 files**, `probe:signup` 14/14,
> `probe:phone-signin` 5/5. Full detail in `tests/REGRESSION.md`.

**Measured 25 Aug 2026 against the working tree**, after Sprint 5 Phase B,
the mock→production switchover layer, **all of Sprint 6 Phase B**, and
**Sprint 7 G1–G3 + Phase C money journeys + most of Phase E**. Every figure
was counted from the code, not estimated.

> **Sprint 6 Phase B is complete.** B1 refund policies (022) · B3 admin
> scopes (023) · B2 payer ≠ learner and multi-seat (024) · B4 account
> recovery, B5 progress page, B6 follow a mentor (025).
>
> **Sprint 7 so far:** Part 0 document drift fixed and F48–F53 numbered;
> **G1 multi-domain credentials** and **open topics** (026); **G2 annual
> earnings statement, G3 queued deletion, F21 auto-refund wiring** (027);
> **all three Phase C money journeys**; and the load-bearing half of
> **Phase E** (contract tests, rate limiting, CI, error seam, runbook).
>
> **F21 was a real hole, not a missing feature.** `detect_session_outcomes`
> set a session to `not_held` / `mentor_no_show` and refunded **nobody** —
> the refund engine existed and nothing ever called it. Migration 027
> connects them. A policy that never fires is not a policy.
>
> **Phase D is now built** (migration 028): F38 pre-session questions ·
> F43 certificates · F42 referral rewards · F36 recording access · F4 deep
> search + F12 ranking transparency, plus F19 volume tiers and F45
> co-teaching as **schema only, no app layer**.
>
> **Live delivery is now built** (migration 029). The session as it
> actually happens, rather than as a row that changes status:
>
> · a **live room** behind a ninth seam (`LIVE_PROVIDER=mock|jitsi`) — the
>   in-product room is a real room with real chat, pulse and attendance,
>   and no video
> · **live chat** with three switches, because "read only" is a distinct
>   state a mentor needs mid-lecture
> · a **live pulse** the mentor sees while teaching, aggregated and never
>   named
> · **chapters, individually priced** — join and pay for one chapter
> · **recordings**, uploaded and played back by attendees only
> · **attendance derived from time present**, which is what earns the
>   certificate and the recording
>
> **Sprint 8 — Phases G, H, I, K and J1 are built** (migrations 030–033):
>
> · **G** F32 review moderation (one mentor reply, then it locks) · F34
>   overcommitment guard (cap rises with a clean record; schedule clash
>   refused) · F37 mentor withdrawal (**not** cancellation — no abandonment
>   flag, and the pool survives) · F41 document-reuse flags
> · **H** F19 volume tiers (ratchet **down only**, earlier payers credited)
>   · F45 co-teaching (payout split per order AND per share)
> · **I** topic moderation, merging (followers **unioned**), follow-a-topic
>   with an unmet-demand list, recurring series, and the platform fee on a
>   refund — non-delivery reverses it, held by a CHECK constraint
> · **K** the first-run experience: discovery with nothing to discover, a
>   mentor activation checklist, mentor reminders, and a suspended mentor's
>   learners
> · **J1** rate limiting moved to Postgres, so a limit means the same thing
>   on three instances as on one
>
> **Sprint 8 also done:** Part 0 (261 scenarios retagged `@spec` — a
> specification, not a backlog) and J2 `docs:verify`, now a CI gate.
>
> **Sprint 8 Phase F, G7, G8, J3 and J5 are built too:**
>
> · **F** all six screens — `/sessions/[id]/manage` (move · cancel ·
>   materials, one screen because a mentor weighing them needs all three),
>   `/sessions/[id]/seats` (all-or-nothing multi-seat),
>   `/orders/[id]/tranches` (the learner's view of the mentor's ledger), and
>   `/admin/queue/[kind]/[id]` (evidence first, one or two actions)
> · **G7** `/mentor/demand` — pools they can accept, topics with people
>   waiting, and their own at-risk sessions, ordered by what is actionable
> · **G8** a zero-result search offers "request this session" prefilled
>   with the query, and following the topic
> · **J3** `npm run a11y:scan`, a CI gate. It found a confirmation modal a
>   keyboard user could open and **not close** — on the screen that turns
>   payments on and off
> · **J5** invoice gaplessness: contiguous under interleaved issuance, a
>   refused issue consumes no number, and the counter never rolls back
>
> **Migrations 034–035 add audience-aware flags and a support centre.**
> Contributed separately, then finished: the schema, mock parity and
> repositories arrived complete, and the app layer (routes, pages, flag
> gating) was added afterwards — see §12 for what is still inert.
>
> **Migrations 036–039, and the two bugs they uncovered:**
>
> · **036** a co-mentor can finally *answer*. 031 gave them a share of the
>   money and nothing that could ever set `accepted_at`, so a stranger was
>   paid for a session they never agreed to teach. An unanswered invitation
>   now blocks the release — a trigger on `payouts`, so it covers every path
> · **037** institutions and cohorts — a college or coaching centre with its
>   own roster and classes. **Holds no money and cannot enrol anybody into a
>   paid class**; membership grants visibility, never liability
> · **038** `/admin/payouts`. Releasing a mentor's money had an RPC and an
>   endpoint since Sprint 5 and **no way to find the work**
> · **039** ⚠️ **turning a feature flag on had no effect for any flag that
>   shipped OFF** — every payment flag included. The console returned 200,
>   wrote an audit row, set `enabled = true`, and changed nothing for anybody.
>   See §11; this is the most serious bug found in the project so far
>
> **F45 co-teaching was also unreachable from the app**: the release path
> called the unsplit function, so a co-mentor's agreed share was paid to the
> lead. Everything said it worked — schema, RPC, tests.
>
> **Migrations 040–042, plus three items that touch no schema at all:**
>
> · **040** ⚠️ **milestone release was "one payout per order, ever."** Not a
>   UI gap — a money bug, found by audit rather than by someone reporting
>   it. `release_payout` paid the WHOLE remaining balance in one call and
>   unconditionally marked the order `released`, so a mentor with three
>   milestones was paid once, for everything, on whichever milestone
>   happened to be released first — every milestone after that had no route
>   to payment at all. Fixed: each call now releases one fair share
>   (`mentor_amount / tranche count`), the order stays `paid_held` until
>   every tranche is paid, and the LAST tranche absorbs rounding and any
>   refund since the previous release — the same "remainder to whoever is
>   last" rule already used for co-mentor splits. Re-releasing the same
>   milestone is refused (`TRANCHE_ALREADY_RELEASED`), not silently repaid
> · **041** sign in — or sign up — with a phone number and nothing else.
>   Every existing phone mechanism needed a session first: verifying a
>   number (013) requires being signed in already, account recovery (025)
>   requires the number to already belong to a verified account. Nobody
>   with no account and no email had a way in at all
> · **042** widens `live_rooms.provider`'s allowed values for the video
>   fallback chain below — no other schema change
> · **shadcn/ui is now actually installed.** CLAUDE.md has said "shadcn/ui +
>   Tailwind" since the project began; only bespoke `.btn/.card/.input`
>   classes existed. The design tokens now live in `globals.css` as CSS
>   variables derived FROM the existing brand palette (not a new one), so
>   every page lifts at once, and three of the most bespoke widgets
>   (the flags console's modal/switch/badges, the two nav dropdowns) now run
>   on real Radix primitives
> · **Google sign-in** — a button and a callback reuse, nothing more.
>   Needs a Client ID/Secret pasted into Supabase's dashboard before it does
>   anything; ships safely with or without them
> · **Live video gets a fallback chain.** `LIVE_PROVIDER=auto` tries Daily,
>   then 100ms, then Jitsi's public instance — which needs no account and
>   has no usage ceiling, so the chain always ends somewhere free and
>   running. Also fixed a latent dispatch bug: joining a room used to
>   re-resolve the CURRENT env-configured provider instead of the one that
>   actually created the room, which only ever worked because a single
>   deployment's provider never changed mid-session
>
> **Two of the three above cannot be proven offline**, and say so in their
> own code: the phone sign-in path that creates a brand-new Supabase user
> (`auth.admin.createUser` / `admin.generateLink`) and the Daily/100ms REST
> calls are correct per each vendor's documented API and have never
> executed against a live account. Same caveat as J4, stated where the code
> is rather than left implicit.
>
> **Migration 045, and Phases G/I finally get the app layer the 030–033
> summary above overclaimed.** That summary said "G1 review moderation,"
> "I1 topic moderation," "I2 merging," "I4 recurring series" were *built* —
> true of the schema and the RPCs, not of a single screen. Closed now:
>
> · **G1** report and reply controls on the public mentor profile, and a
>   `/admin/reviews` queue that never names the reporter
> · **I1** `/admin/topics` — block only, deliberately no "approve": 032 has
>   no reviewed status distinct from active, so a topic is usable the
>   moment somebody types it and needs nothing from an admin unless it
>   should not be here at all
> · **I2** `/admin/topics/merge` — preview before commit, followers unioned
>   not summed — plus near-duplicate suggestion at creation, which needed
>   its own `similar_topics` field: `search_topics`'s whole-phrase match
>   never finds "c-pointers" from "pointers in c"
> · **I4** recurring series, mentor creation through learner checkout
>   through discovery. Its checkout is an honest compromise: no RPC writes
>   `series_enrolments`'s single combined-order row, and writing one is a
>   migration this pass was told not to make — so buying "the remaining
>   series" is **N idempotent per-occurrence orders**, reusing the exact
>   guarantee single-class checkout already has. Never a double charge,
>   never a half-created purchase; `series_summary().enrolled` under-
>   reports until a real migration adds that RPC. Found and fixed in the
>   same pass: `create_series` called `assert_can_publish_in` with two
>   arguments against a one-argument definition — `42883` on the first real
>   Postgres run, invisible until then because none ever has been
> · **J1** closes the two real gaps a prior pass left open — `checkout` and
>   `sessionCreate` had no limiter at all — and documents, rather than
>   silently leaves ambiguous, why three more (`auth`, `registration`,
>   `inviteGenerate`) are dormant on purpose: two are superseded by a
>   DB-level cap this codebase already ships, one never fit the current
>   phone-first auth design it predates
> · **J3** a `<track>` element now always exists on the recording player,
>   signed through the same storage seam as the recording itself, so
>   captions have somewhere to attach the day a transcript exists. Found
>   in the same edit: `session_recordings`'s mock schema was missing four
>   columns the RPCs had been writing and silently losing on every persist
>
> **Four smaller Sprint 8 gaps also closed:** F1 (a rescheduling mentor now
> sees withdrawn participants as their own state, not silently absent), G5
> (a cross-domain document-reuse flag reaches admins as a named reason, not
> a generic duplicate notice), G8 (a zero-result search offers to follow or
> create the term), I3 (a topic's followers are notified once, the first
> time it gets an upcoming session — `notified_at` existed since 032 and
> nothing had ever set it).
>
> **A second external review (7 Aug), and what it found live rather than
> from source alone.** Reading the code had already found the shape of
> most of Sprint 8's gaps; running the app found bugs reading never would
> have:
>
> · **The live-room PAGE never got 042's fix, only the API route did.**
>   `src/app/sessions/[id]/live/page.tsx` was still minting a join ticket
>   through the env-resolved default provider (`live()`), not the room's
>   own stored one (`joinLiveRoom(room.provider, ...)`) — with
>   `LIVE_PROVIDER=auto`, that is exactly the wrong-vendor-API-against-
>   another-vendor's-room-reference bug 042's own writeup describes fixing,
>   just left standing in the one file that writeup didn't touch. Fixed,
>   along with three more real defects on the same page: opening a room
>   was a raw HTML form posting to a JSON endpoint (the mentor was
>   literally navigated onto a `{"ok":true}` response); the learner's
>   waiting screen had no way to learn the room opened short of a manual
>   refresh; and the external provider was called BEFORE the mentor-only
>   check, so a non-mentor request — or a second click reopening an
>   already-open room — could burn real Daily/100ms quota and orphan a
>   room before ever being refused. All four fixed in the same pass, plus
>   the join screen now says honestly that a Jitsi link carries no
>   per-person expiry, where before it implied every provider protects a
>   link the same way.
> · **`is_connected` was blank for 42 of 52 flags on disk, not just the
>   two the review named.** Only the eleven migration-044 marked inert,
>   plus `enableLowerEnvTestLab`, ever had this field in the mock's
>   `SEED_DATA` literals at all — everything else relied on being "true by
>   omission" in TypeScript, which is not the same as true in a CSV cell.
>   `enableOfflineVisitRequests` was additionally missing the field
>   outright, a plain typo in the same edit that added everything else to
>   that row. Root-caused rather than patched: `is_connected` now
>   defaults to `true` unless a row says otherwise, once, at the point the
>   seed is read — not 42 individual literals that would drift again the
>   next time a flag is added without it.
> · **A safety-scoped admin could open `/admin/support` and find nothing,
>   or have a reply refused, because the app accepted `safety` where
>   migration 035's RLS and RPCs check `platform` alone.** Three call
>   sites had this drift (`/admin/support`, `/api/support/[id]`, and the
>   learner-facing thread page shared with admins) — aligned to `platform`
>   everywhere, matching the database rather than widening it.
> · **The guest support-reply email promised something no code delivers**
>   — "sign in with this email to see the conversation," when nothing
>   links a guest thread to an account by email match (a typed address is
>   not proof of identity, the same rule the thread view's own 404 already
>   enforces). Rewritten honestly — and the first honest replacement
>   drafted ("reply to this email") would have been a second false
>   promise, since the sending address has no inbound handling either;
>   caught before shipping.
> · **The recording system had storage, API and playback, and no
>   mentor-facing way to ever populate any of it.** `RecordingPanel.tsx`
>   closes the loop: upload a file, an optional `.vtt`, see status, replace
>   a bad take — reusing the existing generic materials-upload route
>   rather than building a parallel one, since the only real gap was a
>   missing MIME entry.
> · **The lower-environment credential the review asked for, built as a
>   capability rather than a literal.** A hardcoded test password in
>   source would violate rule 9's own spirit regardless of environment, so
>   `/admin/test-lab/login` checks a SHA-256 hash from `TEST_LOGIN_PASSWORD_HASH`
>   with a timing-safe comparison, refuses outright if that variable is
>   unset or the driver is not mock, rate-limits by username, and audits
>   every attempt — the operator sets the actual secret, nobody ships one.
> · **A "not connected" flag could still be toggled**, which is exactly
>   the false confidence the badge exists to prevent — its switch is now
>   disabled, not just labelled. **`enableSupportBot` gated nothing**; the
>   FAQ matcher ran unconditionally in both the API route and the support
>   page's own direct fetch (fixing only one would have been cosmetic).
> · **Migration 046** — a guest-facing reply's email delivery is now a
>   real, admin-visible state (`pending` / `delivered` / `failed` + why)
>   on `support_messages`, rather than a console.error nobody sees. An
>   admin's reply still can never fail because the email did; only the
>   bookkeeping is new.
>
> **Migrations 047–051 — an external contractor's pass, independently
> re-verified rather than taken on their word.** The tree was sent out for
> review and came back with a report claiming "8.5/10, all identified
> defects fixed." That report was not trusted at face value: four areas
> were independently re-read line by line against this file's own rules,
> and the delivered code was actually compiled and tested — which the
> contractor's own environment admittedly could not do (no installed
> dependencies). What held up, what didn't, and what got fixed before
> landing here:
>
> · **047, live-room integrity** — genuinely strong, no reservations. A
>   real `select ... for update` lease serialises concurrent room
>   creation (not a cosmetic check), heartbeat/chat/pulse are refused in
>   Postgres itself once a room is closed or the class is terminal, best-
>   effort external-provider cleanup re-reads the database before ever
>   deleting anything, and `zoom` — a value `KNOWN_DRIVERS` accepted with
>   no provider ever implementing it — is gone everywhere consistently.
>   The join-security copy is now a structured per-provider fact
>   (identity-bound / provider-expiring / neither) rather than inferring
>   safety from a single number, which is more honest than the version
>   this replaces.
> · **Login → scrypt** — genuinely strong. Real `crypto.scrypt` (not a
>   renamed weaker primitive), a random salt per credential, a
>   timing-safe comparison, the hash computed even for an unknown
>   username so response timing cannot reveal one, and now rate-limited
>   by BOTH username and caller where the prior pass only had one axis.
>   No plaintext password anywhere in source, exactly as required.
> · **051, Resend/Svix webhooks** — the security-critical code itself is
>   sound: raw request body verified before any parsing, a real
>   `timingSafeEqual` comparison, the 5-minute timestamp tolerance
>   enforced *before* the HMAC check, correct multi-signature handling for
>   secret rotation, and event-id de-duplication as a real Postgres
>   `primary key`, not an app-layer check-then-insert race. One claim
>   didn't fully hold up: "older events cannot overwrite newer facts" is a
>   pure chronological guard (by the provider's own reported timestamp),
>   not a `bounced`/`delivered` finality lock — a `delivered` event with a
>   later timestamp can still overwrite a `bounced` one, and two events at
>   the exact same timestamp aren't resolved at all. Left as a disclosed,
>   known gap rather than silently accepted as closed.
> · **048, recording upload** — the reservation-then-publish design is
>   sound (a client cannot reserve one path and publish another), but
>   **the delivered code had a real race**: replacing a recording deleted
>   the old file synchronously and immediately, directly contradicting
>   this same migration's own comment describing deferred deletion via
>   the cleanup sweep. A learner mid-playback of the old file, via an
>   already-issued signed URL, could have it pulled out from under them
>   by a mentor's replace action moments later. **Fixed**: the API route
>   no longer deletes anything itself — `publish_recording` already marks
>   the superseded upload `abandoned` in the same transaction as the
>   publish, and the scheduled sweep (already wired into the existing
>   cron job) removes it later, on its own schedule, exactly as the SQL
>   comment always said it should.
> · **The delivered tree did not compile.** `npm run typecheck` — one of
>   this project's own required pre-commit gates — failed with five real
>   errors: a `util.promisify(crypto.scrypt)` overload ambiguity in the
>   login code, an under-typed array literal in the TUS client, and a test
>   file never updated to match its own function's new required
>   parameters. The contractor's "TypeScript syntax/import audit: 0
>   diagnostics" was a syntax-only scan, not a real type check, and the
>   report's confident framing didn't disclose that distinction. **All
>   five fixed** — see the affected files' own comments for what changed
>   and why.
> · **5 of 460 tests failed on an actual run**, not "451 passing" as
>   claimed. Four were the test suite's own bugs, not real defects: two
>   brittle string-matches against raw SQL text (one checked the wrong
>   file for a constant that lives one file over; one assumed an ordering
>   in migration 050's SQL that isn't how the statement is actually
>   written; one used an unbounded `[\s\S]*` regex that false-matched a
>   `create policy` for an unrelated table against a `select ... for
>   update` row lock much later in the same file, two unrelated SQL
>   constructs that happen to share the words "for update"); one asserted
>   an exact error-message string where every other test of the same
>   `SCOPE_REQUIRED` code in this codebase correctly uses `.toContain`,
>   because the real message always carries a descriptive suffix. **All
>   four test bugs fixed**, without touching the production code they were
>   supposed to be checking — the underlying behavior was correct in all
>   four cases, confirmed by independent manual reading first. The fifth,
>   `guestEmail.test.ts`, is covered above as a real (if trivial) test gap.
> · The vendor's own review document has smaller inaccuracies too —
>   claims attributed to "migration 050" that actually live in
>   pre-existing migration 034 or in application code, and cleanup-result
>   naming attributed to the wrong file. None of this changes the verdict
>   above; it's why this file doesn't repeat that document's specific
>   ratings as fact.
>
> **What this means going forward:** the underlying design across all
> four areas is worth keeping — in the live-room and login cases, it's
> better than what it replaces. But an external contractor's own
> confidence, or a review document's specific numeric rating, is not
> evidence on its own. Every claim here was checked against the actual
> code, and the actual code was actually run, before any of it landed.
>
> **Migrations 052–064 ("v9") — a second contractor delivery, reviewed for
> one specific risk: does it improve the product without differentiating,
> suppressing, removing or altering anything already built or any business
> AC.** Thirteen migrations, thirteen new features (Learning-Partner /
> Industry Advisor rebrand, recording continuity + multilingual captions,
> native analytics + achievements, institution/LMS connectors, private
> cohort spaces, offline mode, collaborative code pads, an opt-in
> leaderboard), ~160 changed or new files. The additive question had a
> clean, evidenced "no": zero files deleted, all 292 pre-existing
> `tests/REGRESSION.md` rows untouched (19 added on top), all 27 `.feature`
> files and all 261 tagged `@spec` scenarios byte-identical, the internal
> `Role` type and every RLS-relevant column unchanged. The rebrand is
> genuinely a presentation seam — `src/config/terminology.ts` reads two env
> vars, the database and the API still say `mentor` everywhere, exactly
> like the identity model requires.
>
> **But "additive" is not "correct," and running the delivered code found
> what reading it could not:**
>
> · **The whole application was down.** `cohortPostSchema` and
>   `cohortNoteSchema` were each wrapped in `.superRefine(...)` and then
>   passed as members of `z.discriminatedUnion("action", [...])` —
>   `discriminatedUnion` requires every member to be a plain `ZodObject`
>   and inspects `member.shape` at **module-load time**, not parse time, so
>   the union constructor threw the moment anything imported
>   `src/lib/api/validation.ts`. Since nearly every route imports that
>   file, this was not a cohort-feature bug: booting the delivered tree and
>   hitting `/api/sessions` — a core, unrelated, pre-existing route — also
>   returned 500. The vendor's own testing never caught it because nothing
>   ever booted a server against it. **Fixed** by moving the refinement off
>   the individual members and onto the union as a whole
>   (`cohortSpaceMutationSchema = z.discriminatedUnion(...).superRefine(...)`)
>   — same validation rules, construction-time-safe shape. Reproduced live
>   before and after: 500 → 500 (unrelated route) → 200/201/422 (correct
>   codes) once fixed, confirmed over real HTTP, not just a passing test.
> · **A verified partner could accept their own advisory request.**
>   `accept_advisory_request` never checked `learner_id <> caller`, unlike
>   ordinary session enrollment, which has refused mentor-self-enrollment
>   since Sprint 1. The identity model's own "one human, learner AND
>   mentor" guarantee is exactly what makes this reachable — a dual-role
>   account is not a hypothetical here. **Fixed**: an explicit
>   `learner_id = v_uid` check, mirrored in the mock, confirmed over real
>   HTTP with a dual-role persona signed in as mentor against their own
>   just-created request (`403 FORBIDDEN`), and against a genuinely
>   different verified partner accepting the same request (succeeds).
> · **The "database-level confidentiality guard" the delivery claimed did
>   not exist in the database.** Only an acknowledgement timestamp column
>   existed in SQL; the actual secret/credential scanning
>   (`SECRET_PATTERNS`) lived solely in `src/lib/advisory/service.ts` —
>   app-layer only, bypassable by any caller that skips the service and
>   calls the RPC directly, which is exactly the gap this project's own
>   defense-in-depth pattern (e.g. rule 4's RLS-plus-app-check habit)
>   exists to close. **Fixed**: `advisory_content_flagged()`, a real SQL
>   function mirroring the same pattern classes (private keys, API
>   keys/tokens, AWS/GitHub credential shapes, DB connection strings,
>   confidentiality/proprietary language), called from both
>   `create_advisory_request` and `accept_advisory_request`. Confirmed live
>   over real HTTP: a request whose goal contains a pasted `api_key:
>   sk_live_...` is refused `422 SENSITIVE_CONTEXT` before a row is ever
>   written.
> · **Declining an advisory request wrote no audit row**, unlike create and
>   accept, which both did. **Fixed**: `decline_advisory_request` now
>   inserts into `audit_log` the same way its siblings do. Confirmed live:
>   declined a directed request via real HTTP, then read it back through
>   `/api/admin/audit` as the admin persona — the `advisory.declined` row
>   exists, actor and entity match.
> · **The "one env var" rebrand claim had six hardcoded "Learning Partner"
>   literals** sitting alongside the `terms.partner` mechanism it was
>   supposed to fully replace (`src/app/page.tsx` ×2,
>   `src/app/progress/page.tsx`, `src/app/admin/analytics/page.tsx`,
>   `src/config/brand.ts`, `src/lib/engagement/achievements.ts` ×2,
>   `src/lib/api/validation.ts`) — cosmetic, but exactly the kind of drift
>   that turns "the name is not settled" (this file's own words) into a
>   half-renamed product later. All six now read through `terms`.
> · **`npm run typecheck` did not pass** — six real errors: an unnarrowed
>   `undefined` in `FlagsConsole.tsx`'s audience label, a missing
>   `identity` guard in the recording-section JSX in
>   `sessions/[id]/page.tsx`, a stale test fixture in
>   `groupSeries.test.ts` missing the new `engagementKind`/
>   `advisoryRequestId` fields the delivery itself added to `Session`, and
>   TypeScript unable to prove `parts[0..2]` non-`undefined` in two
>   near-duplicate SSRF IP-range checks (`urlSafety.ts`,
>   `endpointPolicy.ts`) despite a preceding length-4 guard that makes it
>   safe in practice. All six fixed; the two SSRF files also got a fallback
>   that fails closed (`-1`, which can never satisfy a private-range check)
>   if that guarantee were ever violated by a future edit.
> · **`npm run test:unit` did not pass** — the same `discriminatedUnion`
>   defect crashed the whole suite at module load (1 of 35 files, before
>   even reaching an assertion). Fixed by the same change as above; a new
>   `src/lib/db/advisory.test.ts` (4 tests) now pins all three advisory
>   fixes so none of them can silently regress. **464/464 tests pass.**
>
> **What v9's other four areas got, independently reviewed line by line
> rather than taken on the delivery's own claims:** recording continuity
> (053, 058) — the previously-fixed synchronous-delete race stays fixed,
> new playback RPCs sit alongside untouched originals, progress timestamps
> are server-generated; live reconnect — untouched, byte-identical
> migration 047, correct provider-dispatch reuse; offline mode + LMS
> connectors (055, 060) — SSRF genuinely defeated by DNS-then-IP
> revalidation at dispatch time (not just registration time), pinned-IP
> TLS with hostname preserved for SNI, no redirect-following, secrets never
> stored (only a gateway reference read from `process.env` at dispatch);
> native analytics + cohort spaces (054, 056, 059, 062) — the PII guard is
> real and stricter in Postgres than in the app, retention is bounded and
> actually purged, a cohort still holds no money (037's constraint
> unweakened, zero `paise` references added), the leaderboard is opt-in and
> derives from existing attendance/certificate facts rather than a second
> ledger. **This is not "trust the delivery" — every one of these five
> areas, plus the crash, was confirmed against the actual running
> application over real HTTP with a real signed-in session, not inferred
> from source alone.** The one honest limit on all of it, restated because
> it applies here exactly as it does everywhere else in this file: **no
> migration — 001 through 064 — has ever executed against real Postgres.**
> The mock mirrors 052–064's RLS and triggers the same way it mirrors
> everything else; a mirror written by the same hand as the SQL is still
> not proof.
>
> **Migrations 065–109 ("V10–V17") — six delivery rounds arriving as one
> review, plus the crash the last of them shipped with.** 45 migrations:
> learning circles, learner credentials/DigiLocker, payout onboarding,
> offline consulting, smart discovery, assessments with shareable public
> results, low-cost auth/notification channels, Cloudflare RealtimeKit
> media (with a budget guard), expertise session modes (workshop/webinar/
> immersive media), research studies, runtime terminology + strict
> same-field relevance, a stakeholder demo mode, and V16's install/QR/
> adaptive-onboarding/personalized-home/seasonal-spotlight cluster. +49
> tables, +169 functions, +~90 policies, +28 triggers — reconciled against
> `npm run docs:verify`'s own count, not estimated.
>
> **The suppression question — the one this file has asked of every prior
> external pass — came back clean again, checked the same six ways:** zero
> files deleted, every one of this file's ~550 pre-existing
> `tests/REGRESSION.md` rows byte-identical, all 27 pre-existing `.feature`
> files and their scenarios untouched (15 new feature files, 0 removed),
> `Role` and every RLS-relevant column from before 065 unchanged. An
> independent third-party audit (not this project's own) reached the same
> conclusion by a different method — see below.
>
> **An independent audit found two real defects; a follow-up delivery
> claimed both fixed; neither claim was taken on trust.**
>
> 🔴 **Migration 031 (Sprint 8-era, untouched for years) aborted the entire
>   migration run from 032 onward — 75 files, 71% of the schema.** A
>   `drop index if exists volume_tiers_min_learners_key;` targeted an index
>   Postgres created to back an inline `unique` constraint; Postgres refuses
>   to drop a constraint-backed index directly, and `IF EXISTS` does not
>   suppress that specific error. Structural validation passed it — it is
>   well-formed SQL, illegal only against a real schema, which is exactly
>   the class no static check catches. **Verified fixed**: the line is gone
>   from 031 itself (edited in place, not patched forward — no ledger has
>   ever recorded this migration running, so there was nothing a correction
>   could preserve), confirmed by reading the file directly.
> 🟠 **`mentor_opportunity_feed` (103) returned a learner's permanent
>   `profiles.id` as `entity_id`, two columns away from the correctly
>   opaque, 30-day-expiring signal id the same row already carried** — the
>   one column that bypassed a projection otherwise written with real care
>   to stay pseudonymous. **Verified fixed**: migration 109 redefines the
>   function with `s.id::text` — confirmed by reading the SQL directly, and
>   confirmed *end to end*: created an advisory-style discovery scenario
>   over real HTTP was not run for this one (no direct route exposes the
>   feed's `entity_id`), but the corrective migration is a `create or
>   replace function` that runs after 103 in migration order, so 109's
>   definition is what a real database would execute.
>
> **Then this project ran the delivered code instead of just reading it —
> which is what actually found the rest, none of it claimed by either
> external pass:**
>
> · **The mock/offline database could not load at all.** Six new v16
>   onboarding-table seed rows were pasted into the SCHEMA object
>   (`TABLE_SCHEMAS`) instead of the SEED-DATA object — duplicate keys, a
>   reference to `SEED_TIME` before its own declaration, and the six tables
>   left entirely absent from real seed data. Confirmed as a genuine
>   runtime crash, not a type-checker nicety, by a dedicated
>   `__loadcheck.test.ts`: `ReferenceError: Cannot access 'SEED_TIME'
>   before initialization`. This is the same class of defect as the v9
>   crash below — the whole local/offline/CI environment, not one feature.
> · **The new DROP-INDEX guard — built specifically to prevent a repeat of
>   the migration-031 class of bug — only runs on a migration file that
>   also happens to declare a trigger**, because the check was nested
>   inside the trigger-existence loop instead of being a sibling of it. A
>   future bad `DROP INDEX` in a migration with no triggers would sail
>   through silently. Moved to run once per file, unconditionally.
> · **`src/lib/db/mock/rpc.ts` — a call to a function that does not exist**
>   (`hasAdminScope`, meant to be the established `hasScope`) on the two new
>   profile-link-moderation RPCs, a **duplicate `hasActiveRole` function
>   declaration** (a hard compile error), and several strict-mode "possibly
>   undefined" array accesses masking real logic — all fixed, plus two
>   separate mojibake corruptions (`â‚¹` for `₹`, `Â·` for `·`) baked directly
>   into source string literals, most likely from a lossy encoding step
>   somewhere in the delivery's own toolchain.
> · **Two real, currently-shipping routes were broken by the new Cloudflare
>   RealtimeKit provider's interface change**, not just its own tests:
>   `joinLiveRoom`'s `sessionId` became a required field and
>   `/api/sessions/[id]/live/route.ts` plus `/sessions/[id]/live/page.tsx`
>   were never updated to pass it — every live-room join would have thrown.
> · **The session-questions component gained four new required props**
>   (pre-join asking, sign-in state, partner-labelled controls, a
>   per-learner open-question cap) and its one real caller,
>   `/sessions/[id]/page.tsx`, was left passing the old single `isMentor`
>   prop — the feature would not render.
> · **Thirteen error codes raised by v10–v16 migrations or mock RPCs had no
>   entry in `src/lib/api/codes.ts`**, this project's own single source of
>   truth for code→HTTP-status mapping — each one a silent 500 instead of
>   its real, actionable meaning. Added, each with the same reasoned status
>   code this file's own convention requires.
> · **A content-safety feature was fully built, fully unit-tested, and
>   never called from anywhere in the product.**
>   `src/lib/sessions/contentScan.ts` — the off-platform-payment-solicitation
>   scanner the independent commercial review specifically asked for — had
>   zero callers outside its own test file. Wired into `createSession`
>   (warns via the existing admin audit log, never blocks — a false
>   positive costs a mentor their listing); confirmed live over real HTTP,
>   including that a class titled *"How Razorpay Route settles a
>   marketplace split"* is correctly **not** flagged (Razorpay is this
>   platform's own licensed aggregator, not a peer-to-peer transfer app —
>   the scanner's own test had caught it flagging exactly this title before
>   the fix, a category error, not a policy change).
> · **A pre-existing Sprint-8 regression test (`phaseD.test.ts`) started
>   failing FEATURE_DISABLED** — not a v17 defect, but a v10-era one:
>   `enableSessionQuestions` gating was added to a feature this test
>   predates, and the fixture was never updated to seed the flag as
>   enabled. The gate itself is correct (fail closed); only the four-year-
>   old fixture needed the one row added.
> · **A reconciliation regression test predates a real fix migration 075
>   made and was never updated for it.** 075 correctly scoped phantom-order
>   detection to orders created the same UTC day as the gateway's report —
>   without that, an order settled months ago would false-positive as a
>   phantom every single day forever. The test's own fixture seeds its
>   orders 300 days in the past, so no phantom-order case could ever fire
>   post-fix; the production logic was right, only the fixture's dates
>   needed moving to "today."
> · **The build-failing hardcoded-fee/tax-rate scanner flagged its own
>   first legitimate use.** Migration 107 (V17's own commission-config
>   fix) seeds `platform_fee_rates`' default 0% row as literal `fee_bps: 0`
>   inside the mock's seed data — which is exactly what "configuration, not
>   a hardcoded literal" is supposed to look like once mocked, not a
>   violation of the rule the scanner enforces. The scanner now excludes
>   the mock seed-data file, which is the only file in the tree whose whole
>   purpose is literal row data.
>
> **A separate, non-technical finding, disclosed before anything was
> merged rather than after: this delivery chain quietly assumes Vercel as
> the deploy target** (its CI workflows, README and a new parallel
> `AGENTS.md` governance file all describe a Vercel/Cloudflare pipeline),
> **contradicting this file's own documented Render topology.** Not
> merged. `AGENTS.md`, `RELEASE_MANIFEST.json`, `vercel.json` and every
> Vercel/Cloudflare-budget-specific script the bulk copy brought in were
> removed; `deploy-prod.yml`, `deploy-qa.yml`, `README.md` and the
> Vercel-flavoured docs were never copied over `main`'s originals. Render
> remains the deploy target, by explicit owner decision.
>
> **464 → 508 unit tests, all passing** after every fix above — not just
> the ones the two external reviews already knew about.
>
> **What this still doesn't prove, restated because it is the one caveat
> that never changes no matter how many passes land on top of it:** no
> migration — 001 through 109 — has ever executed against real Postgres.
> The capacity-race trigger (108) in particular is correctness-by-reading
> only; its whole point is lock behaviour under concurrency that only a
> real database can exhibit, and this environment cannot open one.
>
> **Migration 110 — a search becomes a standing pool-forming request.**
> `learner_search_signals` (077) already recorded what a learner searched
> for; it never did anything with that beyond powering a live recommendation
> feed. This lets a learner explicitly promote one of their own signals
> into a standing request — "notify me if someone else searches this too"
> — and the first person to do that becomes the anchor a real learning
> pool can form around once a genuine match appears.
>
> **Deliberately not automatic pool creation.** Two strangers searching the
> same words is a signal, not consent to be grouped — same restraint 032's
> `unmet_demand` already applies (a ranked list somebody acts on, never an
> auto-formed group). The anchor gets notified and a one-click, prefilled
> path to `/campaigns/new`; nothing is charged and no pool exists until
> they open it.
>
> **Identity stays aggregate-only until a real pool exists.** A match tells
> the anchor "N people want this," never who — the same reasoning
> `partner_demand_summary` (109) already uses. RLS on the new
> `pool_match_participants` table grants a participant read of their own
> match row only; the anchor never gets table access to it at all, only an
> aggregate count through `pool_request_status`/`my_pool_requests`.
>
> **Redesigned same day, before this ever left the working tree: matching
> requires MUTUAL consent, not a one-sided sweep-in.** The first cut
> matched anyone's plain search against an anchor's open request — the
> anchor opted in explicitly, but a second person became discoverable
> just by searching normally, no consent asked of them. `check_pool_matches`
> now refuses to run at all unless the CALLER'S OWN signal is itself an
> open, unexpired pool request; the app layer only ever calls it right
> after `hold_pool_request` succeeds, never after an ordinary search. Two
> people who happen to type the same words are not connected; two people
> who each separately said "make this discoverable" are.
>
> **Found and fixed the same day, from a direct question — "will it match
> more than two?"** Tracing the answer live (three learners holding the
> identical request in sequence) found that it did match, but the group
> size shown to each of them did not agree: 2, 1 and 0 respectively,
> because the count was derived from `pool_match_participants` — an event
> log ordered by who searched first, not a symmetric fact about the group.
> `pool_group_size()` now computes the count live against the match
> predicate itself (same fingerprint or overlapping tokens, same
> vertical), which is symmetric by construction — every member of a
> matched group now sees the same, correct number regardless of arrival
> order. `pool_match_participants` still exists, unchanged, purely as the
> per-pair notification-idempotency ledger it was always meant to be.
>
> **The match window is admin-configurable, not a code constant** —
> `pool_request_settings` (a singleton, same shape as `analytics_settings`)
> holds a platform default and an `allow_learner_override` switch. A
> locked platform applies its default to everyone silently; an unlocked
> one lets a learner request their own 1–90 day window when they hold a
> request. `admin_set_pool_request_settings` is scope-gated (`platform`),
> reason-required and audited, matching every other admin config RPC in
> this file.
>
> **Fixed the same day, found while building this:** `/campaigns/new` never
> read its own `?title=`/`?vertical=` query parameters — the "Request this
> learning outcome" link on a zero-result search had been silently dropping
> its prefill since the day it shipped. Both this feature's own prefill and
> that pre-existing one now work off the same fix.
>
> **A second, unrelated mojibake corruption was found and fixed in the same
> pass** — the same double-encoding bug already found and fixed once in
> `rpc.ts` (₹, ·) had also corrupted em/en dashes, arrows and the
> box-drawing banner lines used throughout that file's own comments (52
> occurrences), plus one instance in `local-opportunities/page.tsx`. Fixed
> by reversing the encoding rather than guessing each glyph by hand.
>
> **Migration 111 — a domain synonym thesaurus, and typo tolerance for pool
> matching.** Prompted directly by a question about 110: "will it match more
> than two, and can two matching methods work together instead of one
> falling back to the other?" Two learners searching "CV review" and "resume
> feedback" never matched — no shared token, no shared fingerprint. A new,
> admin-curated `search_synonyms` table rewrites a phrase to its canonical
> form (longest phrase first) before tokenising, so `learning_text_tokens`
> (077) — the single choke point every caller already goes through:
> `record_learning_search_signal`, `recommend_learning_feed`,
> `check_pool_matches` via `topic_tokens` — improves for all of them at
> once, with no change to any of those callers.
>
> **`pg_trgm` has been enabled since migration 001 and unused until now.**
> 032's own `similar_topics` comment already flagged trigram similarity as
> "better, but needs pg_trgm" and used a cheaper token-overlap heuristic
> instead because the product didn't need it yet. It does now, scoped
> deliberately narrow: typo tolerance (`similarity(...) > 0.5`) applies only
> to `check_pool_matches`/`pool_group_size`, not the general discovery feed —
> a missed synonym in browse costs one row of relevance; a missed typo in
> pool matching costs a learner a group they never know they were one
> keystroke away from.
>
> **Chose the phased path over building embeddings immediately.** pgvector
> semantic matching remains a real option if the curated thesaurus proves
> insufficient, but this bounded, exam-and-skill-term vocabulary is exactly
> the case 032 already argued a curated table beats an opaque model for —
> and it ships with no new runtime dependency, no embedding-generation cost,
> and a starter set (CV/resume, PYQ/previous year papers, GS/general
> studies, SOP, and others) an admin can extend from `/admin/search-synonyms`
> without a deploy.
>
> **Migration 113 — learner/mentor-published notes: upvote, downvote,
> comment, share.** Any learner or mentor can publish a note — text and/or
> an attached photographed page, image or PDF — under their own name.
> Reading is public, including a signed-out visitor who followed a shared
> link; publishing, voting and commenting require holding an active learner
> or mentor role. Off by default (`enableNotePublishing`), same posture as
> 110's standing pool requests: new, open, public UGC has real moderation
> exposure a membership-gated feature like cohort spaces (056) does not.
>
> **A byline is the point, unlike an endorsement.** `mentor_skill_endorsements`
> (077) deliberately withholds an endorser's identity because endorsing
> someone ELSE is different from publishing your own work — a note shows
> its author's name, same reasoning `ratings_public_read` (014) already
> established: "reviews are public — that is the point of them." A vote is
> the opposite case and stays private to the voter, matching
> `webinar_question_votes` (092): the aggregate score is public, who cast
> which vote is not.
>
> **Self-removal is not a privileged mutation; moderating someone else's
> content is.** An author can hide their own note or comment unaudited — an
> open publishing surface has to allow that, unlike `moderate_cohort_content`
> (056), which is admin-only because a cohort's content belongs to the
> institution, not the poster. An admin acting on somebody ELSE'S note or
> comment needs the `safety` scope (the same one `moderate_review`, 030,
> already uses) and writes an audit row.
>
> **Reuses the off-platform-contact scanner rather than building a new
> one.** A public, permanent, searchable note is a MORE attractive place to
> plant a phone number or a WhatsApp handle than the private search
> signals `offline_text_flagged` (076) already guards — the same check now
> applies to a note's title, body and every comment.
>
> **Found while building this, not by anything in this repo's own tests:
> migration 112.** Four earlier migrations — 029, 030, 032, 107 — call
> `has_scope` with two arguments (`has_scope(v_uid, 'safety')`); the only
> definition (023) takes one. Every one of those four call sites would
> raise `function public.has_scope(uuid, text) does not exist` the first
> time it ran against real Postgres. Invisible until now because the mock
> driver's `hasScope()` is hand-written JS with no idea what arguments the
> real SQL function takes, and every unit test in this repo runs against
> the mock — this is the "no migration has ever executed against real
> Postgres" caveat made concrete rather than theoretical. Fixed additively,
> as a new `has_scope(uuid, text)` overload, rather than editing four
> migrations already numbered and believed final.
>
> **`update_note` added the same day, before 113 shipped** — a direct
> question ("can the user update or modify it") caught that the first cut
> only ever supported publish and hide, never edit. Author-only, and the
> attachment argument has three states rather than two: a client never
> holds the current `attachment_path` (`note_detail` deliberately never
> returns it), so "the field was omitted" cannot mean "remove it" the way
> a naive full overwrite would — a new path replaces the attachment,
> `p_remove_attachment` clears it, and omitting both keeps whatever is
> already there. Not rate-limited, unlike `publish_note`: the abuse vector
> rate limiting guards against is unbounded new content, not editing what
> you already published — same reasoning `save_cohort_note` (056) applies.
>
> **Migration 114 — search surfaces past/live/future sessions, campaigns
> and published notes.** Prompted directly by a question: should a
> published article, an ongoing session, or a past campaign match a
> search automatically, whether or not the searcher marked their own
> search discoverable? Yes — and this is NOT a relaxation of 110's
> mutual-consent pool matching, because the two mechanisms answer
> different questions. Pool matching's opt-in exists to protect a
> **person's private search intent** from being exposed to a stranger; a
> published note, a completed class, an expired learning-pool request are
> already public the moment they exist in that state, so a second consent
> gate would protect nobody. `recommend_learning_feed` only ever searched
> `status='scheduled' and scheduled_at>now()` sessions and active,
> unexpired campaigns — completed classes, expired pools and every
> published note were invisible to the main search/discover feed.
>
> **A live session scores above an identical future one; a completed
> session keeps the same `/sessions/{id}` href it always had.** Urgency is
> genuinely more actionable than "starts next week," and a second URL for
> "the same session, but past" would just be two routes maintaining one
> truth — that page already renders a finished session for anyone who
> links to it directly.
>
> **An expired campaign is searchable as a demand signal; a cancelled one
> is not.** "N people wanted this and it didn't get a Learning Partner in
> time" is exactly the nudge that should point a searcher toward starting
> a fresh one — a cancelled campaign carries no such signal.
>
> **Published notes join the feed, ranked in part by their own vote
> score**, closing the gap 113 left open: a note published under someone's
> own name was previously invisible to the exact search that would have
> found it useful.
>
> **Migration 115 — profile links: Kaggle, Credly, ResearchGate, and a
> generic "website" tier — for both mentor and learner.** `mentor_profile_links`
> (012) and `learner_profile_links` (071) stay two deliberately separate
> features — a mentor's links sit on a public verified profile and are
> admin-reviewed; a learner's are self-declared and visible immediately if
> published — extended in parallel rather than merged, since that split
> reflects a real difference in what the two links mean.
>
> **A "website" link is a second tier, not a relaxed allowlist.** A PhD
> thesis PDF or a degree certificate host has no fixed set of hostnames to
> allowlist the way LinkedIn or GitHub do. The actual risks —
> disintermediation via a payment/messaging link, phishing via a
> shortener — are still fully blocked for a website link exactly as for a
> named platform; what changes is refusing to also block content that
> poses neither risk merely for not matching a brand's URL shape.
>
> **A brand-lookalike hostname is refused outright, never downgraded to a
> generic website.** `notlinkedin.com` and `github.com.evil.tld` are
> exactly the allowlist-bypass shape this has to guard against — if an
> unrecognized-but-brand-shaped host quietly became an accepted "website"
> link, the two-tier design would BE the bypass.
>
> **Added the feature flag mentor links never had.** `enableLearnerProfileLinks`
> has existed since 071; the mentor side has been hard-coded always-on
> since 012, with no flag at all. `enableMentorProfileLinks` defaults to
> the same `true` the feature has always effectively had — additive, not a
> behaviour change.
>
> **Found and fixed while extending both validators for the same new link
> types, not something the task asked for directly:** the learner link
> validator had never had the shortener/payment/messaging protection the
> mentor one always did — a learner could add a `bit.ly` or `wa.me` link
> with nothing to stop it. Building a "website" category for learners
> without this check would have been building the exact gap the mentor
> side was designed to close, so it closes here too.
>
> **115 was then DRIVEN LIVE against the mock driver, which is how the next
> three defects surfaced — all of them invisible to a green typecheck and a
> green unit run.** `scripts/verify-115-profile-links.mjs` drives both
> roles' routes over HTTP against the mock driver — 35 assertions, all
> passing, and repeatable (it cleans up only what it created, and restores
> the flag in a `finally`). The run that first stopped had four consecutive
> 403s and no diagnosis; that is defect 1 below.
>
> The last six assertions switch the new flag **off** and confirm the gate
> actually closes — POST and PATCH both 403, while GET keeps working so a
> mentor is never trapped holding links they can no longer see or remove.
> Proving only the on path would have proved what was already true before
> the flag existed, which is the entire justification for adding it.
>
> 1. **The new flag turned the feature off for the people it is for.**
>    `enableMentorProfileLinks` was seeded with `learner_enabled=false`,
>    which reads as right for a mentor feature and is wrong: flags resolve
>    against the caller's ACTIVE role, and `active_role` defaults to the
>    first membership held. A dual-role human — learner AND verified
>    mentor, the identity model's whole premise — resolved as `learner` and
>    got `FEATURE_DISABLED` from `/api/mentor/links` plus "Not available
>    yet" on `/mentor/links`, while a mentor-only account on the same code
>    path succeeded. So the flag was not additive after all. It is now a
>    master switch with no audience override, and the route's real gate is
>    unchanged: the mentor role plus a `verified_title`.
> 2. **The three new learner kinds were unreachable through the API.** The
>    migration widened `learner_profile_links_kind_check`, the mock's kind
>    set matched, the UI picker offered all three, and the unit tests
>    passed — because they call the RPC directly. Every real request goes
>    through `learnerProfileLinkKindSchema` first (rule 8), and that still
>    listed seven, so picking "Kaggle" in the UI returned a 422 naming an
>    enum the user never saw. A new **contract test** now asserts the Zod
>    boundary and the SQL check constraint allow exactly the same set, in
>    both directions — a value SQL allows and Zod refuses is a dead
>    feature; the reverse is a 500.
> 3. **The cap message still said 4 after the cap became 8.** Now
>    interpolated from `MAX_PROFILE_LINKS` instead of spelled out, and the
>    Gherkin scenario and register row that still read "four links" say
>    eight.
>
> **Migration 116 — a notification is deleted when it is read, not just
> marked, and expires on its own otherwise.** 008/009 built
> `notification_log` read entirely through `read_at`, with no delete path
> at all — opening the bell marked EVERYTHING unread as read at once,
> which made per-item navigation meaningless. Reported directly: clicking
> a specific notification now deletes that one row and follows its own
> destination (derived per event type from its opaque `entity_id`,
> composite ids split down to the real target, aggregate-identity events
> like `pool_match_found` never linking to a specific person or match);
> opening the bell no longer touches anything. A retention sweep deletes
> by age regardless of read state — an unread notification nobody ever
> opens is not more important the longer it sits there — using an
> admin-configurable default of 5 days, folded into the existing single
> cron endpoint rather than a second scheduled job.
>
> **Migration 116, refined same day — a count-based FIFO cap runs
> alongside the time window, and a reminder is dismissed by the action it
> was about, not by being clicked.** Time-based retention alone under-served
> an active account: a learner joining several sessions a week can
> accumulate more than a handful of notifications well inside a 5-day
> window. `notification_settings.max_per_user` (default 5, admin-configurable
> alongside retention) bounds the bell like a stack — `enforce_notification_cap`
> runs after every successful `claim()` and evicts the oldest row past the
> cap, independent of read state or age. Separately: "you have a class in 2
> hours" is not resolved by opening the bell or even clicking through to the
> session page, only by actually joining — `enrol()` now calls
> `dismissSessionReminders`, deleting that learner's own outstanding
> reminder-shaped rows (`reminder_24h`, `reminder_1h`, `waitlist_offer`,
> `join_request_approved`, `session_confirmed`) for that exact session.
> Anything never acted on still falls to the time-based sweep or the count
> cap — both mechanisms stay, deliberately, one catching an active account
> before the window ever would, the other catching a quiet account the
> count cap would never trigger for.
>
> **Migration 117 — search mixes in a configurable share of
> outside-your-field content, with a per-learner opt-out.**
> `enableStrictDomainRecommendations` already keeps the automatic homepage
> feed inside a learner's field; explicit search had no equivalent of a
> normal feed's "mostly your thing, with a real slice of something else."
> Built to an explicit constraint stated up front: this must not change
> what a session, campaign, mentor, note or pool match is ELIGIBLE to
> match — `recommend_learning_feed_explore` calls `recommend_learning_feed`/
> `_hyper` for a candidate pool and only reorders/selects among rows those
> functions already matched and scored, via the same rank/weight
> interleave trick 082's kind-diversity already uses. A learner with no
> resolvable focus, one who opted out, or a configured ratio of 0%/100%
> gets the exact old passthrough — not a degraded mix.
>
> **A batch of direct UI/UX reports, same pass:** a silently-reverting
> note vote with no error message now surfaces the backend's actual
> rejection; every card resolves a raw `vertical_key` to its real label
> instead of two spots' own `.toUpperCase()` workaround (correct for
> "bpsc," wrong for "tech"); changing the search page's Track/Language
> dropdown without submitting, then clicking a save/discoverable action,
> no longer sends the stale pre-change values (`SearchIntentActions` reads
> the live DOM value at click-time); catch-all dropdown options say
> "Other" consistently instead of four different phrasings; topic names on
> `/topics` are real links in every section, not just one.
>
> **Migration 118 — dismissal hides a notification; it does not destroy the
> claim.** 116's three deleters (read, FIFO cap, action-tied dismissal) were
> all right about the bell and wrong about the table: `notification_log` is
> also the idempotency ledger 008 built, and the campaign and reminder sweeps
> are documented as safe to re-run *because* of it. Deleting a row deleted the
> claim, so `campaign_expiring` came back on the next hourly tick for anyone
> who cleared it — up to ~48 duplicate WhatsApp messages across
> `EXPIRY_WARNING_HOURS`, and the count cap (default 5) triggered the same
> thing with no user action at all. `dismissed_at` now hides the row; the
> retention sweep is the only hard deleter left, so a genuine recurrence after
> the window still sends and a just-cleared notice does not. The cap dismisses
> instead of deleting and counts only live rows; the bell list and its unread
> badge both filter dismissed rows, so clearing one takes the count down with
> it.
>
> **Two defects found reviewing 116 that a green suite could not see, both
> fixed:**
>
> 1. **`claim()` called `.catch()` on a Supabase query builder.**
>    `PostgrestFilterBuilder` implements PromiseLike — `then` and nothing
>    else — so `.catch` is undefined and calling it throws a `TypeError`
>    (verified at runtime, not inferred). The mock hides it completely: its
>    `rpc()` is an async function returning a real Promise. The throw landed
>    after the row was inserted, so in production `notify()` turned a
>    committed mutation into a 500 and `notifyAll()` swallowed it and sent
>    nothing — with typecheck, lint and 622 unit tests all green.
> 2. **FIFO eviction was non-deterministic on a `created_at` tie**, and the
>    two drivers resolved it in opposite directions (`now()` is transaction
>    time, so a batch shares one timestamp; the mock's stable sort evicted the
>    newest). Both now tiebreak on `id`. The new test was confirmed to fail
>    without the fix.
>
> **Migration 119 — you pay for the parts you are actually buying.** 043
> admitted a learner after a class started and charged them the whole session
> price, saying so in its own header ("NO NEW PRICING LOGIC"). 029 had already
> built per-chapter pricing with a snapshotted quote — **and half of it was
> dead**: nothing had ever written `order_chapters`, and
> `create_payment_order` read `sessions.price_paise` and nothing else, so a
> learner could be quoted for one chapter and charged for three. 119 is the
> second half of 029, not new pricing: the amount is a SUM of existing
> integer-paise chapter prices over the chapters that have not ended, so
> nothing is divided and nothing rounds.
>
> - **Choosing your parts is an ordinary purchase, not a late-arrival
>   exception.** `request_chapters` and the new `quote_remaining_chapters`
>   both work while a class is running; the mentor's join window is required
>   only once it has STARTED, which is 043's rule and stays 043's rule.
> - **The chapter currently running is still sold.** Arriving ten minutes in
>   and being told you may only buy the next chapter is worse for everybody.
> - **The order costs what the quote says** — the snapshot, never a
>   recomputation, so a mentor repricing mid-class cannot move an amount a
>   learner already agreed to. The platform fee splits off that amount too.
> - **`order_chapters` is finally written**, so a refund or a receipt can say
>   what was bought and not merely how much.
> - **A quote flips to `paid` when its order reaches `paid_held`** — escrow,
>   not order creation — via a trigger on `payment_orders` rather than an edit
>   to `record_payment_event`, so every future path that marks an order paid
>   gets it for free.
> - **Milestones require a class with parts — REVERSED THE SAME DAY, before
>   this ever ran.** The first draft required a session to belong to a
>   `session_series` with 2+ occurrences before it could have parts at all,
>   with the demo data changed to match. That collided with 029's own
>   founding example — "BPSC GS foundation, take the whole thing or just the
>   chapters you need" is a STANDALONE class, no series involved — and made
>   `session_chapters` reachable through the product only for a class that
>   happens to repeat. **There is no eligibility rule now.** A standalone
>   class selling itself in priced parts and a series tracking progress by
>   part are the same feature used two ways; neither is a precondition for
>   the other, and a mentor picks whichever shape fits without the product
>   choosing for them. There is still **no time limit on authoring** — a
>   mentor may add or reshape milestones during setup and while the class
>   runs.
> - **Each shape keeps its own admin switch.** `enableStandaloneChapterPricing`
>   and `enableSeriesMilestones` (both default ON) gate AUTHORING only —
>   reading an already-existing timetable is unaffected, so pulling one switch
>   never disappears a class's own parts out from under a learner who already
>   bought one. Neither flag moves money by itself: `enableChapterPurchase`
>   (029, default OFF) is still the only gate on actual checkout.
> - **Auto-split, with a third switch of its own.** `autoSplitMilestones`
>   divides the class's OWN price and duration evenly across N new parts in
>   one action (`POST /api/sessions/[id]/milestones/auto-split`) — the last
>   share absorbs whatever integer division leaves behind, so the shares
>   always sum to exactly the total, never a paisa or a minute short. Gated by
>   `enableMilestoneAutoSplit` (default ON), independent of the two shape
>   flags above: an operator may allow manual part-by-part authoring while
>   holding back the bulk shortcut. Every part it creates is ordinary the
>   moment it exists — a mentor renames or reprices any of them afterward
>   through the same route a manually authored part uses, no special casing.
> - **How many parts is admin-configurable, not a code constant.** 2–20 is a
>   sensible default range for one class's own content — the number of
>   CHAPTERS a class is split into, unrelated to how many learners can enrol
>   (`capacity`/`floorLearners` are separate, untouched fields) — but a fixed
>   number in application code is exactly what an operator cannot change
>   without a deploy. `milestone_auto_split_settings` (singleton row, same
>   shape as `pool_request_settings`/`notification_settings`) holds the
>   actual min/max, set via `admin_set_milestone_auto_split_settings`
>   (platform scope, reason required, audited) and a panel in
>   `/admin/flags`'s Learning tracks tab.
>
> **And it is now authorable and visible — the gap 119 opened is closed.**
>
> - **`/api/sessions/[id]/milestones`** (GET/POST/DELETE) plus
>   `src/lib/sessions/milestones.ts`: a mentor adds, prices and removes parts,
>   gated by the relevant flag above rather than by class shape.
> - **Works the same for a campaign-confirmed class, not just a mentor's own
>   direct listing.** `confirm_campaign_session` (014) — how a LEARNER-initiated
>   pool becomes a session once a mentor accepts it, the product's own
>   inversion of the usual flow — writes an ordinary `sessions` row with the
>   accepting mentor as `mentor_id` and no `series_id`. Milestone authoring
>   keys on session ownership and shape alone, never on how the session came
>   to exist, so it needed no separate wiring for this path.
> - **`MilestonePanel`** on `/sessions/[id]/manage` — authoring at setup and
>   mid-class, stating on screen that a price already quoted does not move.
>   Reached today via the existing "Manage" link on a mentor's own class page,
>   which both `NewSessionForm` and `NewSeriesForm` already redirect to on
>   publish — that link was previously a dead end for a standalone class.
> - **`MilestoneProgress`** directly under the class on `/sessions/[id]`:
>   **width carries duration, colour carries state** (finished / running now /
>   still to come), and colour is never the only signal — every segment
>   repeats its state in text and in `aria-label`, finished parts are struck
>   through, and each segment is a real keyboard-reachable button. Selecting
>   parts happens **on the bar**, with the total updating as you pick, rather
>   than behind a click-through; the money still takes one explicit confirm,
>   because a single tap must never create a charge.
> - **`/api/sessions/[id]/milestones/quote`** takes ids or "everything still
>   to come" and **never an amount** — a learner who can name their own price
>   will (029's rule, enforced by a Zod refinement and verified live).
> - The flag boundary was wrong at first and is now precise:
>   `enableLateJoinRequests` gates joining a class **already under way**, not
>   selling parts of one. Buying the parts you want before the start is an
>   ordinary purchase and needs no feature switch.
> - **The demo data needed no change, because the rule was reversed instead.**
>   An earlier draft would have forced the standalone "BPSC GS foundation — 4
>   chapters" fixture into a two-occurrence series to keep it legal; reversing
>   the eligibility rule was the correct fix, not reshaping a fixture to fit a
>   restriction it was never supposed to need.
>
> Verified against the mock driver: authoring on both a standalone class and
> a series, a non-owner refused, each shape's own flag refusing authoring
> independently of the other while leaving an existing timetable readable,
> server-side pricing of a picked subset, and a client-supplied amount
> refused 422.
>
> **Pre-join questions already existed and needed nothing** — migration 065,
> the `Questions` component, wired into the class page behind
> `enableSessionQuestions` + `enablePreJoinQuestions`, both ON by default.
>
> **And the notification lifecycle now has the flag it never had**:
> `enableNotificationRetention` (default on, preserving current behaviour)
> gates the automatic half — the retention sweep and the FIFO cap. It does
> not gate a recipient clearing their own notification, which is their action
> on their own row rather than a platform policy. "Off" means KEEP, the
> fail-closed direction for a deleter.
>
> **Migration 120 — every candidate gets their own paper, the clock is real,
> and nothing is lost when a browser dies.** 078 built a genuine assessment
> engine (answer keys unreadable by learners, scoring server-side, results
> private until published). Three things in it did not survive contact with an
> actual exam, and all three were found by reading it against the question
> "could a mentor run a real mock test on this?":
>
> 1. **The shuffle was per RUN, not per candidate.** `question_order` was
>    computed once in `create_assessment_run` and stored on the run, so every
>    candidate in that run got the same questions in the same order — two
>    people side by side had identical papers, which is the one thing
>    randomisation exists to prevent. (Option order was already per-attempt, so
>    the intent was there; question order never got the same treatment.) The
>    run now holds the **pool**, and each attempt draws and STORES its own
>    paper — a pool larger than `question_limit` therefore means a different
>    subset per candidate, not merely a different order.
> 2. **`duration_minutes` was never enforced.** Submit checked only the run's
>    `closes_at`, which defaults to a 1440-minute window, so a "30-minute
>    test" could be taken over a day. Every attempt now carries
>    `deadline_at = least(started + duration, run closes)`, enforced on every
>    save and on submit, with `expire_assessment_attempts()` grading an
>    abandoned attempt on what it had saved instead of leaving it in_progress
>    forever.
> 3. **Answers existed only in the browser until submit.** The whole attempt
>    arrived as one blob at the end, so a crash or a dropped connection lost
>    it. `save_assessment_answer` writes one question at a time (last write
>    wins, idempotent by nature), the payload returns saved answers, and a
>    submit body merges rather than replaces — so reviewing and changing an
>    answer are ordinary actions and a dead browser costs nothing.
>
> **Integrity signals are recorded and shown to the creator as counts**
> (`assessment_attempt_signals`): tab hidden, window blur, fullscreen exit,
> copy/paste/context-menu blocked, camera lost.
>
> ⚠️  **A signal is evidence for a human, never a verdict.** Every one is
> client-reported and spoofable — a browser cannot close another app, cannot
> stop a second device, and cannot stop a phone camera. Nothing in this
> migration touches a score or a pass flag, and a test asserts exactly that:
> twenty tab switches, full marks.
>
> **`enableProctoringCamera` exists and is OFF, deliberately.** It enables a
> consent-gated live self-view and a `camera_lost` signal — **no frames are
> recorded, stored or uploaded.** A face is personal data under the DPDP Act
> 2023 and a candidate under 18 needs verifiable parental consent, so the
> capability is switchable (including per named user, via the override layer)
> but stays off until that consent path and a legal sign-off exist. Storing
> frames is a separate decision with a retention policy attached and is
> deliberately not built.
>
> ⚠️  **Fixed the same day, found in review: a candidate could read the
> ENTIRE question bank directly, defeating the per-candidate draw above.**
> 078's `assessment_questions_read` policy let anyone eligible for a run read
> every active question in the template — harmless before this migration,
> because the run's own capped `question_order` WAS the paper. Once each
> attempt draws its own subset, that policy handed out every other
> candidate's questions too, readable by a plain PostgREST call with no app
> code involved, regardless of what the shuffle actually drew for anyone.
> The policy is now scoped to the caller's own `assessment_attempts.question_ids`
> — the creator's access (every question in their own template) is
> unchanged. Real Postgres only: the mock cannot enforce RLS, so this is
> structurally verified by reading the policy, not by a passing test — the
> cucumber suite is where an assertion like this belongs once a QA database
> exists.
>
> **Migration 121 — sit a test from a link.** 078 could scope an assessment to
> a class, a cohort, or learners named one at a time by username; none of that
> is "here is the link, anyone can take it", which is what a mock test is.
>
> - **A link grants eligibility by creating an ordinary assignment row**, the
>   same one a named invitation makes — so eligibility, attempt limits,
>   deadlines, scoring, results and publishing all keep working unchanged and
>   there is no second path to audit.
> - **Sign-in is still required, deliberately.** Everything downstream (a
>   result, attempt limits, abuse traceability) depends on `learner_id` being a
>   real person. A link removes the need to be *invited*, not the need to be
>   *someone*.
> - **The token never reveals a question.** The preview projection returns
>   title, duration, question count and window — no prompts, options or keys.
> - **A bad, revoked, expired or exhausted token all answer identically**
>   (null → 404), because a distinct error confirms which tokens exist.
> - Labelled links (one per batch), a total-uses cap distinct from the
>   per-candidate `max_attempts`, expiry, and revocation as a flag rather than
>   a delete so a shut link stays auditable. Redemption is idempotent —
>   refreshing cannot burn a single-use link — and rate-limited, because a
>   token is a public URL.
> - `/exam/[token]` is `robots: noindex`: a shared token is not public content,
>   and a search engine holding it would outlive the creator's ability to
>   revoke it.
> - `enableAssessmentShareLinks` is **OFF** — this is the only assessment
>   surface reachable by somebody nobody invited, so it fails closed.
>
> **Migration 122 — release results when you choose, and a report worth
> reading.** 078 graded on submit and handed the mark straight back. Right for
> a practice quiz, wrong for an exam with a day-long window: the first
> finisher tells everyone what came up, and the rest of the window is
> compromised. It also told a candidate only their total, which is a mark
> rather than feedback — for a mock test the per-question breakdown IS the
> product.
>
> - **`result_release`** is `immediate` (unchanged, the default) or
>   `on_release`, where the mark is withheld until the creator releases it for
>   that run. Releasing is irreversible and audited: a mark somebody has read
>   cannot be unpublished, and pretending otherwise would be theatre.
> - **Two gates, not one. A mark may be immediate; an answer key may not.**
>   The key and explanations appear only once the run has CLOSED or the
>   creator releases explicitly — a candidate holding the key while the window
>   is open is holding the paper for everyone who has not sat it. The
>   withheld state is enforced in 081's older result projection too, since
>   hiding the mark in one path and handing it over in the other would put the
>   leak in the less obvious place.
> - **A candidate's report**: question by question — what they answered,
>   what it was worth, and — behind the SAME stricter gate as the key itself
>   — whether it was right, the correct answer and why.
>
> ⚠️  **Fixed the same day, found in review: per-question right/wrong was
> gated on the wrong switch.** `assessment_attempt_report` computed `correct`
> from `v_marks` (whether the MARK is visible) instead of `v_answers` (the
> stricter key gate). Since `result_release` defaults to `immediate`, that
> meant a candidate saw "correct"/"incorrect" on every one of their own
> answers the moment they submitted — during the exact open window this
> migration exists to protect. For a true/false or two-option question,
> "incorrect" on your own pick names the other option as the key: the paper
> was reconstructable one question at a time, candidate by candidate, while
> the answer key itself stayed correctly hidden. `correct` now travels behind
> `v_answers`, the same gate as `correct_answers` — `null` (not `false`)
> until then, so the UI shows "not yet revealed" rather than a wrong
> "incorrect". A candidate still sees their total score immediately; they do
> not see which of their own answers were right until the key does.
> - **A creator's report**: assigned / started / graded / passed, average
>   score, candidates ranked with their integrity signal counts, and **item
>   analysis** — "72% got Q4 right", computed over who was actually SERVED
>   each question, since 120 means a question is only on some papers. A
>   question 8% get right is usually badly worded, not hard.
> - The aggregate never becomes a grid of who failed what: names and scores,
>   plus a creator can open one candidate's paper. That is a teaching artefact
>   rather than a surveillance one.
>
> **What is still missing for exams:** the attempt UI does not yet use any of
> 120 — no timer display, no copy/paste blocking, no fullscreen prompt, no
> question-palette review, no camera view, no 360° room scan. Nor is there a
> creator screen for the reports or the share links. That is the next slice,
> and it lands on the design-system pass rather than the current primitives.
>
> **The design-token pass — one vocabulary, a real dark theme, and a checker
> that stops crying wolf.** The reference is **PhonePe clarity**: contrast,
> unmissable amounts, one obvious action per screen — with rails for browsing
> and urgency colour reserved for things that genuinely expire.
>
> - **Two colour namespaces, and that is the limit.** A third (`line`,
>   `surface-soft`) had crept into five files and rendered **nothing**:
>   `bg-surface-soft` produced no background at all and `border-line` fell
>   through to Tailwind's default grey. Now `border-border` / `bg-muted`.
> - **44px minimum on anything tappable**, with `.btn-sm` restored to full
>   height under `@media (pointer: coarse)` — India-first means phone-first.
> - **`urgent` and `success` are reserved tokens**, not general emphasis.
> - **Dark is a real theme, not an inversion**: surfaces get lighter as they
>   rise, because a naive invert destroys every contrast ratio.
> - **Three primitives that did not exist**: `SearchBox` (a proper combobox —
>   arrow keys, Enter, Escape keeping the typed text, `aria-activedescendant`,
>   and `onMouseDown` so a blur cannot beat the selection), `Select` (native
>   on purpose: the platform's own wheel/sheet beats a custom listbox on every
>   phone), and `Chip` / `ToggleChip` (`aria-pressed`) / `RemovableChip`.
>
> **The a11y checker was reporting 16 findings, 15 of them false** — it was
> scanning its own JSDoc comments and did not recognise a wrapping `<label>`,
> which is a valid accessible name. Its own header says a checker that cries
> wolf gets switched off; that is how it happens. Fixed both blind spots, and
> the one real finding (a comment box named only by its placeholder) is fixed
> too. `npm run a11y:scan` now reports **0 findings, 1 known warning** (the
> device-check video still has no caption track).
>
> **The exam attempt screen — the humane half of 120.** The clock, the
> per-candidate paper and save-as-you-go existed in the database and nothing
> used them; `ExamRunner` is the screen that does.
>
> - **The countdown runs against the server's `deadlineAt`**, not a client-side
>   duration — a timer that starts at "30 minutes" on mount restarts on every
>   refresh, which is a free extension and the one cheat that needs no tooling.
> - **Every answer saves the moment it changes**, with "Saving…" / "Saved" /
>   "Not saved" per question. A silent save failure is worse than a visible
>   one, because the candidate believes their work is safe.
> - **A question palette** — every question one tap away, answered / not
>   answered / flagged, with the state in `aria-label` and not only in colour.
>   One question at a time on the phone, which is what a scroll of forty cards
>   never manages.
> - **Copy, paste and the context menu are blocked and counted**; leaving the
>   tab or fullscreen is counted. The screen says plainly that these are
>   deterrents, and nothing here touches a score.
> - **The camera is a live self-view that records nothing**, with a `camera_lost`
>   signal, and the 360° room scan is a prompt confirmed on the candidate's
>   word — the app cannot verify it, and saying otherwise to an institution
>   would be a claim it cannot support.
> - Verified live end to end, 21/21: build a template, publish, open a run,
>   sit it, save and change answers, refuse a foreign question, refuse an
>   unknown signal, submit, and score over the served paper rather than the
>   pool. The smoke restores `enableAssessments` to OFF on the way out.
>
> **Migration 123 + the creator screens — the settings and reports become
> reachable.** 122 added `result_release` and the whole hold-until-released
> path that depends on it, **and nothing could set it**:
> `create_assessment_template` (078) predates the column, there was no update
> function, and RLS keeps the table out of direct reach. So it sat at its
> default forever and the feature was unreachable — the third time this exact
> shape has turned up (029's chapter pricing, 078's scoping, now this). A
> capability nobody can switch on is not a capability.
>
> - **`/mentor/assessments/runs/[runId]`** — the creator's report: assigned /
>   submitted / passed / average, candidates ranked with their integrity
>   counts, item analysis, share-link management, and the release control.
> - **The candidate's own breakdown** now renders under their result:
>   question by question, what they answered, whether it was right, and — once
>   the key may be shown — the correct answer and the explanation.
> - **Switching back to `immediate` is refused while marks are held**, because
>   it would reveal them all at once with no audit row. The refusal names the
>   count and points at the recorded path.
> - **Integrity counts are labelled advisory on screen**, next to the numbers,
>   because a creator reading "4 tab switches" with no context will read it as
>   proof the platform never offered.
> - Verified live, 20/20: hold marks, sit the test from a share link, confirm
>   the candidate sees nothing, release, confirm the breakdown and key appear,
>   and confirm a learner cannot release.
>
> **The token sweep — the app actually moves onto the tokens.** The token pass
> defined a dark theme the app could not use: every page was built on a FIXED
> light palette (`text-ink`, `bg-white`, `border-ink-faint`, `bg-red-50`…), so
> `.dark` redefined variables nothing read. **2,197 replacements across 397
> file-edits** later, `grep` for any of them returns **0**.
>
> - `text-ink`/`text-ink-soft` → `text-foreground`/`text-muted-foreground`,
>   `bg-white`/`bg-slate-50/100` → `bg-card`/`bg-muted`, `border-ink-faint` →
>   `border-border`, `bg-brand`/`text-brand` → `primary`.
> - Status colour became semantic: red → `destructive`, emerald → `success`,
>   amber → `urgent`, as tints (`bg-destructive/10`) so the same class works in
>   both themes instead of needing a second set.
> - Ordered longest-name-first, or `bg-brand` would have turned `bg-brand-deep`
>   into the nonsense class `bg-primary-deep`.
> - **Verified two ways**: ten pages across learner, mentor and settings render
>   and carry none of the old classes; and the compiled stylesheet shows every
>   token redefined under `.dark` AND each swept utility resolving *through*
>   its variable rather than a baked colour. Checking the class list alone
>   would not have proved the theme works.
>
> One caution recorded: a dev-server render reported a swept class that no
> longer existed in source — a stale compile. Grepping the source before
> believing the served HTML is what stopped a "fix" to a correct file.
>
> **Still owed on the design side:** a real browser axe pass for contrast and
> focus order (needs Playwright), a visual QA pass by a human at each
> breakpoint, and the three deliberate dark hero gradients left as they are.
>
> **Migration 125 — a flag can be on for a few named people, not just
> everyone or no one.** The override list already let an admin force a flag
> on or off per user, but with the master switch off there was nowhere for
> that override to attach to — master-off plus an include list silently did
> nothing. `feature_flags.rollout` adds a third state (`none` / `listed` /
> `all`) alongside the existing master and audience columns; `enabled`
> itself is now DERIVED (`true` only when `rollout='all'`, trigger-enforced)
> so any of the six raw-reading call sites fails closed rather than reading
> a column an admin thought they had already changed.
>
> - **Kill switch stays first in resolution order.** `rollout='none'` forces
>   `enabled=false` before any override or audience check runs — an
>   override can never re-enable what the emergency stop turned off.
> - **The admin console's separate master on/off toggle is gone — not the
>   capability.** "Off for everyone" in the new three-way rollout control
>   calls the same emergency stop; `admin_set_flag_audience(audience:
>   'global', ...)` is also still there underneath. One button, not zero.
> - **Phone-number lookup, last 10 digits, any format** — a country code is
>   optional — and an identifier matching two different people is REFUSED
>   rather than resolved by whichever `limit 1` happened to return, because
>   a wrong silent pick would grant or revoke a feature for a stranger and
>   audit it as if it were deliberate.
> - **Five gate functions re-declared** onto the rollout-aware resolver
>   (`request_mentor_role`, `set_join_window`, `submit_join_request`,
>   `enforce_notification_cap`, `quote_remaining_chapters`).
>   `purge_old_notifications` is deliberately NOT among them — a
>   whole-table sweep has no specific user to be on a list, so it stays on
>   the master switch, correctly.
>
> ⚠️  **Found in review, fixed the same day: the MOCK driver reintroduced the
> exact bug this migration exists to fix, in three places.** `setJoinWindow`,
> `submitJoinRequest` and `enforceNotificationCap` in `src/lib/db/mock/rpc.ts`
> were still gating on a raw `flag.enabled` read (`lateJoinFlagOn()`,
> `notificationRetentionOn()`) rather than the rollout-aware resolver the
> real SQL now uses — so under `DB_DRIVER=mock`, a flag set to `rollout:
> 'listed'` with an on-override for a specific person would still refuse
> that person, diverging from what the real RPCs would actually do.
> Direction is fail-closed (nobody gets IN who shouldn't), not a security
> hole, but it is exactly the mock/production divergence this project's own
> testing boundary exists to prevent, and it had no test coverage —
> `rpc.test.ts`, `joinWindows.test.ts` and `notificationLifecycle.test.ts`
> only ever toggled `enabled` directly, never `rollout`. Fixed by pointing
> all three at the existing `flagOnForMe()` mock helper (already correct,
> already used by `requestMentorRole`/`quoteRemainingChapters`); the
> now-dead raw `lateJoinFlagOn()` was deleted, and `notificationRetentionOn()`
> stays but is documented as belonging ONLY to `purgeOldNotifications`,
> which correctly has no per-user recipient to resolve against. Five new
> tests pin the fix (`joinWindows.test.ts` ×3, `notificationLifecycle.test.ts`
> ×2), each proven to fail against the code as it stood before the fix.
>
> **Migrations 126–131 — money bands, reliability, publishing restriction,
> replacement/standby, and email+password login — reviewed and four bugs
> fixed same day.** Full narratives for these five migrations are still
> owed here (a documentation gap, not a code gap — the Scale table above is
> accurate); this is the review record until they're written.
>
> ⚠️  **Real refund-idempotency gap, both HIGH severity.**
> `respond_to_schedule_change` (127) and `respond_to_replacement` (130) both
> checked "does a refund already exist for this order" and then inserted
> one, with no lock between the check and the insert. Two concurrent calls
> — a double-click, or a client retry after a timeout that actually
> succeeded server-side — can both pass the check before either commits,
> producing two refund rows and double-crediting `refunded_paise`. This is
> rule 2 itself ("every money mutation is idempotent"), not a stylistic
> gap. Fixed by locking the order row (`for update`) before the check, the
> same pattern `release_split_payout` already used correctly in the same
> file — the second caller now blocks and sees the first caller's refund
> rather than racing it. The mock cannot exhibit or test this: it has no
> concept of concurrent transactions, so `respond_to_schedule_change`'s
> existing "answering twice does not refund twice" test (`rpc.test.ts`)
> already covered the sequential case correctly — this fix is real-Postgres
> concurrency safety on top of logic that was already right.
>
> ⚠️  **`respond_to_replacement` moved money and never wrote an audit_log
> row** — its sibling `respond_to_schedule_change` audits its own refund;
> this path was silently exempt from rule 6. Fixed.
>
> ⚠️  **A page leaked the flag mechanism, and the scanner that should have
> caught it didn't.** `/vocational` rendered "The product gate is on, but
> no vocational vertical has been enabled by operations yet." when
> `enableVocationalLearning` was on with zero active verticals — exactly
> the internal-vocabulary leak the whole copy sweep exists to remove, missed
> because `scripts/copy-scan.mjs`'s patterns didn't cover "product gate" /
> "enabled by operations" phrasing. Fixed the copy AND the scanner, so this
> phrasing class is caught going forward.
>
> ⚠️  **Password auth wasn't fail-closed at the code level, only in the
> UI.** `enableEmailPasswordLogin` hid the password FIELD in `LoginForm`,
> but `signInWithPassword`/`signUpWithPassword`/`sendPasswordReset`/
> `updatePassword` in `src/lib/auth/browser.ts` had no idea the flag
> existed — calling one directly (devtools, or a future caller that forgot
> to check first) still worked. Fixed by making every one of the four take
> the caller's already-server-checked flag value as a parameter and refuse
> before ever constructing a Supabase client. This does NOT close the
> other door: Supabase Auth has no notion of this app's `feature_flags`
> table, so if the Supabase PROJECT's own Email provider is ever switched
> on, a request straight to Supabase's REST API succeeds regardless of
> anything this app checks — the only true kill switch for that is the
> Supabase dashboard's own provider toggle, which stays off until this
> flag is meant to be live (see the honest caveats below). New test:
> `src/lib/auth/browser.test.ts`, proving `createBrowserClient` is never
> even constructed when the flag is off, for all four functions.
>
> **Sprint 8 still open — one item, and it is not code:** **J4, the E2E
> against real Postgres.** 62 triggers and 143 policies have never
> executed. It needs a QA Supabase project.
>
> **Sprint 7 still open:**
>
> 1. **The gateway handoff** — two honest stubs needing live Razorpay
>    credentials. Nothing can move money end to end until they land. This
>    is now the single largest gap.
> 2. Phase C leftovers: multi-seat picker, tranche timeline, and screens
>    for scheduling, cancellation and materials.
> 3. Phase E remainder: axe accessibility pass, backups with a tested
>    restore.
>
> §12 has the full list; §14 says what to do next and in what order.

### Anyone can teach or learn anything — how, without breaking the gate

A **vertical** is a curated track the platform has decided to operate:
flag-gated, RLS-enforced, dormant ones absent from the payload entirely.
A **topic** is free text somebody typed.

Collapsing the two is what made "I want help with pointers in C"
unsayable; opening the verticals instead would have broken the
dormant-vertical guarantee. Migration 026 separates them, adds an
**enabled `general` vertical** as the open track, and lets anyone create a
topic with no admin, flag or approval in the loop.

**Nothing dormant was opened.** GATE, gym and dietician are exactly as
unreachable as before.

**Purpose:** this is the document to hand to whoever writes the next
specification. It supersedes `docs/HANDOVER.md` entirely. Where something is
*unproven* rather than merely *unfinished*, it says so — that distinction
matters more than any total here.

---

## 0. Read this first

The strategic direction changed mid-build. The Sprint 4 spec recommended a
free pilot before payments; the owner decided to **build everything now and
gate it with feature flags**, because the mock driver is a first-class
deliverable and the codebase must be prod-deployable with infra ready.
That decision is implemented: payments, escrow, refunds, payouts and
invoices all exist, all **default OFF**, and an admin turns them on at
runtime from `/admin/flags` with no deploy.

**The caveat that overrode every "done" below has changed — read this
carefully, because it is easy to over-read in either direction:**

> **Every migration now executes against real Postgres. 178 of 178.**
> `npm run db:pglite` runs the whole chain in about forty seconds using
> PGlite — Postgres itself compiled to WebAssembly, in-process. No Docker, no
> cloud project, no credentials. The claim that this was impossible locally
> was simply wrong, and it stood for 168 migrations.
>
> It produces **211 tables, 725+ functions, 307 policies, 109 triggers**, and
> the plpgsql bodies compile rather than merely parse.
>
> **AND THE WHOLE APP NOW RUNS ON IT.** `DB_DRIVER=pglite` (2 Sep 2026) puts
> that same database behind the real UI and the real API — see
> `src/lib/db/pglite/`. `.rpc()` becomes one generic
> `select * from public.fn(…)` against the REAL functions, replacing the
> 16,577 lines of `mock/rpc.ts` reimplementation. `mock/rpc.ts` is NOT
> deleted: `mock` stays the documented offline default, so a wrong compiler
> in the bridge cannot break what works today.
>
> **APPLYING A MIGRATION STILL PROVES NOTHING ABOUT ITS BODY, and that gap
> cost a deploy-blocker.** `create function` validates plpgsql syntactically
> and never resolves relations, so `feature_flags_for_current_user` — the
> only function `src/lib/config/flags.ts` calls — shipped in 164 with a
> self-referencing CTE and no `recursive`, raised `42P01` on EVERY call, and
> survived every check here. On real Postgres every flag read would have
> failed, `getConfig()` fails closed, and **every gated feature in the
> product would have appeared switched off** while the admin console showed
> them on. Fixed in 169.
>
> **AND THERE WAS A SECOND ONE OF EXACTLY THAT CLASS, found the first time
> the real UI was driven against real Postgres (3 Sep 2026).** `list_questions`
> (065) is `returns table (id uuid, …)`, which makes `id` an OUTPUT PARAMETER
> name — so its two unqualified `from public.sessions where id = p_session_id`
> tests were ambiguous and the function raised
> `column reference "id" is ambiguous` on **every** call. `discovery.ts` calls
> it to render the questions panel, so `assertOk` threw and
> **`GET /sessions/<id>` answered 500 for every visitor**: no learner could
> open a class, and pre-join questions — the "ask before you pay" mechanic —
> were entirely unreachable. Fixed in **170**; the class page went 500 → 200.
>
> ⚠️  **The lesson is now twice-proven and should be treated as a rule: a
> migration applying cleanly says nothing about whether its functions can
> run, and `DB_DRIVER=mock` cannot tell you either, because it reimplements
> the RPCs in TypeScript where there is no SQL scope to be ambiguous about.
> Only `DB_DRIVER=pglite` sees this class of defect.**
>
> Two permanent sweeps now CALL functions rather than
> defining them: `src/lib/db/pglite/functions.test.ts` invokes **all 609**
> (87 zero-arg + 522 with type-directed synthetic arguments) and classifies
> failures by SQLSTATE, because most of these functions *should* refuse most
> callers and a test that flagged every exception would be switched off in a
> day.
>
> **The first run found 16 defects, every one of which would have broken a
> deploy**, and not one was reachable by any offline tool: a function called
> eight times and defined nowhere (the deploy died at migration 28 of 168 and
> cascaded into ~50 more), a two-argument overload defined 83 migrations
> after its first caller, three CHECK violations on seeded flag rows, a NOT
> NULL omitted three migrations after it was added, a column read one
> migration before it exists, four syntax errors *inside* plpgsql bodies
> which `verify:sql` cannot see because libpg_query treats `$$…$$` as opaque,
> and an unqualified column name that bound to the wrong table.
>
> `npm run test:db` then runs 12 Gherkin scenarios against that database with
> the session dropped to `authenticated`, so RLS is evaluated by the engine.
> Migrations 162 and 167 are now demonstrated rather than argued.

**What this does NOT mean:**

> - **PGlite is single-connection.** Nothing about concurrency, pooling or
>   lock contention is proven. Migration 168's campaign race is reasoned, not
>   demonstrated. The `pglite` DRIVER makes this sharper, not softer: every
>   request serialises through one promise chain, so the bridge is
>   deliberately serial. Correct, and slower than the mock — it is for
>   verification, not for load.
> - **There is still no PostgREST and no GoTrue.** The bridge compiles the
>   query builder itself, so column projection is that compiler's behaviour
>   and not PostgREST's, and identity remains the `mock_uid` cookie. The
>   AUTHORISATION is genuinely Postgres; the AUTHENTICATION is still a shim.
> - **`auth.uid()`, `auth.jwt()`, `auth.users` and `storage.buckets` are
>   shims** in `scripts/pglite-shim.mjs`. Where they differ from Supabase's
>   own, a passing run measured the shim. That is a real limit and it has
>   already bitten once: the shim's `auth.users` was missing
>   `raw_user_meta_data`, which migration 005's trigger reads.
> - **Table privileges are granted by the harness**, because Supabase grants
>   them to `authenticated` and relies on RLS for row filtering. Getting this
>   wrong made every query fail with `permission denied` *before* a policy was
>   consulted — which would have passed a "no rows come back" assertion for
>   entirely the wrong reason.
> - **Still no connected QA run.** `SUPABASE_DB_URL_QA` is unset, and the
>   real Supabase auth/REST surface is untested. See §15. The gate moved from
>   "the SQL has never run" to "the SQL runs; Supabase-specific behaviour and
>   concurrency are unverified" — a much smaller gate, and not an absent one.

---

## 1. Scale

| | Count | Change since 1 Aug |
|---|---|---|
| Migrations | **305** files, numbered through 308 | +287 (020–308) — measured from the tree 27 Nov 2026; the QA rollout state is recorded separately, never inferred from this count |
| Tables | **279** (RLS enabled on every table; those added 26 Sep–7 Oct — personalization, promote channels and insights, in-app calls, demand signals, AI understanding — each assert it in their own migration, with read-only policies and every write through a function) | +222 |
| DB functions | **1,227** | +1,075 |
| RLS policies | **374** | +287 |
| Triggers | **163** | +116 |
| API route files | **335** + 1 non-API route handler (`/auth/callback`) | +264 |
| Pages | **141** | +118 (`/privacy` 29 Sep; `/sales` + two children, 30 Sep; `/admin/promotion-channels` and `/settings/calls` 3 Oct; `/admin/promotion-channels/facts` 6 Oct) |
| TypeScript files / lines | **1,441 / 258,361** | +1,222 / +222,626 |
| Unit tests | **3,805 passing, 0 failing**, 2 skipped (the opt-in recommendation eval and its holdout, `RUN_REC_EVAL=1`) — 282 files | measured 27 Nov 2026 |
| UI journeys | **65** (Playwright, UI → API → real Postgres) | new 4–6 Sep 2026 |
| Gherkin smoke | **8 scenarios / 41 steps** on `pglite` — was recorded as "blocked on Supabase credentials" and never was | corrected 6 Sep 2026 |
| Gherkin scenarios | **338 across 42 files** (tagged `@spec` — a specification, not a backlog) | +207 / +26 |
| Regression rules registered | **~476** (see `tests/REGRESSION.md`'s own tally — nothing here enforces this number against it) | +448 |
| Mock CSV tables seeded | **268** | +214 |

---

## 2. Architecture

Single Next.js 15 project (App Router, React 18, TypeScript strict),
Tailwind, Postgres via Supabase, Render. Server components by default.

### Nine portability seams — ESLint fails the build on violation

| Seam | Location | Status |
|---|---|---|
| Data | `src/lib/db/client.ts` | built |
| Auth | `src/lib/auth/*` | built |
| Storage | `src/lib/storage/*` | built (private bucket, signed URLs) |
| SMS / OTP | `src/lib/otp/provider.ts` | built (dry-run default) |
| **Payments** | `src/lib/payments/*` | **built** (mock aggregator + Razorpay) |
| **Errors** | `src/lib/observability/errors.ts` | **built**, no vendor — correlation id + PII redaction |
| Analytics | `src/lib/analytics/events.ts` | built (PostHog; needs a key, not code) |
| **Live room** | `src/lib/live/*` | **built** — in-product room works offline; `LIVE_PROVIDER=jitsi` for video |
| AI | `src/lib/ai/*` | not built, not yet needed |

### Data access

```
route handler / page / service
        │  store()  ·  serviceStore()
        ▼
src/lib/db/index.ts   facade: .identity .config .audit .notifications
        │                     .campaigns .mentors .verification .otp
        │                     .sessions .scheduling .waitlist .safety .payments
        ▼
src/lib/db/repositories/*   snake_case rows → camelCase domain types
        ▼
src/lib/db/client.ts  ── DB_DRIVER=supabase ──▶ Supabase + RLS
                      └─ DB_DRIVER=mock ─────▶ src/lib/db/mock/ (CSV-backed)
```

Nothing above `src/lib/db` sees a query builder, a vendor type, or a
snake_case column. `serviceStore()` bypasses RLS in exactly two documented
places: the notification service and the scheduled sweep.

**One implementation, not two adapters.** Repositories are written once
against the Supabase-shaped client; the *client* swaps underneath. Half the
surface to keep in sync, and no risk of mock and real drifting apart.

### Code size by area

| Area | Files | Lines |
|---|---|---|
| `src/lib/db` | 33 | 10,252 |
| `src/app` | 102 | 6,116 |
| `src/lib/payments` | 10 | 1,427 |
| `src/lib/api` | 5 | 801 |
| `src/lib/notifications` | 8 | 639 |
| `src/components` | 7 | 536 |
| `src/lib/mentors` | 4 | 535 |
| `src/lib/auth` | 5 | 490 |
| `src/lib/sessions` | 2 | 430 |
| `src/lib/campaigns` | 1 | 274 |
| `src/lib/storage` | 5 | 248 |
| `src/lib/otp` | 3 | 220 |
| `src/lib/analytics` | 2 | 205 |
| `src/lib/config` | 2 | 151 |
| `src/lib/verification` | 1 | 147 |
| `src/lib/disputes` | 1 | 133 |

---

## 3. The database

| Migration | Tables added | Fns | Pol | Trg |
|---|---|---|---|---|
| 001 extensions | — | 0 | 0 | 0 |
| 002 identity | `profiles`, `role_memberships`, `learner_profiles`, `learner_interests`, `mentor_profiles`, `admin_profiles` | 0 | 0 | 0 |
| 003 platform config | `verticals`, `feature_flags`, `flag_audit`, `admin_email_domains` | 0 | 0 | 0 |
| 004 audit | `audit_log` | 1 | 0 | 2 |
| 005 functions/triggers | — | 8 | 0 | 8 |
| 006 RLS | — | 0 | 15 | 0 |
| 007 RPCs | — | 6 | 0 | 0 |
| 008 notifications | `notification_log`, `notification_preferences` | 0 | 2 | 2 |
| 009 notification read state | — | 1 | 1 | 1 |
| 010 campaigns | `campaigns`, `campaign_members`, `campaign_invites` | 5 | 9 | 4 |
| 011 verification | `verification_submissions`, `verification_documents` | 2 | 4 | 1 |
| 012 mentor public profile | `mentor_profile_links` | 5 | 4 | 3 |
| 013 phone verification | `phone_verifications` | 2 | 1 | 0 |
| 014 sessions | `sessions`, `session_participants`, `session_ratings` | 8 | 10 | 6 |
| 015 scheduling | `session_schedule_changes` | 9 | 1 | 2 |
| 016 waitlist | `session_waitlist` | 5 | 3 | 1 |
| 017 safety | `safety_reports`, `user_blocks` | 4 | 3 | 2 |
| 018 materials + consent | `session_deliverables`, `session_materials`, `policy_versions`, `policy_acceptances`, `deletion_requests` | 4 | 10 | 2 |
| 019 payments | `payout_accounts`, `payment_orders`, `payment_events`, `refunds`, `payouts`, `invoice_series`, `invoices`, `credit_notes` | 8 | 8 | 6 |
| 020 disputes + chargebacks | `dispute_settings`, `session_disputes`, `dispute_votes`, `chargebacks`, `recovery_cases` | 10 | 5 | 3 |
| 021 tax + reconciliation | `tax_identity`, `tax_rates`, `tds_ledger`, `reconciliation_runs`, `reconciliation_discrepancies` | 10 | 5 | 0 |
| 022 refund policies | `refund_policies`, `refund_policy_settings`, `user_policy_overrides`, `session_refund_policy`, `order_refund_policy` | 7 | 5 | 3 |
| 023 admin scopes | `admin_scopes` | 11 | 1 | 1 |
| 024 payer + seats | `order_beneficiaries`, `payment_requests` | 9 | 2 | 1 |
| 025 recovery + follows | `account_recovery_requests`, `mentor_follows` | 11 | 4 | 0 |
| 026 credentials + topics | `mentor_credentials`, `topics`, `mentor_topics`, `learner_topics`, `session_topics` | 13 | 5 | 5 |
| 027 auto-refund + statement + deletion | `mentor_annual_statements` | 6 | 2 | 1 |
| 028 Phase D | `session_questions`, `question_votes`, `certificates`, `referral_settings`, `referral_codes`, `referrals`, `session_recordings`, `volume_tiers`, `session_co_mentors` | 12 | 10 | 2 |
| 029 live delivery | `session_chapters`, `order_chapters`, `chapter_join_requests`, `chapter_request_items`, `live_rooms`, `live_attendance`, `chat_settings`, `chat_messages`, `live_pulse` | 12 | 12 | 0 |
| 030 Phase G | `review_reports`, `commitment_settings`, `identity_flags` | 10 | 3 | 3 |
| 031 tiers + co-teaching | `session_price_state`, `tier_credits` | 7 | 3 | 1 |
| 032 Phase I | `topic_creator_state`, `topic_follows`, `session_series`, `series_enrolments`, `fee_refund_policy` | 11 | 5 | 0 |
| 033 shared rate limits | `rate_limit_hits` | 2 | 1 | 0 |
| 034 audience-aware flags + usernames | `feature_flag_user_overrides` | 4 | 1 | 0 |
| 035 support centre | `support_conversations`, `support_messages`, `support_faqs` | 3 | 4 | 0 |
| 036 co-teaching lifecycle | — | 5 | 0 | 1 |
| 037 institutions + cohorts | `institutions`, `institution_admins`, `cohorts`, `cohort_members`, `cohort_sessions` | 14 | 8 | 1 |
| 038 release console | — | 1 | 0 | 0 |
| 039 flag audience follows master | — | 1 | 0 | 0 |
| 040 tranche release fix | — | 3 | 0 | 0 |
| 041 phone sign-in | `phone_signin_challenges` | 2 | 0 | 0 |
| 042 live provider fallback | — | 0 | 0 | 0 |
| 043 late join windows | `session_join_windows`, `session_join_requests` | 4 | 2 | 0 |
| 044 flag console backfill | — | 0 | 0 | 0 |
| 045 recording captions | — | 2 | 0 | 0 |
| 046 guest email delivery status | — | 0 | 1 | 0 |
| 047 live room integrity | `live_room_open_leases` | 9 | 1 | 0 |
| 048 recording upload integrity | `session_recording_uploads` | 5 | 1 | 0 |
| 049 support email integrity | — | 1 | 0 | 0 |
| 050 feature metadata alignment | — | 0 | 0 | 0 |
| 051 support email webhooks | `support_email_webhook_events` | 3 | 1 | 0 |
| 052 partner advisory | `advisory_requests` | 7 | 1 | 1 |
| 053 recording continuity + captions | `recording_playback_progress`, `recording_caption_tracks` | 3 | 2 | 0 |
| 054 native insights + engagement flags | `product_events` | 2 | 1 | 0 |
| 055 institution/LMS connectors | `institution_integrations`, `integration_outbox` | 9 | 2 | 5 |
| 056 private cohort spaces | `cohort_posts`, `cohort_post_replies`, `cohort_notes` | 7 | 3 | 0 |
| 057 resilient experience release controls | — | 0 | 0 | 0 |
| 058 precise cross-device playback resume | — | 1 | 0 | 0 |
| 059 analytics retention + privacy backstop | `analytics_settings` | 4 | 1 | 0 |
| 060 connector endpoint security | — | 3 | 0 | 2 |
| 061 native v9 hardening | — | 3 | 0 | 1 |
| 062 collaborative code pads + opt-in leaderboard | — | 4 | 0 | 0 |
| 063 partner language + support copy | — | 0 | 0 | 0 |
| 064 offline HTML cache hardening | — | 0 | 0 | 0 |
| 065–106 ("V10–V16", 42 migrations) | 48 tables across learning circles, credentials/DigiLocker, payout onboarding, offline consulting, smart discovery, assessments, low-cost channels, RealtimeKit media, expertise modes, research studies, runtime terminology + relevance, install/onboarding/seasonal | 161 | 89 | 27 |
| 107 platform fee configuration | `platform_fee_rates` | 4 | 1 | 0 |
| 108 enrolment capacity race | — | 2 | 0 | 1 |
| 109 partner feed privacy + liquidity | — | 2 | 0 | 0 |
| 110 standing search-to-pool requests | `pool_match_participants`, `pool_request_settings` | 8 | 3 | 0 |

### 162–163 — the sweep that had never run, and what it cost

`expire_lapsed_credit` shipped in 159 with nothing calling it. Wiring it onto
the campaign sweep and then **actually running it** surfaced two money bugs,
neither visible by reading the SQL:

1. `credit_balance` already excludes a lapsed positive entry, so the negative
   `expiry` entry the sweep posted was subtracted a second time. ₹500 of
   unrelated live credit became ₹200.
2. The "already expired?" guard compared `e.source_refund_id =
   l.source_refund_id` while the insert wrote `null`. Where the source entry
   had a refund id that is `null = uuid` → NULL → never true, so every sweep
   posted another negative entry — on an endpoint documented "safe to run as
   often as you like".

Both are the same shortcut: deciding *have I done this already?* by looking
for a row that **resembles** what the function would have written. Rule 2
keys money on an id; a resemblance can fail to match or match the wrong row.
163 replaces it with `expires_entry_id`, a unique partial index and a CHECK,
so idempotency is a constraint rather than a predicate somebody has to get
right.

It had never executed anywhere because **no `CRON_SECRET` was ever set**, so
the endpoint correctly failed closed — the guard that protects the sweep is
also what hid it. A local development secret is now in `.env.local`, and
`npm run probe:credit-expiry` plants a lapsed entry and asserts the balance
across two sweeps against the live server.

162 is the other half: `cohort_refundable_orders`, the security-definer
projection that lets institution staff see what they may return.
`payment_orders_party_read` grants select to the learner, the class's mentor
and admins — cohort staff are none of those, so listing those orders by
reading the table returns zero rows against real Postgres while passing
perfectly on the mock driver, which has no RLS to enforce. 157 gave
institutions `institution_request_refund` in the first place and nothing could
call it for exactly this reason.

Also closed here: `enablePartnerInitiatedRefunds` and
`enableInstitutionInitiatedRefunds` were enforced only in the JSX that hid the
buttons. Both endpoints now check their own rung, and the probes assert the
refusal *before* the success — a guard nobody has watched refuse has not been
tested.

### 052–064 ("v9") — a second contractor delivery, and the crash it shipped with

Full narrative and every fix is in §0's own account, not repeated here. In
one line: additive and non-suppressing (verified six independent ways),
but the delivered `cohortSpaceMutationSchema` crashed the entire
application at module-load time — not just the cohort feature — because
`z.discriminatedUnion` cannot accept a `.superRefine()`-wrapped member.
Fixed, along with a real advisory self-dealing bypass, an app-layer-only
"database guard" that wasn't in the database, a missing audit row on
decline, six hardcoded rebrand strings, and six `typecheck` errors the
vendor's syntax-only scan never caught. All five non-advisory feature
areas (recording continuity, live reconnect, offline+connectors, native
analytics, cohort spaces) were independently reviewed and held up clean.

### 036 — a co-mentor can answer

031 gave a co-mentor a share of the money and **no way to agree to it**.
`add_co_mentor` wrote a row carrying `accepted_at` and nothing in the schema
ever set it, and `release_split_payout` filtered on `declined_at is null` —
which is true of an invitation nobody has seen. So a stranger was paid a
share of a session they never agreed to teach.

> **An unanswered invitation now BLOCKS the release.** Two failures were
> reachable and they pull in opposite directions: pay somebody who never
> agreed, or exclude them and hand 100% to the lead after they actually
> taught. Neither is a default worth picking, so the migration refuses to
> pick one — money does not move while who is owed it is unknown.
>
> The guard is a **trigger on `payouts`**, not a line inside one function.
> There are two release paths and there may be a third; a guard living in the
> caller protects only the callers somebody remembered.
>
> The lead can withdraw an unanswered invitation, because without that the
> guard would be a deadlock instead of a decision. Once accepted it cannot be
> withdrawn — that is an agreement about money, and deleting it is the lead
> choosing to keep somebody else's share.

### 037 — institutions and cohorts

A college or coaching centre running its own students as a group: one
roster, its own classes, its own staff administering it.

> **An institution admin is a MEMBERSHIP, not a platform role.** The obvious
> move is a fourth role next to learner / mentor / admin, and it is the wrong
> one. `admin` here means internal staff, protected by three
> database-enforced conditions a college registrar must never satisfy. And a
> role is global — it would say "this person administers institutions" when
> what is true is "this person administers THIS institution". Authority
> scoped to a row is what a membership table expresses and a column cannot.
> The identity model is untouched.
>
> **A cohort never holds money and cannot enrol anybody into a paid class.**
> This is the load-bearing constraint. There is no cohort balance, no
> institution wallet and no bulk-purchase call, because any of them would put
> the platform between a payer and a beneficiary — the one thing the payments
> design exists to avoid (rule 10, regulatory rather than preference).
> Membership grants **visibility, never liability**: an institution can put a
> class in front of forty students, and each still buys their own seat with
> their own refund terms frozen onto their own order.
>
> **Being added to a cohort requires acceptance**, the same lesson as 036. A
> roster shows your name to everybody else on it, so being placed on one
> unasked is a disclosure somebody else made about you. Invited members are
> invisible to peers until they accept; only administrators see who has not
> answered.

### 038 — the release console

Releasing a mentor's money had no screen and no way to find the work.
`release_payout` has existed since 019 and the endpoint since Sprint 5, both
requiring an **order id** — and nothing listed held orders, so paying a
mentor meant reading an id out of the database by hand.

`/admin/queue` did not cover it deliberately: that queue is exceptions.
Releasing a delivered milestone is **routine**, and routine work with no
console is how mentors end up waiting on money nobody is tracking.

The projection is read-only and computes no entitlement — there is no
`canRelease` field. Whether money may move stays in `release_payout`, which
re-derives all of it. A precomputed verdict would be a second implementation
of the payout rules, and the one that drifted would be the list.

### 039 — the flag that would not switch on

See §11. This is the most serious bug found in the project so far.

### 034 — flags stop being a single boolean

`enabled` becomes the emergency master switch, and beneath it sit
per-audience switches (learner / mentor / anonymous) plus explicit per-user
overrides in a table with a reason on every row.

> **A user override never bypasses a disabled master switch.** The
> evaluation order is master → user override → role, and the first step can
> only ever turn things off. That is the correct direction: the emergency
> stop has to be an emergency stop, or it is just another setting.

Also adds `profiles.username` — case-insensitively unique, format-checked —
so targeting an override at a person does not mean pasting UUIDs.

### 035 — the support centre

Conversations, messages and a keyword-matched FAQ. Two decisions worth
keeping:

**A guest can open a conversation.** Being unable to sign in is one of the
commonest reasons to contact support, so the schema requires
`user_id is not null or guest_email is not null` rather than demanding an
account. The help page and the contact form are both readable signed out;
only the thread view needs a session, because a typed email address is not
proof of identity and treating it as one would let anybody read anybody's
support thread by guessing.

**The assistant is deterministic, not generative.** It matches keywords
against FAQ rows an admin wrote and can only ever return that text. A bot
message is labelled as a bot message — somebody deciding whether their
refund question was actually understood needs to know whether a human read
it.

### What 030–033 refuse to do, and why

**A mentor withdrawal is not a cancellation.** Three things make it
different, and all three are asserted rather than commented: full refunds
(non-delivery, so no tier is consulted), **no abandonment flag**, and the
pool returns to `open_to_mentors` with its members intact. Flagging an
honest early exit teaches mentors to hang on and no-show instead, which is
strictly worse for the learners; destroying the pool punishes them for
somebody else's decision. Refused once any milestone is delivered — at that
point value has changed hands and it is a cancellation with a computed
refund.

**Volume tiers ratchet down only.** Crossing a rung lowers the price for
everyone and credits the difference back as real refunds, visible on the
learner's payments page. Falling back below the threshold does **not** raise
it: nobody is ever asked for more than they committed to. The effective
price is *recorded*, not recomputed from headcount — deriving it would mean
a withdrawal silently raised the price for everybody still enrolled.

**Co-teaching splits per order AND per share.** This touches
`release_payout`, the function that carried the worst bug in this project —
it counted prior payouts per *session* instead of per *order*, so a pooled
session paid the mentor for one learner in five. Every guard in the split
path is written against **re-running** it: prior payouts summed per order,
`failed` included so a retry cannot double-pay, and the rounding remainder
given to the lead so no paise is left in no account. The test exercises
five orders, two mentors, released twice.

**Merging topics unions followers.** Four on the source, six on the target,
two on both is **eight**, not ten. The old slug survives as a `merged`
redirect rather than 404ing, and blocking a topic removes it from discovery
while sessions already carrying it keep running — a topic is a label, and
withdrawing the label must not cancel a paid session.

**Non-delivery reverses the platform fee**, and cannot be configured
otherwise: `reverse_on_non_delivery = true` is a CHECK constraint. We
delivered nothing either, and keeping it is the same argument that made
"non-refundable on cancellation" unacceptable. A unit test scans the source
and fails the build if a fee or tax rate appears as a literal.

**Rate limiting spans instances.** In-process counters on three Render
instances triple every limit and reset on deploy — for the recovery
endpoint, that turns a phone-number oracle's cap into three times what it
reads. The Postgres limiter is the authority and **fails closed**; the
in-process one is kept in front of it and **fails open**. Those directions
are opposite deliberately: the cheap filter must never break a page, and the
real limit must never silently stop applying.

### What 029 refuses to do, and why

**A room reference is not a join URL.** `live_rooms.room_ref` is opaque, in
exactly the way `payout_accounts.gateway_account_ref` is. The live seam
mints a signed, expiring URL for one named person on each request, with the
user id inside the signature — so forwarding a link does not work. A stored
URL outlives the permission that issued it, and a leaked webinar link is a
stranger in a room of named people, some of them minors.

**Attendance is time present, not page opened.** `live_heartbeat`
accumulates in capped increments (a two-hour gap is a closed laptop, not
attention), and `close_live_room` marks present only those above a share of
the session. Somebody who dropped in for ninety seconds did not attend —
and marking them present would earn them a certificate and qualify a
referral.

**A chapter total is computed, never accepted.** The request body carries
chapter ids and has no amount field. An id outside the session refuses the
**whole** quote: a partial one charges for less than the learner asked for
and surfaces after the session instead of before it.

**Chat is three switches, not one.** A mentor mid-lecture wants the backlog
visible with nothing new arriving; turning chat off hides what has already
been said, including their own answers. Four distinct refusal codes, each
with its own sentence, because a message that silently vanishes reads as a
broken product and gets asked about out loud in the same room.

**The pulse is one signal per person, and carries no names.** A counter
would let one learner tapping "too fast" ten times outvote nine who are
fine. And a learner will not admit to being lost if the person grading them
can see who said it — so `live_pulse` is readable only by its own author,
and the mentor reads `pulse_summary`, which returns counts.

### What 028 refuses to do, and why

**A certificate is issued from `attended`, never from enrolment.** A
certificate for a session somebody paid for but never turned up to is a
lie the platform printed, and the person shows it to a third party who has
no way to check our reasoning. Idempotent by `unique (session_id,
learner_id)`, so re-running after a late attendance correction issues only
the new ones, and immutable by trigger once issued.

**A referral qualifies on attendance, never on signup.** Paying for
signups rewards creating accounts — farmable with an email generator.
Paying for attendance rewards bringing somebody who actually turns up.
`no_self_referral` is a CHECK and `referred_id` is UNIQUE, so one person
is referred once, by one person, at the database rather than in a service.

**Search returns its own ranking reasons.** `rank_reasons text[]` is part
of the row, not a log line, because F12 is not satisfied by a ranking that
could in principle be explained. Dormant verticals are absent rather than
deprioritised — the projection joins `verticals` on `enabled = true`, so
no query string reaches one.

**Anonymity is applied in the projection.** RLS grants whole rows and
cannot blank a column, so reading `session_questions` directly would
expose `asked_by` on every anonymous question. Only `list_questions` reads
that table, and it nulls both the name and the id — the id matters as much,
because a mentor holding the roster can map one to the other.

### 027 closes F21 — the refund that never fired

`detect_session_outcomes` marked sessions `not_held` and `mentor_no_show`
on schedule, and stopped there. `auto_refund_session` existed, was
correct, and **had no caller**. Learners whose session never happened kept
a state change and no money back.

```sql
-- ⚠️  F21. The line that was missing. Detecting non-delivery and not
--     refunding it is the gap between a policy and a product.
v_result := public.auto_refund_session(r.id);
```

The mandatory-full-refund floor in 022 was therefore also unreachable in
practice: it constrained a policy nothing invoked. Both are now live, and
the sweep reports `orders_refunded` so a zero is visible rather than
assumed.

### 020 also fixes a correctness bug in 019

`release_payout` counted a mentor's prior payouts **per session**:

```sql
where session_id = ... and mentor_id = ...
```

A pooled session has **one order per learner**. Five learners at ₹600 is
five ₹600 orders on one session, so releasing the first made `v_paid_out`
₹600 for every remaining order, and orders two through five each computed
`600 − 0 − 600 = 0` and raised `CONFLICT: nothing left to release`.

**The mentor could be paid for exactly one learner in any group**, and it
surfaced as a conflict rather than a bug. Group mentoring is the entire
product; the first paid pool would have hit it.

020 adds `payouts.order_id` and counts against that instead — including
`failed` payouts, whose amount is still attributable and will be retried,
so re-releasing would double-pay. Pinned by
`src/lib/db/mock/rpc.test.ts` → "pays the mentor for every learner".

---

## 4. Rules enforced by the database, not application code

**None has ever executed.** Application checks exist for good error
messages; these are the backstop when a caller bypasses them.

### Identity and access
- Audit log append-only (trigger rejects UPDATE and DELETE)
- Admin requires internal staff + allowlisted email + a *different* granter
- `active_role` cookie is a hint; guards re-validate every request
- Approval **adds** the mentor role; never replaces the learner one
- One verified phone per person (partial unique index)

### Trust and credentials
- `verified_title` immutable once set; `display_title` pinned to it
- Serving-government approval refused without an explicit acknowledgement
- An admin cannot review their own submission
- One open verification application per person
- Unverified mentor cannot accept a campaign or publish a session

### The invite mechanic
- Per-learner price locks when a mentor accepts
- Dormant verticals cannot back a campaign
- Joining a pool twice cannot double the pot (composite PK)
- A free campaign must carry a zero money marker (headcount is its gate)
- One notification per `(user, event, entity)` — the idempotency guarantee

### Delivery
- Session state transitions enforced by a transition table trigger
- A session cannot complete before it starts
- Only the mentor may mark attendance
- A rating requires a **completed** session and **recorded attendance**
- A mentor cannot rate their own session
- Mentor statistics are **derived by trigger**, never incremented
- At most one active waitlist offer per session (partial unique index)
- Reschedule capped at 2; a completed session's schedule is immutable

### Safety
- A block prevents enrolment even by direct URL (trigger on enrolment)
- A report requires participation in the session
- Three upheld reports in 90 days suspends the mentor, same transaction

### Money
- `platform_fee_paise + mentor_amount_paise = amount_paise` (CHECK)
- Refund never exceeds the amount taken (CHECK)
- One payment event id processes money once (UNIQUE — the guarantee)
- Payment events are append-only
- Invoices and credit notes are immutable once issued
- Invoice numbers gapless per financial year (series row lock, not `max()+1`)
- Payout requires held funds + delivered session + cleared KYC
- No bank account number or PAN can be stored (trigger pattern-refuses both)
- A payout is counted **per order**, so a pooled session pays for every
  learner and never twice for the same one
- A dispute holds **only its own tranche**; an earlier released tranche is
  never clawed back
- An admin who is a party to a session **cannot resolve its dispute**
  (`SEPARATION_OF_DUTIES`)
- A chargeback after release opens a recovery case and **holds that
  mentor's payouts** until it closes
- A chargeback is idempotent on the aggregator's id
- One TDS ledger row per payout (UNIQUE), so no double deduction
- Reconciliation writes **no** money table — the absence is the design
- **A refund policy cannot withhold money for a session that did not
  happen.** `non_delivery_bps` is pinned at 10000 by CHECK, and a trigger
  raises `NON_DELIVERY_REFUND_IS_MANDATORY` so the API can say why
- The refund terms frozen onto an order at checkout are **immutable**
- An admin **without the `finance` scope cannot release money**, resolve a
  dispute, close a recovery case or resolve a discrepancy — checked inside
  the RPC, so a route that forgets to guard still refuses
- An admin **cannot change their own scopes**
- **A seat cannot be paid for twice.** `UNIQUE(session_id, learner_id)`
  never sees a parent buying a seat for a child who already has their own
  order — a trigger on `order_beneficiaries` catches it
- A refund's payee is the **payer**, set from the order, never the caller
- **An admin account cannot be recovered** through the admin recovery path
- A recovery code is stored hashed and salted with the phone; guessing is
  capped at 5
- Following an unverified mentor is refused; a block excludes a follower
  from the notify list in both directions

### Privacy
- A recipient may only mark a notification read, nothing else
- Public mentor profile hides email and phone, 404s for unverified
- Policy acceptances are append-only

**RLS recursion note:** a policy on a table that selects from that same
table recurses infinitely in Postgres. Three `security definer` helpers
break the cycle: `is_campaign_party`, `is_verified_mentor`, `is_session_party`.

---

## 5. Money — how it works, and why

> **MONEY NEVER LANDS IN OUR ACCOUNT.** A licensed aggregator holds funds
> and splits them. The payments interface has no method that transfers to
> us and none that pays a mentor from a balance we control, because we have
> no balance. Holding learner funds without a PPI/PA licence closes a
> company; this is regulatory, not preference.

- `payment_orders` mirrors an order the **aggregator** owns
- `paid_held` means the **aggregator** holds the funds — escrow is theirs
- A split is `platform_fee_paise + mentor_amount_paise`, both settled *by*
  the aggregator to their respective destinations
- Payouts go aggregator → mentor's linked account, never through us
- We store an **opaque gateway reference** for a payout account, never an
  account number, IFSC or PAN

**Idempotency is a unique constraint, not a handler check.** Every money
movement is driven by a row in `payment_events`, unique on the aggregator's
own event id. A webhook delivered five times inserts once.

Amounts are **integer paise** everywhere. ₹99.00 is `9900`. A unit test
fails the build if a rupee float can reach a money field.

### Payment feature flags — all OFF by default

`enablePayments` · `enableEscrow` · `enablePayouts` · `enableInvoices` ·
`enableRefunds` · `enableDisputes` · `enableChargebacks` ·
`enableTaxOnInvoices` · `enableReconciliation` · `enableRefundPolicies`

`enableRefundPolicies` is the one flag that does **not** fail closed. Off
means every session behaves as **Flexible** — the most generous tier.
Everywhere else "off" means the feature is disabled; here that would mean
"no refund rules", and the safe direction for a rule about withholding
somebody's money is to not withhold it.

Admin toggles at runtime from `/admin/flags`. Verified live: with the flag
off, checkout, disputes and reconciliation all return
`403 FEATURE_DISABLED`.

### Disputes, chargebacks, tax and reconciliation (Sprint 5 §B)

**Disputes (F23).** One complaint is a complaint; a configured majority of
the *paid* learners is a dispute. The electorate is **snapshotted** when the
dispute opens, so a later withdrawal cannot turn a minority into a majority.
The window is bounded (72h, configurable) and undisputed tranches
auto-release from the cron sweep — an unbounded hold is a de-facto refusal
to pay and the fastest way to lose good mentors.

**Chargebacks.** Before release: the order becomes `charged_back` and the
seat is freed. After release: a recovery case is opened, the mentor's
payouts are held, the platform's exposure is recorded as a number on a
screen, and evidence — attendance, session state, materials, declared vs
completed milestones — is assembled **at intake**, while it still exists.

**Payout failures.** Bounded retry at 1h / 6h / 24h. A failed payout keeps
its amount attributable to the mentor and reappears in the retry batch;
once retries are exhausted it is still listed, flagged `exhausted`, so it
lands in the admin queue rather than in oblivion.

**Tax.** ⚠️ **Every rate, SAC code, TDS section and threshold in migration
021 is a PLACEHOLDER and needs a chartered accountant.** What is settled is
the *shape*: values live in `tax_rates`, effective-dated, so last year's
invoices keep last year's rate. GST is **inclusive** of the displayed price
— a learner shown ₹999 pays ₹999 and the invoice decomposes it, with the
remainder assigned to tax so taxable + tax always equals the amount charged
exactly. `src/lib/payments/tax.test.ts` scans `src/` and **fails the build**
if a rate, SAC code, TDS section or threshold appears as a literal.

**Reconciliation.** A daily comparison of our ledger against the
aggregator's, raising four discrepancy kinds: `missed_webhook`,
`phantom_order`, `amount_mismatch`, `unrecorded_refund`.

> **The job reads and reports. It never mutates money state.** There is no
> write to `payment_orders`, `payouts`, `refunds` or `invoices` anywhere in
> `run_reconciliation`, and that absence is the feature. An automated
> correction in the wrong direction turns a reporting problem into a
> financial one, silently and at scale — and the direction is exactly what
> you are least sure of when you find a mismatch. Every correction is an
> explicit admin action with a reason, and it is audited.

An unreachable gateway is a **failed run, not an empty one**: "no answer"
and "no orders" are different facts, and conflating them would raise a
phantom_order for every live order we hold.

### Refund policy tiers (Sprint 6 B1, migration 022)

Three tiers, mentor-selected, learner-visible before checkout:

| Tier | 7+ days | 48h–7 days | Under 48h | No-show |
|---|---|---|---|---|
| Flexible | 100% | 100% | 50% | 0% |
| Standard *(default)* | 100% | 50% | 0% | 0% |
| Strict | 50% | 0% | 0% | 0% |

Windows and percentages are **configuration**, effective-dated, in basis
points — the same discipline as the tax rates in 021.

> **THE FLOOR IS NOT CONFIGURABLE.** If the session did not happen the
> money goes back, whatever the tier. Mentor cancels, pool never fills,
> mentor no-show, not held, platform cancels — all 100%, always, and
> `compute_refund` checks them **before** it ever looks at the tier.
> Partial delivery is pro-rata by milestone and also skips the tier. Only
> a learner-initiated withdrawal reaches the policy at all.
>
> Keeping payment for an undelivered service is an unfair trade practice
> and it is the direct cause of the chargebacks migration 020 exists to
> clean up after. Making it a toggle would be shipping the cause of a
> problem we already shipped the cure for.

The policy is **frozen onto the order at checkout** and immutable
afterwards: the mentor can retier the session freely and existing orders
keep what was sold. An order with nothing frozen — one predating the
engine — falls back to the most generous terms.

`quoteRefund` returns the exact figure and a plain-language basis
("flexible policy, 48-168 hours before"), so a withdrawal screen can state
the amount before the confirm button rather than describing it in prose.

### Admin scopes (Sprint 6 B3, migration 023)

`admin_profiles.scopes` had existed since migration 002 and **nothing read
it** — every admin could do everything. Four scopes now, enforced inside
the security-definer RPCs:

| Scope | Covers |
|---|---|
| `verification` | mentor submissions, profile links |
| `finance` | payouts, refunds, disputes, chargebacks, recovery, reconciliation |
| `safety` | reports, blocks, suspensions |
| `platform` | feature flags, verticals, admin grants, policy overrides |

Disputes sit under `finance` deliberately: a dispute resolution decides who
keeps money. It is a financial act wearing a moderation hat.

**The migration changes nothing for any existing admin** — every current
row is moved to the full set and the column default becomes the full set.
Narrowing is an explicit, audited act. A migration that silently locked the
only admin out of half the product would be worse than the gap it closes.

`SCOPE_REQUIRED` is distinct from `FORBIDDEN` on purpose: "you are not an
admin" is a dead end; "you are, but not for this" has an obvious next step.

### Payer ≠ learner, and multi-seat (Sprint 6 B2, migration 024)

**In Indian exam prep the person paying is usually not the person
learning.** A class-12 student has no card; a parent does. Every order
until now assumed payer = learner, which meant the invoice carried the
wrong name and a refund would return to an instrument that was not the
payer's — which the gateway simply will not do.

An order now records a **payer** and one or more **beneficiaries**. The
ordinary case is one person who is both, and it stays as simple as it was.

Two capabilities follow:

- **Buy seats for other people**, up to 10 per order. Capacity is checked
  before charging, and a batch containing one already-paid seat creates
  *nothing* — a half-created order is a charge with only some of its seats.
- **Ask someone else to pay**, via a link. `/api/pay/[token]` shows the
  session, the price and the learner's display name to an unauthenticated
  caller — and nothing else. Paying requires signing in.

> The spec asked for "the payer never needs an account". What is built
> removes the *friction* rather than the identity: no registration form,
> no role choice, one passwordless step. An endpoint that minted profiles
> from unauthenticated input would be a spam vector, and a refund has to
> return to an identifiable person.

### Account recovery (Sprint 6 B4, migration 025)

Sign-in is a magic link to email and there was **no path at all** for
someone who loses it. Two routes now, deliberately different in trust:

- **Phone**, where the number is already verified on that account. Its own
  hashed code with its own attempt counter — `request_phone_otp` and
  `verify_phone_otp` both start with `auth.uid()` and recovery has no
  session, so they cannot be reused.
- **Admin**, for someone who has lost both. Requires the `platform` scope,
  at least 20 characters describing what identity evidence was checked,
  and it **refuses an admin target outright**.

> **The phone route answers identically whether or not the number belongs
> to an account** — including when the rate limit is hit. Any difference
> would make it a phone-number-to-account oracle, which is worth more to
> an attacker than the recovery itself. Verified live: the two responses
> are byte-identical, and the unknown number creates no row.

**Half-built, and it says so at the call site:** issuing the actual session
after a successful phone recovery works on the mock driver (it sets the
mock cookie) but needs `auth.admin.generateLink` against Supabase, which
has never been run. The recovery is *recorded* as completed either way, so
the audit trail is correct; the final handoff is missing.

### Follow a mentor, and learner progress (B6, B5)

Following is a demand signal and the cheapest re-engagement available —
supply is the scarce side and demand spikes on published result dates.
`mentor_published` is the **first genuinely optional notification in the
product**: it is `feed`, honours the opt-in the preferences page already
had, and says so in its own copy. Everything else is transactional because
it carries money or a commitment already made.

`/progress` is F46: completed sessions with materials and ratings,
upcoming ones with milestone status, and a suggestion. **A
declared-but-undelivered milestone stays visible** — that is what makes a
dispute answerable later. The suggestion is "more of a vertical you have
finished something in", and the page says so rather than implying a
ranking engine that does not exist.

---

## 6. Acceptance-criteria coverage — F1 to F53

47 features declared across `docs/acceptance-criteria/`, plus **six
capabilities delivered in Sprints 6 and 7 that had no feature number** and
were therefore invisible to every count. Numbered F48–F53 below.

**Counted from the rows below, 6 Aug 2026 after migrations 034–043 — 60 features:**

| Status | Count | Features |
|---|---|---|
| built | **54** | F1 F2 F4 F5 F6 F7 F8 F11 F12 F13 F14 F15 F16 F17 F18 F19 F20 F21 F22 F23 F25 F26 F27 F29 F30 F31 F32 F33 F34 F35 F36 F37 F38 F39 F40 F41 F42 F43 F45 F46 F47 F48 F49 F50 F51 F52 F53 F54 F55 F56 F57 F58 F59 F60 |
| built, no UI | **0** | — |
| partial | **6** | F3 F9 F10 F24 F28 F44 |
| not started | **0** | — |

**54 built does not mean 54 launchable.** F54 ships seven flags that gate
nothing (§12), no migration has run against real Postgres, and F58/F59's
Supabase-admin and Daily/100ms code paths have never executed against a
real account. Read all three caveats before quoting this table.

> **F45 co-teaching was counted as built for a whole revision while being
> unreachable from the app** — the release path called the unsplit function,
> so a co-mentor's share went to the lead. It is genuinely built now (036,
> plus the service fix and the UI). The lesson is the one this section keeps
> relearning: a table, an RPC and a passing test are not a feature.

**What is left, and why each is genuinely not finishable here:**

| # | Blocked on |
|---|---|
| F24, F28 | **Live Razorpay Route credentials.** The gateway handoff and payout onboarding cannot be written blind, and a bank-details form that posts nowhere is worse than a visible gap. |
| F44 | The **browser** half of the accessibility pass. `a11y:scan` is a CI gate; contrast, focus order and the computed tree need Playwright against a running app. |
| F3, F9, F10 | **Deliberately not built.** Demo reels (the credential carries the trust), anonymous personalisation and engagement signals (weakest evidence, and compulsive app-checking works against a learner's goal). Schema modelled, ranking engine unwritten. |

> **F51 moved from partial to built (041).** `issueSessionForUserId`
> (`src/lib/auth/session.ts`) now calls `auth.admin.generateLink` for real —
> code-complete, sharing the exact mechanism phone sign-in uses. It is
> counted as built for the same reason every other Postgres-dependent
> feature already was: unverified-against-a-live-project is J4's caveat,
> applying once, to everything — not a per-feature exception list.

> ⚠️  **The previous headline — "31 built, 13 partial, 9 not started" — did
> not match this table, and had not for at least one revision.** It was a
> hand-maintained summary of a hand-maintained list, which is two chances
> to drift and no mechanism to catch it. The figures above were tallied by
> parsing the rows. If you change a row, re-tally; do not adjust the
> headline by hand.

"Partial" most often means *API and schema exist, UI does not*.

Earlier, five rows moved up when Phase C shipped — F8, F30, F48, F49, F52 —
and two moved **down** from "built (no UI)" to partial, because having a
screen made it obvious something else was missing: F24 (the gateway
onboarding handoff) and F50 (the multi-seat picker). "Built (no UI)" was
flattering both: it implied the only gap was rendering, when one needs
live credentials and the other needs a control nobody has written.

Phase D then moved eight rows to built (F4, F12, F31, F33, F38, F42, F43,
F47) and F36 up to partial. The two remaining "not started" rows are F19
and F45, which have tables in 028 and nothing else — **counted as not
started on purpose.** A table is not a feature, and a document that scored
them otherwise would be the reason somebody later believed co-teaching
worked.

| # | Feature | Status | Note |
|---|---|---|---|
| F1 | Student profile & interests | built | |
| F2 | Mentor profile & verification | built | phone gate now has a key |
| F3 | Hyper-profile view | partial | profile + reviews + sessions; no demo reels |
| F4 | Deep search + cross-pollination | **built** | faceted `/search`; matches titles, descriptions and learner-created topics |
| F5 | Campaign creation & flexible floor | built | learner pools + mentor sessions, with UI |
| F6 | Session delivery modes | built | video/audio/text declared at creation |
| F7 | Dormant verticals via runtime flags | built | |
| F8 | Wallet, refunds, escrow | **built** | escrow at aggregator, refunds, credit notes; `/orders` states the position in plain words |
| F9 | Anonymous landing page | partial | landing + public feed; no personalisation |
| F10 | Student feed | partial | real feed, search, origin filter; no engagement signals |
| F11 | Mentor-side demand feed | **built** | `/mentor/demand` — pools they can accept, topics with people waiting, and their own sessions at risk, ordered by what is actionable |
| F12 | Ranking transparency | **built** | `rank_reasons` is part of the row and rendered on every result, not logged |
| F13 | Search fallback | **built** | a zero-result search offers "request this session" prefilled with the query, and following the topic |
| F14 | Student-created demand campaigns | built | API + form + campaign page |
| F15 | Shared campaign rules | built | expiry, price lock, headcount floor |
| F16 | Peer-invite pooling | built | invite links, chain depth, abuse guard |
| F17 | Unified discovery across origins | built | both origins, labelled, actionable-first |
| F18 | Fixed per-head price, growing pot | built | price-lock trigger |
| F19 | Volume tiers | **built** | published ladder, ratchets DOWN only, earlier payers credited as real refunds |
| F20 | Drop-out & cancellation | **built** | `/sessions/[id]/manage` shows what each learner is owed under their own frozen policy BEFORE the button, and offers withdrawal where it applies |
| F21 | Carve-out when session doesn't happen | **built** | migration 027 wired the sweep to `auto_refund_session`, and it reports `ordersRefunded` so a zero is visible rather than assumed |
| F22 | Staged release of payment | **built** | `/orders/[id]/tranches` — the same ledger the mentor sees: released, held, disputed, outstanding |
| F23 | Abandonment & disputes | **built** | snapshotted electorate, bounded window, per-tranche hold, separation of duties, and per-item admin detail |
| F24 | Payout mechanics | partial | `/mentor/payouts` shows KYC state and history; the gateway onboarding handoff is an honest stub |
| F25 | Scheduling & rescheduling | **built** | remaining moves shown against the cap before the form; notice hours computed live; every response resets to pending |
| F26 | Notifications | built | 13 events wired incl. at-risk |
| F27 | Attendance | built | mentor-marked; gates reviews |
| F28 | Payout onboarding & KYC | partial | account + KYC status mirrored; no onboarding flow |
| F29 | Free sessions | built | full lifecycle, no payment layer, 3-session cap |
| F30 | Receipts, invoices, statements | **built** | gapless series, immutable; printable invoice with credit notes nested under it |
| F31 | Capacity limits & waitlist | **built** | atomic seat claim, 12h offer, passes down; join control shown only when actually full |
| F32 | Reviews & moderation | **built** | attendee-only reviews; report a review, ONE mentor reply then it locks, safety-scoped hide that recomputes the average |
| F33 | Safety — report/block/exit | **built** | report and block offered separately, on the session page |
| F34 | Mentor overcommitment guard | **built** | concurrent cap rising with a clean record and falling with abandonment; schedule clash refused by trigger, buffer included |
| F35 | Session materials | **built** | upload against a declared milestone, signed download, and declared-but-undelivered listed as OUTSTANDING to both sides |
| F36 | Recording access control | **built** | upload, expiring attendee-only playback, signed on demand from a stored path |
| F37 | Mentor withdrawal | **built** | distinct from cancellation: full refunds, NO abandonment flag, and the pool survives |
| F38 | Pre-session questions | **built** | ask, upvote, mentor answers; anonymity applied in the projection |
| F39 | Language | **built** | stored per session and filterable in `/search`; matching the chosen language is one of the visible ranking reasons |
| F40 | Admin operations console | **built** | scope-aware queue plus per-item detail: evidence assembled at intake, one or two actions, and a refusal that names the missing scope |
| F41 | Verification fraud controls | **built** | duplicate-doc hash, one verified phone, and a flag when the same document appears under another person or another track |
| F42 | Referral rewards | **built** | qualifies on ATTENDANCE, never signup; self-referral refused by CHECK; flag off |
| F43 | Completion certificates | **built** | issued from attendance, snapshotted, immutable, publicly verifiable by code; flag off |
| F44 | Accessibility | partial | `npm run a11y:scan` is a CI gate and found a modal a keyboard user could not close; the axe/browser pass is still owed |
| F45 | Co-teaching / co-op | **built** | payout split per order AND per share; tested with 5 orders, 2 mentors, released twice |
| F46 | Learner progress history | **built** | `/progress` — history, milestones, next-step suggestion |
| F47 | Data rights (DPDP) | **built** | `/settings/privacy` — what is held and why; deletion is queued, not refused, and says so |

### F48–F53 — delivered in Sprints 6 and 7, previously unnumbered

These are real capabilities that had no feature number, so every coverage
count understated the build. Numbered here so they stop being invisible.

| # | Feature | Status | Note |
|---|---|---|---|
| F48 | Refund policy tiers | **built** | flexible/standard/strict, picked per session; the non-delivery 100% floor is a CHECK, not a setting, and is shown at checkout whether or not a tier is set |
| F49 | Admin scopes | **built** | verification / finance / safety / platform, enforced inside the RPCs and driving `/admin/queue` |
| F50 | Payer ≠ learner, multi-seat | **built** | `/pay/[token]` and `/sessions/[id]/seats` — all-or-nothing, and the screen says so rather than implying partial success |
| F51 | Account recovery | **built** | `/recover` — the phone flow answers identically for a known and unknown number; Supabase session issuance now calls `auth.admin.generateLink` for real (041), sharing `issueSessionForUserId` with phone sign-in |
| F52 | Follow a mentor | **built** | `FollowButton` on the public profile; the only opt-out-able notification in the product |
| F53 | Credentials per domain + open topics | **built** | multi-domain verification; anyone can type any topic. Picker shipped in both join flows |
| F54 | Audience-aware feature flags | **built** | master switch → per-user override → role. Usernames make targeting a person possible without UUIDs. **Twelve of its declared flags gate nothing** — now a real `is_connected` column (044) the console reads, not just a paragraph in §12. 044 also gave every pre-034 flag a human-readable label (the console used to fall back to the raw key, e.g. `enableCoTeaching`) and fixed audience inheritance: `learner_enabled`/`mentor_enabled`/`anonymous_enabled` were coalesced into a plain boolean on the way out of the repository, so "follows the master" and "explicitly pinned to match the master" were indistinguishable in the UI. The console now shows three real states and can reset one back to null |
| F55 | Support centre | **built** | FAQs and the contact form are readable signed OUT, because being unable to sign in is often the reason to write in. Deterministic FAQ matcher, labelled as a bot. Admin queue is scope-gated: threads carry payment details |
| F56 | Institutions and cohorts | **built** | a college or coaching centre with its own roster and classes. **Holds no money and cannot enrol anybody into a paid class** — membership grants visibility, never liability. An institution admin is a membership scoped to a row, not a fourth platform role |
| F57 | Release console | **built** | `/admin/payouts` — held funds on delivered classes, oldest first, per milestone. Releasing had an RPC and an endpoint since Sprint 5 and **no way to find the work**; the queue is exceptions, and this is routine |
| F58 | Google and phone sign-in | **built** | a "Continue with Google" button reusing the existing magic-link callback exchange (needs a Client ID/Secret in Supabase to actually authenticate); `/login/phone` signs up or signs in with an SMS code and nothing else — the path every OTHER phone mechanism required a session first for |
| F59 | Live video provider fallback | **built** | `LIVE_PROVIDER=auto` tries Daily, then 100ms, then Jitsi's public instance, which needs no account and cannot hit a usage ceiling — the guaranteed floor. Fixed a latent bug where joining a room re-resolved the currently configured provider instead of the one that actually created it |
| F60 | Late join windows | **built** | A mentor reopens `enrol()`'s own "already started" refusal, on purpose, for one class: **auto** admits instantly, **manual** queues a request the mentor approves or declines. Approval admits in the same call. No new pricing logic — a late joiner pays the session's existing `price_paise`, because `create_payment_order` (019) never checked time at all, only that a seat exists. OFF by default (`enableLateJoinRequests`) |

**F53 is the one with UI.** The rest are Phase C.

**F54 and F55 are migrations 034–035**, numbered here for the same reason
F48–F53 were: capabilities with no feature number are invisible to every
coverage count, and this document has been wrong that way before.

---

## 7. API surface — 96 API routes + `/auth/callback`

> **This heading said 67 while the tree held 90.** The count in §1 is
> measured by `docs:verify`; this section is a hand-written tour, so treat the
> groupings as a map and the number in §1 as the fact. The same applies to the
> page list below.

**Identity** `/api/me` `/api/roles` `/roles/request` `/roles/switch`
`/api/register/learner` `/register/mentor` `/api/auth/otp/send` `/verify`

**Discovery & pools** `/api/campaigns` `[id]` `[id]/accept` `[id]/invites`
`[id]/confirm` · `/api/invites/[token]` `/accept` `/decline`

**Sessions** `/api/sessions` `[id]` `/enrol` `/attendance` `/complete`
`/rating` `/reschedule` `/cancel` `/respond` `/waitlist` `/waitlist/claim`
`/join-window` (GET · mentor POST) `/join-requests` (GET · learner POST)
`/join-requests/decide` (mentor POST)

**Mentor** `/api/mentors/[id]` `/api/mentor/links` `/links/[id]`
`/api/verify` `/verify/upload` `/verify/review`

**Money** `/api/payments/checkout` `/webhook` `/refund` `/payouts`

**Safety** `/api/safety/reports` `/reports/resolve` `/api/safety/blocks`

**Admin** `/api/admin/flags` `/admin/audit` `/admin/roles/grant`
`/admin/profile-links`

**Co-teaching** `/api/sessions/[id]/co-mentors` (GET roster · POST invite ·
DELETE withdraw) · `/api/co-mentor-invites` (GET mine · POST answer)

**Institutions and cohorts** `/api/institutions` `[id]/admins` ·
`/api/cohorts` `[id]` (GET · POST invite · PATCH answer · DELETE remove) ·
`/api/cohorts/[id]/sessions`

> **The three DELETEs carry their id in the QUERY STRING, not a body.** A
> body on DELETE is legal HTTP and widely dropped by proxies, and losing it
> presents as "you supplied no id" rather than "your infrastructure ate it".
> A smoke test's DELETE arrived without one, which is how this was noticed.

**Platform** `/api/health` `/api/config` `/api/notifications`
`/notifications/preferences` `/api/cron/campaign-sweep`
`/api/storage/local` `/api/dev/mock-signin`

**Auth** `/auth/callback` (the emailed sign-in link lands here and the
session is created; not under `/api`) · `/api/auth/signout` ·
`/api/auth/otp/send` · `/api/auth/otp/verify`

Every route validates at the boundary with Zod and returns one of two
envelopes: `{ok:true,data}` or `{ok:false,error:{code,message,field?}}`.

### 48 pages

This list said "20 pages" over nineteen entries for several revisions. Rather
than hand-maintain a third copy of something the tree already knows, run:

```bash
npm run build          # the route table is the authoritative list
npm run docs:verify    # fails if §1's count has drifted from the tree
```

The ones added most recently, since they are the least discoverable:
`/cohorts` `/cohorts/[id]` `/institutions/[id]` `/admin/payouts`
`/support` `/support/[id]` `/recover` `/progress` `/mentor/demand`
`/sessions/[id]/manage` `/sessions/[id]/seats` `/orders/[id]/tranches`

---

## 8. The mock driver — a first-class deliverable

`DB_DRIVER=mock` runs the entire product with **no Supabase account, no
payment gateway, no WhatsApp approval, no SMS provider**. State persists to
`mock-data/<table>.csv` — 98 tables, openable in Excel.

`MOCK_DATA_DIR` points it somewhere else; the unit suite sets it so a test
run can never overwrite a dataset you have been curating by hand.

### The CSV is the source of truth, not the in-memory copy

⚠️ Next.js dev gives **route handlers and server components separate
module instances**, so each gets its own `MockStore`. Until 3 Aug 2026 a
write through an API route was persisted correctly and then **invisible to
every server-component render** until the dev server restarted — the page
reported "nothing here" about a row sitting in the CSV.

`isStale()` in `persist.ts` now compares each table's file mtime against
what this instance last wrote, and `rows()` reloads **in place** (callers
hold the array reference, so replacing it would leave writes landing on an
orphan).

Worth knowing when reading the unit suite: it shares one instance, so no
unit test can catch this class of bug. It took a smoke test.

Storage swaps to local disk under `mock-data/storage/`, still signed-URL
only with a real HMAC. The mock aggregator **signs its webhooks**, so
signature verification is exercised offline rather than stubbed.

### Six seeded identities

| Sign-in | Who | Lands on | Exercises |
|---|---|---|---|
| `learner` | Ravi | `/discover` | pools, invites, a paid and a free seat |
| `dual` | Anita | `/discover` | verified mentor: sessions, reviews, payouts, links. Lands on `/discover` because her stored `active_role` is `learner` — she is the only persona with a role switcher |
| `admin` | Staff Admin | `/admin/verifications` | queues, flags, audit, safety. Not a party to any session, so it can resolve disputes |
| `learner2` | Priya | `/discover` | the other side of an invite; Hindi UI; a released order carrying the after-release chargeback |
| `mentor2` | Vikram | `/discover` | verification **pending**, serving-govt case; refused on every mentor page |
| `learner3` | Sunil | `/discover` | waitlisted, unverified phone, `Europe/London`, holds a block, partial refund |

**Measured page and endpoint access per persona: `docs/PERSONAS.md`.**

### Every state is populated

- **Sessions:** upcoming free, upcoming paid, completed with reviews,
  cancelled, mentor no-show, full-with-waitlist
- **Payments:** created, paid_held (escrow), released, refunded,
  partially_refunded, failed, cancelled — plus a signature-rejected event
- **Financial documents:** 3 invoices in a gapless series, 2 credit notes
- **Payouts:** one paid, one pending; one KYC-verified and one KYC-pending account
- **Campaigns:** gathering, open to mentors, mentor accepted, expired
- **Verification:** approved, pending (serving govt), rejected
- **Safety:** an open report, an upheld report, an active block

### What the mock deliberately cannot do

**It cannot enforce Row Level Security.** RLS lives in Postgres. Business
rules are mirrored in TypeScript so development behaves the same, but the
database remains the enforcement point. Any test asserting an access-control
rule **must** run against real Postgres.

---

## 9. Testing

| Gate | Command | Result |
|---|---|---|
| Types | `npm run typecheck` | 0 errors |
| Lint | `npm run lint` | 0 warnings — enforces the seams |
| Gherkin lint | `npm run lint:gherkin` | 0 errors across 27 files |
| Unit | `npm run test:unit` | **429 passing, 28 files** |
| Migrations | `npm run verify:migrations` | 0 errors, 43 files |
| Deploy readiness | `npm run preflight -- --env <target>` | REAL/MOCK per seam, non-zero if not ready |
| E2E | `npm run test:e2e` | **cannot run — needs Supabase credentials** |
| Pending backlog | `npm run test:pending` | 261 scenarios, 1,201 steps |

### Unit coverage — highlights, not the full 27 files (§1 has the total)

| File | Tests | Protects |
|---|---|---|
| `db/mock/rpc.test.ts` | 154 | disputes, chargebacks, recovery, payout retry, tax, reconciliation, **refund tiers and admin scopes** — state machines, arithmetic, idempotency, order of checks |
| `db/mock/joinWindows.test.ts` | 20 | late join windows and requests (043) — auto-admit, manual approve/decline, capacity, window boundaries, flag gating, idempotent decisions |
| `mentors/links.test.ts` | 27 | allowlist, shorteners, payment domains, lookalike-hostname bypass |
| `payments/tax.test.ts` | 8 | **scans `src/`**; fails the build on a literal rate, SAC code, TDS section or threshold |
| `api/codes.test.ts` | 8 | **scans migrations + `src/lib`**; fails if any raised code is unmapped |
| `analytics/events.test.ts` | 8 | no PII in events; UUIDs not mistaken for phone numbers |
| `auth/session.test.ts` | 7 | **open-redirect guard** on the sign-in callback |
| `otp/provider.test.ts` | 7 | E.164 normalisation, 6-digit generation |
| `api/validation.test.ts` | 7 | integer paise vs floats, path vs URL, conduct-ack default |
| `storage/provider.test.ts` | 6 | signed-URL tamper, expiry, wrong path |
| `db/mock/query.test.ts` | 5 | **scans the repositories**; the mock builder must implement every method they call |
| `db/mock/seed.test.ts` | 3 | **scans migrations**; mock seed must mirror declared flags |
| `notifications/templates.test.ts` | 3 | copy for every event; paise→rupee display |
| `notifications/channel.test.ts` | 3 | WhatsApp/email routing, unverified phone |

**Four of these scan the source rather than restate a list.** Every one was
added after a hand-maintained list drifted and produced a silent failure —
a 500, a 404 on a flag that exists in prod, or `sb.lte is not a function`.
That is now the default shape for any "these two things must agree"
problem in this codebase.

### Gherkin — 261 scenarios, 27 files, all pending

`@pending` means written but with no step definitions, because the rule is
an RLS, trigger or constraint assertion and the mock cannot prove it.

**Zero Gherkin scenarios currently execute** — the runnable ones need
Supabase credentials, the pending ones have no step definitions.
`tests/REGRESSION.md` registers **232 protected rules**: 102 fully
automated, 33 automated at the unit tier with the integration half
pending, 73 pending, 24 still to write. The four buckets add to 232 —
checked, because a summary that does not reconcile with the rows it
summarises is the exact failure this document already shipped once.

---

## 10. Verified live against the running app

Not automated, but executed and observed:

- **Invite mechanic:** create → invite → accept → floor reached → mentor
  accepts → all five events fire; second sweep sends nothing
- **Free session lifecycle:** publish → enrol → attend → complete → review →
  reputation; early review 409, early complete 409, self-review 403
- **Verification:** approval adds the mentor role with learner interests
  byte-identical; serving-govt refused without acknowledgement; re-approval
  keeps the original `verified_title`
- **Profile links:** the spec's 8-row table returns exact codes; edit
  re-enters review; `rel` and hostname render correctly
- **Phone OTP:** wrong code 422, 4th send 429, E.164 normalisation
- **Scheduling:** reschedule notice recorded, 3rd attempt refused,
  cancelled session refuses reschedule, sweep detects `not_held`
- **Payments:** flag off → 403; checkout idempotent; unsigned webhook 400;
  signed captures; retry deduplicates; tampered amount 409
- **Storage:** valid signed URL 200, tampered 403, expired 403
- **Brand rename:** one env var → 6 occurrences swapped, 0 literals left
- **Disputes end to end:** majority opens and holds tranche 2 → milestone 3
  refused `DISPUTE_OPEN` (409) → tranche 1 refused `WINDOW_CLOSED` (410) →
  admin resolves → milestone 3 unblocks
- **Reconciliation:** three discrepancy classes raised live against the
  demo ledger; no money row changed
- **Personas:** all six signed in, every page and admin endpoint measured —
  admin APIs return 403 to a learner on reads *and* mutations, 401 when
  signed out, never a 500 (see `docs/PERSONAS.md`)
- **Sign-out:** `/api/me` 200 → `POST /api/auth/signout` → `/api/me` 401
- **Auth callback:** an absolute or protocol-relative `?next=` is discarded;
  a Supabase error passthrough surfaces its real reason on `/login`
- **Refund policy, end to end:** mentor sets strict → learner quote returns
  the tier and band → the SAME order under `mentor_cancelled` returns 100%
  with `tierConsulted: false` → admin caps the mentor at flexible →
  strict now `TIER_NOT_ALLOWED` (403)
- **Policy freezes at checkout:** a real checkout froze flexible onto the
  order, and the quote came back `tierConsulted: true`,
  `band: "48-168 hours before"` — the computed figure a withdrawal screen
  needs, not prose
- **Admin scopes:** `/api/admin/scopes` reports the caller's four scopes;
  an admin changing their own is refused `CANNOT_SCOPE_SELF` (409)
- **Flag off fails toward the learner:** with `enableRefundPolicies` off,
  tiers are returned with `allowed: false` rather than hidden, and setting
  one is `FEATURE_DISABLED`

---

## 11. Bugs found by testing during the build

Worth recording — several were in code I had just written.

### Found 7 Sep 2026, wiring runtime branding (177/178)

Every one of these was in work from the same day, and the first two were in
the migration whose comment claimed the opposite.

| Bug | Consequence | Fixed |
|---|---|---|
| **`insert … (enabled, rollout) values (false, 'all')` created an ENABLED flag** | `enableRuntimeBranding` shipped **ON** in 177 while its comment and the change report both said off. `enabled` is derived by a trigger (125) on insert as well as update, so the `false` was discarded. Invisible because the table it gates seeds empty — an enabled flag over zero rows renders the compiled brand perfectly | 178 sets `rollout='none'`; a new CHECK makes an inconsistent pair fail at write time. Found by reading `/api/config` over HTTP |
| `enableInternationalPayments` claimed `is_connected` | a flag that looks wired to a feature that does not exist; an operator switching it on would reasonably expect something to happen | set false. Caught by the existing `verify:flags`, which refused the build |
| **Seed CSV omitted `rollout` on 96 of 170 flags** | the column is `not null default 'all'` — the *most permissive* value — so the documented kill switch was unreachable for 52 flags. They still resolved off, so nothing leaked | `rollout` stated explicitly on every row; `flagSeedConsistency.test.ts` fails if any is blank |
| Filling that column silently changed 4 flags | 4 rows had `enabled=false` with `anonymous_enabled=true`; deriving `rollout='none'` wrote the kill switch and **would have removed a working Microsoft login button** | resolver replayed over before/after for all four audiences and diffed — which is what found it. Rows made internally consistent, preserving anonymous/learner/mentor exactly |
| `resolveBrand("   ")` returned an empty product name | a whitespace-only stored value is truthy, so it passed the "is this set?" test, validated as "clear", then trimmed to `""` — an unbranded header | blanks normalised to absent once, for every key. Caught by its own test, not by reading the code |
| A static `export const metadata` cannot see a rename | header updated, browser tab / `og:site_name` / Twitter card / PWA name did not — and an installed app never picks it up at all | `generateMetadata()` and an async `manifest.ts`, both per-request |
| `manifest.ts` hardcoded `theme_color: "#4338ca"` | a green brand would have had an indigo splash screen and task-switcher bar | derived from the theme token, converted HSL → hex |
| My own probe contained a **vacuous** assertion | "the flag OFF injects no `<style>`" was checked before any theme key existed — nothing to inject, so it passed in every state while reading as proof | the value is stored first, then suppression asserted |
| My own probe's `setFlag` omitted `scope` | every toggle answered 422, the probe changed nothing, and reported the pre-existing state as the state it had caused | asserts the status of its own setup calls |
| My secret scanner used `\s*` around `[:=]` | `\s` matches newlines, so an **empty** `CRON_SECRET=` line captured text from following lines — 4 false positives, all in the `.env.*.example` files that exist to hold no secrets | `[ \t]*`. A scanner that cries wolf on its own examples gets switched off |
| …and nearly shipped a case-insensitive allowlist | `/^[A-Z][A-Z0-9_]{3,}$/i` also matches lower case, which would have exempted a large family of **real** secrets while the report stayed green | split into a case-sensitive rule with its own test |

### Earlier

| Bug | Consequence | Fixed |
|---|---|---|
| **Rejected webhook consumed the idempotency key** | denial of payment: an unsigned request with a guessed event id permanently blocks the real one | rejections stored under a prefixed non-colliding key |
| Two error-code lists had drifted | every newer code became a silent 500 | one shared table + a **scanning** test |
| Ten Sprint-4 codes unmapped | same, again — the guard used a hand list | replaced with a source scanner |
| Mock service-role client had no `.rpc()` | the entire scheduled sweep threw 500 | added, with uid null as in Postgres |
| PII regex matched UUIDs | would strip every campaign/session id, destroying the funnel | UUIDs short-circuit the value scan |
| Mock flag seed didn't mirror migration 019 | `enablePayments` 404'd in dev but exists in prod | scanning test added |
| `identity.feature` had six `Feature:` blocks | **the entire e2e suite could never parse** | split into 6 files; Gherkin lint added |
| `SessionTime` compared tz *names* | `Asia/Kolkata` vs `Asia/Calcutta` showed two identical times | compares formatted output |
| `SessionTime` resolved viewer tz during render | hydration mismatch, wrong first paint | resolved after mount |
| `whitespace-nowrap` on the time | overflowed the card on narrow screens | wraps |
| Mock sign-in gated on a dead env var | **no way to sign in offline at all** | reads the driver server-side |

### Found during Sprint 5 Phase B

| Bug | Consequence | Fixed |
|---|---|---|
| **`release_payout` counted payouts per session, not per order** | **a pooled session paid the mentor for ONE learner and refused the rest with a misleading CONFLICT — and pooling is the entire product** | `payouts.order_id` in 020; counted per order, `failed` included so a retry cannot double-pay |
| Tax arithmetic overflowed `int4` | `amount_paise * 10000` exceeds int4 above **₹2,148**, so the first ₹7,000 group invoice would raise an overflow instead of issuing | `::bigint` casts in 021 |
| `fromCsv` mapped cells **positionally**, ignoring the header | every migration that adds a column would silently shift every value one place left in a file written before it — corruption that reads as bad data | reads by column name, positional only as a headerless fallback |
| Mock seed only ran on **first install** | a flag added by a later migration never reached a machine that had run the app before; `enableDisputes` returned `UNKNOWN_FLAG` on any existing checkout | config tables are topped up from the seed on every load; data tables deliberately are not |
| Mock query builder had `gte`/`lt` but not `lte`/`gt` | repositories type-check against the real Supabase types, so `.lte()` compiled and threw "not a function" at runtime as a 500 | both added, plus `query.test.ts` scanning the repositories for builder methods the mock lacks |
| A test run rewrote `mock-data/` | a hand-built demo dataset destroyed with no warning | `MOCK_DATA_DIR`, set to a throwaway dir in `vitest.config.ts` |
| Three wrapped Gherkin steps | **Gherkin has no line continuation** — three feature files became unparseable while all four lint rules reported clean | steps unwrapped; `lint:gherkin` gained a fifth rule that catches continuation lines |

### Found while auditing the mock→production switchover

| Bug | Consequence | Fixed |
|---|---|---|
| **Real sign-in had never worked** | `sendMagicLink` pointed `emailRedirectTo` at `/discover`, an ordinary page. `@supabase/ssr` uses PKCE, so the emailed link returns `?code=` which must be exchanged server-side — and nothing did. **Clicking the link left you signed out with no error anywhere.** Undetected because everyone used the mock panel, which bypasses the path entirely | added `/auth/callback` handling both `?code=` (PKCE) and `?token_hash=` (verifyOtp), with an open-redirect guard and 7 unit tests |
| **No sign-out existed at all** | neither mode had one; on a shared machine the previous person stayed signed in, and a real user could not end their own session | `POST /api/auth/signout`, works in both modes, clears the role hint too |
| **`NEXT_PUBLIC_APP_ENV` compared to the literal `"production"` in four files** | spelling it `prod`, or omitting it, silently left payments in dry run **and** allowed a production deploy to boot on the CSV mock. Neither announces itself | one validated definition in `src/lib/config/env.ts`; recognised aliases normalised, **an unrecognised value refuses to boot** |
| `/admin/flags` gated only on the client | the API refused correctly (403 on read and on the mutation — no escalation, no data leak), but the page rendered the admin console shell before flipping to "access required". Indistinguishable from a permissions bug to whoever is looking | split into a server-gated page + `FlagsConsole` client component, matching `/admin/verifications` |
| Mentor stats zero on the flagship persona | `rating_avg` / `sessions_completed` are trigger-derived in Postgres; the mock has no triggers, so Anita showed "0 sessions, no rating" with two reviews sitting in the dataset | seeded to what the trigger would produce, with the withholding rule still demonstrated |
| The preflight script's own first bug | reported Payments as REAL against `--env prod` purely because dry run was off, with **no Razorpay keys configured** — exactly the false reassurance a preflight exists to prevent | a seam counts as real only when dry run is off **and** its credentials exist |

### Found in Sprint 7 (Phases C–E)

| Bug | Consequence | Fixed |
|---|---|---|
| **F21: `detect_session_outcomes` refunded nobody** | it marked sessions `not_held` / `mentor_no_show` on schedule and stopped. `auto_refund_session` was written, correct, and **had no caller** — so a learner whose session never happened got a status change and kept none of their money. It also made 022's mandatory-full-refund floor unreachable: a constraint on a policy nothing invoked | migration 027 calls the refund from the sweep and returns `orders_refunded` |
| **The refund count was dropped in the repository** | found by smoke-testing the live sweep, *after* 027 was written and its unit tests passed. The refund fired; `detectOutcomes` mapped only `mentor_no_show` and `not_held`, so the operator response reported nothing. **Unreconcilable — "nothing needed refunding" and "the refund path broke" look identical** | carried through repository → service → route; the widened return type makes dropping it a compile error, not a missing test |
| **`contest_no_show` missing from the mock** | found by the new cross-driver contract test **on its first run**. A mentor contesting a no-show — the most reputationally charged action they have — threw a 500 in offline dev | implemented in the mock; the contract test now scans the repositories for every RPC name and fails on any the mock lacks |
| Three domain types had drifted from the schema | `SessionStatus` was missing `confirmed` / `mentor_no_show` / `not_held` (since migration **015**), `PaymentStatus` was missing `charged_back`, and `PaymentOrder` was missing `payerUserId`. Narrower-than-reality unions make invalid states look impossible to the compiler while the database produces them | widened to match the migrations |
| `aria-expanded` on a bare `<input>` | dropped by the accessibility tree, so the topic typeahead announced nothing to a screen reader when suggestions opened | `role="combobox"` added |
| `drop index if exists idx_one_open_submission` | the real name is `idx_verification_one_pending`, so the statement was a **silent no-op** — a migration that appears applied and does nothing | corrected to the real index name |

### Found while smoke-testing the Phase C screens

Three of these were in code written the same hour, and none was caught by
the type checker — the signatures all matched.

| Bug | Consequence | Fixed |
|---|---|---|
| **The error reporter leaked the PII it redacted** | `message` was redacted, but `err.stack` **begins with `Error: <message>`** — so the same email address went out one field to the right. Found by the test written alongside it, not by review. The one thing this seam exists to prevent | the stack is redacted line by line |
| **`payments.invoice()` takes an INVOICE id, not an order id** | I passed the order id. It compiled, returned null, and every order that HAD an invoice rendered **"No invoice yet"** — a wrong empty state, which reads as "nothing was issued" rather than "the lookup is broken" | resolved via `myInvoices` and matched on `orderId`, as `/orders` already did |
| **The 100% non-delivery floor was nested inside `policy && …`** | a session with no tier row showed **no refund promise at all** — understating the learner's rights at the exact moment they decide to pay, even though the floor is a CHECK constraint that is unconditionally true | rendered unconditionally, above the tier block |
| `NEXT_PUBLIC_APP_ENV` read raw in the analytics sink | the one place the earlier env-alias fix missed. `prod` and `production` are one deployment; PostHog would have split its funnel across two labels | uses the normalised `APP_ENV` |

### Found by scanning for unreachable code, after Sprint 8

Built, correct, and unreachable. Every one passed typecheck, lint and the
whole test suite — because "is there a link to it" is not a property any of
those check.

| Bug | Consequence | Fixed |
|---|---|---|
| **Sign-out had a route and no button** | the original finding was "no sign-out existed at all — on a shared machine the previous person stays signed in". `POST /api/auth/signout` was added and **no control was ever put in the UI**, so the endpoint sat uncalled and the problem stood. **Half a fix reads exactly like a whole one from a changelog** | added to the role menu, with a hard navigation so no cached server render survives |
| **Account recovery had a route and no page** | `/api/auth/recover` shipped in Sprint 6. Nothing linked to it or called it, so a learner who lost their email had a working recovery endpoint and no way to reach it — F51's real gap was the UI, not just the Supabase handoff it was blamed on | `/recover`, linked from the login screen, which is the one place somebody is already stuck |
| `/progress` was unreachable | F46 was built, listed as done, and had no inbound link anywhere in the app | added to the signed-in nav |
| `/settings/phone` was unreachable, and the page that needs it said so without linking | `/join/mentor` told applicants their number "must be verified" and offered no route to verifying it — a dead end on the one flow that brings in supply | linked from that exact sentence |
| "Payment is not wired up yet" on the session-creation form | stopped being true when checkout shipped. **Stale reassurance is worse than none:** a mentor would price a session believing nobody could be charged for it | replaced with what actually happens to the money |

> **The scan is two greps and it should have been run sprints ago:** pages
> with no inbound `href`, and API routes no non-API file calls. The second
> has legitimate exceptions — the aggregator calls the webhook, Render calls
> `/api/health`, and a server component reading a repository directly does
> not fetch its own endpoint — so it needs a human to read, which is why it
> is not a CI gate.

### The flag console reported success and changed nothing

| Bug | Consequence | Fixed |
|---|---|---|
| **Turning a feature flag on had NO EFFECT for any flag that shipped OFF** | **the entire monetisation path was unswitchable-on.** 034 backfilled the per-audience columns with `coalesce(learner_enabled, enabled)` and then made all three `not null default false`, freezing every audience at whatever the master switch was **when the migration ran**. `admin_set_flag` only ever updates `enabled`. So `enablePayments`, `enableEscrow`, `enablePayouts`, `enableInvoices`, `enableRefunds`, `enableDisputes`, `enableChargebacks`, `enableTaxOnInvoices`, `enableReconciliation`, `enableVolumeTiers` and `enableCoTeaching` all had learner/mentor/anonymous permanently false. An admin opened `/admin/flags`, switched payments on, got a **200**, saw an **audit row written**, saw `enabled = true` **on the row** — and nothing changed for a single user | migration 039: NULL means "follow the master", the three columns are nullable again, and `feature_flags_for_current_user` coalesces to `f.enabled`. 034's backfill is undone wherever it is indistinguishable from "never set" |
| The mock repeated the same mistake in its own words | `initStore` filled the audience columns with `row.enabled` at load time and persisted them, so the CSV carried `false,false,false` and offline dev behaved identically to the broken production path | the backfill no longer touches the audience columns, and an existing dataset self-heals |
| My first fix erased a deliberate pin | "setting an audience to the master's current value unpins it" seemed tidy. It is wrong: pinning learners to false while the master is *already* false is a forward-looking instruction — hold them back when it launches — and collapsing it to NULL deletes precisely that intent | reverted; an explicit set is stored as given. **A test caught this, not review** |
| `source` claimed a role had decided when nobody had | an audience merely following the master reported `learner`, which tells an admin somebody pinned it. That field exists to say which layer refused | reports `master` when the audience is null, in both drivers |

> **Found by smoke-testing co-teaching, and only because a feature refused to
> work.** The flag read `true` on disk and the API still answered
> `FEATURE_DISABLED`. Typecheck, lint, 391 unit tests, `a11y:scan`,
> `verify:migrations` and the production build were all green throughout, and
> the admin console reported success every time.
>
> **This is the failure mode §12 warns about for the seven inert flags —
> except here it was the flags that ARE wired.** A console that lies about
> taking effect is worse than a missing console: nothing tells you to look.

### Found while building co-teaching, cohorts and the release console

| Bug | Consequence | Fixed |
|---|---|---|
| **`releasePayout` always called the UNSPLIT RPC** | F45 co-teaching was complete in the database — schema, split function, unit tests — and **unreachable from the app**. Every release went through `release_payout`, so on a co-taught session the lead was paid the whole mentor amount and the co-mentor's agreed share went to the wrong person. The worst combination: everything said it worked | the service routes through `release_split_payout` always, which falls through to the ordinary release when there are no accepted co-mentors — one entry point rather than a decision a caller can get wrong |
| Each split was about to be paid into the LEAD's account | the gateway dispatch looked up one `payoutAccount` for the order's mentor and reused it for every split. Real money to the wrong person, reconciling cleanly against our own ledger | per-split account lookup; `mentorId` is typed `string \| null` so the ordinary-release case must be resolved explicitly rather than silently becoming `""` |
| Two RPCs, two return shapes, one type | `release_split_payout` answers `{released_paise, splits}` when it splits and falls through to `{payout_id, amount_paise}` when it does not. Read as the split shape, an ordinary release reported `releasedPaise: 0` and no splits — "nothing was paid" about a payout that succeeded | the repository normalises both shapes |
| **Co-teaching was undemonstrable in the demo data** | Anita was the only verified mentor, so `add_co_mentor` correctly refused every invitation anybody could make through the UI. The feature was complete and the fixtures made it look broken — the third time a missing fixture has cost time | added Sanjay: a second verified BPSC mentor with cleared KYC, signed in as `mentor3`. KYC matters because a split release checks it per mentor |
| A body on DELETE | three new routes carried the id in a DELETE body. It is legal HTTP and widely dropped by proxies, and losing it reads as "you supplied no id" rather than "your infrastructure ate it". A smoke test's DELETE arrived without one | query parameter on all three, clients updated |
| `DELETE /api/cohorts/[id]` had no caller | the endpoint and RPC both worked and nothing could reach either — the same class of gap that left sign-out, account recovery and `/progress` unreachable for whole sprints | `MemberActions` — leave for members, remove for admins |
| `CO_MENTOR_PENDING` was unmapped | a new raised code with no entry in the shared table becomes a silent 500 — a specific, actionable refusal presented as a server fault | mapped to 409. **The contract scanner caught it, not review** |

> **`npm run build` and `npm run dev` share `.next`.** Running the build while
> the dev server was up failed page-data collection twice, on different
> routes, and succeeded on retry both times. Not a code bug — but it looks
> exactly like one, and it cost two investigations.

### Found while smoke-testing the support centre

| Bug | Consequence | Fixed |
|---|---|---|
| **A rejected request cost a rate-limit token** | `/api/support` consumed the limiter *before* validating, so five malformed bodies locked the caller out for an hour. **This is the worst route in the app to lock somebody out of** — it takes unauthenticated writes precisely because the person who cannot sign in is the person who needs support, and a mistyped email address would have closed their only channel for saying so. Six 422s and the form was dead | validate first, then consume — the order `sendOtp` already used. Spam protection is unaffected: a spammer sends well-formed bodies and pays every time. `limiterOrder.test.ts` scans the source so a refactor cannot quietly reverse it |
| The admin gate gave two different diagnoses at once | `/admin/support` hardcoded the headline "Admin access needed" above a body reading "Sign in required." — so a signed-**out** visitor was told they lacked a role. `/admin/queue` had the status-dependent headline; only my page did not | headline follows `guard.status`, matching the other admin screens |
| `docs:verify` printed one feature too many | `[^|]` matches a newline in JS, so the F-row regex ran past a two-column row in the "Blocked on" table and swallowed the line break to reach the next row's pipe. The phantom row's status captured as `""`, so the tally still balanced and **only the printed count was wrong** — 56 features where the table holds 55. A guard that exists because counts get trusted does not get to print a wrong count | `[^|\n]` in both character classes |

> **All three were found by running the thing, not by reading it.** Typecheck,
> lint, the whole unit suite, `a11y:scan` and the production build were green
> across every one of them. The limiter bug in particular is invisible to
> static analysis: the code was correct in isolation and wrong in sequence.

### Found while smoke-testing live delivery

| Bug | Consequence | Fixed |
|---|---|---|
| **New demo fixtures were invisible on any existing checkout** | `mock-data/*.csv` is written once and never overwritten — correct, since it is the demo you are about to show someone. But it means every persona or fixture added to `seed-demo.ts` is absent on a machine that has run the app before. Three new sessions 404'd and the new sign-in persona resolved to nobody, and **the code was fine**. It has now cost time twice | `npm run mock:reset` — refuses on production or `DB_DRIVER=supabase`, needs `--force`, keeps uploads unless `--all` |
| **My own staleness fix contaminated the test suite** | the cross-instance reload made every test's `MockStore` re-read `MOCK_DATA_DIR`, which all tests share — so one test file's persisted `sessions.csv` appeared inside another's. Two previously-passing tests failed with a session in the wrong state | the reload is now opt-in; only the app's shared singleton enables it. Four tests in `staleness.test.ts` pin both halves, because they pull in opposite directions |
| A `Reply` button vanished with no explanation when replies were off | the project's own rule is that a disabled feature explains rather than disappears. A missing control reads as a broken layout, and the learner assumes it is their browser | a one-line note next to the composer |
| `get diagnostics` assigned `row_count` to a boolean (again, in `vote_question`) | creates fine, throws at runtime — it would have shipped looking correct. Same mistake as 028, caught by re-reading rather than by a gate | declared `int` |
| `search_sessions` joined `topics` on `t.id` | `topics` is keyed by **slug**; the topic-matching third of F4's search would have failed at runtime | joined on `t.slug = st.topic_slug` |

> **The line counts in earlier revisions of this document were too low.**
> They were measured with PowerShell `Get-Content`, which silently skips
> paths containing `[id]` or `[token]` — so every dynamic route file was
> omitted. `docs:verify` reads files directly and does not glob, which is
> why the figure jumped when it was introduced rather than because that much
> code was written.

### Found while smoke-testing Phase D

| Bug | Consequence | Fixed |
|---|---|---|
| **The mock driver held a separate store per Next.js module instance** | the worst of the lot, because it looks like a feature bug. Route handlers and server components get **separate module instances** in dev, so each had its own `MockStore`. POST a question through the API and it wrote to CSV correctly — then the server-component render that lists questions never saw it. The page said *"nothing asked yet"* about a row plainly sitting on disk, and only a dev-server restart fixed it. **The unit tests share one instance and structurally cannot catch this** | `isStale()` in `persist.ts` compares the file mtime against what this instance last wrote; `rows()` reloads in place when another instance has written. Verified live: prime the render, write via the API, re-render **without restarting** |
| **A missing `referral_settings` row voided every reward silently** | the mock defaulted the cap to `0`, and a zero cap is indistinguishable from *"cap reached"* from the outside. A misconfiguration would have looked exactly like normal operation while paying nobody, so nobody would have investigated | a missing settings row now raises rather than defaulting; the row is topped up on load like the other config singletons, and a test asserts the referral stays `pending` rather than being voided |
| `get diagnostics v_existed = row_count` declared boolean | `row_count` is an integer. It creates fine and fails at **runtime**, so `vote_question` would have shipped looking correct | declared `int`, compared explicitly |
| `search_sessions` joined `topics` on `t.id` | `topics` is keyed by **slug** (migration 026), so the topic-matching branch of search would have failed at runtime — a whole third of what F4 is meant to search | joined on `t.slug = st.topic_slug`, and blocked topics excluded |
| Another raw `NEXT_PUBLIC_APP_ENV` comparison, in `layout.tsx` | spelling it `prod` would show the amber **"not production data"** banner *on production* — the same class of bug as the four already fixed, in the most visible place in the app | uses `IS_PRODUCTION` |

---

## 12. What is NOT built

### Blocks production
1. **Nothing has run against a connected Supabase project.** This item used to
   read "No migration has run against Postgres. 62 triggers and 143 policies
   unproven" — **which section 0 of this same document now contradicts.** All
   178 migrations execute against real Postgres via PGlite, and 109 triggers
   and 307 policies exist there. What remains genuinely unproven is
   specifically Supabase: `auth.uid()`, `auth.users` and `storage.buckets` are
   local shims, `admin.createUser` and the Supabase storage path have no
   coverage at all, and PGlite is single-connection so concurrency races are
   reasoned rather than demonstrated. **Blocked on QA credentials**, which is
   a different and much smaller gap than the sentence it replaces.
1b. **International payments are a flag over nothing.** `enableInternationalPayments`
   exists (`rollout='none'`, guardrail, `is_connected=false`). Currency is
   hardcoded INR in `razorpayClient.ts:13,67` and `razorpay.ts:61,180`. The
   *scheduling* half is done and proven — a 3 July 08:00 Kolkata class renders
   as 2 July in New York, tested in
   `src/components/common/sessionTimeInternational.test.ts`. Charging USD needs
   Razorpay International activation, an FX-variance policy (who absorbs the
   refund-date rate difference) and export-of-service LUT/FIRC handling. Those
   are decisions and registrations, not code, so no currency plumbing has been
   written — a switch that looked ready and was not would be worse than none.
2. **The gateway handoff is not written.** Checkout, invoices and pay-for-me
   now have screens and the order is created correctly — but the redirect
   into Razorpay's hosted flow, and payout onboarding at the gateway, are
   both deliberately unwritten. They cannot be authored blind, and a
   plausible-looking stub would be indistinguishable from a working one
   until real money was involved. Both screens say so on the page.
3. **No UI for scheduling, cancellation, materials, disputes, chargebacks
   or reconciliation.** All have working APIs, and disputes/chargebacks/
   recovery surface in the unified admin queue. Waitlist (F31), safety
   (F33) and DPDP (F47) now DO have screens.
4. **Materials (F35) has no app layer** — schema and RPCs only.

### Blocks launch
- Engagement-driven feed (F10)
- **A second verified mentor exists only in the mock.** Sanjay was added so
  co-teaching could be walked at all; on a real deployment F45 needs two
  people genuinely verified in the same track before it does anything.
- The browser half of the accessibility audit (F44)
- **Real tax numbers.** Migration 021's rates are placeholders. A CA has to
  confirm the GST rate, SAC code, TDS section, TDS rate and annual
  threshold before `enableTaxOnInvoices` goes on.
- **Google sign-in needs a Client ID/Secret** pasted into Supabase →
  Authentication → Providers → Google. The button and callback reuse are
  built and ship safely without it — it answers with Supabase's own
  "provider not enabled" message rather than doing nothing silently.
- **The video fallback chain needs credentials to have anything to fall
  back TO.** With none set, `LIVE_PROVIDER=auto` correctly lands on Jitsi
  every time — which is a real, working room, just not the recording-
  capable ones. `DAILY_API_KEY` (+ `DAILY_DOMAIN`) and
  `HUNDRED_MS_ACCESS_KEY` / `HUNDRED_MS_APP_SECRET` / `HUNDRED_MS_TEMPLATE_ID`
  are both real, free-tier-eligible accounts nobody has created yet.
- **Neither Daily nor 100ms has ever been called for real**, same caveat as
  everything gated on J4: the request shapes are correct per each vendor's
  documented REST API, unverified against a live account.

### Eleven flags exist and nothing reads them

Not seven — that was every one migration 034 declared for behaviour that
was not built, but never checked against the *older* flags predating
034's columns. Migration 044 grepped every `isEnabled()`/`isVerticalEnabled()`
call site against every declared key and found five more nobody had
written down — six, counting `enableLowerEnvTestLab`, which the Test Lab
below closed the same session this was found. All eleven remaining carry
`is_connected = false`, read by the admin console to show "not connected"
directly on the card — not left to be discovered by an admin flipping a
switch and seeing nothing happen.

| Flag | State |
|---|---|
| `enableSupportBot` | the FAQ matcher runs unconditionally; this flag gates nothing |
| `enableOfflineVisitRequests` | a support *category* exists (`in_person_request`); no workflow behind it |
| `enableMentorReplacementRequests` | same — a category, not a process |
| `enableLearnerSeatTransferRequests` | same. Note a seat transfer moves money, so this one needs real design, not a screen |
| `enableRescheduling` | rescheduling is built and gated by nothing; this flag is redundant with the feature |
| `enableRefundTermsAtCreation` | terms are set per session on `/mentor/refund-policy`; not wired to creation |
| `enableMentorDiscounts` | declared in migration 003; no discount mechanism was ever built |
| `enableConsumerAuctions` | same migration, same story — an auction model never built |
| `enableProviderCoOps` | same — collaborative mentor co-ops never built |
| `enable360Sessions` | same — 360° video mode never built |
| `enableReferralRewards` | superseded by `enableReferrals` (028), which IS wired — a name similar enough to confuse the two |

**`enableLowerEnvTestLab` is now connected.** `/admin/test-lab` is a
persona factory: create a learner or mentor in a chosen state — enrolled
and paid, waitlisted, refunded, pending verification, verified with KYC
cleared — attached to the SAME fixture sessions the seeded personas use
(a genuinely full session for "waitlisted", not a fabricated one), then
sign in as it in one click. Mock-only, twice over: `MOCK_DB` refuses in
production regardless, and the flag is the operator's own switch on top
of that. `devPersonaSchema` (validation.ts) had declared this shape since
before Sprint 8 with nothing reading it — an external review's finding.

> **`enableContactSupport` is the one that is now live** — read by
> `/support` and both support routes, and it explains rather than 404s when
> off. `enableCohorts` (037) and `enableCoTeaching` (031, wired in 036) are
> live too, and both were verified taking effect after migration 039.
>
> Turning any of the other seven on today changes nothing observable. That
> is worse than a missing feature: an admin flips it, sees no effect, and
> stops trusting the console. Either wire them or delete them.
>
> ⚠️  **Until migration 039 that was true of EVERY flag that shipped off,
> including all ten payment flags** — not because nothing read them, but
> because the audience columns were frozen false and the console could not
> move them. §11 has the detail. If you read this document before 039 landed
> and concluded the payment flags were merely untested, they were worse than
> that: unswitchable.

### Phase C — the three money journeys are walkable end to end

| Journey | Built | Still missing |
|---|---|---|
| 1 — learner money | `/sessions/[id]/checkout` · `/orders` · `/orders/[id]/invoice` (printable, credit notes nested) · `/orders/[id]/withdraw` (computed refund shown *before* confirming) · `/pay/[token]` | multi-seat picker |
| 2 — mentor money | `/mentor/earnings` (incl. G2 statement) · `/mentor/payouts` (KYC state + history) · `/mentor/refund-policy` (per-session tier) | tranche timeline |
| 3 — admin | `/admin/queue` (F40, scope-aware, oldest first) | per-item detail screens |

`FollowButton` is wired into the public mentor profile (B6 finally has a
control). The session page now routes a paid seat to checkout instead of
saying *"payment is not wired up yet"*.

**Still API-only, no screen:** scheduling · cancellation · waitlist ·
safety · materials · DPDP.

**Two things are honestly stubbed rather than faked**, and both say so on
the page: the redirect into the gateway's hosted payment flow, and payout
onboarding at the gateway. Neither can be written without live
credentials, and a form that collected a bank account number and posted
nowhere would be worse than a visible gap.

**One thing is genuinely half-built rather than merely unrendered:**
issuing a Supabase session after a successful phone recovery. It works on
the mock driver; against Supabase it needs `auth.admin.generateLink`,
which cannot be written blind. The route says so in its response rather
than pretending.

### Operational
- **Error reporting is a seam, not a vendor.** `src/lib/observability/errors.ts`
  is a seventh portability seam, ESLint-enforced like the rest. Every
  unhandled API failure now gets a **correlation id** that goes to both the
  log and the caller, so a support ticket is one grep. PII is stripped
  against the analytics allowlist before anything is emitted.
  `@sentry/nextjs` is deliberately NOT installed — `deliver()` is the only
  function that changes when a DSN exists, and preflight reports MOCK even
  if `SENTRY_DSN` is set, because a DSN with no SDK is exactly the false
  green a preflight exists to prevent.
- **PostHog needs a key, not code.** `track()` posts to `/capture/` as soon
  as `NEXT_PUBLIC_POSTHOG_KEY` is set; until then it logs structured JSON.
  It now tags events with the normalised `APP_ENV` — it was reading the raw
  variable, which would have split one environment's funnel across `prod`
  and `production`.
- ~~`lint:gherkin` not wired into CI~~ — **done.** `.github/workflows/ci.yml`
  now runs typecheck · lint · gherkin · migrations · unit · preflight ·
  build, plus a non-blocking pending-scenario count.
  `@regression` still needs a database and is deliberately absent: a green
  tick from placeholder secrets is worse than a visible gap.
- ~~No cross-driver contract tests~~ — **done.** `src/lib/db/contract.test.ts`
  asserts every RPC the repositories call exists in the mock with a
  matching shape. **It found a real bug on its first run**: `contest_no_show`
  was missing entirely, so a mentor disputing a no-show — their most
  reputationally charged action — hit a 500 in offline dev.
- Invoice gaplessness under **concurrent** issuance is untested. Trivial to
  prove single-threaded, easy to break under load.
- Rate limiting covers OTP, invites, free campaigns, account recovery,
  topic creation, support, cohort invites, phone sign-in, **checkout and
  session (class) creation** (`src/lib/api/rateLimit.ts`). The higher-stakes
  half of that list runs through `consumeBoth` — Postgres-backed, fails
  closed, spans every Render instance (migration 033/J1) — not just the
  free in-process layer in front of it. Two entries in the same table,
  `auth` and `registration`, have no call site on purpose: superseded by a
  DB-level per-phone-number cap and by a phone-first auth design that made
  the original per-identifier concept obsolete, both documented at the
  table itself rather than left as an unexplained gap.
- No backup or restore drill.
- Storage buckets `verification-documents` and `session-materials` must be
  created as **private** before the Supabase driver works.

---

## 13. Constraints any new specification must respect

1. Money is integer paise. A unit test fails the build if a float reaches a money field.
2. **Money never lands in our account** — a licensed aggregator holds and splits.
3. Every money mutation is idempotent, keyed by an external event id.
4. One human = one profile; roles are memberships. Granting **adds**, never replaces.
5. `active_role` cookie is a hint, never an authority.
6. Admin is internal staff only. No public registration route, ever.
7. RLS on every table, default deny then grant.
8. Fail closed on flags, safety, payments, cron secret and OTP.
9. Store storage **paths**, never URLs.
10. Never store bank account numbers, PAN, passwords — or OTPs in plaintext.
11. No `any` in auth, identity, verification or payment code.
12. Migrations forward-only and numbered; QA first, never prod-first.
13. The product name is `brand.name`, never a literal.
14. Vertical slices: a story ships DB + API + UI together.
15. Verification applies **regardless of price**. Free is not a way around it.
16. Reputation is **derived**, never incremented.
17. Session state transitions are enforced by trigger.
18. A block filters at the **repository** layer, never only in the UI.
19. Analytics events carry no personal data — opaque identifiers only.
20. Retention periods are **configuration**, and every deletion writes an audit row.

---

## 14. Recommended next specification

**1. QA Supabase + run migrations 001–042.** Converts 62 triggers and 143
policies from intentions into guarantees and unblocks 261 scenarios. Needs
a human with a Supabase account; everything else is blocked behind it.
Steps in §15.

**2. Step definitions for the `@pending` set**, starting with the rules
carrying real exposure: `verified_title` immutability, the
serving-government acknowledgement, payment idempotency including the
rejected-webhook case, and **invoice gaplessness under concurrent
issuance** — tested with parallel issuance, not sequential.

**3. The gateway handoff.** Two stubs, both needing live Razorpay Route
credentials and neither writable blind: the redirect into the hosted
payment flow (`CheckoutButton.tsx`) and payout onboarding
(`/mentor/payouts`). Until these land, a learner can reach checkout and a
mentor can see their KYC state, but no rupee can move end to end. Both
screens say so on the page rather than pretending.

**4. The UI layer for what still has only APIs** — scheduling,
cancellation, waitlist, safety, materials, DPDP. Ordinary work, no
unknowns. The money journeys are done; these are what remain.

**5. What Phase D deliberately left as schema only** — F19 volume tiers
and F45 co-teaching. Both have tables in 028 so a later migration is
additive rather than a redesign, and neither has a route or a screen. A
table is not a feature, and this document does not count it as one.

Co-teaching is the harder of the two: `session_co_mentors.share_bps`
decides how a payout splits, so wiring it means touching `release_payout`
— which is the function that already had a per-session/per-order bug. Not
work to bolt on quickly.

> **Done since this list was last written**, so a reader does not re-do it:
> CI hardening (`.github/workflows/ci.yml` runs seven gates),
> cross-driver contract tests (`src/lib/db/contract.test.ts`), all of
> Sprint 6 including admin scopes (023 — the privilege edge described here
> previously is closed), and the three money journeys of Phase C.

---

## 15. Phase A — what a human has to do, in order

Nothing in §14 is provable until this happens. **Measured 2 Aug 2026: no
Supabase credentials exist in `.env.local` or the shell.**

> ⚠️ **QA FIRST, NEVER PROD-FIRST** (`CLAUDE.md` rule; `docs/ENVIRONMENTS.md`).
> Two separate Supabase projects. Migrations are applied to QA, observed,
> and only then promoted. Prod is not a place to find out that a trigger
> does not compile.

1. **Create the QA Supabase project.** Note the project URL, the anon key
   and the service-role key.

2. **Use the direct/pooler PostgreSQL connection for migrations.** The current runner invokes `psql` transactionally and does not need an `exec_sql` RPC.

3. **Create both private buckets:** `verification-documents` and
   `session-materials`. Private, not public — we store paths and issue
   short-lived signed URLs, and a public bucket makes that pointless.

4. **Configure both credential classes** (see `.env.qa.example`): runtime/E2E/seed uses `SUPABASE_URL_QA` + `SUPABASE_SERVICE_ROLE_KEY_QA`, while migrations use `SUPABASE_DB_URL_QA=postgresql://...`.

5. **Dry run, then apply:**
   ```bash
   npm run verify:migrations
   npm run migrate -- --env qa --dry-run
   npm run migrate -- --env qa
   ```

6. **Report what actually happened.** Which triggers fired, which policies
   bit, and anything that behaved differently from the mock. The
   differences are the valuable output — the mock is a mirror written by
   the same hand as the SQL, so every disagreement is a real finding.

7. **Then, and only then,** `npm run bootstrap:admin` for the first admin.

Prod comes later, from `main`, after QA is clean.

Add `<your-domain>/auth/callback` to the Supabase redirect allowlist while
you are in the dashboard, or the magic link will bounce.

---

## 16. Mock → production: how the switch actually works

Added after Sprint 5, because "it's just one environment variable" was
true of the *data* seam and untrue of the product as a whole.

**Run this before any deploy.** It reads configuration, prints REAL or MOCK
per seam, and exits non-zero if anything is still mock for the target:

```bash
npm run preflight -- --env prod
```

| Seam | Mock / dry run | Real | Switch |
|---|---|---|---|
| Database | CSV under `mock-data/` | Supabase + RLS | `DB_DRIVER=supabase` |
| Auth | `/api/dev/mock-signin`, 6 personas | magic link → `/auth/callback` | `NEXT_PUBLIC_SUPABASE_URL` + `ANON_KEY` |
| Storage | local disk | Supabase Storage | same keys + two **private** buckets |
| Payments | mock aggregator, real HMAC | Razorpay | `PAYMENTS_DRY_RUN=false` + keys |
| SMS / OTP | code logged to console | MSG91 | `OTP_DRY_RUN=false` + `MSG91_AUTH_KEY` |
| Notifications | row recorded, nothing sent | WhatsApp + email | `NOTIFICATIONS_DRY_RUN=false` + keys |

**No application code changes.** Routes, services and components go through
`store()`, `getIdentity()`, `payments()`, `storage()` and `notify()`; none
knows which driver is underneath. That is what the seams buy, and it holds.

### Not just an environment variable

- Two **private** storage buckets must exist.
- The migration runner requires `psql` and `SUPABASE_DB_URL_QA/PROD`; no generic `exec_sql` helper is required.
- `<domain>/auth/callback` must be in the Supabase redirect allowlist.
- Runtime feature flags live in **Postgres**, not the environment. After
  migrating, an admin turns on `enablePayments` and friends from
  `/admin/flags`. They ship OFF by design.

### `/api/dev/mock-signin` cannot reach production

It 404s unless `DB_DRIVER=mock`, and production refuses to boot on mock.
Two independent gates, both fail-closed.

### `NEXT_PUBLIC_APP_ENV` is load-bearing and now validated

`development` / `qa` / `production`, with `dev`, `staging`, `prod`, `live`
as aliases. **An unrecognised value refuses to start.** It used to be
compared to the literal string `"production"` in four separate files — see
§11 for what that silently allowed.

### Test personas

Six seeded identities, each landing in a different product state.
Documented with measured page and endpoint access in
**`docs/PERSONAS.md`**. They exist only under `DB_DRIVER=mock`; a real
deployment has no seeded accounts.

---

## 17. Still an open commercial decision

A ₹7,000 professional-topic group is roughly seventy ₹99 exam seats for the
same operational effort. The code supports either. Which vertical launches
first is worth deciding deliberately rather than defaulting to exam prep
because that is where the docs point.

---

## next — Promote insights (242), NOT BUILT (5 Oct 2026)

Owner cases S3-campaign-acquisition-138 #32 34 35 37 38 94 95 115–120 are
recorded as `fail` by `scripts/probe-promote-insights.mjs` (registered in
tests/owner-cases/registry.json) until this lands. Built so far: only the
pure, integer-only place-fit scorer, `src/lib/promote/insights/scoring.ts`,
with `scoring.test.ts` (11 tests: cases 32, 34, 35, 37, 38/95 scenarios).
No migration exists, in either folder. In order:

1. **SQL, `supabase/migrations-drafts/242_…sql`.** New tables only, no ALTER
   on 228/237: `promotion_place_facts` (channel_id PK → promotion_channels,
   links_allowed null=unknown, member_count, last_activity_at,
   last_verified_at), `promotion_place_topics` (channel_id, concept_key →
   `demand_topic_concepts` from 235 — the existing vocabulary),
   `promotion_insight_settings` (one row: stale_after_days 90, stale_penalty
   25, unknown_activity_penalty 5, min_sample_visits 20, prior_visits 10,
   history_boost_cap 10, full_boost_rate_bp 1000, size_points_max 5,
   repeat_value_min_people 3). RLS on, NO policies (add all three to the
   deny-all ledger in `rlsOnlyTables.test.ts`). Internal sql helpers
   (service_role only): pool concepts (track-linked ∪ terms found in
   title/description ∪ one level of `implies`), credited joiners with their
   ordered touch path (228's last-touch-in-30-days rule), per-joiner
   outcomes (captured `payment_orders` by campaign or its sessions; refunded
   = refunded_paise>0 or refunded/partially_refunded/charged_back; healthy =
   paid and not refunded; attended = `live_attendance` or
   `session_participants.attended`; completed = `certificates`; repeat =
   another captured order after joining), and history across OTHER pools on
   the same track. `promote_place_fit(uuid, boolean default true)` must
   reproduce `scoring.ts` exactly; `promote_place_funnel(uuid)` returns per
   place visits, visitors, joins, assists, paid/captured_paise,
   refunded/refunded_paise, healthy/healthy_paise, attended, completed,
   repeat_buyers and repeat_value_paise (withheld below
   repeat_value_min_people for non-staff), the anonymised touch paths, and a
   mentor-supply funnel (visitors via a place → verification submitted after
   the visit → approved → the pool's accepted partner). Partners CAN arrive
   through a place: the beacon records any signed-in non-organiser, so case
   120 is buildable, not "not available". Gate both: UNAUTHENTICATED →
   FEATURE_DISABLED (everyone, staff included) → NOT_FOUND → FORBIDDEN
   (organiser or `platform` scope). Staff writes, audited with before/after,
   not flag-gated (configuration, as in 235): `promote_admin_place_facts()`,
   `promote_admin_save_place_facts(...)`,
   `promote_admin_save_insight_settings(jsonb, text)`. Flag
   `enablePromoteInsights`: rollout 'none', all three audiences false,
   parent_key 'enablePromoteChannels'. In-chain proof do-block that rolls
   back (235's pattern). Prove on a fresh boot (`run-migrations-pglite`
   with the draft appended) BEFORE moving it into supabase/migrations/.
2. **Mock**: `src/lib/db/mock/promoteInsightsRpc.ts` calling `scoring.ts`;
   case labels in `rpc.ts`; flag rows appended to
   `mock-data/feature_flags.csv` and `src/lib/db/mock/store.ts`.
3. **Repository + routes**: `promoteInsightsRepo` in `store()`;
   `GET /api/promote/campaigns/[id]/insights` (fit + funnel) behind
   `promoteGate` + the new flag, Zod at the boundary; staff routes under
   `/api/promote/admin/place-facts`.
4. **UI**: organiser view as a NEW route (tell the promote agent the path),
   fit-ordered places with their reasons, funnel table with ₹ via
   `rupeesFromPaise`; a minimal audited facts form in the staff console.
5. **Probe**: replace the stub body of `scripts/probe-promote-insights.mjs`
   with real evidence cards (390/1280), flag OFF/ON via
   `scripts/lib/flag-switch.mjs` for BOTH the parent and the new flag; the
   payment/attendance/certificate fixtures need tables added to the
   `/api/dev/arrange` allowlist (E2E_ARRANGE_SECRET is in .env.local).

## Next — recommendations, personalization gate, in-app calls (5 Oct 2026, recs-calls agent hand-off)

Measured: S1 eval on migrations through 240 — HYPER 65 PASS / 0 PARTIAL / 0 FAIL / 0 NA (60 owner cases + 5 added), CLASSIC 27 / 7 / 31 / 0; S2 probe 29 pass + D18 owned by the search agent; S3 recommendation side 56 pass, 67/68 not applicable, 55/57/66 fail (not built).

1. S1/S2 evidence cards (one PNG per case, 390 + 1280 real UI) were NOT produced in the time box. Next: render S1 cards from `reports/recommendation-eval-owner/results.json` plus the `/search?q=…` page as a mapped app persona, and wrap the S2 probe's checks in `scripts/lib/evidence-card.mjs` `runCase`.
2. S3 #55 "too basic": give 239's stored `already_know` reason an effect (the is_repeat rule in `recommend_learning_feed_hyper_r3`).
3. S3 #57 wrong-time dismissal: add a `wrong_time` reason and derive a learner schedule preference read like a typed schedule.
4. S3 #66/#67: pools carry no medium and partners no teaching language or availability — needs a data model before any ranking.
5. Mock driver parity for 239: `src/lib/db/mock/hyperRecommendations.ts` does not mirror round 3 (concept links, typed constraints, reasons, progression); on DB_DRIVER=mock the hyper path behaves as 231. The vocabulary rows also need a `mock-data/hyper_lexicon.csv` for the mock console.
6. The 230/231 hyper vocabularies (`hyper_learning_domain_terms`, `hyper_ambiguous_term_cues`, `hyper_is_filler`, `hyper_spelling_words`) are still literals in SQL and in the mock — move them into `hyper_lexicon` rows (owner rule: no vocabulary in code).
7. A stored learner budget / availability preference (the owner's persona model) — today only typed constraints exist.

### Campaign demand signals (235) — next

Built, flag OFF (`enableCampaignDemandSignals`); see `docs/CAMPAIGN_DEMAND_SIGNALS.md`. Probe
`node scripts/probe-campaign-demand-signals.mjs <base>` passed 36/36 on pglite (4 Oct 2026);
unit 87/87, pglite 9/9. Next, in order:

1. Run the probe against QA once 235 is applied there (the fake connector is not registered on
   the supabase driver unless `DEMAND_SIGNALS_FAKE_CONNECTOR=1`; S3-44/S3-127 then report
   local-only in their notes).
2. The probe leaves 13 "Demand probe · …" pools on the server it runs against; they are
   discoverable like any pool. Cancel them on QA after the run, or teach the probe to.
3. Done (24 Oct 2026): `demand-signals-retention` is a default independent
   `cron-tick` route. Retention also runs on every write and expired rows are invisible;
   the scheduled route remains the backstop for idle pools.
4. Admin console: concept and word-list (lexicon) editing in the UI (the API already accepts
   both); staff dismiss-with-reason from the console (API-only today).
5. Mock driver: `demandSignalsRpc.ts` mirrors every function; a full sequence-parity test like
   Promote's would harden it.
6. Real official-API connectors (YouTube Data API, Telegram Bot API) behind the existing
   `DemandConnector` interface — only the fake provider ships.

## Promote connections (237) — next

- A staff console screen for `promotion_connection_platforms` (the API `PUT /api/promote/admin/connection-platforms/<platform>` exists and is audited; there is no page yet).
- Run `scripts/probe-promote-connections.mjs` against QA once 237 is applied there (Vault branch on a real project), then `npm run qa:anon-surface`.
- A sweep for orphaned secrets (a Vault secret whose connect failed after the put, or local files left by a crashed server).
- Connectors for WhatsApp Business, Facebook Page, Instagram, X and LinkedIn (each needs an approved app or a paid API; today they refuse honestly).
- `verify:sql`: the WASM parser crashes on 237's long DO blocks (tool limitation; Postgres applies them).
- 228's own vocabulary (place kinds, statuses, language names, the default post) is still code; move it to data like 237's copy.
