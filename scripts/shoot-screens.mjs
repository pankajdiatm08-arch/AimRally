#!/usr/bin/env node
/**
 * ===========================================================================
 *  SCREENSHOTS ON REAL DEVICE PROFILES, ONE FOLDER PER PLATFORM
 * ===========================================================================
 *  Photographs the running app as an iPhone, an iPad, an Android phone and a
 *  desktop browser, and sweeps every page for console errors and horizontal
 *  overflow while it is there. The browser is already open and the page is
 *  already rendering; not checking would be waste.
 *
 *      screenshots/ios/<scenario>.png
 *      screenshots/android/<scenario>.png
 *      screenshots/desktop/<scenario>.png
 *
 *  ---- WHY THE ENGINE MATTERS, NOT JUST THE VIEWPORT ---------------------
 *
 *  !!  iOS RUNS ON WEBKIT. Playwright's device descriptors set viewport,
 *      device-pixel-ratio, touch and user agent -- but a "iPhone 13" context
 *      driven by Chromium is still Blink, and every iOS-specific layout bug
 *      lives in WebKit: `100vh` under the Safari toolbar, `-webkit-fill-
 *      available`, sticky inside `overflow`, date-input rendering, flexbox
 *      gap on older Safari. Emulating the box and keeping the wrong engine
 *      finds none of them. So iOS profiles launch WEBKIT.
 *
 *  !!  ANDROID GENUINELY IS CHROMIUM, so Pixel/Galaxy profiles on Chromium
 *      are faithful rather than approximate. That asymmetry is real and is
 *      the reason the two platforms are not treated identically here.
 *
 *  !!  IF WEBKIT IS MISSING THE iOS PASS IS REPORTED AS SKIPPED, NOT
 *      SILENTLY RUN ON CHROMIUM. A folder of "iOS" screenshots taken with
 *      Blink is worse than an empty folder, because it looks like coverage.
 *
 *  ---- TWO CHECKS THAT ARE NOT SCREENSHOTS -------------------------------
 *
 *  !!  STICKY IS NEUTRALISED FOR THE CAPTURE ONLY. `layout.tsx` header is
 *      `sticky top-0`, which is correct. A fullPage screenshot is STITCHED
 *      from scrolled frames, and a sticky element re-anchors at every step,
 *      so it gets painted into the MIDDLE of the tall image and looks
 *      exactly like a broken layout -- it was reported as one. The tell is
 *      that it lands at a different height on every page.
 *
 *  !!  HORIZONTAL OVERFLOW IS MEASURED, because a screenshot cannot show
 *      it: the capture widens to fit, so a page that side-scrolls on a
 *      phone photographs perfectly. It found the mobile header pushing
 *      32px past a 360px viewport on the admin console.
 *
 *      The test is BEHAVIOURAL — scroll the page and see if it moves —
 *      because `documentElement.scrollWidth > clientWidth`, which is what
 *      it used to be, counts content inside nested scroll containers and
 *      failed four phones on a page that cannot scroll at all. See the
 *      note at the measurement itself.
 *
 *  Usage:
 *    node scripts/shoot-screens.mjs [baseUrl] [--only slug] [--platform ios]
 */
import { chromium, webkit, devices } from "@playwright/test";
import { appendFileSync, mkdirSync, existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const BASE = (args.find((a) => a.startsWith("http")) ?? process.env.BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const ONLY = argOf("only", "");
const PLATFORM = argOf("platform", "");
/** One device profile by id (`1280`, `iphone-13`, …), for a quick run. */
const PROFILE = argOf("profile", "");
const OUT = argOf("out", "screenshots");
const FRESH = !args.includes("--keep");

/**
 * The coverage pass — every static page route, derived from the filesystem.
 * See the block comment above `staticPageRoutes`.
 *
 *   --coverage-only          skip the 51 curated shots, run only coverage
 *   --no-coverage            skip coverage, run only the curated shots
 *   --coverage-route <part>  only coverage routes containing <part>
 *
 * `--only` filters the CURATED shots, so it implies "no coverage" — a
 * filtered run exists to re-take a handful of shots, and silently adding 92
 * more would defeat that.
 */
const COVERAGE_ROUTE = argOf("coverage-route", "");
const COVERAGE_ONLY = args.includes("--coverage-only");
const DO_COVERAGE = !args.includes("--no-coverage") && (COVERAGE_ONLY || !ONLY);
const DO_CURATED = !COVERAGE_ONLY;

const LIVE_SESSION = "11111111-1111-4111-8111-000000000011";
/**
 * !!  A PAID SESSION, AND IT MATTERS. Session ...0001 is FREE, so /checkout
 *     renders "this class is free, there is nothing to pay" and photographs
 *     none of the payment UI. The first run of this script captured exactly
 *     that and looked fine.
 */
const PAID_SESSION = "11111111-1111-4111-8111-000000000009";
const FREE_SESSION = "11111111-1111-4111-8111-000000000001";

/**
 * !!  ONE POOL PER LIFECYCLE STAGE, ON PURPOSE.
 *
 *     `poolStage` resolves gathering -> viable -> matched -> scheduled,
 *     plus expired and cancelled, and each renders different copy and a
 *     different checklist position. Photographing one pool proves one
 *     branch. These four are the seeded rows that sit in the four states
 *     a learner can actually land on.
 */
const POOL_GATHERING       = "22222222-2222-4222-8222-000000000001";  // below floor
const POOL_OPEN_TO_MENTORS = "22222222-2222-4222-8222-000000000002";  // enough people
const POOL_MATCHED         = "22222222-2222-4222-8222-000000000003";  // partner accepted
const POOL_EXPIRED         = "22222222-2222-4222-8222-000000000004";  // ran out of time

const SERIES = "55555555-5555-4555-8555-000000000001";

/**
 * !!  TWO ORDERS IN DIFFERENT STATES. `...0001` is `paid_held` — money
 *     taken, not yet released — which is what an invoice and a withdrawal
 *     quote are about. `...0002` is `released`, which is the only state
 *     where tranches have anything to show.
 */
const ORDER_PAID     = "33333333-3333-4333-8333-000000000001";
const ORDER_RELEASED = "33333333-3333-4333-8333-000000000002";
/** The 12-part class caught mid-flight — see `scripts/seed-mixed-milestones.mjs`. */
const MIXED_MILESTONES = "11111111-1111-4111-8111-000000000017";

/**
 * !!  A SCREENSHOT OF "Loading..." IS NOT COVERAGE.
 *
 *     Reported by the owner's reviewer after auditing the 196-shot set:
 *
 *       · `/admin/flags` was captured showing "0 of 0 controls shown" on
 *         BOTH desktop widths. The console redesign is the thing the shot
 *         exists to prove, and it photographed an empty one.
 *       · `/admin/refunds` was captured mid-fetch, reading
 *         "Rules in force — Loading...".
 *
 *     Their verdict was exact: "the visual probe is currently vacuous."
 *     A green sweep that photographs empty states silently certifies
 *     nothing, which is worse than a red one.
 *
 *     So a shot may now declare what must be TRUE on the page before the
 *     shutter opens. `ready` is a CSS selector that must match, and/or
 *     `absent` is text that must NOT be present. Failure is loud and
 *     counted — it does not silently write the file and move on.
 */
const READY = {
  "19-admin-flags": {
    // The console renders a row per flag. Zero rows is the defect.
    ready: "[data-flag-row], table tbody tr, [data-testid='flag-row']",
    // 179 rows, fetched and drawn client-side. See the note at the wait.
    readyTimeout: 20_000,
    absent: ["0 of 0"],
    why: "the flag console must have flags in it",
  },
  "20-admin-refunds": {
    absent: ["Loading…", "Loading..."],
    why: "refund rules must have resolved, or failed visibly",
  },

  /*
   * !!  THESE THREE ARE THE REASON `READY` EXISTS, APPLIED TO THE SHOTS
   *     THAT NEEDED IT MOST.
   *
   *     An external review asked whether `45-series-resumed` genuinely
   *     proved a partially paid resume. It did not — and neither did the
   *     product. The page computed its total from `remainingOccurrences`,
   *     a SCHEDULING question, so with one occurrence paid at Rs 1,299 it
   *     announced "Classes in this purchase 2 - Total Rs 2,598" and offered
   *     to charge double. The shot had been photographing that for weeks
   *     and nothing objected, because the URL resolved and the page
   *     rendered.
   *
   *     So the contract is the NUMBERS now, not the absence of a spinner. A
   *     shot of a resume state that does not say something is already paid
   *     for is not a shot of a resume state.
   */
  "45-series-resumed": {
    text: ["already paid for", "nothing is charged twice"],
    absent: ["Classes in this purchase 2", "for 1 classes"],
    why: "a resumed series must show a partial charge with correct singular/plural copy",
  },
  "43-checkout-first-time": {
    /*
     * A receipt is what this shot used to be. The contract is the exact
     * paid-state sentence, not the word "Paid" — which also appears in
     * "Your payments" navigation and in refund copy, and so failed this
     * shot on five profiles for the wrong reason before the arrangement
     * was fixed.
     */
    text: ["Checkout"],
    absent: ["You have already paid for this"],
    why: "this is the payment sheet before paying, not a receipt",
  },
  "44-paid-confirmed": {
    absent: ["Loading…", "Loading..."],
    why: "the confirmed seat must have resolved",
  },

  /*
   * !!  THE iPAD MONEY AND ASSESSMENT SHOTS. An external review asked for
   *     these specifically, having not found them in the set it reviewed.
   *     They were absent for the SAME reason as 43-45 — arrangements that
   *     consumed their own fixtures, so later device profiles wrote no file
   *     — and all three land on all three iOS profiles now.
   *
   *     Contracts added rather than left at "a file exists", because a file
   *     existing is exactly what made the "0 of 0" flag console pass. A
   *     refund screen with no amount on it and an assessment list showing
   *     the empty state are both perfectly valid screenshots of nothing.
   */
  "39-withdraw-refund": {
    // The QUOTE is the whole point: how much comes back, before committing.
    text: ["You would get back", "Withdraw and get"],
    absent: ["Loading…", "Loading..."],
    why: "a refund screen without the amount proves nothing about refunds",
  },
  /*
   * !!  `absent` CARRIES THIS CONTRACT; THE `text` NEEDLE IS NEARLY
   *     VACUOUS AND IS KEPT ONLY AS A "DID THE PAGE RENDER AT ALL" CHECK.
   *     "Assigned and eligible tests" is the section eyebrow and sits
   *     OUTSIDE the `runs.length ?` conditional in `/assessments/page.tsx`,
   *     so it is present on the empty state too. Worth stating, because a
   *     needle that cannot fail reads like coverage in review.
   */
  "40-assessments": {
    text: ["Assigned and eligible tests"],
    absent: ["No assessment is assigned yet"],
    why: "the documented empty state is what this shot used to photograph",
  },
  /*
   * !!  THE CONTRACT IS THE MIXED STATE, AND TWO OBVIOUS WAYS TO WRITE IT
   *     ARE BOTH WRONG.
   *
   *     `"Show 3 completed"` pins the COUNT — and failed on five of seven
   *     profiles within one run, because part 4 is only 40 minutes long:
   *     the sweep crossed its end and three completed became four. A
   *     fixture anchored to the seed epoch keeps moving while real time
   *     does.
   *
   *     `["finished", "running now", "still to come"]` looks stronger and
   *     is VACUOUS: that is the colour legend, rendered from a literal
   *     `["done","now","ahead"]` array, so all three words are on the page
   *     whatever state the class is in. It would pass on twelve finished
   *     segments — the exact thing this shot exists to rule out.
   *
   *     What is left is the pair that is both real and time-independent:
   *
   *       · "completed part" comes from the collapse toggle, which is
   *         gated on `doneList.length > 0` — so at least one part HAS run;
   *       · "Not for sale" absent means `sellableState` still allows a
   *         purchase — so at least one part has NOT run.
   *
   *     Something finished and something still to come is the mixture,
   *     stated without depending on which minute the sweep reached.
   */
  "47-milestones-mixed": {
    text: ["12 parts", "completed part"],
    absent: ["Not for sale", "Loading…", "Loading..."],
    why: "some parts must have run and some must remain — that is the state",
  },
  /*
   * !!  THE CONTRACT IS THE PRIVACY MODEL, because that is what was in
   *     dispute. The page must show the question, the partner's answer,
   *     that the asker is NOT named, and its own statement that an
   *     answered question becomes public — so the screenshot cannot later
   *     be cited as evidence of a private answer channel, which does not
   *     exist.
   */
  "48-question-prejoin": {
    text: ["Asked before joining", "Asked by a prospective learner", "Public if answered"],
    absent: ["Loading…", "Loading..."],
    why: "a pre-join question, answered, with the asker unnamed and the rule stated",
  },
  "49-pool-waiting-room": {
    /*
     * Read off the component, not guessed — see the note on 48's needle.
     *
     * ⚠️  "Waiting room", NOT "Campaign waiting room". The heading was
     *     renamed when `campaign` — the TABLE name — was taken out of
     *     user-facing copy, and this contract still asserted the old
     *     string, so all SEVEN device profiles failed the run with
     *     "page never showed Campaign waiting room".
     *
     *     The contract was right to fail: a needle copied from a
     *     component is a promise to update both together. Worth noting
     *     that this is the failure mode you WANT — the alternative is a
     *     needle loose enough to match a renamed screen, which would have
     *     photographed the change and certified nothing.
     */
    text: ["Waiting room", "Questions learners want covered"],
    absent: ["Loading…", "Loading..."],
    why: "the private channel must actually be on screen, with its Q&A",
  },
  "46-assessment-result": {
    // A scored attempt always carries a percentage.
    text: ["%"],
    absent: ["No assessment is assigned yet", "Loading…", "Loading..."],
    why: "the result screen is the only one that cannot exist unless every step worked",
  },

  /*
   * !!  `text` ASSERTS THE SHOT FOUND WHAT IT EXISTS TO PHOTOGRAPH.
   *
   *     A correct URL is not a loaded result set. These two shots are the
   *     mixed-results and search-by-person journeys — the ones Search is
   *     supposed to be the moat for — and they spent a whole release
   *     capturing an empty no-match page. "Nothing matches" is a perfectly
   *     valid SCREEN and a useless thing for these two shots to contain.
   */
  "34-search-results": {
    text: ["relevant option"],
    absent: ["No close match"],
    why: "the mixed-results shot must actually contain results",
  },
  "35-search-partner": {
    text: ["Anita"],
    absent: ["No close match"],
    why: "searching a partner by name must return that partner",
  },
  /*
   * Asserts the LABEL, not just that something rendered. A card that
   * showed an external person WITHOUT saying they are not a member would
   * be the actual defect this feature has to avoid.
   */
  "42-wider-network": {
    text: ["External public result", "Why it matched"],
    why: "external results must be labelled as external and show their evidence",
  },
};

/** slug, url, persona, note */
const SHOTS = [
  ["01-landing",          "/",                                        "anonymous", "first impression, signed out"],
  ["02-discover",         "/discover",                                "learner",   "browse + pool cards + capacity meter"],
  ["03-search",           "/search",                                  "learner",   "universal search"],
  ["04-class-paid",       `/sessions/${PAID_SESSION}`,                "learner",   "a paid class page"],
  ["05-checkout",         `/sessions/${PAID_SESSION}/checkout`,       "learner",   "payment UI + refund disclosure"],
  ["06-class-free",       `/sessions/${FREE_SESSION}`,                "learner",   "a free class page"],
  ["07-live-room",        `/sessions/${LIVE_SESSION}/live`,           "learner",   "live room + device check"],
  ["08-notifications",    "/notifications",                           "learner",   "tone accents: border + word"],
  ["09-progress",         "/progress",                                "learner",   "milestones / syllabus blocks"],
  ["10-orders",           "/orders",                                  "learner",   "orders, refunds, invoices"],
  ["11-campaign-new",     "/campaigns/new",                           "learner",   "start a pool form"],
  ["12-settings-profile", "/settings/profile",                        "learner",   "profile editing"],
  ["13-settings-notify",  "/settings/notifications",                  "learner",   "form + switch density"],
  ["14-partner-home",     "/mentor",                                  "dual",      "the partner side"],
  ["15-partner-session",  "/mentor/sessions/new",                     "dual",      "create a class"],
  ["16-partner-earnings", "/mentor/earnings",                         "dual",      "money to the partner"],
  /**
   * !!  THE FIFTH FIELD IS THE FLAGS THIS SHOT NEEDS TURNED ON.
   *
   *     Without it this captured a 404 on every device, every run:
   *     `enableCohorts` is stored with all three audiences explicitly false,
   *     so the feature is genuinely off for `dual`. The sweep said so —
   *     `17-cohorts: HTTP 404 as dual` — and the shot stayed in anyway.
   */
  ["17-cohorts",          "/cohorts",                                 "dual",      "groups", ["enableCohorts"]],
  // enableCohorts, like 17: with it off for the viewer, /institutions is now
  // a "Coming soon" band (9 Oct, A10) rather than a pitch for a closed feature.
  ["18-institutions",     "/institutions",                            "dual",      "the college side", ["enableCohorts"]],
  ["19-admin-flags",      "/admin/flags",                             "admin",     "flag console"],
  ["20-admin-refunds",    "/admin/refunds",                           "admin",     "refund console"],
  ["21-notes",            "/notes",                                   "learner",   "notes feed + votes"],
  ["22-support",          "/support",                                 "learner",   "support + FAQ"],
  ["23-install",          "/install",                                 "learner",   "PWA install hub"],
  ["24-trust",            "/trust",                                   "learner",   "trust centre"],
  /**
   * !!  THE THREE DOORS A STRANGER USES, AND NONE OF THEM WAS EVER CAPTURED.
   *
   *     Every shot above is of a page seen by an ALREADY SIGNED-IN persona,
   *     or the landing page. The screens where somebody arrives, creates an
   *     account and signs in had no visual check at all — the same blind spot
   *     that let the product ship with no sign-up page and with `username`
   *     collected by nothing.
   *
   *     `anonymous`, deliberately: a signed-in visitor is redirected away
   *     from all three, so shooting them as a persona would capture the
   *     redirect target and quietly prove nothing.
   */
  ["25-signup",           "/signup",                                  "anonymous", "create an account: name, username, number"],
  ["26-signup-partner",   "/signup?next=%2Fjoin%2Fmentor",            "anonymous", "same form, arriving from the partner card"],
  ["27-signin",           "/login",                                   "anonymous", "sign in + the first-time-here route to sign-up"],
  ["28-signin-phone",     "/login/phone",                             "anonymous", "phone sign-in, which never creates an account"],

  /**
   * !!  THE MOST DIFFERENTIATED FLOWS IN THE PRODUCT HAD NO SHOTS AT ALL.
   *
   *     Reported after an audit of the 196-shot set: "I cannot say the most
   *     differentiated/newest flows are visually verified." Correct, and
   *     worse than it sounds — the 28 shots above are the ordinary
   *     marketplace surfaces. The pooling mechanic, which is the entire
   *     reason this product is not another catalogue, was photographed
   *     nowhere.
   *
   *     Each carries the flags it needs in the fifth field. A shot that
   *     silently captures a 404 because its feature is off is the defect
   *     the `enableCohorts` entry above already taught.
   */
  ["29-pool-gathering",   `/campaigns/${POOL_GATHERING}`,             "learner",   "a pool below its floor — the 0->1 surface", ["enableConsumerPooling", "enableStudentCampaigns"]],
  ["30-pool-viable",      `/campaigns/${POOL_OPEN_TO_MENTORS}`,       "learner",   "enough learners, now recruiting a partner", ["enableConsumerPooling", "enableStudentCampaigns"]],
  ["31-pool-matched",     `/campaigns/${POOL_MATCHED}`,               "learner",   "a partner accepted — the pool became a class", ["enableConsumerPooling", "enableStudentCampaigns"]],
  ["32-pool-expired",     `/campaigns/${POOL_EXPIRED}`,               "learner",   "expired without enough people, nobody charged", ["enableConsumerPooling", "enableStudentCampaigns"]],
  ["33-demand-feed",      "/mentor/demand",                           "dual",      "demand waiting for a partner — formed groups, not empty topics"],
  /*
   * !!  THE PARAM IS `q`, AND `?query=` SILENTLY RETURNS NOTHING.
   *
   *     These two shipped as `?query=BPSC` and `?query=Anita`, which the
   *     page ignores — so it rendered the same unfiltered "No close match"
   *     state as `03-search` and all three files came out BYTE-FOR-BYTE
   *     IDENTICAL on every device. An external review caught it by hashing
   *     them, which is the only reason it was not mistaken for coverage.
   *
   *     Measured, not assumed: `/search?q=BPSC` answers with 30 relevant
   *     options, `/search?query=BPSC` with "No close match".
   *
   *     Both now carry a `READY` contract as well, because a correct URL
   *     is not the same as a loaded result set.
   */
  ["34-search-results",   "/search?q=BPSC",                           "learner",   "MIXED result types together, which the no-match shot cannot show"],
  ["35-search-partner",   "/search?q=Anita",                          "learner",   "searching for a PERSON by name"],
  ["36-series-checkout",  `/series/${SERIES}/checkout`,               "learner",   "one click, N orders — the series payment sheet", ["enableSeries", "enableSeriesMilestones", "enablePayments"]],
  /*
   * !!  `learner2`, NOT `learner`. This order belongs to Priya
   *     (…0004); Ravi would get a refusal and the shot would photograph
   *     it. The orders pages are correctly scoped to the payer, so the
   *     persona has to match the row — the mistake the `17-cohorts` entry
   *     above records in its other form.
   */
  ["37-order-tranches",   `/orders/${ORDER_RELEASED}/tranches`,       "learner2",  "milestone tranches and what has been released", ["enablePayments", "enableEscrow"]],
  ["38-order-invoice",    `/orders/${ORDER_PAID}/invoice`,            "learner",   "an invoice a learner can actually keep", ["enablePayments", "enableInvoices"]],
  ["39-withdraw-refund",  `/orders/${ORDER_PAID}/withdraw`,           "learner",   "the refund quote BEFORE committing to withdraw", ["enablePayments", "enableRefunds", "enableLearnerWithdrawalRefunds"]],
  ["40-assessments",      "/assessments",                             "learner",   "the assessment list", ["enableAssessments"]],
  ["41-reconciliation",   "/admin/reconciliation",                    "admin",     "the finance console that now ships ON", ["enableReconciliation"]],
  /*
   * !!  THE RARE QUERY A CATALOGUE CANNOT ANSWER.
   *
   *     "PCR" matches nothing LearnRelay teaches, which is exactly the
   *     case resolver 2 exists for: the wider network says such people
   *     exist, each result labelled an external public result with its
   *     sources shown. A shot of a query the catalogue CAN answer would
   *     prove the section renders and not that it is useful.
   */
  ["42-wider-network",    "/search?q=PCR",                            "learner",   "external public results with their evidence", ["enableWiderNetworkResults"]],

  /*
   * !!  THREE SHOTS THAT NEED A STATE ARRANGED FIRST. See `ARRANGE`.
   *
   *     `newbie` throughout: it is the EMPTY account, and "first time"
   *     is only true for a persona that has never bought anything. Using
   *     `learner` is what made the original checkout shot a receipt.
   */
  ["43-checkout-first-time", "/",                                      "newbie",    "a first-time buyer's payment page, before paying", ["enablePayments"]],
  ["44-paid-confirmed",      "/",                                      "newbie",    "…and the confirmed seat after the money moved", ["enablePayments"]],
  ["45-series-resumed",      "/",                                      "learner2",  "a series resumed with one occurrence already paid", ["enableSeries", "enableSeriesMilestones", "enablePayments"]],
  ["46-assessment-result",   "/",                                      "learner",   "a real attempt: assigned, answered, submitted, scored", ["enableAssessments"]],
  /*
   * !!  THE SHOT `MilestoneProgress` WAS BUILT FOR, AND NEVER HAD.
   *
   *     The bar shows three states — finished, running now, still to come —
   *     with width carrying duration and finished parts collapsed behind a
   *     count. Every previous shot of it was FIVE identical grey segments,
   *     because the seed's longest class has five parts and all of them are
   *     in the future. The component's entire reason for existing was
   *     outside the visual sweep.
   *
   *     `scripts/seed-mixed-milestones.mjs` adds a 12-part class starting
   *     140 minutes before the seed epoch: 3 finished, 1 running, 8 to
   *     come. That also crosses the width at which the bar's old
   *     `overflow-hidden` silently CLIPPED segments — five parts never
   *     reaches it.
   */
  ["47-milestones-mixed",    `/sessions/${MIXED_MILESTONES}`,          "learner4",  "12 parts mid-flight: 3 finished, 1 running, 8 to come"],
  /*
   * !!  THE TWO QUESTION CHANNELS THAT EXIST, PHOTOGRAPHED AS THEY ARE.
   *
   *     Asked for directly, after a discussion about whether a partner can
   *     answer a pre-join question privately. **They cannot** —
   *     `answer_question` writes `answer` and it becomes visible; the only
   *     other state is `moderation_status = 'hidden'`, which hides the
   *     whole question from everybody, and `p_anonymous` is the ASKER's
   *     choice at ask time, not the partner's. These shots therefore
   *     document the real behaviour and must not be read as evidence of a
   *     per-answer public/private switch.
   *
   *       48 — a CLASS pre-join question, asked before paying and answered
   *            publicly, with the asker not named in the projection (065).
   *       49 — a POOL waiting room, which is the private one: readable only
   *            by members, the originator, the accepted partner or an admin
   *            (140), so a prospective learner cannot post there at all.
   *
   * !!  AND A POOL QUESTION CANNOT BE ANSWERED. Asked directly whether the
   *     campaign owner's answer is captured: it is not, because there is
   *     nothing to capture. `campaign_waiting_questions` has
   *     `submit_campaign_waiting_question`, `vote_…` and `moderate_…` and
   *     **no answer function** — the pool channel collects and RANKS what
   *     learners want covered ("Questions learners want covered"), which is
   *     an agenda, not a Q&A. The only answered question in the product is
   *     the class pre-join one in 48.
   */
  ["48-question-prejoin",    "/",                                      "learner4",  "a pre-join question, answered publicly, asker unnamed", ["enablePreJoinQuestions", "enableSessionQuestions"]],
  ["49-pool-waiting-room",   "/",                                      "learner",   "the pool waiting room — private to the people in it", ["enableCampaignWaitingRoom"]],
  /*
   * !!  50 IS SHOT AS `anonymous`, AND THAT IS THE ASSERTION.
   *
   *     The footer promised "Privacy and data rights" and pointed at
   *     `/settings/privacy`, which opens with `getIdentity()` — so a
   *     signed-out visitor deciding whether to hand over a phone number
   *     was shown a sign-in wall instead of an answer. Photographing this
   *     as a learner would prove nothing; the whole point is that a
   *     stranger can read it.
   *
   *     51 is the same text behind the door, where the CONTROLS live. They
   *     share one component, so the pair also shows the public copy cannot
   *     drift away from the private one.
   */
  ["50-privacy-public",      "/privacy",                               "anonymous", "the privacy notice, readable BEFORE signing up"],
  ["51-privacy-controls",    "/settings/privacy",                      "learner",   "the same notice plus deletion, for a signed-in person"],
];

/**
 * Platform -> engine + contexts. `devices[...]` supplies viewport, DPR,
 * touch, mobile flag and user agent; the engine supplies the rendering.
 */
const PLATFORMS = [
  {
    name: "ios",
    engine: webkit,
    engineName: "webkit",
    profiles: [
      { id: "iphone-se", device: devices["iPhone SE"] },
      { id: "iphone-13", device: devices["iPhone 13"] },
      { id: "ipad", device: devices["iPad (gen 7)"] },
    ],
  },
  {
    name: "android",
    engine: chromium,
    engineName: "chromium",
    profiles: [
      { id: "pixel-5", device: devices["Pixel 5"] },
      { id: "galaxy-s9", device: devices["Galaxy S9+"] },
    ],
  },
  {
    name: "desktop",
    engine: chromium,
    engineName: "chromium",
    profiles: [
      { id: "1280", device: { viewport: { width: 1280, height: 900 } } },
      { id: "1920", device: { viewport: { width: 1920, height: 1080 } } },
    ],
  },
];

/* -- sign-in -------------------------------------------------------------- */

const cookieCache = new Map();
async function signIn(persona) {
  if (persona === "anonymous") return [];
  if (cookieCache.has(persona)) return cookieCache.get(persona);
  const res = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ as: persona }),
  });
  if (!res.ok) throw new Error(`mock-signin as ${persona}: ${res.status}`);
  const parsed = (res.headers.getSetCookie?.() ?? []).map((line) => {
    const [pair] = line.split(";");
    const eq = pair.indexOf("=");
    return { name: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim(), url: BASE };
  });
  cookieCache.set(persona, parsed);
  return parsed;
}

/* -- flags ---------------------------------------------------------------- */

/**
 * ⚠️  A SCREENSHOT OF A FEATURE YOU CANNOT SEE IS WORSE THAN NO SCREENSHOT.
 *
 *     `17-cohorts` photographed a 404 page on every device, every run, for as
 *     long as the shot existed. Not a bug in the page: `enableCohorts` is
 *     stored with `learnerEnabled`, `mentorEnabled` AND `anonymousEnabled` all
 *     false, so it is genuinely off for the `dual` persona the shot uses. The
 *     sweep dutifully reported `HTTP 404 as dual` and the shot stayed in.
 *
 * ⚠️  THERE IS NO ENVIRONMENT VARIABLE FOR A FLAG, AND `localStorage` IS NOT
 *     CONSULTED EITHER.
 *
 *     Flags live in Postgres and are resolved per caller by
 *     `feature_flags_for_current_user` (169). `src/lib/config/flags.ts` reads
 *     them through the store and touches `process.env` only for
 *     `DB_CONFIGURED`. Setting `NEXT_PUBLIC_ENABLE_COHORTS` would change
 *     nothing at all — the value is not read from anywhere in the process.
 *
 *     The admin API is the only door, which is exactly what
 *     `scripts/journey-ui.mjs` already does.
 *
 * ⚠️  AND THE MASTER SWITCH IS NOT ENOUGH. `enabled` plus an audience.
 *
 *     `coalesce(learner_enabled, enabled)` means an explicit `false` on the
 *     audience survives the master being turned on. Anything that flips a
 *     flag for a test and does not also set the audience is asserting against
 *     a door it never opened.
 */
/**
 * ⚠️  THE API TAKES `learner`; THE STORED ROW CALLS IT `learnerEnabled`.
 *
 *     Two vocabularies for one thing, and mixing them fails in opposite
 *     directions. Sending the row's field name is refused outright —
 *     `422 Invalid enum value. Expected 'global' | 'learner' | 'mentor' |
 *     'anonymous', received 'learnerEnabled'` — which at least says so.
 *     READING the API's name off the row is worse: `row["learner"]` is
 *     `undefined`, no error, and the audience is silently skipped.
 *
 *     `scripts/journey-ui.mjs` solves this a different way and is CORRECT:
 *     its `readFlags` normalises the row as it reads it (`learner:
 *     row.learnerEnabled`), so a single list of API names works there. I
 *     briefly "fixed" that file on the assumption it had this bug; it does
 *     not, and the edit was reverted.
 *
 *     This file keeps the row shape as the API returns it, so it needs both
 *     names — hence one pair, written down once.
 */
const AUDIENCES = [
  { api: "learner", field: "learnerEnabled" },
  { api: "mentor", field: "mentorEnabled" },
  { api: "anonymous", field: "anonymousEnabled" },
];
let adminCookie = "";
const flagRestore = [];

/* ── arranging a state before photographing it ──────────────────────────── */

/**
 * A persona's cookie header, for calling the product's own APIs.
 * `signIn` already caches, so this is cheap to call repeatedly.
 */
async function cookieHeaderFor(persona) {
  const cookies = await signIn(persona);
  return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
}

async function api(persona, method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json", cookie: await cookieHeaderFor(persona) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

/**
 * The rendered text of a page, as a persona.
 *
 * !!  THIS EXISTS BECAUSE THERE IS NO ORDERS API. `/orders` is a page, not
 *     a route handler — `src/app/api` has `payments/checkout`,
 *     `payments/seats` and nine others, and nothing that LISTS a learner's
 *     orders. An arrangement that needs to know "has this persona already
 *     bought this class?" therefore has to read the screen.
 *
 *     Worth saying plainly because the first attempt at making 43 and 44
 *     idempotent called `GET /api/orders`, which **404s**, and
 *     `?? []` turned that into "no existing order" — so both arrangements
 *     created a fresh order on every device profile. That produced the two
 *     failures the contracts then caught: 43 photographed a receipt
 *     ("page still shows Paid") because 44 had captured the SAME class, and
 *     the 12th checkout POST hit `429 RATE_LIMITED`. A silent `??`
 *     fallback over an assumed endpoint is how a fix reports success and
 *     changes nothing.
 */
async function pageHas(persona, path, needle) {
  const res = await fetch(`${BASE}${path}`, {
    headers: { cookie: await cookieHeaderFor(persona) },
    cache: "no-store",
  });
  if (!res.ok) return false;
  const text = (await res.text())
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  return text.includes(needle);
}

/** The exact words the checkout page uses once a seat is paid for. */
const ALREADY_PAID = "You have already paid for this";

/**
 * Two DIFFERENT paid classes with seats: one for 43 to leave unpaid, one
 * for 44 to buy.
 *
 * !!  THEY USED TO SHARE `candidates[0]`, so 44's capture turned 43's
 *     payment sheet into a receipt on every profile after the first — and
 *     43 is named `checkout-first-time`.
 *
 * !!  43 SCANS FROM THE FRONT AND 44 FROM THE BACK, skipping anything this
 *     persona has already paid for. That makes both self-healing as the
 *     fixture is consumed: personas are shared with the probes, and
 *     `newbie` — documented as "the empty account" — was ALREADY showing
 *     "You have already paid for this" on the first candidate by the time
 *     this was written, because a probe had spent it.
 */
async function twoPaidClasses(persona) {
  const list = await api(persona, "GET", "/api/sessions");
  const candidates = (list.json?.data?.sessions ?? []).filter((s) => !s.free && s.seatsLeft > 0);
  if (candidates.length < 2) {
    throw new Error(`need two paid classes with spare seats, found ${candidates.length}`);
  }

  const unpaid = [];
  for (const s of candidates) {
    if (!(await pageHas(persona, `/sessions/${s.id}/checkout`, ALREADY_PAID))) unpaid.push(s);
  }
  if (unpaid.length === 0) {
    throw new Error(`${persona} has already paid for every paid class with seats`);
  }

  /*
   * 44 prefers one it has ALREADY bought (idempotence), else the last
   * unpaid one — which is a different class from 43's first, unless only
   * one is left, and then the pair genuinely cannot be arranged.
   */
  const alreadyBought = candidates.find((s) => !unpaid.some((u) => u.id === s.id));
  const forCheckout = unpaid[0];
  const forPurchase = alreadyBought ?? unpaid[unpaid.length - 1];

  if (!alreadyBought && forPurchase.id === forCheckout.id) {
    throw new Error("only one unpaid class left — 43 and 44 would share it again");
  }
  return { forCheckout, forPurchase, alreadyBought: Boolean(alreadyBought) };
}

/**
 * !!  ARRANGEMENTS GO THROUGH THE PRODUCT, NOT AROUND IT.
 *
 *     Every call below is an ordinary API a learner's browser makes. That
 *     matters: a state set up by writing rows directly could be a state
 *     the product cannot actually produce, and a screenshot of it would
 *     be the most convincing kind of lie available to this harness.
 *
 *     Each returns the URL to photograph, or nothing to keep the declared
 *     one. Throwing is recorded and fails the run — an arrangement that
 *     silently did nothing would put us straight back to photographing
 *     whatever happened to be there.
 */
/*
 * !!  AN ARRANGEMENT RUNS ONCE PER DEVICE PROFILE, SO IT MUST BE IDEMPOTENT.
 *     THE FIRST DRAFTS WERE NOT, AND THAT IS WHY 43-45 WERE MISSING FROM THE
 *     PHONES.
 *
 *     Reported as "shots 43-45 only appear on desktop". It is not a flag and
 *     not the product: the sweep runs every shot for every profile, and
 *     these three arrangements CONSUMED the state they depended on.
 *
 *       · 45 paid one occurrence per profile. With two occurrences in the
 *         series, profile 3 onwards threw "already paid for the whole
 *         series" and wrote no file. Desktop ran first, so desktop had it.
 *       · 44 bought and captured a fresh seat every profile, draining seats.
 *       · 43 is the worst of the three because it did NOT fail. `newbie` is
 *         documented as "the empty account - the only persona for which
 *         'first time' is true", and the moment profile 1 created an order
 *         that stopped being true. Every later profile silently
 *         photographed a returning buyer under a shot named
 *         `checkout-first-time`.
 *
 *     So each now ARRANGES TO a target state and does nothing if it is
 *     already there. `already` in the returned note records which happened,
 *     because "idempotent" is a claim worth being able to check.
 */
const ASSESSMENT_FIXTURE_TITLE = "SSC Quant — speed drills checkpoint";
const ASSESSMENT_FIXTURE_QUESTIONS = [
  {
    sequenceNo: 1,
    prompt: "A train covers 180 km in 3 hours. Its average speed is:",
    options: ["50 km/h", "60 km/h", "70 km/h", "90 km/h"],
    correctAnswers: ["60 km/h"],
  },
  {
    sequenceNo: 2,
    prompt: "Simple interest on 2000 rupees at 5% for 2 years is:",
    options: ["100", "200", "250", "400"],
    correctAnswers: ["200"],
  },
];

/*
 * One promise for the whole sweep. Screens 40 and 46 ask for the same
 * product state and every device profile visits both; without a shared,
 * idempotent fixture the harness created fourteen identical assessments.
 */
let assessmentFixturePromise = null;

async function submitAssessmentAttempt(persona, attemptId) {
  const loaded = await api(persona, "GET", `/api/assessments/attempts/${attemptId}`);
  const status = loaded.json?.data?.attempt?.status ?? loaded.json?.data?.status;
  if (["submitted", "graded"].includes(status)) {
    return `/assessments/attempts/${attemptId}`;
  }

  const served = loaded.json?.data?.questions ?? [];
  const answers = {};
  for (const q of served) {
    const match = ASSESSMENT_FIXTURE_QUESTIONS.find((x) => x.prompt === q.prompt);
    if (match) answers[q.id] = match.correctAnswers;
  }
  if (Object.keys(answers).length === 0) {
    throw new Error(
      `the attempt served no answerable questions (${served.length} served, HTTP ${loaded.status})`
    );
  }

  const submitted = await api(persona, "POST", `/api/assessments/attempts/${attemptId}`, {
    attemptId,
    answers,
  });
  if (![200, 201].includes(submitted.status)) {
    throw new Error(`submit answered ${submitted.status} ${JSON.stringify(submitted.json?.error)}`);
  }
  return `/assessments/attempts/${attemptId}`;
}

async function buildAssessmentFixture(persona) {
  /*
   * Reuse a fixture left by a previous screenshot run. This makes the setup
   * idempotent across reruns too, not merely within one Node process.
   */
  const listed = await api(persona, "GET", "/api/assessments?mode=learner");
  const matching = (listed.json?.data?.runs ?? []).filter(
    (run) => run.title === ASSESSMENT_FIXTURE_TITLE
  );
  const completed = matching.find(
    (run) => run.attemptId && ["submitted", "graded"].includes(run.attemptStatus)
  );
  if (completed) return `/assessments/attempts/${completed.attemptId}`;

  const inProgress = matching.find(
    (run) => run.attemptId && run.attemptStatus === "in_progress"
  );
  if (inProgress) return submitAssessmentAttempt(persona, inProgress.attemptId);

  const open = matching.find((run) => !run.attemptId && run.runStatus === "open");
  if (open) {
    const started = await api(persona, "POST", `/api/assessments/runs/${open.runId}/start`, {});
    const attemptId = started.json?.data?.attemptId;
    if (!attemptId) {
      throw new Error(`could not start (${started.status}) ${JSON.stringify(started.json?.error)}`);
    }
    return submitAssessmentAttempt(persona, attemptId);
  }

  const PARTNER = "dual"; // Anita — verified partner, so she can author.
  const now = new Date();
  const template = await api(PARTNER, "POST", "/api/assessments", {
    title: ASSESSMENT_FIXTURE_TITLE,
    description: "A short checkpoint after the speed-drill block.",
    verticalKey: "ssc",
    durationMinutes: 15,
    questionLimit: 2,
    randomizeQuestions: false,
    passBps: 5000,
  });
  const templateId = template.json?.data?.template?.id ?? template.json?.data?.id;
  if (!templateId) {
    throw new Error(`template not created (${template.status}) ${JSON.stringify(template.json?.error)}`);
  }

  for (const q of ASSESSMENT_FIXTURE_QUESTIONS) {
    const added = await api(PARTNER, "POST", `/api/assessments/templates/${templateId}/questions`, {
      templateId,
      kind: "single_choice",
      points: 1,
      ...q,
    });
    if (![200, 201].includes(added.status)) {
      throw new Error(`question ${q.sequenceNo} rejected (${added.status}) ${JSON.stringify(added.json?.error)}`);
    }
  }

  const published = await api(PARTNER, "POST", `/api/assessments/templates/${templateId}/publish`, {});
  if (![200, 201].includes(published.status)) {
    throw new Error(`publish answered ${published.status} ${JSON.stringify(published.json?.error)}`);
  }

  const run = await api(PARTNER, "POST", "/api/assessments/runs", {
    templateId,
    opensAt: new Date(now.getTime() - 60_000).toISOString(),
  });
  const runId = run.json?.data?.run?.id ?? run.json?.data?.id;
  if (!runId) {
    throw new Error(`run not created (${run.status}) ${JSON.stringify(run.json?.error)}`);
  }

  const assigned = await api(PARTNER, "POST", `/api/assessments/runs/${runId}/assign`, {
    runId,
    username: "ravi",
    required: true,
  });
  if (![200, 201].includes(assigned.status)) {
    throw new Error(`assignment answered ${assigned.status} ${JSON.stringify(assigned.json?.error)}`);
  }

  const started = await api(persona, "POST", `/api/assessments/runs/${runId}/start`, {});
  const attemptId = started.json?.data?.attemptId;
  if (!attemptId) {
    throw new Error(`could not start (${started.status}) ${JSON.stringify(started.json?.error)}`);
  }
  return submitAssessmentAttempt(persona, attemptId);
}

function ensureAssessmentFixture(persona) {
  assessmentFixturePromise ??= buildAssessmentFixture(persona).catch((error) => {
    assessmentFixturePromise = null;
    throw error;
  });
  return assessmentFixturePromise;
}

const ARRANGE = {
  /**
   * A FIRST-TIME buyer, mid-payment. The existing checkout shot used a
   * learner who had already paid, so it showed a receipt rather than a
   * payment page.
   *
   * `newbie` is the empty account — no orders, no seats — which is the
   * only persona for which "first time" is true.
   *
   * !!  IDEMPOTENT: reuses the order it created on the previous profile
   *     rather than opening a second one, so the shot stays a shot of ONE
   *     unpaid first purchase however many profiles run.
   */
  async "43-checkout-first-time"(persona) {
    const { forCheckout } = await twoPaidClasses(persona);
    const url = `/sessions/${forCheckout.id}/checkout`;

    /*
     * !!  NOTHING TO POST. The checkout page renders the payment sheet for
     *     any payable class with no order created first — verified against
     *     an untouched persona, which showed "Checkout … Your seat ₹1,299"
     *     on every candidate. Creating an order is what the BUTTON does.
     *
     *     The old arrangement POSTed anyway, once per device profile, and
     *     that is the entire reason the run hit
     *     "429 Too many checkout attempts. Try again in 8 minutes."
     *     A POST that changes nothing the screenshot shows is pure cost —
     *     and here it also spent the rate limit the real flow needs.
     *
     *     `twoPaidClasses` has already established this class is not paid
     *     for, so the sheet is payable by construction.
     */
    if (!(await pageHas(persona, url, "Checkout"))) {
      throw new Error(`${url} does not render a payment sheet`);
    }
    return url;
  },

  /**
   * The same buyer a moment later, after the money actually moved. This is
   * the half the old shot could not show: that a first-time learner
   * reaches a CONFIRMED seat, not just a payment sheet.
   */
  /**
   * !!  IDEMPOTENT: returns the seat it already confirmed rather than buying
   *     another one each profile, which drained seats from a shared fixture
   *     and would eventually report SESSION_FULL as if the product were
   *     broken.
   */
  async "44-paid-confirmed"(persona) {
    /*
     * !!  A DIFFERENT CLASS FROM 43, WHICH IS THE WHOLE FIX. These two
     *     shared `candidates[0]`, so this capture turned 43's payment sheet
     *     into a receipt — and 43 is named `checkout-first-time`.
     */
    const { forPurchase, alreadyBought } = await twoPaidClasses(persona);
    const target = forPurchase;

    /*
     * Idempotent on the UNAMBIGUOUS marker: the checkout page says
     * "You have already paid for this" only once a seat is captured.
     * ("Your seat" is the seat-PRICE label and appears on an unpaid sheet
     * too — a needle that matches both states proves nothing.)
     */
    if (alreadyBought) return `/sessions/${target.id}`;

    const order = await api(persona, "POST", "/api/payments/checkout", { sessionId: target.id });
    const orderId = order.json?.data?.orderId;
    if (!orderId) throw new Error(`no order id from checkout (${order.status})`);

    const captured = await api(persona, "POST", "/api/dev/payments/simulate", {
      orderId, outcome: "captured",
    });
    if (captured.status !== 200) {
      throw new Error(`capture answered ${captured.status} ${JSON.stringify(captured.json?.error)}`);
    }
    return `/sessions/${target.id}`;
  },

  /**
   * A series with ONE occurrence paid and the rest not — the resumed
   * checkout, which must offer only what is still owed. The previous shot
   * stopped at the first payment sheet, so the state that actually
   * matters (nothing double-charged on return) was never captured.
   */
  /**
   * !!  IDEMPOTENT, AND THE TARGET STATE IS EXACT: **at least one paid and
   *     at least one still owed.** The old version paid one occurrence
   *     unconditionally, so profile 1 reached the state, profile 2 paid the
   *     second one, and profile 3 found nothing unpaid and threw. That is
   *     the whole "missing from the phones" report.
   *
   *     It also has to STOP at one payment. Paying "all but one" would work
   *     for this shot and quietly destroy 43 and 44's fixtures on a series
   *     that shares sessions with them.
   */
  async "45-series-resumed"(persona) {
    const list = await api(persona, "GET", "/api/sessions");
    const bySeries = new Map();
    for (const s of list.json?.data?.sessions ?? []) {
      if (!s.seriesId) continue;
      bySeries.set(s.seriesId, [...(bySeries.get(s.seriesId) ?? []), s]);
    }
    const seriesId = [...bySeries.entries()].find(([, l]) => l.length >= 2)?.[0];
    if (!seriesId) throw new Error("no series with two or more occurrences");

    const first = await api(persona, "POST", `/api/series/${seriesId}/checkout`);
    const orders = first.json?.data?.orders ?? [];
    if (orders.length < 2) throw new Error(`series checkout returned ${orders.length} order(s), need 2+`);

    const paid = orders.filter((o) => o.alreadyPaid === true);
    const unpaid = orders.filter((o) => o.alreadyPaid !== true);

    // Already resumable: exactly the state this shot exists to photograph.
    if (paid.length >= 1 && unpaid.length >= 1) return `/series/${seriesId}/checkout`;

    if (unpaid.length === 0) {
      throw new Error("every occurrence is paid — no resume state left to photograph");
    }

    // Pay EXACTLY ONE, leaving the rest owed.
    const captured = await api(persona, "POST", "/api/dev/payments/simulate", {
      orderId: unpaid[0].orderId, outcome: "captured",
    });
    if (captured.status !== 200) {
      throw new Error(`capture answered ${captured.status} ${JSON.stringify(captured.json?.error)}`);
    }
    return `/series/${seriesId}/checkout`;
  },

  /**
   * A real assessment, answered and submitted.
   *
   * ⚠️  THE OLD SHOT WAS THE EMPTY STATE — "No assessment is assigned yet"
   *     — because every `assessment_*` fixture in `mock-data/` has ZERO
   *     rows. A clean empty state is worth one screenshot; it is not worth
   *     the one that is supposed to prove the examination flow works.
   *
   *     So the whole journey runs here, as the two people who perform it:
   *     the partner builds and publishes a paper and assigns it, the
   *     learner starts it, answers it and submits. What gets photographed
   *     is the RESULT — the only screen that cannot exist unless every
   *     step before it worked.
   */
  /**
   * A pre-join question, asked and answered.
   *
   * !!  TWO PEOPLE AND TWO ROLES. The learner asks before paying; the
   *     partner who runs the class answers. Doing both as one persona
   *     would photograph a state the product cannot produce — `PUT` is
   *     "the mentor who runs the session, and nobody else".
   *
   * !!  IDEMPOTENT: if an answered pre-join question already exists on this
   *     class, nothing is posted. The rate limits in 065 are two OPEN
   *     questions per learner per session plus per-minute and per-day
   *     caps — seven device profiles each asking afresh would hit them and
   *     report a product refusal as a harness failure.
   */
  async "48-question-prejoin"(persona) {
    const PARTNER = "dual";                       // Anita runs the seeded classes
    const url = `/sessions/${PAID_SESSION}`;

    /*
     * "Asked before joining" is the pre-join question's own heading, so it
     * is present only once one exists. The first draft guessed
     * "Answered by the", which matches nothing — 1280 arranged the state
     * and 1920 then asked again and hit `429 RATE_LIMITED`, reporting a
     * correct product refusal as a harness failure.
     */
    if (await pageHas(persona, url, "Asked before joining")) return url;

    const asked = await api(persona, "POST", `/api/sessions/${PAID_SESSION}/questions/prejoin`, {
      body: "Is this useful if I have never sat a full-length mock before?",
    });
    if (![200, 201].includes(asked.status)) {
      // A duplicate or a rate limit means the state already exists or
      // cannot be arranged; either way, say which.
      throw new Error(`asking answered ${asked.status} ${JSON.stringify(asked.json?.error)}`);
    }
    const questionId = asked.json?.data?.questionId ?? asked.json?.data?.id;
    if (!questionId) throw new Error(`no question id (${asked.status})`);

    const answered = await api(PARTNER, "PUT", `/api/sessions/${PAID_SESSION}/questions`, {
      questionId,
      answer:
        "Yes — part one assumes no prior mock. Bring nothing; we build the " +
        "timing method from scratch and you sit the first paper in week two.",
    });
    if (answered.status !== 200) {
      throw new Error(`answering answered ${answered.status} ${JSON.stringify(answered.json?.error)}`);
    }
    return url;
  },

  /**
   * The pool waiting room — the channel that IS private.
   *
   * !!  THE PERSONA HAS TO BE A MEMBER. `campaign_waiting_room` refuses a
   *     non-party with FORBIDDEN, so the shot has to be taken as somebody
   *     inside the pool. `…0002`'s seeded members are `…0001` (ravi, the
   *     `learner` persona) and `…0006`.
   */
  async "49-pool-waiting-room"(persona) {
    const url = `/campaigns/${POOL_OPEN_TO_MENTORS}`;
    const room = await api(persona, "GET", `/api/campaigns/${POOL_OPEN_TO_MENTORS}/waiting-room`);
    if (room.status !== 200) {
      throw new Error(`the waiting room answered ${room.status} ${JSON.stringify(room.json?.error)} — is this persona a member?`);
    }
    const existing = room.json?.data?.questions ?? room.json?.data?.room?.questions ?? [];
    if (existing.length > 0) return url;

    /*
     * `action`, not `kind` — `campaignWaitingMutationSchema` is a
     * discriminated union on `action` and answered the first draft with
     * exactly that: "Invalid discriminator value. Expected 'add_resource' |
     * 'ask' | 'vote' | 'moderate'". Worth recording because the arrangement
     * then THREW, the shot fell back to its declared URL of "/", and the
     * READY contract failed with "page never showed Campaign waiting room"
     * — a symptom that points at the page rather than at the request.
     */
    const posted = await api(persona, "POST", `/api/campaigns/${POOL_OPEN_TO_MENTORS}/waiting-room`, {
      action: "ask",
      body: "Will the sessions be recorded for those of us on shift work?",
    });
    if (![200, 201].includes(posted.status)) {
      throw new Error(`posting answered ${posted.status} ${JSON.stringify(posted.json?.error)}`);
    }
    return url;
  },

  /*
   * !!  40 HAD NO ARRANGEMENT AND SILENTLY BORROWED 46'S — WHICH RUNS AFTER
   *     IT. THAT IS WHY ONLY THE FIRST DEVICE PROFILE FAILED.
   *
   *     `/assessments` lists the runs assigned to the caller, and `learner`
   *     owns none in `mock-data/`. The only thing that ever created one was
   *     46's arrangement, and 46 is photographed AFTER 40 — so on the first
   *     profile (iphone-se) shot 40 ran against an empty account and
   *     photographed "No assessment is assigned yet", while every later
   *     profile passed by inheriting the row 46 had left in the shared
   *     database.
   *
   *     Note the direction: the documented hazard in this file is that an
   *     arrangement CONSUMES its fixture so later profiles get nothing
   *     (shots 43-45). This is the mirror image — a shot depending on a
   *     LATER shot's side effect, so the FIRST profile is the only one that
   *     fails. A cross-shot dependency breaks in whichever direction the
   *     ordering happens to run, which is the argument for every shot
   *     arranging its own state.
   *
   *     Delegating rather than duplicating: 46 already builds a published
   *     template, a run open now and an assignment to `ravi`, and a second
   *     copy of that sequence would be one more thing to keep in step.
   */
  async "40-assessments"(persona) {
    await ensureAssessmentFixture(persona);
    return "/assessments";
  },

  async "46-assessment-result"(persona) {
    return ensureAssessmentFixture(persona);
  },
};

async function patchFlag(body) {
  const res = await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH",
    headers: { "content-type": "application/json", cookie: adminCookie },
    body: JSON.stringify({ ...body, reason: "screenshot sweep" }),
  });
  return (await res.json().catch(() => ({}))).ok === true;
}

async function readFlag(key) {
  const res = await fetch(`${BASE}/api/admin/flags`, { headers: { cookie: adminCookie }, cache: "no-store" });
  const json = await res.json().catch(() => ({}));
  const rows = json?.data?.flags ?? json?.data ?? [];
  return Array.isArray(rows) ? rows.find((f) => f.key === key) : undefined;
}

/** Turn a flag on for everyone, remembering enough to put it back. */
async function forceFlagOn(key) {
  if (!adminCookie) {
    const cookies = await signIn("admin");
    adminCookie = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  }
  const before = await readFlag(key);
  if (!before) return false;

  flagRestore.push({ key, before });
  // Master first: an audience switch on a flag whose master is off resolves
  // off anyway, so the order matters when turning something on.
  let ok = await patchFlag({ scope: "flag", key, enabled: true });
  for (const { api, field } of AUDIENCES) {
    if (before[field] === true) continue;
    ok = (await patchFlag({ audience: api, key, enabled: true })) && ok;
  }
  return ok;
}

/** Put every flag back, so a screenshot run leaves no trace in the database. */
async function restoreFlags() {
  for (const { key, before } of flagRestore) {
    // Audiences first, then the master: putting the master back last means
    // the flag is never briefly on-for-everyone during the restore itself.
    for (const { api, field } of AUDIENCES) {
      if (typeof before[field] === "boolean") {
        await patchFlag({ audience: api, key, enabled: before[field] });
      }
    }
    await patchFlag({ scope: "flag", key, enabled: before.enabled === true });
  }
}

/* ── capture primitives, shared by both passes ──────────────────────────── */

/*
 * ⚠️  ONLY `sticky` AND `fixed`. THE UNIVERSAL RULE MADE THESE IMAGES
 *     UNUSABLE AS LAYOUT EVIDENCE.
 *
 *     `*, *::before, *::after { position: static !important }` was aimed at
 *     sticky headers repeating down a stitched full-page capture. But it
 *     also flattened every ABSOLUTE element — including decorative layers
 *     positioned inside a hero — which pulled them into normal document
 *     flow and inflated the section. An external review looked at the
 *     result and read the enormous blank hero as a production defect. It
 *     was not. It was this line.
 *
 *     So a sweep whose job is to prove layout was, for those elements,
 *     photographing a layout the product does not have — and the same
 *     override forced an `sr-only` workaround, because `clip` only applies
 *     to a POSITIONED element. `sr-only` hides text with
 *     `clip: rect(0,0,0,0)`, so `position: static !important` switched it
 *     off everywhere and painted every screen-reader-only string into the
 *     image at 1px geometry, on top of whatever was under it. That is what
 *     the owner reported as "text are overlapping" on shot 47, and why
 *     "Skip to main content" appeared in the corner of all 343 shots.
 *
 *     Sticky and fixed are the two that actually misbehave when the
 *     viewport is scrolled and stitched. Absolute does not repeat; it is
 *     anchored to an ancestor and photographs correctly. So only the two
 *     get neutralised, by computed value, and `.sr-only` keeps its
 *     `absolute` without needing to be re-asserted afterwards.
 */
async function neutraliseStickyAndFixed(page) {
  await page.evaluate(() => {
    for (const el of document.querySelectorAll("*")) {
      const pos = getComputedStyle(el).position;
      if (pos === "sticky" || pos === "fixed") {
        el.style.setProperty("position", "static", "important");
      }
    }
  }).catch(() => {});
  await page.waitForTimeout(200);
}

/**
 * !!  A PAGE TOO TALL TO PHOTOGRAPH IS NOT A BROKEN PAGE.
 *
 *     Browsers refuse a capture beyond 32767px on any dimension.
 *     `/admin/flags` crossed it the moment the readiness contract made it
 *     load its 174 rows instead of photographing "0 of 0" — so the shot
 *     went from vacuously passing to failing the run as a "navigation
 *     problem", which is the wrong label: the page reached, rendered and
 *     answered 200.
 *
 *     Falls back to the viewport and RETURNS the reason so the caller can
 *     say so. Silently writing a cropped image would be the original sin
 *     of this sweep in a new costume.
 *
 * !!  `caret: "initial"` — PLAYWRIGHT'S CARET HIDING WAS MANUFACTURING A
 *     REACT HYDRATION ERROR, AND THE SWEEP REPORTED IT AS THE PRODUCT'S.
 *
 *     By default `screenshot()` hides the text caret for stability, which
 *     mutates the DOM — it puts `caret-color: transparent` on a text
 *     element. On WebKit, hydration is often STILL RUNNING when the
 *     capture happens, so React finds an attribute it did not render and
 *     logs "a tree hydrated but some attributes of the server rendered
 *     HTML didn't match the client properties". Its own message names this
 *     cause: "a browser extension ... which messes with the HTML before
 *     React loaded". Same thing, ours.
 *
 *     Measured on `/campaigns/<pool>` in WebKit, 8 loads each:
 *         no screenshot          0/8
 *         default (caret hidden) 5/8
 *         caret: "initial"       0/8
 *
 *     The trade is a visible caret if a shot ever focuses an input. That is
 *     a cosmetic difference in one image; the alternative is a permanent
 *     false defect in the console-error report, which is the channel that
 *     has to stay trustworthy.
 *
 * Anything that is NOT the height limit is rethrown — a disk error or a
 * closed page must not be quietly downgraded to "captured at viewport".
 */
async function captureFullPage(page, file) {
  try {
    await page.screenshot({ path: file, fullPage: true, caret: "initial" });
    return { oversize: null };
  } catch (e) {
    const why = String(e?.message ?? e).split("\n")[0];
    if (/32767|captureScreenshot/i.test(why)) {
      await page.screenshot({ path: file, fullPage: false, caret: "initial" });
      return { oversize: why.slice(0, 120) };
    }
    throw e;
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
 *  THE COVERAGE PASS — EVERY STATIC PAGE ROUTE, NOT THE 51 WE REMEMBERED
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️  THE 51 SHOTS ABOVE COVER 31 OF 92 STATIC PAGE ROUTES.
 *
 *     Measured, not estimated: 92 directories under `src/app` hold a
 *     `page.tsx` with no `[dynamic]` segment, and `SHOTS` references 31 of
 *     them. Never photographed, among about sixty others: `/circles`,
 *     `/quick-match`, `/for-you`, `/passport`, `/credentials`,
 *     `/referrals`, `/topics`, `/recover`, `/vocational`, `/advisory`,
 *     `/research`, `/certificates`, `/credit`, `/demo`, `/join/learner`,
 *     `/mentor/verify`, `/mentor/payouts`, `/settings/phone`, `/admin` and
 *     ~25 further `/admin/*` pages, `/sales`.
 *
 *     The owner asked for a screenshot of every page and got a third of
 *     one.
 *
 * ⚠️  THIS IS AN ADDITIONAL PASS, NOT A REPLACEMENT. The hand-authored
 *     scenarios ARRANGE state deliberately — a paid receipt, a populated
 *     feed, a 12-part class caught mid-flight — and a blind visit cannot
 *     reproduce any of it. Breadth and depth are different jobs; deleting
 *     either to get the other is the trade this pass exists to avoid.
 *
 * ⚠️  THE ROUTE LIST IS DERIVED FROM THE FILESYSTEM, EVERY RUN. A
 *     hand-maintained list is exactly what drifted to 31 of 92 — it cannot
 *     know about a page somebody added last week. So a new `page.tsx` is
 *     photographed by the next run with no edit here, and a route that is
 *     deleted stops being expected.
 *
 * ⚠️  IT MUTATES NOTHING. No `ARRANGE`, no writes, GET navigation only —
 *     so it is idempotent across the seven device profiles by
 *     construction. The file's header explains the cost of getting that
 *     wrong: a non-idempotent arrangement is why shots 43–45 went missing
 *     from every profile after the first, and why shot 43 silently
 *     photographed a returning buyer under the name `checkout-first-time`.
 *
 * ⚠️  IT DOES INHERIT THE CURATED PASS'S FLAGS, THOUGH, AND THAT IS WHY
 *     `--coverage-only` AGREES WITH A FULL RUN.
 *
 *     `forceFlagOn` runs over `SHOTS`'s fifth fields before any browser
 *     launches, whichever passes are enabled, and `restoreFlags` puts
 *     them back at the end. So `/cohorts` resolves 200 here because
 *     `17-cohorts` needs `enableCohorts` — while `/circles`, `/for-you`,
 *     `/credit`, `/vocational` and `/research` have no curated shot
 *     asking for their flags and therefore 404. Read a `notfound` row as
 *     "no shot turned this flag on", not as "this page is broken".
 */

/**
 * Every static page route under `src/app`.
 *
 * Route groups `(x)` contribute no URL segment. Anything with a `[dynamic]`
 * segment is pruned — a blind visit has no id to put in it, and inventing
 * one photographs a 404. Private folders (`_foo`) and `api` hold no pages.
 */
function staticPageRoutes(appDir = join("src", "app")) {
  const found = [];
  const walk = (abs, segs) => {
    let entries;
    try {
      entries = readdirSync(abs, { withFileTypes: true });
    } catch {
      return;
    }
    if (entries.some((e) => e.isFile() && e.name === "page.tsx")) {
      found.push(`/${segs.join("/")}`);
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const name = e.name;
      if (name.startsWith("_") || name.startsWith("[") || name === "api") continue;
      const isGroup = name.startsWith("(") && name.endsWith(")");
      walk(join(abs, name), isGroup ? segs : [...segs, name]);
    }
  };
  walk(appDir, []);
  // `/` comes out as `//` from the join above when segs is empty.
  return [...new Set(found.map((r) => (r === "/" ? "/" : r.replace(/\/+$/, "") || "/")))]
    .filter((r) => !r.includes("["))
    .sort();
}

/**
 * ⚠️  WHO VIEWS A PAGE DECIDES WHETHER THE SHOT IS WORTH ANYTHING.
 *
 *     Most of these redirect or 404 for the wrong viewer, and a folder of
 *     61 login-redirect screenshots is worse than no screenshots, because
 *     it looks like coverage. So the viewer is chosen by route prefix
 *     rather than defaulted to one persona.
 *
 *     `anonymous` for the doors is not a shortcut — signed-out IS the real
 *     state for `/login*`, `/signup`, `/recover`, `/join/*` and the public
 *     pages, and a signed-in visitor is redirected away from several of
 *     them, which would capture the redirect target and prove nothing.
 *     `SHOTS` learned this already for 25–28 and 50.
 *
 *     `/sales` is NOT a persona. It is gated by `SALES_LOGIN_*` through
 *     `src/lib/sales/auth.ts`, which stores a scrypt hash — the plaintext
 *     is not recoverable from `.env.local`, so this pass photographs its
 *     login screen and classifies it `gated`. That is the honest label,
 *     not a failure.
 */
const COVERAGE_SIGNED_OUT = new Set([
  "/", "/trust", "/privacy", "/install", "/offline", "/signup", "/recover",
]);

function viewerFor(route) {
  if (route === "/sales" || route.startsWith("/sales/")) return "sales";
  if (route === "/admin" || route.startsWith("/admin/")) return "admin";
  if (route === "/mentor" || route.startsWith("/mentor/")) return "dual";
  if (route.startsWith("/login")) return "anonymous";
  if (route.startsWith("/join/")) return "anonymous";
  if (COVERAGE_SIGNED_OUT.has(route)) return "anonymous";
  return "learner";
}

/** Neither is a persona; both mean "send no session cookie". */
async function coverageCookies(viewer) {
  if (viewer === "anonymous" || viewer === "sales") return [];
  return signIn(viewer);
}

/** `/admin/topics/merge` -> `admin-topics-merge`, `/` -> `root`. */
function slugForRoute(route) {
  const s = route.replace(/^\/+/, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "");
  return s === "" ? "root" : s.toLowerCase();
}

/**
 * A route whose whole purpose is to ask for a password, so a password field
 * on it is the page working rather than a wall in front of it.
 */
const isLoginRoute = (route) =>
  /^\/login(\/|$)/.test(route) || /\/login$/.test(route) || route === "/signup" || route === "/recover";

/**
 * ⚠️  WHAT COUNTS AS AN ERROR PAGE, AND — MORE IMPORTANTLY — WHAT DOES NOT.
 *
 *     A font change once made every page answer 500 and this sweep
 *     cheerfully photographed 357 error pages and reported success. So
 *     these markers exist to fail the run. But the opposite mistake is
 *     just as expensive: a check that fires on correct output gets
 *     deleted by the next person.
 *
 *     So the bare string "500" is DELIBERATELY NOT A MARKER. It matches a
 *     price of ₹500, "500 learners" and a 500-mark assessment, none of
 *     which is a defect. The HTTP status already carries that signal
 *     authoritatively and cannot be confused with page copy. Same
 *     reasoning as the overflow check being behavioural rather than
 *     `scrollWidth`-based: prefer the ruler that cannot mistake a design
 *     decision for a defect.
 */
const ERROR_TEXT_MARKERS = [
  // Next's dev overlay, and the two production forms.
  "Unhandled Runtime Error",
  "Application error: a client-side exception",
  "Application error: a server-side exception",
  "Internal Server Error",
  /*
   * ⚠️  THIS APP'S OWN ERROR BOUNDARY, AND IT IS THE ONE THAT MATTERS.
   *
   *     Measured on a page made to throw on purpose: Next answered
   *     HTTP 500 and rendered `src/app/error.tsx`, whose heading is this
   *     string. A CLIENT-side boundary renders the same copy with HTTP
   *     200, so the status alone would miss it.
   *
   *     Safe as a marker because it is error-only: it appears in exactly
   *     two files, `src/app/error.tsx` and `src/app/global-error.tsx`,
   *     and nowhere else in `src/`.
   */
  "Something went wrong displaying this page",
];

/**
 * ⚠️  `nextjs-portal` IS NOT AN ERROR SIGNAL, AND BELIEVING IT WAS MARKED
 *     ALL 92 ROUTES BROKEN ON THE FIRST REAL RUN.
 *
 *     The first version of this pass treated the presence of
 *     `nextjs-portal, [data-nextjs-dialog], [data-nextjs-dialog-overlay]`
 *     as an error overlay. Next dev injects ONE `nextjs-portal` into
 *     every page it serves — it hosts the devtools indicator — so the
 *     check fired on every healthy page and the run reported
 *     "92 route(s) rendered an error page".
 *
 *     That is this repo's recurring defect with the sign flipped: not a
 *     check that cannot fail, but a check that cannot PASS. Both are
 *     worthless as evidence, and the second gets deleted by the next
 *     person, taking the real detection with it.
 *
 *     Measured rather than reasoned, on `/` (200), `/canary-error` (500)
 *     and `/circles` (200). All three carried exactly one
 *     `nextjs-portal`, with identical shadow-root children
 *     (`style`×14 + `div#devtools-indicator`), and on ALL THREE
 *     `[data-nextjs-dialog]`, `#nextjs__container_errors_label` and
 *     `.nextjs-container-errors-header` were absent — including on the
 *     page that really was a 500. So no DOM probe of the portal
 *     separates a broken page from a working one here.
 *
 *     What DOES separate them: the HTTP status, and the error-boundary
 *     copy above. Both are used; the portal is not consulted at all.
 *
 * ⚠️  CONFIRMED FROM THE OTHER DIRECTION, BY THE OWNER. They opened
 *     `/admin/verifications`, which this pass had filed as `error`, and it
 *     RENDERED CORRECTLY — real verification queue, real submission, the
 *     conduct-rule acknowledgement. What it carried was the dev overlay's
 *     "1 Issue" badge, which is a console-error indicator chip and not an
 *     error page.
 *
 *     The console error behind that chip is real and worth naming, so it
 *     is still collected: coverage rows push into `consoleFindings` and
 *     are reported with the rest, grouped by message. A console error is
 *     a finding ABOUT a working page; it does not make the page a failure
 *     and must not be allowed to condemn one.
 */

/**
 * ⚠️  404 IS ITS OWN CATEGORY AND DOES NOT FAIL THE RUN.
 *
 *     Measured before deciding: as `learner`, `/circles`, `/for-you`,
 *     `/credit`, `/vocational` and `/research` all answer 404 on a
 *     correctly working server, because their flags are off. That is the
 *     product behaving as designed — "dormant verticals are absent from
 *     the payload, not hidden".
 *
 *     Failing on those would paint the pass permanently red, and a check
 *     that cries wolf gets muted — which is the exact failure mode this
 *     whole pass was added to fix. They are counted, named and printed
 *     instead, so nothing hides; a 404 that is NOT expected is visible in
 *     that list.
 */

/* -- run ------------------------------------------------------------------ */

/*
 * !!  A DRIFTED SEED CLOCK MAKES THIS WHOLE SWEEP LIE, AND IT DID.
 *
 *     `mock-data/` is written relative to `.seed-epoch`, and data tables are
 *     never topped up on load — so the dataset ages. At 1.77 days of drift
 *     every part of the 12-part mid-flight class had already run, the class
 *     correctly said "Not for sale", and shot 47 failed its READY contract
 *     on all SEVEN device profiles. I then went looking for a defect in
 *     `MilestoneProgress`, which was innocent.
 *
 *     The expensive part was not the failure, it was the ORDER: the drift is
 *     knowable in milliseconds before the browser launches, and instead it
 *     surfaced 80 minutes and 343 screenshots later, as eight confusing
 *     contract failures spread across every platform. Worse, the other 335
 *     shots were taken against the same stale data and reported as fine.
 *
 *     So this refuses to start. `--stale-ok` is there for deliberately
 *     photographing an aged dataset, which is a real thing to want and
 *     should have to be asked for.
 */
if (!args.includes("--stale-ok")) {
  const epochFile = join("mock-data", ".seed-epoch");
  if (existsSync(epochFile)) {
    const epoch = Date.parse(readFileSync(epochFile, "utf8").trim());
    const driftDays = (Date.now() - epoch) / 86_400_000;
    /*
     * !!  KEEP THIS EQUAL TO `STALE_AFTER_DAYS` IN
     *     `scripts/refresh-seed-clock.mjs`, AND READ ITS NOTE.
     *
     *     This was 0.5 while the refresher ignored anything under 1 day, so
     *     between those two numbers the sweep refused to run and the fix it
     *     recommended did nothing. That happened for real at 0.76 days.
     *     0.15 days (~3.6h) is set by the 12-part mid-flight fixture, whose
     *     last part ends about 4.5h after the epoch.
     */
    if (Number.isFinite(driftDays) && driftDays > 0.15) {
      console.error(
        `\n  !! THE DEMO SEED HAS DRIFTED ${driftDays.toFixed(1)} DAYS.\n\n` +
        `     Classes seeded as upcoming are now in the past, so shots of\n` +
        `     mid-flight and upcoming states will photograph finished ones.\n` +
        `     Shot 47 fails on every device profile in exactly this way.\n\n` +
        `     Fix it first:  npm run seed:refresh\n` +
        `     then RESTART the server — pglite loads the CSVs at boot.\n\n` +
        `     To photograph an aged dataset on purpose: --stale-ok\n`
      );
      process.exit(1);
    }
    console.log(`  seed clock  ${driftDays.toFixed(2)} days old - fresh enough\n`);
  }
}

/*
 * !!  CLEAR ONLY THE FOLDERS THIS SCRIPT WRITES, NOT THE WHOLE OF OUT/.
 *
 *     This used to `rmSync(OUT)`, and `OUT` is `screenshots/` — which also
 *     holds `screenshots/journeys/` and `screenshots/monkey/`, written by
 *     `journey-ui.mjs` and `monkey.mjs`. So `npm run shoot` silently
 *     destroyed the other two suites' evidence, including the per-persona
 *     monkey shots whose whole purpose is to be kept and looked at.
 *
 *     It is a quiet loss, which is what makes it bad: the run afterwards
 *     reports a clean sweep of its own output and says nothing about what
 *     it removed on the way in. Deleting a sibling tool's artefacts is
 *     never this script's business.
 *
 *     The monkey's shots are at least reproducible from the printed seed.
 *     A failing journey's screenshot is NOT — that page state is gone.
 *
 * !!  AND ONLY THE PLATFORMS THIS RUN WILL ACTUALLY REGENERATE. The first
 *     version of this fix cleared all three regardless of `--platform`, so
 *     `--platform ios` deleted every desktop and android shot and put
 *     nothing back. Same class of mistake as the one above, one level in:
 *     clearing output you are not about to rewrite is always wrong.
 */
/*
 * !!  AND NOT AT ALL UNDER `--only`, WHICH WRITES A HANDFUL AND WOULD
 *     OTHERWISE DELETE THE REST. `--only 47-milestones-mixed --platform
 *     desktop` wiped all 98 desktop shots and put TWO back; the same
 *     happened to ios under `--only 40-assessments`. A filtered run exists
 *     precisely to re-take a few shots without redoing the sweep, so
 *     clearing is the one thing it must never do. Third instance of the
 *     same rule: never clear output you are not about to rewrite.
 */
/*
 * !!  CLEAR THE CONTENTS, NOT THE DIRECTORY. ON WINDOWS THE DIRECTORY MAY
 *     NOT BE REMOVABLE AT ALL.
 *
 *     A folder open in Explorer, or an image viewer showing one of these
 *     shots, holds a handle on the directory itself. `rmSync` then throws
 *     EPERM and the whole sweep dies before taking a single photograph —
 *     which is what happened here: "EPERM, Permission denied:
 *     screenshots\desktop", exit 1, zero shots, on a machine where the only
 *     thing wrong was that somebody was looking at the output.
 *
 *     Removing the FILES achieves everything the clear is for — no stale
 *     shot survives into the new run — and an empty directory that stays
 *     put costs nothing. The directory handle is only reported if it is
 *     still holding FILES we could not delete, because that would leave
 *     genuinely stale images behind.
 */
/*
 * !!  AND A FOURTH INSTANCE OF THE SAME RULE, FOR THE COVERAGE PASS.
 *
 *     `--coverage-only` rewrites `<platform>/coverage/` and nothing else,
 *     so it must clear ONLY that folder — clearing the platform directory
 *     would delete all 51 curated shots and put none of them back, which
 *     is precisely what `--only` and `--platform` each did once.
 *     Symmetrically, `--no-coverage` must leave `coverage/` alone.
 */
/* ═══════════════════════════════════════════════════════════════════════════
 *  IS THE SERVER ACTUALLY SERVING? ASKED ONCE, BEFORE ANY SHUTTER OPENS.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️  THIS COST A WHOLE RUN AND PUT 92 BLANK IMAGES IN FRONT OF THE OWNER,
 *     WHO REASONABLY CONCLUDED THE PRODUCT WAS BROKEN.
 *
 *     The dev server wedged — five node processes at once, a flag probe
 *     hammering `PATCH /api/admin/flags` while Turbopack recompiled — and
 *     began answering **HTTP 200, chunked, with a ZERO-BYTE body and no
 *     `content-type`, on every path including `/api/health`.** The sweep
 *     photographed all 92 routes against it. Not one of those images was
 *     of anything, and 40 minutes earlier every one of those pages had
 *     rendered fine.
 *
 *     A per-route check cannot save you here: the fault is in no route. A
 *     single question asked up front does, and it costs one request.
 *
 *     Three conditions, because the wedged server passed the first two of
 *     the obvious ones: it was reachable AND it answered 200. What it did
 *     not do was return HTML, or any bytes at all.
 *
 *     `process.exit` rather than `exitCode`, deliberately: there is
 *     nothing worth doing afterwards, and continuing is how the folder of
 *     blank images got made.
 */
{
  const probe = `${BASE}/`;
  let verdict = null;
  try {
    /*
     * ⚠️  BOUNDED. AN UNBOUNDED PREFLIGHT IS ITSELF A BROKEN GUARD.
     *
     *     The first version had no timeout, and a server that was mid-boot
     *     (Turbopack compiling, socket accepted, nothing written yet) left
     *     it hanging indefinitely — so a check written to refuse a sick
     *     server instead became the thing that hung. A guard has to
     *     terminate to be a guard.
     *
     *     30s is generous for a first cold compile of `/` and still
     *     finite. A timeout reads as "not serving", which is the correct
     *     verdict for a server that cannot answer one request in 30s.
     */
    const res = await fetch(probe, { cache: "no-store", signal: AbortSignal.timeout(30_000) });
    const body = await res.text();
    const ctype = res.headers.get("content-type") ?? "";
    if (res.status !== 200) verdict = `it answered HTTP ${res.status}`;
    else if (!ctype.includes("text/html")) verdict = `it answered 200 with content-type "${ctype || "(none at all)"}", which is not HTML`;
    // A wedged server returns 0 bytes; the real landing page is tens of KB.
    else if (body.length < 1000) verdict = `it answered 200 with only ${body.length} byte(s) of body`;
  } catch (e) {
    verdict = `it could not be reached — ${String(e?.message ?? e).split("\n")[0]}`;
  }
  if (verdict) {
    console.error(
      `\n  !! THE SERVER AT ${BASE} IS NOT SERVING PAGES: ${verdict}.\n\n` +
      `     Refusing to photograph anything. A sweep against a wedged server\n` +
      `     writes a folder of blank images that looks exactly like coverage —\n` +
      `     this has happened, across all 92 routes.\n\n` +
      `     Start one clean server and let nothing else touch it:\n` +
      `       npm run dev:pglite\n` +
      `     then check it by hand:\n` +
      `       curl -i ${BASE}/api/health\n`
    );
    process.exit(1);
  }
  console.log(`  server      ${BASE} serves HTML - safe to photograph\n`);
}

/*
 * !!  AND `--profile` COUNTS AS A FILTER TOO, FOR THE SAME REASON AS
 *     `--only`: it rewrites one device profile's shots and would otherwise
 *     delete the other six.
 */
if (FRESH && !ONLY && !PROFILE) {
  for (const platform of PLATFORMS) {
    if (PLATFORM && platform.name !== PLATFORM) continue;
    const dir = join(OUT, platform.name);
    if (!existsSync(dir)) continue;
    const stuck = [];
    for (const entry of readdirSync(dir)) {
      const isCoverage = entry === "coverage";
      // Clear only what this run will rewrite.
      if (isCoverage ? !DO_COVERAGE : !DO_CURATED) continue;
      try {
        rmSync(join(dir, entry), { recursive: true, force: true });
      } catch {
        stuck.push(entry);
      }
    }
    if (stuck.length) {
      console.log(
        `\n  !! could not clear ${stuck.length} item(s) in ${dir} — they are open somewhere.\n` +
        `     Those shots will be STALE unless this run overwrites them.\n`
      );
    }
  }
}

const written = [];
const problems = [];
const consoleFindings = [];
const overflowFindings = [];
const clipFindings = [];
/** Shots whose page was not in a state worth photographing. See `READY`. */
const readinessFindings = [];
/** Pages too tall for a full-page capture — reported, captured at viewport. */
const oversizeFindings = [];
/** Arrangements that could not set up the state their shot needs. */
const arrangeFindings = [];
const intentionalClips = [];
const skippedPlatforms = [];

/**
 * The coverage pass keeps its own ledger, one row per route per profile.
 * `outcome` is one of clean | redirected | notfound | gated | error | blank,
 * decided BEFORE the capture is attempted — see the note at the capture.
 */
const coverageRows = [];
/**
 * ⚠️  A CAPTURE FAILURE IS A WARNING, NEVER A VERDICT, AND NEVER SILENT.
 *
 *     Two opposite mistakes, both of which this separation prevents: a
 *     route that rendered perfectly must not be recorded as broken because
 *     a PNG could not be written, and a route that 500'd must not be
 *     recorded as clean because the capture threw first. So the outcome is
 *     computed from the page, the capture is attempted afterwards, and a
 *     failure lands here — counted and printed, changing no verdict.
 */
const coverageCaptureFailures = [];
/**
 * ⚠️  SET WHEN A ROUTE COMES BACK `unreachable`, AND IT STOPS THE PASS DEAD.
 *
 *     A 200 with an empty body is NOT a page that happened to be blank —
 *     it is a dead server, and the difference matters because one of them
 *     is a finding about a route and the other is a finding about the
 *     process. The run that taught this classified 92 dead-server
 *     responses as `blank` and kept going for seventeen minutes.
 *
 *     So the first one aborts: there is no value in photographing route 2
 *     through 92 once route 1 has proved nothing is being served, and
 *     every extra image is another thing that looks like evidence.
 */
let coverageAbort = null;

/**
 * Derived once, from the filesystem, per run. Printed with the curated
 * count beside it so the gap this pass closes stays visible in the log
 * rather than only in a commit message.
 */
const COVERAGE_ROUTES = DO_COVERAGE ? staticPageRoutes() : [];
if (DO_COVERAGE) {
  const curatedRoutes = new Set(
    SHOTS.map(([, url]) => url.split("?")[0].replace(/\/$/, "") || "/")
  );
  const alreadyCovered = COVERAGE_ROUTES.filter((r) => curatedRoutes.has(r)).length;
  console.log(
    `  coverage    ${COVERAGE_ROUTES.length} static page routes on disk; ` +
    `${alreadyCovered} of them are also hand-authored shots\n`
  );
}

/**
 * Flags every shot needs, turned on once for the whole sweep rather than
 * toggled per shot: the sweep is otherwise read-only, and 5 platforms x N
 * shots of PATCH traffic would be slower and no more honest.
 *
 * !!  AFTER `problems` is declared, not before. A first draft put this above
 *     the declarations and pushed to a `const` in its temporal dead zone.
 */
for (const key of [...new Set(SHOTS.flatMap(([, , , , flags]) => flags ?? []))]) {
  const ok = await forceFlagOn(key);
  if (!ok) problems.push(`could not turn on ${key} - its shots will capture a refusal, not the feature`);
}

for (const platform of PLATFORMS) {
  if (PLATFORM && platform.name !== PLATFORM) continue;

  let browser;
  try {
    browser = await platform.engine.launch();
  } catch (e) {
    // Never fall back to another engine - see the header.
    skippedPlatforms.push(`${platform.name}: ${platform.engineName} not available (${String(e?.message ?? e).split("\n")[0]}). Run: npx playwright install ${platform.engineName}`);
    continue;
  }

  for (const profile of platform.profiles) {
    if (coverageAbort) break;
    if (PROFILE && profile.id !== PROFILE) continue;
    for (const [slug, url, persona, note] of (DO_CURATED ? SHOTS : [])) {
      if (ONLY && !slug.includes(ONLY)) continue;

      /*
       * !!  SOME SCREENS ONLY EXIST AFTER SOMETHING HAPPENS.
       *
       *     An external review pointed out that the checkout shot was of
       *     an ALREADY-PAID order, so it proved a first-time learner can
       *     see a payment page and not that they can complete one; that
       *     the series shot stopped at "Pay ₹2,598" with no
       *     interrupt/resume state; and that the assessment shot was the
       *     empty "nothing assigned yet" screen. All three were fair: a
       *     static URL cannot reach a state that requires a prior action.
       *
       *     `ARRANGE[slug]` runs BEFORE navigation, as the shot's own
       *     persona, through the product's own APIs — no direct database
       *     writes, so a screen it sets up is a screen the product can
       *     actually produce. It returns a URL when the arrangement
       *     decides which one to photograph (a fresh order id, say).
       */
      let effectiveUrl = url;
      const arrange = ARRANGE[slug];
      if (arrange) {
        try {
          const next = await arrange(persona);
          if (typeof next === "string" && next.length > 0) effectiveUrl = next;
        } catch (e) {
          arrangeFindings.push({
            label: `${platform.name}/${profile.id}/${slug}`,
            detail: String(e?.message ?? e).split("\n")[0].slice(0, 160),
          });
        }
      }

      const dir = join(OUT, platform.name);
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

      const context = await browser.newContext({
        ...profile.device,
        timezoneId: "Asia/Kolkata",
        locale: "en-IN",
        // The live room asks for camera and mic; granting keeps a permission
        // dialog off the screenshot. WebKit rejects unknown permissions, so
        // this is best-effort.
        ...(platform.engineName === "chromium" ? { permissions: ["camera", "microphone"] } : {}),
      });
      await context.addCookies(await signIn(persona));
      const page = await context.newPage();

      const errors = [];
      page.on("pageerror", (e) => errors.push(`pageerror: ${String(e?.message ?? e).split("\n")[0].slice(0, 180)}`));
      /**
       * !!  ATTACH THE URL. "Failed to load resource: 404" NAMES NOTHING.
       *
       *     Fourteen of those sat in this sweep's output and read like a
       *     missing asset. They were the PAGES: `/sessions/<id>` for a
       *     `confirmed` session, which RLS made unreadable (fixed in 174),
       *     and `/cohorts`, which is correctly behind `enableCohorts`. Two
       *     shots had been photographing 404 pages for as long as they
       *     existed, and the sweep could not say so.
       *
       *     `journey-ui.mjs` learned this same lesson already — a harness
       *     that reports a symptom instead of a cause turns every finding
       *     into an investigation. Playwright knows the URL; use it.
       */
      page.on("console", (m) => {
        if (m.type() !== "error") return;
        const full = m.text();
        const text = full.split("\n")[0].slice(0, 180);
        const at = m.location?.()?.url ?? "";
        const path = at.startsWith(BASE) ? at.slice(BASE.length) : at;
        errors.push(path ? `${text}  [${path}]` : text);
        /*
         * !!  THE REPORT KEEPS THE FIRST LINE ONLY, AND FOR A HYDRATION
         *     MISMATCH THAT IS EXACTLY THE UNINFORMATIVE HALF.
         *
         *     React's message opens with a generic sentence and then names
         *     the element and the differing attribute on the lines AFTER
         *     it. Truncating to `split("\n")[0]` keeps the report readable
         *     and throws away the only part that identifies a cause — so
         *     this error was reported ten times across two sweeps while
         *     staying undiagnosable, and I burned two wrong hypotheses
         *     guessing at it from the summary.
         *
         *     Off by default, because the full text is enormous. On with
         *     SHOOT_VERBOSE_CONSOLE=1 when something needs diagnosing.
         */
        if (process.env.SHOOT_VERBOSE_CONSOLE === "1") {
          appendFileSync(
            "shoot-console-verbose.log",
            `\n===== ${platform.name}/${profile.id}/${slug} =====\n${full}\n`
          );
        }
      });

      const label = `${platform.name}/${profile.id}/${slug}`;
      const file = join(dir, `${profile.id}-${slug}.png`);
      try {
        const res = await page.goto(`${BASE}${effectiveUrl}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
        await page.waitForTimeout(1400);
        const status = res?.status() ?? 0;

        /*
         * !!  WAIT FOR THE PAGE TO BE WORTH PHOTOGRAPHING. See `READY`.
         *
         *     Deliberately AFTER the 1400ms settle and BEFORE the overflow
         *     check, so the layout being measured is the loaded one — an
         *     empty table does not overflow, and measuring it would report
         *     a clean sweep of a page with nothing on it.
         */
        const contract = READY[slug];
        if (contract && status === 200) {
          if (contract.ready) {
            /*
             * !!  8s IS THE RIGHT DEFAULT AND THE WRONG ONE FOR ONE PAGE.
             *
             *     Kept tight on purpose: a page that renders nothing should
             *     fail fast, not stall the sweep. But `/admin/flags`
             *     client-fetches and renders ALL 179 flag rows — it is the
             *     one console that draws its whole dataset, and the same
             *     property once made it exceed the 32767px capture limit.
             *     On the ipad profile, late in a long run, it crossed 8s and
             *     was reported as "no element matched [data-flag-row]",
             *     which reads as "the console is empty" when it was still
             *     drawing. Per-contract override rather than a global bump,
             *     so nothing else gets slower or more forgiving.
             */
            await page
              .waitForSelector(contract.ready, { timeout: contract.readyTimeout ?? 8_000, state: "attached" })
              .catch(() => {
                readinessFindings.push({ label, why: contract.why, detail: `no element matched ${contract.ready}` });
              });
          }
          /*
           * Required text, waited for rather than read once: a
           * server-rendered page can still be streaming when the settle
           * timeout expires, and failing on that would be a flake.
           */
          for (const needle of contract.text ?? []) {
            /*
             * !!  CASE-INSENSITIVE, BECAUSE `innerText` APPLIES
             *     `text-transform`.
             *
             *     The wider-network card labels are `uppercase` in CSS, so
             *     the DOM text is "EXTERNAL PUBLIC RESULT" while the
             *     source says "External public result". The contract
             *     failed on all seven device profiles for a feature that
             *     was rendering perfectly — a gate that fails on correct
             *     output is worse than no gate, because the next person
             *     deletes it.
             */
            const found = await page
              .waitForFunction(
                (t) => document.body.innerText.toLowerCase().includes(t.toLowerCase()),
                needle,
                { timeout: 8_000 }
              )
              .then(() => true)
              .catch(() => false);
            if (!found) {
              readinessFindings.push({ label, why: contract.why, detail: `page never showed "${needle}"` });
            }
          }

          for (const text of contract.absent ?? []) {
            // `waitForFunction` rather than one read: the string may still
            // be on screen at this instant and gone a moment later, and
            // failing on that would be a flake rather than a finding.
            const gone = await page
              .waitForFunction(
                // Case-insensitive for the same `text-transform` reason.
                (t) => !document.body.innerText.toLowerCase().includes(t.toLowerCase()),
                text,
                { timeout: 8_000 }
              )
              .then(() => true)
              .catch(() => false);
            if (!gone) {
              readinessFindings.push({ label, why: contract.why, detail: `page still shows "${text}"` });
            }
          }
        }

        /**
         * Overflow FIRST, on the untouched layout.
         *
         * !!  `documentElement.scrollWidth` IS THE WRONG RULER, AND IT
         *     REPORTED FOUR PHONES SIDE-SCROLLING ON A PAGE THAT DOES NOT
         *     SCROLL.
         *
         *     It counts content inside NESTED SCROLL CONTAINERS. The
         *     12-part milestone bar is `overflow-x-auto` — 246px visible,
         *     454px of content — and `doc.scrollWidth` came back 473
         *     against a 320px viewport, so the check fired "+153px" on a
         *     correctly clipping element.
         *
         *     Measured to settle it: `window.scrollTo(2000, 0)` left
         *     `window.scrollX` at **0**, and `document.body.scrollWidth`
         *     equalled the viewport exactly. The page genuinely cannot
         *     scroll sideways.
         *
         *     That matters more than a noisy line in a report: acted on, it
         *     would push somebody to "fix" a correct layout by shrinking
         *     36px touch targets below the tappable minimum, to satisfy a
         *     ruler rather than a user.
         *
         * !!  SO THE TEST IS NOW BEHAVIOURAL: try to scroll the page and
         *     see whether it moves. That is the actual defect — "a phone
         *     can push the page sideways" — and it cannot be faked by a
         *     legitimately scrollable child. `body.scrollWidth` is kept as
         *     a second opinion for the case where scrolling is disabled by
         *     CSS but content still escapes.
         */
        const fit = await page.evaluate(() => {
          const doc = document.documentElement;

          // Does the PAGE move? Restore the position either way.
          const before = window.scrollX;
          window.scrollTo(2000, window.scrollY);
          const moved = window.scrollX;
          window.scrollTo(before, window.scrollY);

          /*
           * !!  ASK THE BROWSER WHAT CONTAINS AN ELEMENT. DO NOT GUESS FROM
           *     CLASS NAMES, AND DO NOT FORGET `hidden`.
           *
           *     This used to match `[class*='overflow-x-auto']` and friends
           *     as a substring of the class attribute. That misses two
           *     whole categories:
           *       · `overflow-hidden` (and `clip`), which CLIPS — content
           *         inside it cannot escape or scroll anything, so it is
           *         not a defect either;
           *       · any container styled by a CSS rule rather than a
           *         utility class, which a class-substring test cannot see.
           *
           *     It reported a decorative 1172px SVG `<circle>` in the
           *     landing hero as +1222px of side-scroll on four phones. The
           *     circle is background art inside a clipped hero; nothing
           *     scrolls. Computed `overflowX` says so; the class attribute
           *     could not.
           */
          const contained = (el) => {
            for (let p = el.parentElement; p; p = p.parentElement) {
              const ox = getComputedStyle(p).overflowX;
              if (ox && ox !== "visible") return true;
            }
            return false;
          };

          let worst = { tag: "", cls: "", w: 0, right: 0 };
          for (const el of Array.from(document.querySelectorAll("*"))) {
            // Content inside a scroll OR clip container is SUPPOSED to be
            // able to sit outside the viewport. Only overflow that actually
            // escapes is a defect.
            if (contained(el)) continue;
            const r = el.getBoundingClientRect();
            if (r.width > worst.w && r.right > doc.clientWidth + 1) {
              worst = {
                tag: el.tagName.toLowerCase(),
                cls: String(el.className ?? "").slice(0, 60),
                w: Math.round(r.width),
                right: Math.round(r.right),
              };
            }
          }
          return {
            scrollX: moved,
            bodyScrollWidth: document.body.scrollWidth,
            clientWidth: doc.clientWidth,
            worst,
          };
        });
        /*
         * !!  `body.scrollWidth` AS A SECOND OPINION FAILED THE SAME FOUR
         *     PHONES, ON THE SAME PAGE, THAT THIS CHECK WAS REWRITTEN TO
         *     STOP FAILING.
         *
         *     The note above records `documentElement.scrollWidth` being
         *     replaced by a behavioural test because it counted content
         *     inside nested scroll containers. `body.scrollWidth` has the
         *     SAME flaw, and it stayed in the verdict as a `Math.max`. So
         *     shot 47 — the 12-part milestone bar, 454px of segments inside
         *     an `overflow-x-auto` row — reported `+149px SIDE-SCROLL` on
         *     iPhone SE and Galaxy S9 while `window.scrollX` was 0.
         *
         *     The contradiction was printed in the report itself: every one
         *     of those four lines ended "(no element wider than the
         *     viewport)". The walk had already found no culprit — because
         *     it correctly skips scroll containers — and the verdict failed
         *     the run anyway on a ruler that does not.
         *
         *     Measured on /sessions/<12-part class> at 320px: scrollTo(2000)
         *     left scrollX at 0, and every element past the edge resolved to
         *     `ul.overflow-x-auto`. The page cannot side-scroll.
         *
         *     Now the two signals agree: the page MOVED, or a specific
         *     element OUTSIDE a scroll container escapes. `body.scrollWidth`
         *     is gone from the verdict — it cannot distinguish the two, and
         *     a ruler that cannot tell a defect from a design decision is
         *     not a second opinion, it is noise that trains people to
         *     ignore the check.
         */
        const escaping = fit.worst.tag ? Math.max(0, fit.worst.right - fit.clientWidth) : 0;
        const over = Math.max(fit.scrollX, escaping);
        if (over > 1) {
          overflowFindings.push({
            label, over,
            culprit: fit.worst.tag ? `${fit.worst.tag}.${fit.worst.cls} (${fit.worst.w}px)` : "(no element wider than the viewport)",
          });
        }

        /**
         * !!  CLIPPED TEXT IS A DIFFERENT DEFECT FROM PAGE OVERFLOW, and a
         *     screenshot shows neither reliably -- an ellipsis looks
         *     deliberate whether it was or not.
         *
         *     A leaf element whose `scrollWidth` exceeds its `clientWidth`
         *     is holding text it cannot show. Some of that is intended
         *     (`truncate` on the wordmark, so the header cannot push the
         *     page sideways). Most is not, and the difference is whether
         *     the class list ASKED for it -- so intentional truncation is
         *     detected and reported separately rather than being counted as
         *     a bug or, worse, hidden.
         *
         *     Leaf elements only: a clipped parent reports every ancestor
         *     of the real culprit and buries it.
         */
        const clipped = await page.evaluate(() => {
          const out = [];
          for (const el of Array.from(document.querySelectorAll("*"))) {
            if (el.children.length > 0) continue;                 // leaves only
            /**
             * !!  SCREEN-READER-ONLY TEXT IS SUPPOSED TO BE CLIPPED.
             *
             *     `.sr-only` collapses an element to a 1px box on purpose,
             *     so `scrollWidth > clientWidth` is ALWAYS true for it. The
             *     detector reported three of them as defects ("Skip to main
             *     content", "Signed in as …") — accessibility features
             *     flagged as bugs, which is the fastest way to get a
             *     checker switched off.
             */
            if (el.closest("[class*='sr-only']")) continue;
            const text = (el.textContent ?? "").trim();
            if (text.length < 3) continue;
            const style = getComputedStyle(el);
            if (style.overflow === "visible" && style.textOverflow === "clip") {
              // Text that overflows a visible box is ugly but readable; the
              // defect is text that is CUT OFF.
              continue;
            }
            const overBy = el.scrollWidth - el.clientWidth;
            if (overBy > 1 && el.clientWidth > 0) {
              const cls = String(el.className ?? "");
              out.push({
                tag: el.tagName.toLowerCase(),
                cls: cls.slice(0, 60),
                text: text.slice(0, 50),
                overBy,
                // `truncate` is Tailwind's ellipsis utility; `line-clamp-*`
                // is the vertical equivalent. Either means somebody chose it.
                intentional: /\btruncate\b|\bline-clamp-/.test(cls) || style.textOverflow === "ellipsis",
              });
            }
          }
          return out;
        });
        for (const c of clipped) {
          (c.intentional ? intentionalClips : clipFindings).push({ label, ...c });
        }

        /*
         * Then flatten sticky, so the stitched image shows document flow.
         * Both the neutralisation and the capture live in
         * `neutraliseStickyAndFixed` / `captureFullPage` above — the
         * coverage pass uses the same two, so there is one implementation
         * of the `sr-only` exemption and the 32767px fallback rather than
         * two that drift.
         */
        await neutraliseStickyAndFixed(page);
        const shot = await captureFullPage(page, file);
        if (shot.oversize) oversizeFindings.push({ label, detail: shot.oversize });

        written.push({ label, file, status, note, errors: errors.length });
        if (status >= 400) problems.push(`${label}: HTTP ${status} as ${persona}`);
        for (const e of new Set(errors)) consoleFindings.push({ label, text: e });
      } catch (e) {
        problems.push(`${label}: ${String(e?.message ?? e).split("\n")[0]}`);
      }
      await context.close();
    }

    /* ── the coverage pass, on this same device profile ─────────────────── */

    for (const route of (DO_COVERAGE ? COVERAGE_ROUTES : [])) {
      if (coverageAbort) break;
      if (COVERAGE_ROUTE && !route.includes(COVERAGE_ROUTE)) continue;

      const viewer = viewerFor(route);
      const label = `${platform.name}/${profile.id}${route}`;
      const dir = join(OUT, platform.name, "coverage");
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

      const context = await browser.newContext({
        ...profile.device,
        timezoneId: "Asia/Kolkata",
        locale: "en-IN",
        ...(platform.engineName === "chromium" ? { permissions: ["camera", "microphone"] } : {}),
      });
      const cookies = await coverageCookies(viewer);
      if (cookies.length) await context.addCookies(cookies);
      const page = await context.newPage();

      const errors = [];
      page.on("pageerror", (e) => errors.push(`pageerror: ${String(e?.message ?? e).split("\n")[0].slice(0, 180)}`));
      page.on("console", (m) => {
        if (m.type() !== "error") return;
        const at = m.location?.()?.url ?? "";
        const p = at.startsWith(BASE) ? at.slice(BASE.length) : at;
        const text = m.text().split("\n")[0].slice(0, 180);
        errors.push(p ? `${text}  [${p}]` : text);
      });

      let outcome = "clean";
      let detail = "";
      let status = 0;
      let finalPath = route;

      try {
        const res = await page.goto(`${BASE}${route}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
        // Same settle as the curated pass, so client-rendered consoles have
        // drawn something before they are judged empty.
        await page.waitForTimeout(1400);
        status = res?.status() ?? 0;

        const u = new URL(page.url());
        finalPath = `${u.pathname}${u.search}`;

        /*
         * ⚠️  "IT ANSWERED 200" IS NOT "IT SERVED A PAGE". CHECK THE
         *     RESPONSE IS HTML WITH BYTES IN IT BEFORE JUDGING CONTENT.
         *
         *     The wedged server answered 200, chunked, zero bytes, no
         *     `content-type`. Every classification below this point —
         *     redirect, gated, blank — is a statement about RENDERED
         *     CONTENT, so running them against a dead response produces a
         *     confident verdict about a page that was never sent. That is
         *     how 92 dead responses were filed as "near-blank pages".
         */
        const ctype = (res?.headers?.() ?? {})["content-type"] ?? "";
        const htmlLen = await page.evaluate(() => document.documentElement.outerHTML.length);
        // An empty document's outerHTML is ~50 chars; a real page is many KB.
        if (!ctype.includes("text/html") || htmlLen < 200) {
          outcome = "unreachable";
          detail = `HTTP ${status}, content-type "${ctype || "(none)"}", ${htmlLen} bytes of document`;
          coverageAbort =
            `${route} answered HTTP ${status} with ${htmlLen} bytes of document and ` +
            `content-type "${ctype || "(none)"}" — the server is not serving pages`;
        }

        const diag = coverageAbort ? null : await page.evaluate(() => {
          /*
           * Measured on `main#main-content`, not `body`.
           *
           * ⚠️  A BODY-TEXT THRESHOLD IS A CHECK THAT CANNOT FAIL. The app
           *     shell puts a header, a nav and a footer on every page, so
           *     `body.innerText` clears 200 characters even when the page
           *     itself rendered NOTHING. Judging the shell instead of the
           *     content is how "0 of 0 controls shown" passed for weeks.
           */
          const main = document.querySelector("main#main-content")
            ?? document.querySelector("main")
            ?? document.body;
          return {
            passwords: document.querySelectorAll('input[type="password"]').length,
            mainLen: (main.innerText ?? "").trim().length,
            bodyText: (document.body.innerText ?? "").trim(),
          };
        });

        /*
         * Only when a real document arrived. `diag` is null for an
         * `unreachable` response, and every branch below reads it.
         *
         * Order matters. An error beats everything — a 500 that also
         * redirected is still a 500 — and `gated` is checked before `blank`
         * because a login form is legitimately short.
         */
        if (diag) {
          const marker = ERROR_TEXT_MARKERS.find((m) => diag.bodyText.includes(m));
          if (status >= 500 || marker) {
            outcome = "error";
            detail = marker ? `HTTP ${status} — "${marker}"` : `HTTP ${status}`;
          } else if (status === 404) {
            outcome = "notfound";
            detail = `HTTP 404 as ${viewer}`;
          } else if (status >= 400) {
            outcome = "error";
            detail = `HTTP ${status} as ${viewer}`;
          } else if (finalPath.replace(/\/$/, "") !== route.replace(/\/$/, "")) {
            outcome = "redirected";
            detail = `-> ${finalPath}`;
          } else if (diag.passwords > 0 && !isLoginRoute(route)) {
            outcome = "gated";
            detail = "a credential wall, rendered in place";
          } else if (diag.mainLen < 200) {
            outcome = "blank";
            detail = `${diag.mainLen} chars of main content`;
          }
        }
      } catch (e) {
        // Navigation itself failed: no page to judge, so it is an error and
        // the capture below still photographs whatever the browser shows.
        outcome = "error";
        detail = String(e?.message ?? e).split("\n")[0].slice(0, 140);
      }

      /*
       * ⚠️  THE PNG IS WRITTEN WHATEVER THE OUTCOME — the owner asked for a
       *     screenshot of every page, "pass or fail". An error page nobody
       *     can look at is just a number, and the image is the most useful
       *     artefact in the run.
       *
       *     The outcome is in the FILENAME so the folder is readable without
       *     cross-referencing the table. 92 PNGs where you cannot tell which
       *     ones are broken is decoration, not evidence.
       *
       *     And the capture cannot change the verdict: `outcome` is already
       *     decided above, and a failure here is recorded separately.
       */
      /*
       * ⚠️  DROP THIS ROUTE'S OTHER-OUTCOME FILES FIRST.
       *
       *     The outcome is part of the filename, so a route that was
       *     `--error.png` last run and is `--clean.png` this run would
       *     leave BOTH on disk. On a full run the folder is cleared up
       *     front and this is moot, but `--profile` and `--coverage-route`
       *     deliberately skip that clear (never clear output you are not
       *     about to rewrite) — and two files contradicting each other is
       *     worse than either, because the stale one still looks like
       *     evidence.
       *
       *     Scoped to this profile and this route: it removes only what
       *     this iteration is about to replace.
       */
      const stem = `${profile.id}-${slugForRoute(route)}--`;
      for (const existing of readdirSync(dir)) {
        if (existing.startsWith(stem) && existing !== `${stem}${outcome}.png`) {
          try { rmSync(join(dir, existing), { force: true }); } catch { /* open elsewhere; harmless */ }
        }
      }

      const file = join(dir, `${stem}${outcome}.png`);
      let captured = false;
      try {
        await neutraliseStickyAndFixed(page);
        const shot = await captureFullPage(page, file);
        if (shot.oversize) oversizeFindings.push({ label, detail: shot.oversize });
        captured = true;
      } catch (e) {
        coverageCaptureFailures.push({
          label,
          outcome,
          detail: String(e?.message ?? e).split("\n")[0].slice(0, 140),
        });
      }

      coverageRows.push({ route, viewer, outcome, detail, status, finalPath, label, captured, errors: errors.length });
      for (const e of new Set(errors)) consoleFindings.push({ label, text: e });

      await context.close();
    }
    // An unreachable route means the SERVER is gone; the remaining device
    // profiles would photograph the same nothing.
    if (coverageAbort) break;
  }
  await browser.close();
  if (coverageAbort) break;
}

/* -- report --------------------------------------------------------------- */

/**
 * ⚠️  PUT THE FLAGS BACK. A SCREENSHOT RUN MUST LEAVE NO TRACE.
 *
 *     `forceFlagOn` writes to the real `feature_flags` table through the
 *     admin API. Leaving `enableCohorts` on afterwards would silently change
 *     what the NEXT thing to run sees — `npm run journeys` asserts on flags
 *     being off, so a sweep that forgot to tidy up would make an unrelated
 *     suite fail for a reason nobody would connect to screenshots.
 */
await restoreFlags();

/*
 * !!  SAY WHICH PASS THE COUNT IS FOR. `--coverage-only` wrote 92 images
 *     and this line reported "0 screenshot(s)", because `written` only
 *     tracks the curated pass. A headline number that contradicts the
 *     table below it is the kind of reporting this file exists to stop.
 */
console.log(`\n  ${written.length} curated screenshot(s) under ./${OUT}/\n`);
const byPlatform = new Map();
for (const w of written) {
  const p = w.label.split("/")[0];
  byPlatform.set(p, (byPlatform.get(p) ?? 0) + 1);
}
for (const [p, n] of byPlatform) console.log(`    ${p.padEnd(10)} ${n}`);

if (skippedPlatforms.length) {
  console.log(`\n  ${skippedPlatforms.length} platform(s) SKIPPED - reported, never faked with another engine:`);
  for (const s of skippedPlatforms) console.log(`    ${s}`);
}

if (problems.length) {
  console.log(`\n  ${problems.length} HTTP/navigation problem(s):`);
  for (const p of problems) console.log(`    ${p}`);
}

if (consoleFindings.length) {
  const byText = new Map();
  for (const f of consoleFindings) {
    if (!byText.has(f.text)) byText.set(f.text, []);
    byText.get(f.text).push(f.label);
  }
  console.log(`\n  ${byText.size} distinct console error(s) across ${consoleFindings.length} occurrence(s):\n`);
  for (const [text, where] of [...byText.entries()].sort((a, b) => b[1].length - a[1].length)) {
    console.log(`  x${String(where.length).padEnd(3)} ${text}`);
    console.log(`        ${where.slice(0, 4).join(", ")}${where.length > 4 ? ` (+${where.length - 4})` : ""}`);
  }
} else {
  console.log("\n  no console errors on any page, on any device");
}

if (overflowFindings.length) {
  console.log(`\n  ${overflowFindings.length} page(s) SIDE-SCROLL - content wider than the viewport:\n`);
  for (const o of overflowFindings) console.log(`    ${o.label.padEnd(40)} +${String(o.over).padEnd(5)}px  ${o.culprit}`);
} else {
  console.log("  every page fits its viewport on every device - no horizontal overflow");
}

/* Text clipping, grouped by the element rather than by the page. */
if (clipFindings.length) {
  const byEl = new Map();
  for (const c of clipFindings) {
    const key = `${c.tag}.${c.cls}`;
    if (!byEl.has(key)) byEl.set(key, { worst: c, where: new Set() });
    const e = byEl.get(key);
    e.where.add(c.label.split("/").slice(0, 2).join("/"));
    if (c.overBy > e.worst.overBy) e.worst = c;
  }
  console.log(`\n  ${byEl.size} element(s) with UNINTENDED clipped text:\n`);
  for (const [key, e] of [...byEl.entries()].sort((a, b) => b[1].worst.overBy - a[1].worst.overBy)) {
    console.log(`    -${String(e.worst.overBy).padEnd(4)}px  ${key}`);
    console.log(`             "${e.worst.text}"`);
    console.log(`             on ${[...e.where].slice(0, 4).join(", ")}`);
  }
} else {
  console.log("  no unintended text clipping on any device");
}

/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  NO SILENT FAILURES. A SHOT THAT LANDED ON AN ERROR PAGE FAILS THE RUN.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️  THE REPORTING WAS NEVER THE PROBLEM. THE EXIT CODE WAS.
 *
 *     `problems` has always been collected correctly and printed under
 *     "N HTTP/navigation problem(s)", naming the shot, the status and the
 *     persona. For as long as `06-class-free` and `17-cohorts` were
 *     photographing 404 pages, this sweep said so on every run — and exited
 *     **0**, so nothing ever made anyone look. The `confirmed`-session RLS
 *     defect sat behind one of those lines.
 *
 *     A report with a zero exit code is advisory. Nothing downstream —
 *     a terminal, a shell `&&`, CI — can tell a clean run from a broken one,
 *     so the only enforcement is a human choosing to read scrollback.
 *
 *     Scoped to HTTP and navigation failures ON PURPOSE. Overflow, clipping
 *     and console errors stay advisory: they are judgement calls with real
 *     false-positive rates, and a check that cries wolf gets muted, which is
 *     the failure mode this exists to fix. A page answering 4xx/5xx is not a
 *     judgement call — the screenshot is of the wrong thing.
 */
if (problems.length) {
  console.log(
    `  !! FAILING THE RUN: ${problems.length} shot(s) did not reach the page they name.\n` +
    `     A screenshot of an error page is worse than no screenshot - it looks like\n` +
    `     evidence. Fix the route, gate the shot behind its flag (see the fifth field\n` +
    `     in SHOTS), or remove it.\n`
  );
  process.exitCode = 1;
}

/*
 * !!  FAILS THE RUN FOR THE SAME REASON AS A 404, AND NOT FOR THE REASONS
 *     OVERFLOW AND CLIPPING STAY ADVISORY.
 *
 *     A readiness contract is not a judgement call with a false-positive
 *     rate — it is a shot declaring, in `READY`, the one thing it exists to
 *     photograph. "0 of 0 controls shown" on the flag console is exactly as
 *     misleading as a 404: it renders, it looks like evidence, and it proves
 *     the opposite of what the shot was added for.
 */
/*
 * Advisory, like overflow and clipping: the page is fine, the CAMERA is
 * the limitation. Worth printing because a page that long is usually worth
 * a look, and worth NOT failing on because nothing is wrong with it.
 */
if (oversizeFindings.length) {
  console.log(`\n  ${oversizeFindings.length} page(s) too tall for a full-page capture - photographed at viewport instead:\n`);
  for (const f of oversizeFindings) console.log(`    ${f.label.padEnd(34)} ${f.detail}`);
}

/*
 * Fails the run for the same reason a 404 does: the shot exists, it looks
 * like evidence, and the state it was added to prove was never reached.
 */
if (arrangeFindings.length) {
  console.log(`\n  ${arrangeFindings.length} arrangement(s) could not set up their state:\n`);
  for (const f of arrangeFindings) console.log(`    ${f.label.padEnd(36)} ${f.detail}`);
  console.log(
    `\n  !! FAILING THE RUN. These shots photograph a state that has to be\n` +
    `     arranged first; without it they capture whatever was already there,\n` +
    `     which is how the checkout shot came to show an already-paid order.\n`
  );
  process.exitCode = 1;
}

if (readinessFindings.length) {
  console.log(`\n  ${readinessFindings.length} shot(s) were NOT READY when captured:\n`);
  for (const f of readinessFindings) {
    console.log(`    ${f.label.padEnd(34)} ${f.detail}`);
    console.log(`    ${" ".repeat(34)} expected: ${f.why}`);
  }
  console.log(
    `\n  !! FAILING THE RUN. A screenshot of an empty or still-loading screen\n` +
    `     silently certifies nothing. Seed the data, wait for the state, or\n` +
    `     drop the contract from READY if it is genuinely not required.\n`
  );
  process.exitCode = 1;
}

if (intentionalClips.length) {
  const names = new Set(intentionalClips.map((c) => `${c.tag}.${c.cls.split(" ").filter((x) => /truncate|line-clamp/.test(x)).join(" ")}`));
  console.log(`\n  ${intentionalClips.length} deliberate ellipsis/clamp(s) - reported, not treated as defects:`);
  for (const n of [...names].slice(0, 8)) console.log(`    ${n}`);
}

/* ═══════════════════════════════════════════════════════════════════════════
 *  THE COVERAGE TABLE
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️  "92 PHOTOGRAPHED" IS THE ANSWER THIS TABLE EXISTS TO REFUSE TO GIVE.
 *
 *     This repo's recurring defect is a check that cannot fail being
 *     reported as evidence: a `VALIDATE CONSTRAINT` no-op, missing
 *     SQLSTATEs, `verify:flag-chain-impact` never setting an exit code,
 *     and — closest to home — a filtered screenshot run that printed "no
 *     horizontal overflow" while photographing ZERO shots.
 *
 *     So every non-clean route is NAMED, not just counted, and the counts
 *     are printed even when they are bad news. "68 clean, 14 redirected,
 *     3 errored, 7 near-blank" is a far more useful result than "92
 *     photographed".
 */
if (DO_COVERAGE) {
  const perProfile = new Map();
  for (const r of coverageRows) {
    const key = r.label.split("/").slice(0, 2).join("/");
    if (!perProfile.has(key)) perProfile.set(key, []);
    perProfile.get(key).push(r);
  }

  const ORDER = ["clean", "redirected", "notfound", "gated", "blank", "error", "unreachable"];
  const tally = (rows) => {
    const t = new Map(ORDER.map((o) => [o, 0]));
    for (const r of rows) t.set(r.outcome, (t.get(r.outcome) ?? 0) + 1);
    return t;
  };

  console.log(`\n${"═".repeat(74)}`);
  console.log(`  COVERAGE PASS — every static page route, derived from src/app`);
  console.log(`${"═".repeat(74)}\n`);

  if (coverageRows.length === 0) {
    /*
     * ⚠️  ZERO ROUTES IS A FAILURE, NOT "NO FAILURES". The filtered run
     *     that reported a clean overflow sweep over zero screenshots is
     *     the precedent. A pass that visited nothing has proved nothing.
     */
    console.log(
      `  !! THE COVERAGE PASS VISITED ZERO ROUTES.\n\n` +
      `     Nothing was photographed, so nothing was checked. A pass that\n` +
      `     ran no routes cannot report "no failures".\n` +
      (COVERAGE_ROUTE ? `     --coverage-route "${COVERAGE_ROUTE}" matched none of ${COVERAGE_ROUTES.length} routes.\n` : "") +
      (skippedPlatforms.length ? `     Every platform was skipped — see above.\n` : "")
    );
    process.exitCode = 1;
  } else {
    console.log(`  ${"profile".padEnd(22)}${ORDER.map((o) => o.padStart(11)).join("")}`);
    console.log(`  ${"-".repeat(22 + 11 * ORDER.length)}`);
    for (const [key, rows] of perProfile) {
      const t = tally(rows);
      console.log(`  ${key.padEnd(22)}${ORDER.map((o) => String(t.get(o) ?? 0).padStart(11)).join("")}`);
    }

    const all = tally(coverageRows);
    console.log(`  ${"-".repeat(22 + 11 * ORDER.length)}`);
    console.log(`  ${"TOTAL".padEnd(22)}${ORDER.map((o) => String(all.get(o) ?? 0).padStart(11)).join("")}`);
    console.log(
      `\n  ${coverageRows.filter((r) => r.captured).length} of ${coverageRows.length} route-visits photographed ` +
      `(every outcome is written, pass or fail) -> ./${OUT}/<platform>/coverage/\n`
    );

    /*
     * Every non-clean category, named. Routes are deduplicated across
     * device profiles: the same page failing on seven profiles is one
     * finding about the page, not seven.
     */
    const named = (outcome) => {
      const byRoute = new Map();
      for (const r of coverageRows) {
        if (r.outcome !== outcome) continue;
        if (!byRoute.has(r.route)) byRoute.set(r.route, r);
      }
      return [...byRoute.values()];
    };

    const SECTIONS = [
      ["unreachable", "UNREACHABLE — answered, but sent no HTML document"],
      ["error", "ERRORED — an error page, a 4xx, or navigation that failed"],
      ["blank", "NEAR-BLANK — main content under 200 characters"],
      ["redirected", "REDIRECTED — the final URL is not the one requested"],
      ["notfound", "NOT FOUND — 404 for this viewer (usually a flag that is off)"],
      ["gated", "GATED — a credential wall rendered in place, not a redirect"],
    ];
    for (const [outcome, heading] of SECTIONS) {
      const rows = named(outcome);
      if (!rows.length) continue;
      console.log(`  ${heading}  (${rows.length})`);
      for (const r of rows) {
        console.log(`    ${r.route.padEnd(34)} as ${r.viewer.padEnd(10)} ${r.detail}`);
      }
      console.log("");
    }

    if (coverageCaptureFailures.length) {
      console.log(`  COULD NOT BE PHOTOGRAPHED  (${coverageCaptureFailures.length})`);
      console.log(`    The page was judged first, so these verdicts stand; only the image is missing.`);
      for (const f of coverageCaptureFailures) {
        console.log(`    ${f.label.padEnd(40)} [${f.outcome}] ${f.detail}`);
      }
      console.log("");
    }

    /*
     * ⚠️  ERRORED FAILS THE RUN. NOTHING ELSE HERE DOES, AND THE
     *     DISTINCTION IS DELIBERATE.
     *
     *     A font change once made every page answer 500 and this sweep
     *     photographed 357 error pages and reported success. That is the
     *     failure this exit code exists for.
     *
     *     `redirected`, `notfound` and `gated` stay advisory because they
     *     are all legitimate product states for a blind visit: a flag that
     *     is off is SUPPOSED to 404, and a credential gate is SUPPOSED to
     *     show a login screen. `blank` stays advisory because a sparse
     *     empty-state page is a judgement call with a real false-positive
     *     rate — and a check that cries wolf gets muted, which is the
     *     failure mode this pass was added to fix. All of them are named
     *     above, so nothing hides behind an exit code of 0.
     */
    /*
     * ⚠️  THE ABORT. A DEAD SERVER IS ONE FINDING, NOT NINETY-TWO.
     *
     *     Printed before the per-category lists are worth reading, and it
     *     says what to do rather than what was counted. The run it comes
     *     from classified 92 zero-byte responses as near-blank pages,
     *     wrote 92 identical white images, and exited 0.
     */
    if (coverageAbort) {
      console.log(
        `  !! COVERAGE PASS ABORTED after ${coverageRows.length} route(s).\n\n` +
        `     ${coverageAbort}\n\n` +
        `     A 200 with no HTML in it is a dead server, not a blank page, so the\n` +
        `     remaining routes were NOT photographed — images of nothing look like\n` +
        `     coverage and are worse than an empty folder.\n\n` +
        `     Restart one clean server, let nothing else touch it, and re-run:\n` +
        `       npm run dev:pglite\n` +
        `       curl -i ${BASE}/api/health      # expect JSON, not 0 bytes\n`
      );
      process.exitCode = 1;
    }

    /*
     * ⚠️  IF NOTHING IS CLEAN, SUSPECT THE SERVER — NOT NINETY-TWO PAGES.
     *
     *     This fired for real, and it is the reason it exists. Mid-run the
     *     dev server wedged and began answering **HTTP 200 with a
     *     zero-length body for every request, including `/api/health`**.
     *     Every route was therefore classified `blank`, every screenshot
     *     was an identical 5,289-byte white image, and because the status
     *     was 200 and there was no error text, the error detector saw
     *     nothing wrong. Exit code would have been 0.
     *
     *     That is the "a font change made every page 500 and the sweep
     *     photographed 357 error pages and reported success" failure
     *     exactly, wearing a different status code. A per-route check
     *     cannot catch it, because the fault is not in any route.
     *
     *     So: zero clean routes out of a non-trivial set is a statement
     *     about the server or the build, and it fails the run with that
     *     said plainly — rather than inviting somebody to go and debug
     *     ninety-two innocent pages.
     */
    const cleanCount = coverageRows.filter((r) => r.outcome === "clean").length;
    // Not when the pass aborted: that already said this, more precisely.
    if (cleanCount === 0 && coverageRows.length >= 5 && !coverageAbort) {
      console.log(
        `  !! FAILING THE RUN: NOT ONE of ${coverageRows.length} route-visits came back clean.\n\n` +
        `     When every route is bad the fault is almost never in the routes.\n` +
        `     Check the server is actually serving: a wedged dev server answers\n` +
        `     200 with an EMPTY body on every path, /api/health included, which\n` +
        `     looks like ${coverageRows.length} near-blank pages and is one broken process.\n\n` +
        `       curl -i ${BASE}/api/health      # should be JSON, not 0 bytes\n` +
        `       npm run verify:fresh-chunks     # is it serving the code on disk?\n\n` +
        `     Restart the dev server and re-run before reading the table above.\n`
      );
      process.exitCode = 1;
    }

    const errored = coverageRows.filter((r) => r.outcome === "error");
    if (errored.length) {
      const routes = [...new Set(errored.map((r) => r.route))];
      console.log(
        `  !! FAILING THE RUN: ${routes.length} route(s) rendered an error page ` +
        `(${errored.length} route-visit(s)).\n\n` +
        `     ${routes.join(", ")}\n\n` +
        `     The screenshots are written and named "--error.png" — look at them.\n`
      );
      process.exitCode = 1;
    }
  }
}
console.log("");
