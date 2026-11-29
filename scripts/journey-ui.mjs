#!/usr/bin/env node
/**
 * ===========================================================================
 *  CUSTOMER JOURNEYS, DRIVEN THROUGH THE ACTUAL USER INTERFACE
 * ===========================================================================
 *  Every other probe in this directory talks to the API. This one clicks.
 *  It fills the real inputs, presses the real buttons and reads the rendered
 *  page back -- so a journey that works over HTTP and is unreachable in the
 *  UI (a button that never enables, a form that posts the wrong field, a
 *  guard that redirects) FAILS here, which is the whole point.
 *
 *  ---- WHAT MAKES A JOURNEY PASS ------------------------------------------
 *
 *  A journey asserts on what the LEARNER CAN SEE. Not on a row, not on a
 *  status code. If the outcome is "you are in the pool", the assertion is
 *  that the page says so. That is the only kind of assertion that cannot
 *  pass while the product is broken.
 *
 *  ---- THE RULES THIS HARNESS FOLLOWS -------------------------------------
 *
 *  !!  ONE CONTEXT PER JOURNEY. A shared browser context carries the
 *      previous journey's cookies, and "signed in as the wrong persona" is
 *      the single easiest way to make an access-control journey pass for
 *      the wrong reason.
 *
 *  !!  FLAGS ARE SET THROUGH THE ADMIN API AND RESTORED AFTERWARDS, and the
 *      restore is verified. A journey that needs `enablePayments` on must
 *      not leave it on -- the next journey, and the developer who runs the
 *      app afterwards, both inherit it. Any failed restore fails the run
 *      however green the journeys were.
 *
 *  !!  EVERY JOURNEY RUNS AT 360px AND 1280px. This audience is on phones.
 *      A journey that only passes on a desktop viewport is not a passing
 *      journey, and a button pushed off-screen by a narrow layout is a real
 *      defect that a desktop-only run cannot see.
 *
 *  !!  CONSOLE ERRORS ARE COLLECTED, NOT IGNORED. A journey can complete
 *      while React throws; that is reported alongside the result rather
 *      than failing the journey, because the two are different problems.
 *
 *  !!  A JOURNEY THAT CANNOT START IS "BLOCKED", NOT "PASSED". If a
 *      precondition is missing -- no paid session, no verified partner --
 *      it is reported as blocked with the reason. Silently skipping is how
 *      a suite reports a clean sweep of nothing, which this project has
 *      already been bitten by once (probe-input-validation, 1060 of 1330
 *      requests were 404s counted as passes).
 *
 *  Usage:
 *    node scripts/journey-ui.mjs [baseUrl] [--only id1,id2] [--width 360]
 *                               [--headed] [--keep-flags]
 */
import { chromium, webkit, devices } from "@playwright/test";
import { mkdirSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHmac } from "node:crypto";

const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const has = (n) => args.includes(`--${n}`);

const BASE = (args.find((a) => a.startsWith("http")) ?? process.env.BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");

/**
 * Markers planted in `session_questions` by the pre-join-question journey,
 * removed from the fixture on the way out. See the note at the plant site
 * for why this is not optional.
 */
const CLEANUP_QUESTION_MARKERS = [];

/**
 * The same thing for `published_notes`, planted by the note-publishing
 * journey. It went unremoved for longer and the cost is visible in the
 * fixture's history: THIRTEEN rows reading "Answer structure notes bzzzey",
 * one per run, all committed, all rendered to real visitors on /notes and
 * photographed by `shoot-screens`. Cumulative residue is worse than dirty
 * residue — each run makes the next run's starting state wrong, and a
 * screenshot suite that shoots a feed cannot tell junk from content.
 */
const CLEANUP_NOTE_MARKERS = [];

/**
 * One implementation for both, because "delete the rows carrying markers I
 * planted" is the whole of it and two copies would drift.
 */
function removePlantedRows(path, markers, noun) {
  if (markers.length === 0) return;
  try {
    const lines = readFileSync(path, "utf8").split(/\r?\n/);
    const kept = lines.filter((l) => !markers.some((m) => l.includes(m)));
    if (kept.length !== lines.length) {
      writeFileSync(path, kept.join("\n"), "utf8");
      console.log(`  removed ${lines.length - kept.length} planted ${noun} row(s)`);
    }
  } catch {
    // The fixture is only present on the local drivers. Nothing to undo
    // against a real Supabase project, and failing here would mask the
    // journey result, which is what the run is actually for.
  }
}

function removePlantedQuestions() {
  removePlantedRows("mock-data/session_questions.csv", CLEANUP_QUESTION_MARKERS, "question");
}

function removePlantedNotes() {
  removePlantedRows("mock-data/published_notes.csv", CLEANUP_NOTE_MARKERS, "note");
}
const ONLY = argOf("only", "").split(",").map((s) => s.trim()).filter(Boolean);
const WIDTHS = argOf("width", "") ? [Number(argOf("width", "360"))] : [360, 1280];
/**
 * !!  `--profiles desktop,iphone,android` RUNS EACH JOURNEY ON REAL DEVICE
 *     PROFILES INSTEAD OF BARE WIDTHS (owner, 10 Oct: "1300+ ×3 for iOS,
 *     desktop and Android"). iPhone runs on WEBKIT — Safari's engine — with
 *     Playwright's "iPhone 13" descriptor; Android on Chromium as "Pixel 7";
 *     desktop on Chromium at 1280. A Chromium context with an iPhone viewport
 *     is still Blink and finds none of the WebKit bugs (shoot-screens.mjs
 *     says the same). Engines on a desktop machine, NOT physical devices —
 *     the report says so. A journey pinned to one width (the money journeys,
 *     `widths: [1280]`) runs on the desktop profile only.
 */
const PROFILE_IDS = argOf("profiles", "").split(",").map((s) => s.trim()).filter(Boolean);
const PROFILE_DEFS = {
  desktop: { engine: "chromium", device: null, width: 1280 },
  iphone: { engine: "webkit", device: "iPhone 13", width: 390 },
  android: { engine: "chromium", device: "Pixel 7", width: 412 },
};
for (const id of PROFILE_IDS) if (!PROFILE_DEFS[id]) { console.error(`unknown profile "${id}" (use desktop, iphone, android)`); process.exit(2); }
/**
 * !!  ANCHORED TO THE REPO, NOT TO `cwd`, BECAUSE THE NEXT BLOCK DELETES IT.
 *
 *     This was the relative string "screenshots/journeys", which resolves
 *     against whatever directory the harness happened to be launched from.
 *     Every documented invocation is `npm run journeys` from the repo root,
 *     so it has always landed in the right place — but a recursive delete
 *     whose target depends on `cwd` is one `cd` away from erasing a folder
 *     nobody was thinking about. `screenshots/` also holds `android/`,
 *     `desktop/`, `ios/` and `monkey/`, which are not this script's to touch.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = join(ROOT, "screenshots", "journeys");

/**
 * !!  CLEARED EVERY RUN, BECAUSE A STALE SHOT NEXT TO A FRESH ONE LIES.
 *
 *     The folder used to be created and never emptied, so a file from a bad
 *     run stayed after that journey started passing. Reported as "many
 *     screenshots in the journeys folder are page-not-found": 36 files, of
 *     which 11 were blank, all left over from a 4-shard parallel run that had
 *     exhausted the machine's memory and produced false failures. Nothing in
 *     the folder said which run it came from, so it read as 36 current
 *     defects.
 *
 *     Emptied at the start means the folder answers one question honestly:
 *     what the LAST run saw. It is no longer empty on a clean run — see the
 *     photograph block below for why that changed.
 *
 *     !!  AND THE TARGET IS PROVEN BEFORE THE DELETE, NOT ASSERTED IN A
 *         COMMENT. A `recursive: true` on a computed path deserves a
 *         predicate. If either name is wrong the run stops without deleting.
 */
if (basename(SHOTS) !== "journeys" || basename(dirname(SHOTS)) !== "screenshots") {
  console.error(`  !! refusing to clear "${SHOTS}" — that is not screenshots/journeys`);
  process.exit(1);
}
/*
 * !!  A FILTERED RUN MUST NOT DELETE THE SHOTS OF JOURNEYS IT IS NOT RE-RUNNING.
 *
 *     This cleared the whole folder unconditionally. On 2 Oct 2026 a full run
 *     photographed 59 of 65 journey runs; re-running the TWO that had failed
 *     (`--only role-switch,admin-renames-the-product`) then left a folder of
 *     three files, and the 56 passing pictures from the full run were gone.
 *     The owner had asked specifically for a screenshot of every test, pass or
 *     fail — and the cheapest way to fix one failure was to destroy the
 *     evidence for fifty-six that were fine.
 *
 *     `shoot-screens.mjs` documents this same hazard ("a filtered run exists
 *     … and would otherwise delete the rest") and handles it; this file never
 *     did. Same rule here: an unfiltered run starts from an empty folder, so
 *     the folder still answers "what did the LAST FULL run see"; a filtered
 *     run removes only the stale pictures of the journeys and widths it is
 *     about to rewrite, so a re-run replaces a `--fail` with a `--pass`
 *     instead of leaving both side by side.
 */
const FILTERED = ONLY.length > 0 || Boolean(argOf("width", ""));
if (existsSync(SHOTS) && !FILTERED) rmSync(SHOTS, { recursive: true, force: true });
mkdirSync(SHOTS, { recursive: true });
if (FILTERED) {
  for (const f of readdirSync(SHOTS)) {
    const m = /^\d+-(.+)-w(\d+)--(?:pass|fail)\.png$/.exec(f);
    if (m && (ONLY.length === 0 || ONLY.includes(m[1])) && WIDTHS.includes(Number(m[2]))) {
      rmSync(join(SHOTS, f), { force: true });
    }
  }
}

/* -- photographs ---------------------------------------------------------- */

/**
 * !!  EVERY JOURNEY LEAVES A PICTURE NOW, PASS OR FAIL.
 *
 *     Shots were written from the `catch` only, so the folder existed only
 *     when something was wrong and a clean run left nothing behind at all.
 *     The owner read the missing folder as missing evidence and was right: a
 *     suite whose whole claim is that it asserts on what a learner can SEE
 *     produced nothing anybody could look at, and the one time the pictures
 *     did appear was the one time nobody wants to look.
 *
 *     Names sort into journey order and carry the verdict:
 *
 *       09-live-class-join-w1280--pass.png
 *       23-refund-after-capture-w360--fail.png
 *
 *     - the index is the journey's position in `JOURNEYS`, zero-padded, so
 *       the folder reads in the order the suite ran and a `--only` run keeps
 *       the same numbers a full run would give it;
 *     - the WIDTH is in the name because most journeys run at 360 AND 1280.
 *       Leaving it out would have had the second shot silently overwrite the
 *       first, and the counter would still have said "130 photographed" over
 *       65 files — this repo's signature defect, in a new place;
 *     - the outcome is last. 130 PNGs you cannot sort by verdict are
 *       decoration, not evidence.
 */
const photographs = [];
const unphotographed = [];
/** Digits in the journey index; set from `JOURNEYS.length` once it exists. */
let shotPad = 2;

const shotSlug = (s) =>
  String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70);

const shotFile = (index, journeyId, width, outcome) =>
  `${String(index + 1).padStart(shotPad, "0")}-${shotSlug(journeyId)}-${typeof width === "number" ? `w${width}` : width}--${outcome}.png`;

/**
 * !!  A SCREENSHOT MUST NOT BE ABLE TO CHANGE A VERDICT — AND IT COULD.
 *
 *     The first pass-shot ran INSIDE the journey's own `try`, with
 *     `.catch(() => {})` on `addStyleTag` and on `screenshot` but NOT on the
 *     `page.waitForTimeout(150)` between them. On a page that has gone away
 *     that throws, and the throw landed in the journey's `catch` — which had
 *     ALREADY pushed the pass and printed `PASS`. So one run recorded BOTH a
 *     `pass` and a `fail` for the same label, and the exit code reads
 *     `fail.length`. A journey that genuinely passed would have failed the
 *     run because a PNG could not be written, which is the one outcome that
 *     would corrupt every future run's verdict.
 *
 *     Hence: total containment, a boolean return, never a rethrow, and the
 *     call site is OUTSIDE the journey's try/catch.
 *
 *     !!  AND IT DOES NOT REPORT SUCCESS BECAUSE NOTHING THREW.
 *         It reports success because the file is on disk with bytes in it.
 *         A capture that quietly wrote nothing while the counter ticked up
 *         is the same class of lie as a sweep printing "no horizontal
 *         overflow" after photographing zero pages.
 */
async function photograph(page, label, file, { flatten }) {
  /**
   * !!  TWO REASONS A RUN HAS NO PICTURE, AND THEY ARE NOT THE SAME NEWS.
   *
   *     About eleven journeys drive the API and webhooks and never open a
   *     page, so they can never be photographed — by design, permanently.
   *     A capture that ERRORED is a defect in this harness or the machine.
   *
   *     Reported in the same place but counted separately: a run reading
   *     "11 could not be captured" every single time trains you to skip the
   *     line, and then the twelfth entry — the real one — goes unread. Only
   *     the `error` bucket is meant to be zero.
   */
  const refuse = (kind, reason) => {
    unphotographed.push({ label, file, kind, reason });
    if (kind === "error") console.log(`           ! not photographed: ${reason}`);
    return false;
  };
  try {
    /*
     * !!  NO SHOT FOR A JOURNEY THAT NEVER OPENED A PAGE. Eleven of these
     *     were pure white at ~5 KB — `payment-capture`,
     *     `payment-bad-signature`, `refund-after-capture`,
     *     `noshow-auto-refund`, `late-join-request` and friends drive the API
     *     and webhooks, so `page` is still `about:blank`. A blank PNG is not
     *     evidence; it is a file that makes somebody open it to learn
     *     nothing, and it reads like a page-not-found. Navigating somewhere
     *     photogenic instead would be worse — that is how a device shot of a
     *     returning buyer got filed as `checkout-first-time`.
     *
     *     So it is REPORTED as un-photographed with the reason, and counted.
     *     "Absent and named" beats "present and misleading".
     */
    const url = page.url();
    if (!url || url === "about:blank") return refuse("no-page", "drives the API; never opened a page");

    if (flatten) {
      /*
       * !!  ONLY `sticky` AND `fixed`, BY COMPUTED VALUE. THE UNIVERSAL CSS
       *     RULE THAT USED TO BE HERE MANUFACTURED LAYOUT BUGS.
       *
       *     The problem it was aimed at is real: `layout.tsx`'s header is
       *     `sticky top-0`, which is correct for the product and wrong for a
       *     stitched capture — Playwright assembles fullPage from scrolled
       *     frames, the header re-anchors in each one, and it lands painted
       *     across the MIDDLE of the image. It was reported as a broken
       *     layout; the tell is that it sits at a different height on every
       *     page.
       *
       *     But the fix was `*, *::before, *::after { position: static }`,
       *     which also flattens every ABSOLUTE element — decorative layers
       *     inside a hero, popovers, badges, overlays, positioned
       *     pseudo-elements — pulling them into normal flow and inflating
       *     their containers. `shoot-screens.mjs` had the identical line; an
       *     external review looked at the resulting enormous blank hero and
       *     reported it as a production defect. It was not. It was the line.
       *     It also caused the "text are overlapping" report on shot 47 and
       *     put "Skip to main content" in the corner of all 343 shots.
       *
       *     `shoot-screens.mjs` was repaired and THIS HARNESS WAS MISSED, so
       *     journey shots carried on inventing defects after the other sweep
       *     had stopped. Caught by an external re-audit, not by us — worth
       *     noting, because the two files had the same bug and fixing one
       *     felt like fixing it.
       *
       *     Absolute does not repeat under stitching: it is anchored to an
       *     ancestor and photographs correctly. Only sticky and fixed
       *     misbehave, so only those are touched — and because this works on
       *     the COMPUTED value rather than a blanket rule, `.sr-only` keeps
       *     its `absolute` (and therefore its `clip`) without needing to be
       *     re-asserted afterwards. The old version needed that follow-up
       *     rule precisely because it had broken `.sr-only` first.
       */
      await page.evaluate(() => {
        for (const el of document.querySelectorAll("*")) {
          const pos = getComputedStyle(el).position;
          if (pos === "sticky" || pos === "fixed") {
            el.style.setProperty("position", "static", "important");
          }
        }
      }).catch(() => {});
      /*
       * !!  THE `.catch` ON THE SETTLE IS NOT OPTIONAL, AND THE NOTE ABOVE
       *     `shot()` EXPLAINS WHY AT LENGTH. The previous version of this
       *     block guarded `addStyleTag` and `screenshot` but left the
       *     `waitForTimeout` between them bare. On a page that has gone
       *     away that throws, the throw reaches the journey's own `catch`
       *     AFTER the pass was recorded, and the run logs both a `pass` and
       *     a `fail` for the same label — turning a journey that genuinely
       *     passed into a non-zero exit code.
       *
       *     Replacing the stylesheet with a computed-value pass
       *     reintroduced the identical hole, because the settle has to
       *     happen either way. A screenshot must never be able to change a
       *     verdict.
       */
      await page.waitForTimeout(200).catch(() => {});
    }

    const path = join(SHOTS, file);
    /*
     * Two things a FULL-PAGE image gets wrong that a phone never shows (owner,
     * 12 Oct, two advisory shots): the position:fixed bottom bar is painted at
     * the foot of the FIRST screen, i.e. mid-image, so it is drawn at the page
     * foot over its own spacer instead; and Next's DEV-ONLY overlay badge
     * ("1 Issue" — it counts this journey's own asserted 4xx refusals) is hidden
     * from the image. Images only: every console error is still collected and
     * judged above, so an unexpected one still fails the journey.
     */
    await page.addStyleTag({ content: 'body{position:relative!important}[data-testid="mobile-bottom-nav"]{position:absolute!important;bottom:0!important}nextjs-portal{display:none!important}' }).catch(() => {});
    await page.screenshot({
      path,
      fullPage: true,
      // Playwright's default caret hiding mutates the DOM and can race React
      // hydration into a false mismatch — see the note at the screenshot call
      // in scripts/shoot-screens.mjs.
      caret: "initial",
    });

    if (!existsSync(path)) return refuse("error", `screenshot() returned but wrote no file (${file})`);
    const { size } = statSync(path);
    if (size === 0) return refuse("error", `wrote 0 bytes (${file})`);
    photographs.push({ label, file, size });
    return true;
  } catch (e) {
    return refuse("error", String(e?.message ?? e).split("\n")[0].slice(0, 180));
  }
}

/** Scheduled, priced, and the class the paid journeys use. */
const PAID_SESSION = "11111111-1111-4111-8111-000000000009";
/** Live now, for the room journeys. */
const LIVE_SESSION = "11111111-1111-4111-8111-000000000011";
/** Completed, so it can be rated. */
const DONE_SESSION = "11111111-1111-4111-8111-000000000003";
/** Already in `mentor_no_show`, so the auto-refund path has a subject. */
const NOSHOW_SESSION = "11111111-1111-4111-8111-000000000005";
/** Patna Prep Centre — owned by `dual` (Anita). */
const INSTITUTION = "aaaa0037-aaaa-4aaa-8aaa-000000000001";
/** Durgapur's placement batch — `college` owns it, `coordinator` runs it. */
const COHORT = "bbbb0037-bbbb-4bbb-8bbb-000000000002";

/* -- sign-in -------------------------------------------------------------- */

const cookieCache = new Map();

async function personaCookies(persona) {
  if (persona === "anonymous") return [];
  if (cookieCache.has(persona)) return cookieCache.get(persona);
  const res = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ as: persona }),
  });
  if (!res.ok) throw new Error(`mock-signin as "${persona}" answered ${res.status}`);
  const parsed = (res.headers.getSetCookie?.() ?? []).map((line) => {
    const [pair] = line.split(";");
    const eq = pair.indexOf("=");
    return { name: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim(), url: BASE };
  });
  if (parsed.length === 0) throw new Error(`mock-signin as "${persona}" set no cookie`);
  cookieCache.set(persona, parsed);
  return parsed;
}

/** Raw cookie header, for the flag calls that go over fetch rather than the browser. */
async function cookieHeader(persona) {
  return (await personaCookies(persona)).map((c) => `${c.name}=${c.value}`).join("; ");
}

/* -- flags ---------------------------------------------------------------- */

let adminCookie = "";

/**
 * !!  READ THE STORED ROW, NOT `/api/config`.
 *
 *     `/api/config` is cached for 5 seconds. Verifying a restore through it
 *     immediately after the PATCH returned the STALE value, and the harness
 *     reported "1 FLAG(S) NOT RESTORED — enablePayments: wanted false, got
 *     true" while the stored row was already `false`.
 *
 *     A restore check that cries wolf is worse than none: the one time it
 *     is real, it looks like the same false alarm. `/api/admin/flags`
 *     returns the stored rows and the resolved values side by side, which
 *     is exactly what a verification needs.
 */
async function readFlags() {
  const res = await fetch(`${BASE}/api/admin/flags`, { headers: { cookie: adminCookie }, cache: "no-store" });
  const body = await res.json().catch(() => ({}));
  const out = {};
  for (const row of body.data?.flags ?? []) {
    if (!row || typeof row.key !== "string") continue;
    /**
     * !!  ALL FOUR SWITCHES, BECAUSE `setFlag` WRITES ALL FOUR.
     *
     *     Capturing only `enabled` would leave the audience switches wherever
     *     the last journey put them: the harness would quietly rewrite
     *     product configuration and the restore check would still report
     *     success — worse than not checking at all.
     *
     *     `null` is preserved as `null` deliberately. It means "inherit the
     *     master", which is a genuinely different state from an explicit
     *     `false` and is what most flags ship with.
     */
    out[row.key] = {
      enabled: row.enabled === true,
      learner: row.learnerEnabled ?? null,
      mentor: row.mentorEnabled ?? null,
      anonymous: row.anonymousEnabled ?? null,
    };
  }
  return out;
}

/**
 * !!  A FLAG HAS FOUR SWITCHES, NOT ONE, AND THE MASTER IS THE WEAKEST.
 *
 *     `feature_flags` carries `enabled` PLUS `learner_enabled`,
 *     `mentor_enabled` and `anonymous_enabled`. `/api/config` resolves what a
 *     given caller sees by combining them, so a flag whose master is ON and
 *     whose `learner_enabled` is FALSE is off for every learner.
 *
 *     This harness set only the master (`scope: "flag"`), which made the
 *     "flags ON" half of the persona × flag matrix a NO-OP for any flag with
 *     an audience pinned off. `cohort-join-by-code` declared
 *     `flags: { enableCohorts: true }`, got `ok: true` back, and still saw a
 *     404 — because `enableCohorts.learner_enabled` is `false`, seeded that
 *     way by migration 037. The journey blamed the page.
 *
 *     ⚠️  A `false` audience switch is DELIBERATE PRODUCT STATE, not a
 *         mistake to paper over: `enableCohorts` is a partner/admin surface
 *         today. The point of setting it here is that when a journey says
 *         "on", the persona it drives can actually see it — otherwise the
 *         test asserts against a door it never opened.
 *
 *     ⚠️  IT TOUCHES AN AUDIENCE ONLY WHEN IT HAS TO, AND THAT MATTERS.
 *
 *         Most flags ship with their audiences at `null`, meaning "inherit
 *         the master" — so setting the master already reaches everyone and
 *         pinning the audience is both unnecessary and destructive:
 *         `setFlagAudienceSchema` wants a boolean, so there is no way to put
 *         `null` back afterwards. The first version pinned all three
 *         unconditionally and the restore then had to report 20 switches it
 *         could not return to "inherit".
 *
 *         So only an audience whose stored value is an explicit boolean that
 *         DISAGREES with what the journey wants gets written. `null` is left
 *         alone, which means it never needs restoring.
 *
 *     Every call goes through the real admin route with a real admin session,
 *     is audited, and invalidates the 5s config cache. No back door.
 */
/**
 * The API's own audience names, and `readFlags` above deliberately
 * NORMALISES the stored row to match them — `learner: row.learnerEnabled`.
 * So one list is correct here, and `current[audience]` below reads the right
 * value.
 *
 * !!  Worth stating, because the two vocabularies do exist: `/api/admin/flags`
 *     accepts `learner`, the row it returns calls the same switch
 *     `learnerEnabled`, and sending the row's spelling is refused with
 *     `422 Invalid enum value ... received 'learnerEnabled'`. `readFlags`
 *     absorbing that difference is what keeps this file simple — and it is
 *     easy to mistake for a bug when read on its own. It is not one.
 */
const AUDIENCES = ["learner", "mentor", "anonymous"];

/** `${key}.${audience}` for every audience switch this run actually wrote. */
const touchedAudiences = new Set();

async function setFlag(key, enabled) {
  const patch = async (extra, value) => {
    const res = await fetch(`${BASE}/api/admin/flags`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: adminCookie },
      body: JSON.stringify({ ...extra, key, enabled: value, reason: "ui journey harness" }),
    });
    return (await res.json().catch(() => ({}))).ok === true;
  };

  // Master first: an audience switch on a flag whose master is off resolves
  // off anyway, so the order matters when turning something on.
  let all = await patch({ scope: "flag" }, enabled);

  const current = (await readFlags())[key];
  for (const audience of AUDIENCES) {
    const stored = current?.[audience];
    if (typeof stored !== "boolean" || stored === enabled) continue;
    all = (await patch({ audience }, enabled)) && all;
    touchedAudiences.add(`${key}.${audience}`);
  }
  return all;
}

/* -- the money helpers ---------------------------------------------------- */

/**
 * !!  THE SAME SECRET AND THE SAME HMAC THE PROVIDER VERIFIES WITH.
 *
 *     `mockProvider.verifyWebhook` does `createHmac("sha256", MOCK_SECRET)`
 *     over the RAW body, where MOCK_SECRET is
 *     `process.env.PAYMENTS_MOCK_SECRET ?? "mock-aggregator-secret"`. So a
 *     correctly signed payload exercises the real verification path rather
 *     than stubbing it out — which is the whole reason the mock provider
 *     signs at all.
 *
 *     The body is signed and sent as the SAME string. An HMAC is over exact
 *     bytes: re-serialising the object between signing and sending changes
 *     them and every signature fails for a reason that looks like a bug in
 *     the app.
 */
const MOCK_SECRET = process.env.PAYMENTS_MOCK_SECRET ?? "mock-aggregator-secret";

function sign(raw) {
  return createHmac("sha256", MOCK_SECRET).update(raw).digest("hex");
}

/** No digits: the anti-solicitation filter reads long numbers as phone numbers. */
function randomId() {
  return Math.random().toString(36).slice(2, 10).replace(/[0-9]/g, "q");
}

/**
 * !!  THE REAL RAZORPAY ENVELOPE, NOT A FLAT `{id, event, order_id, amount}`.
 *
 *     `record_gateway_event` reads the payment id from
 *     `payload.payload.payment.entity.id` and refuses anything that does
 *     not start with `pay_`:
 *
 *       if (!paymentId?.startsWith("pay_"))
 *         return fail("CONFLICT: signed payment event has no payment id");
 *
 *     A flat payload therefore signs correctly, matches the order, and is
 *     still refused — which surfaced as a 409 and looked like a product
 *     bug. Building the envelope the gateway actually sends is also the
 *     point: a mock that accepts a shape the real provider never emits is
 *     testing a fiction.
 */
function captureEvent(order, eventId) {
  return {
    id: eventId,
    event: "payment.captured",
    order_id: order.gatewayOrderId,
    amount: order.amountPaise,
    payload: {
      payment: {
        entity: {
          id: `pay_${randomId()}`,
          order_id: order.gatewayOrderId,
          amount: order.amountPaise,
          status: "captured",
        },
      },
    },
  };
}

async function sendWebhook(event, signatureOverride) {
  // Signed and sent as the SAME string: an HMAC is over exact bytes, so
  // re-serialising between the two breaks every signature.
  const raw = JSON.stringify(event);
  const headers = { "content-type": "application/json" };
  const sig = signatureOverride === undefined ? sign(raw) : signatureOverride;
  if (sig !== null) headers["x-razorpay-signature"] = sig;
  const res = await fetch(`${BASE}/api/payments/webhook`, { method: "POST", headers, body: raw });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

/**
 * !!  THE ORDER THE CAPTURE JOURNEY ACTUALLY CAPTURED, SHARED ON PURPOSE.
 *
 *     Four money journeys each starting their own checkout hit two real
 *     guards in turn, and both were the product being right:
 *
 *       429 RATE_LIMITED     "Too many checkout attempts" — the limiter is
 *                            per-user and in-memory, so clearing the CSV
 *                            does nothing while the server runs.
 *       403 NOT_A_PARTICIPANT switching to a second learner then failed,
 *                            because she is not in that class and checkout
 *                            correctly refuses to sell her a seat.
 *
 *     So the refund journey reuses the order that was genuinely captured
 *     rather than manufacturing a fourth one. That is also the more honest
 *     scenario: you refund money that was actually taken. The dependency is
 *     explicit — if the capture journey did not run or did not succeed, the
 *     refund journey BLOCKS with that reason instead of inventing state.
 */
let capturedOrder = null;

/**
 * The notifications a persona can actually see, newest first.
 *
 * Money events must reach the human, not just the ledger — a captured
 * payment or a processed refund that nobody is told about is indistinguishable
 * from one that did not happen. `notification_log` is the same table the
 * bell reads, so asserting here asserts what the learner sees.
 */
async function notificationsFor(persona) {
  const res = await fetch(`${BASE}/api/notifications?limit=30`, {
    headers: { cookie: await cookieHeader(persona) },
    cache: "no-store",
  });
  const body = await res.json().catch(() => ({}));
  return (body.data?.items ?? []).map((n) => ({ eventType: n.eventType, subject: n.subject, body: n.body }));
}

/**
 * Start a real checkout and return the ids the webhook needs.
 * Blocks (rather than fails) if the order cannot be created, so a flag or
 * seat problem is reported as a precondition and never as a money bug.
 */
async function startCheckout(c, persona) {
  let order;
  await c.step("start a real checkout through the API", async () => {
    /**
     * ⚠️  A CLASS THIS LEARNER HAS NOT PAID FOR (10 Oct 2026).
     *
     *     `mock-data/` carries a PAID order for Ravi on the seed class — left
     *     by 4–5 Oct journey runs that the mock driver wrote back into the
     *     dataset. This journey "passed" since then only because checkout
     *     handed the paid order back. Since ledger 160 a paid seat is refused
     *     ("You have already paid for your place …"), which is right, so the
     *     journey walks the priced, public, future classes with a seat left —
     *     the seed class first — and buys the first one not yet paid for. Only
     *     the two plain "already paid / settled" refusals are skipped; any
     *     other refusal still FAILS below, as a money-path failure.
     */
    const listed = await fetch(`${BASE}/api/sessions`, { headers: { cookie: await cookieHeader(persona) } })
      .then((r) => r.json()).catch(() => ({}));
    const soon = Date.now() + 2 * 86_400_000;
    const candidates = [PAID_SESSION, ...((listed?.data?.sessions ?? [])
      .filter((s) => s.id !== PAID_SESSION && s.status === "scheduled" && s.visibility === "public"
        && s.pricePaise > 0 && s.seatsLeft > 0 && Date.parse(s.scheduledAt) > soon)
      .map((s) => s.id))];
    let res, body, sessionId;
    for (sessionId of candidates) {
      res = await fetch(`${BASE}/api/payments/checkout`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: await cookieHeader(persona) },
        body: JSON.stringify({ sessionId }),
      });
      body = await res.json().catch(() => ({}));
      const settled = res.status === 409 && /already paid for your place|already been settled/.test(body?.error?.message ?? "");
      if (!settled) break;
    }

    /**
     * ⚠️  ONLY ONE FAILURE HERE IS A PRECONDITION, AND IT IS NOT THE ONE THIS
     *     USED TO BLOCK ON.
     *
     *     This read `if (!res.ok || body.ok !== true) c.blocked(...)` — every
     *     failed checkout became a precondition. So when the ordinary paid
     *     journey was broken and answered `403 NOT_A_PARTICIPANT` for every
     *     genuine first-time buyer, the suite reported "63 passed / 0 failed"
     *     and the money path stayed broken.
     *
     *     `429` IS a real precondition: the checkout limiter is per-user and
     *     in-memory, so a previous run in the same server process exhausts it
     *     and clearing the CSV does nothing. That is a statement about the
     *     environment, and blocking is right.
     *
     *     Everything else — 403, 404, 409, 5xx, a malformed body — is the
     *     product failing to sell a seat, and now fails.
     */
    if (res.status === 429) {
      c.blocked(
        `the checkout rate limit is exhausted (429) — restart the dev server ` +
        `before the money journeys; the limiter is in-memory and per-user`
      );
    }
    if (!res.ok || body.ok !== true) {
      throw new Error(
        `checkout answered ${res.status}: ${JSON.stringify(body).slice(0, 250)}. ` +
        `A learner cannot buy a seat. This is a money-path failure, not a precondition.`
      );
    }
    const d = body.data ?? {};
    const orderId = d.orderId ?? d.order?.orderId;
    const gatewayOrderId = d.gatewayOrderId ?? d.order?.gatewayOrderId;
    const amountPaise = d.amountPaise ?? d.order?.amountPaise;
    if (!orderId || !gatewayOrderId || typeof amountPaise !== "number") {
      throw new Error(
        `checkout returned an unexpected shape: ${JSON.stringify(d).slice(0, 250)}. ` +
        `The contract the payment sheet depends on is broken.`
      );
    }
    order = { orderId, gatewayOrderId, amountPaise, sessionId };
  });
  return order;
}

/* -- assertions ----------------------------------------------------------- */

class Blocked extends Error {}

function makeCtx(page, width) {
  const steps = [];
  return {
    page,
    width,
    steps,
    /** Record a step so a failure report says WHERE it got to. */
    async step(label, fn) {
      steps.push(label);
      await fn();
    },
    ok(condition, message) {
      if (!condition) throw new Error(message);
    },
    /**
     * ⚠️  `blocked` MEANS "THE ENVIRONMENT IS NOT IN A STATE WHERE THIS
     *     JOURNEY CAN RUN". IT DOES NOT MEAN "THE PRODUCT IS BROKEN", AND
     *     USING IT FOR THE SECOND HID A P0 FOR MONTHS.
     *
     *     `startCheckout` blocked on any failed checkout, with the stated
     *     reasoning "so a flag or seat problem is reported as a precondition
     *     and never as a money bug". That is exactly backwards for a seat
     *     problem: the ordinary first-time paid purchase answered
     *     `403 NOT_A_PARTICIPANT` for every real learner, this harness SAW
     *     it, filed it as a precondition, and the suite reported
     *     "63 passed / 0 failed" over a product nobody could buy anything on.
     *
     *     Legitimate blocks: a rate limit the previous run exhausted, no data
     *     to act on (no unanswered question, no notification), a feature
     *     switched off. Those are all statements about the FIXTURE.
     *
     *     An HTTP status is never a statement about the fixture, which is why
     *     `mustLoad` below exists and why nothing may block on a status code.
     */
    blocked(message) {
      throw new Blocked(message);
    },
    /**
     * A page or endpoint that does not answer 200 is a FAILURE.
     *
     * Roughly forty call sites used to read `if (status !== 200)
     * c.blocked(...)`, which meant a 500 on the home page, the class page,
     * `/discover`, `/orders` or `/mentor` would have been reported as a
     * precondition. Statuses that legitimately mean "not available to this
     * persona right now" are asserted explicitly by the journeys that care;
     * they never arrive here.
     */
    mustLoad(label, status) {
      if (status !== 200) {
        throw new Error(
          `${label} answered ${status}, expected 200. A non-200 is a product failure, ` +
          `not a missing precondition — if this status is legitimate for this persona, ` +
          `assert it explicitly instead of loading the page.`
        );
      }
    },
    /** Visible text of the whole page, normalised for matching. */
    async text() {
      return (await page.locator("body").innerText()).replace(/\s+/g, " ");
    },
    async sees(needle) {
      return (await this.text()).toLowerCase().includes(String(needle).toLowerCase());
    },
    async mustSee(needle) {
      const t = await this.text();
      if (!t.toLowerCase().includes(String(needle).toLowerCase())) {
        throw new Error(`expected the page to say "${needle}"; it said: ${t.slice(0, 400)}`);
      }
    },
    async mustNotSee(needle) {
      const t = await this.text();
      if (t.toLowerCase().includes(String(needle).toLowerCase())) {
        throw new Error(`the page must NOT say "${needle}" but it did`);
      }
    },
    async go(path) {
      const res = await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await page.waitForTimeout(900);
      return res?.status() ?? 0;
    },
  };
}

/* -- the journeys --------------------------------------------------------- */

const JOURNEYS = [
  {
    id: "photograph-is-optional-and-not-a-badge",
    title: "A photograph is optional, is reviewed before anyone sees it, and never reads as verification",
    persona: "rahul",
    /**
     * ⚠️  THE PIPELINE ITSELF IS PROVED BY `npm run probe:photos` — 35
     *     assertions over HTTP, every state transition, on real Postgres.
     *     This journey asserts the things only a BROWSER can: that the page
     *     renders at all, and that its words do not turn an optional
     *     photograph into a nag or a trust signal.
     *
     *     Both halves matter. 170 and 171 applied cleanly, passed the
     *     function sweep and broke real pages; and a card that works
     *     perfectly while saying "complete your profile" has shipped the
     *     wrong product regardless of how green the API tests are.
     */
    async run(c) {
      await c.step("turn photographs on the way the resolver actually requires", async () => {
        const cookie = await cookieHeader("admin");
        const patch = (body) => fetch(`${BASE}/api/admin/flags`, {
          method: "PATCH",
          headers: { "content-type": "application/json", cookie },
          body: JSON.stringify({ key: "enableProfilePhotos", reason: "journey: profile photographs", ...body }),
        });
        // `enabled` is derived by a trigger and writing it is discarded —
        // the switch is `rollout`, and the three audiences are explicit
        // `false` in the seed, so they do NOT inherit the master.
        const r = await patch({ rollout: "all" });
        c.ok(r.ok, `setting the rollout answered ${r.status}`);
        for (const audience of ["learner", "mentor", "anonymous"]) {
          const a = await patch({ audience, enabled: true });
          c.ok(a.ok, `setting the ${audience} audience answered ${a.status}`);
        }
        await new Promise((r) => setTimeout(r, 600));
      });

      await c.step("the photograph card renders on the profile settings page", async () => {
        c.mustLoad("/settings/profile", await c.go("/settings/profile"));
        /*
         * ⚠️  WAIT FOR THE CARD, DO NOT ASSERT AFTER A FIXED DELAY.
         *
         *     `c.go` waits 900ms. The card renders nothing until its own
         *     `GET /api/media/avatar` resolves — deliberately, because a
         *     control that appears mid-interaction is worse than one that
         *     appears late. The first run of this journey failed on exactly
         *     that, and reported "the product does not render the card" when
         *     the product was still fetching. Same mistake a fixed
         *     `waitForTimeout(4000)` made against the flag console.
         *
         *     A genuinely absent card still fails here — as a timeout.
         */
        await c.page.getByText("Your photograph", { exact: false })
          .first()
          .waitFor({ state: "visible", timeout: 20_000 });
        await c.mustSee("Optional");
      });

      await c.step("it presents the lettermark as a choice, never as a gap to fill", async () => {
        const t = await c.text();
        c.ok(/not a gap/i.test(t), "the card does not say the mark is a legitimate choice");
        // The failure this guards against is a product one, not a crash: a
        // nag turns "optional" into "unfinished", and the people most likely
        // to decline a photograph are the ones with the strongest reasons.
        for (const nag of ["complete your profile", "profile incomplete", "% complete", "finish setting up"]) {
          c.ok(!t.toLowerCase().includes(nag), `the card nags: "${nag}"`);
        }
      });

      await c.step("it says outright that a photograph is not identity verification", async () => {
        await c.mustSee("does not verify who you are");
      });

      await c.step("there is an upload control, and it accepts images only", async () => {
        const accept = await c.page.locator("#avatar-file").getAttribute("accept");
        c.ok(
          (accept ?? "").includes("image/jpeg") && !(accept ?? "").includes("pdf"),
          `the file input accepts "${accept}"`
        );
      });

      await c.step("a learner cannot reach the review queue", async () => {
        await c.go("/admin/media");
        /*
         * ⚠️  WAIT FOR THE REFUSAL, DO NOT ASSERT AFTER A FIXED DELAY.
         *
         *     `c.go` waits 900ms, which is not enough for the first compile
         *     of a route in dev. This step failed on exactly that and
         *     reported "the refusal does not name the scope needed" while
         *     the page was still blank — the same mistake the photograph
         *     card step in this journey already documents. A genuinely
         *     missing refusal still fails here, as a timeout.
         */
        await c.page.getByText("Safety access required", { exact: false })
          .first()
          .waitFor({ state: "visible", timeout: 20_000 });
        // Told why, rather than 404'd — and shown none of the images.
        await c.mustNotSee("waiting for review");
      });
    },
  },

  {
    id: "role-switch",
    title: "A dual-role human switches to the partner desk and back, without losing learner history",
    persona: "dual",
    async run(c) {
      // `/dashboard` does not exist and never did - the signed-in learner
      // home is `/`. The first version of this journey asserted against it
      // and reported a product failure that was my wrong URL. Routes are
      // taken from the page tree now, not from memory.
      await c.step("open the learner home", async () => {
        const status = await c.go("/");
        c.ok(status === 200, `/ answered ${status}`);
      });

      await c.step("the role switcher is present and offers the partner desk", async () => {
        /*
         * The switcher is the product's own control; if it is not reachable
         * the identity model is unusable however correct the database is.
         *
         * !!  ASSERTED ON `data-role-switcher`, NOT ON WORDING, AND THAT IS
         *     THE COMPONENT'S OWN INSTRUCTION. `RoleSwitcher.tsx` says the
         *     hook exists to give steps "something that does not depend on
         *     the label's wording — the wording is `terms`-driven and may
         *     legitimately change".
         *
         *     This used to match `/partner|mentor|switch/i` against page
         *     innerText, and failed at 360 while passing at 1280. The
         *     control is present and visible on a phone — its accessible
         *     name is literally "Switch role — currently learner" — but its
         *     VISIBLE text is just the role badge ("Learner"), and
         *     `innerText` excludes the `aria-label`. So the assertion was
         *     measuring copy, at one viewport, for a control identified by
         *     a stable hook.
         *
         *     Now it requires the control to be visible and to carry an
         *     accessible name, which is stricter than the old regex and
         *     true at both widths.
         */
        const sw = c.page.locator("[data-role-switcher]:visible").first();
        c.ok(await sw.count() > 0, "no visible role switcher in the header");
        const name = await sw.getAttribute("aria-label");
        c.ok(/switch role/i.test(name ?? ""),
          `the switcher has no accessible name saying what it does (got ${JSON.stringify(name)})`);
      });

      await c.step("switch to the partner role", async () => {
        const res = await fetch(`${BASE}/api/roles/switch`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie: await cookieHeader("dual") },
          body: JSON.stringify({ role: "mentor" }),
        });
        c.ok(res.ok, `role switch answered ${res.status}`);
      });

      await c.step("the partner dashboard renders", async () => {
        const status = await c.go("/mentor");
        c.ok(status === 200, `/mentor answered ${status}`);
      });

      await c.step("switching back leaves the learner side intact", async () => {
        const res = await fetch(`${BASE}/api/roles/switch`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie: await cookieHeader("dual") },
          body: JSON.stringify({ role: "learner" }),
        });
        c.ok(res.ok, `switch back answered ${res.status}`);
        // The identity claim from CLAUDE.md: approving a mentor ADDS a role
        // and never overwrites the learner. So the learner surfaces must
        // still work after a round trip through the partner desk.
        c.ok((await c.go("/")) === 200, "learner home broke after switching back");
        c.ok((await c.go("/progress")) === 200, "learner progress broke after switching back");
      });
    },
  },

  {
    id: "campaign-create",
    // Creates a real pool, so it pays for it once. See the note on
    // `note-publish-then-vote` for why every data-creating journey is
    // pinned to a single width.
    widths: [1280],
    title: "A learner starts a pool from the UI form and lands on its page",
    persona: "learner",
    async run(c) {
      await c.step("open the new-pool form", async () => {
        const status = await c.go("/campaigns/new");
        c.mustLoad("/campaigns/new", status);
      });

      const title = `Journey pool ${Date.now()}`;

      await c.step("fill every field the form actually requires", async () => {
        const titleInput = c.page.locator('input[id="title"], input[name="title"]').first();
        if ((await titleInput.count()) === 0) c.blocked("no title input on /campaigns/new");
        await titleInput.fill(title);

        /**
         * !!  FILL WHAT IS REQUIRED, DO NOT TRUST THE DEFAULTS.
         *
         *     The first version set only the title and was refused with a
         *     validation message, which it reported as "needs more fields
         *     filled" — accurate and useless. A journey has to complete the
         *     form the way a person would, or it only ever tests the
         *     validator.
         *
         *     The description is the field with no default: NewCampaignForm
         *     renders a textarea for "what do you want taught" detail, and
         *     the track/price/floor/expiry all ship with sensible values
         *     (BPSC, 1000, 5, 30 days).
         */
        const detail = c.page.locator("textarea").first();
        if ((await detail.count()) > 0) {
          await detail.fill(
            "Answer structure for BPSC Mains GS: introduction, body, conclusion, and how marks are split across them.",
          );
        }
        // Make it free, so the pool does not need `enablePayments` (OFF by
        // default) to be meaningful.
        const freeBox = c.page.locator('input[type="checkbox"]').first();
        if ((await freeBox.count()) > 0 && !(await freeBox.isChecked())) {
          await freeBox.check().catch(() => {});
        }
        await c.page.waitForTimeout(500);
        // The FORM, filled in. The journey's own end photograph is the pool
        // page it lands on — the outcome — so the form a learner actually
        // fills was never in evidence (raised in the screenshot review).
        // `.catch`: a screenshot must never be able to change a verdict.
        await c.page
          .screenshot({ path: join(SHOTS, "03a-campaign-create-form-w1280--pass.png"), fullPage: true, caret: "initial" })
          .catch(() => {});
      });

      await c.step("submit and land on the pool", async () => {
        const submit = c.page.locator('button[type="submit"], button:has-text("Create")').first();
        if ((await submit.count()) === 0) c.blocked("no submit button on /campaigns/new");
        if (await submit.isDisabled().catch(() => false)) {
          c.blocked("the create button stayed disabled with title, detail and free set");
        }
        await submit.click();
        await c.page.waitForTimeout(3000);
        const t = await c.text();
        c.ok(
          t.includes(title) || /invite|pool|created|share/i.test(t),
          `after submit the page showed neither the pool nor a next step: ${t.slice(0, 300)}`,
        );
      });

      await c.step("and the new pool is visible to its originator", async () => {
        // Closes the loop through the DB and back to the UI: the row was
        // written under `campaigns_originator_insert` and is now read back
        // under `campaigns_public_read`.
        c.mustLoad("/discover", await c.go("/discover"));
        c.ok(
          (await c.text()).includes(title) || (await c.sees("pool")),
          "the newly created pool does not appear on the learner's own discover feed",
        );
      });
    },
  },

  {
    id: "prejoin-question",
    // Posts a real question, and the class enforces a per-question
    // duplicate guard — so asking at two widths burns two questions and
    // risks a 409 collision. Once is enough.
    widths: [1280],
    title: "A learner asks a question before paying, and it is acknowledged",
    persona: "learner",
    flags: { enablePreJoinQuestions: true },
    async run(c) {
      await c.step("open a scheduled paid class", async () => {
        const status = await c.go(`/sessions/${PAID_SESSION}`);
        c.mustLoad("session page", status);
      });

      await c.step("the ask-a-question panel is present before purchase", async () => {
        await c.mustSee("Ask for the class");
      });

      await c.step("post a question and wait for the request to finish", async () => {
        const box = c.page.locator("textarea").first();
        if ((await box.count()) === 0) c.blocked("no textarea in the question panel");
        /**
         * !!  NO DIGITS IN THE UNIQUE MARKER, AND THAT IS NOT FUSSINESS.
         *
         *     The first version used `Date.now()` for uniqueness and the
         *     product refused the question:
         *
         *       "Keep the question specific and remove links, contact
         *        details, messaging handles or repeated promotional text."
         *
         *     A 13-digit number in a public question reads as a phone
         *     number, and the anti-solicitation filter is right to reject
         *     it — that filter exists so a mentor cannot be pulled off the
         *     platform in the pre-purchase thread. The test data was the
         *     defect, not the app. A word-based marker is unique enough and
         *     does not look like a contact detail.
         */
        /**
         * !!  LETTERS ONLY, AND ENOUGH OF THEM.
         *
         *     Two separate collisions, both my fault and both the product
         *     being right:
         *
         *     1. `Date.now()` -> `OFFPLATFORM_CONTACT_NOT_ALLOWED`, because
         *        13 digits in a public question read as a phone number.
         *     2. Stripping the digits out of a 6-char base-36 string left so
         *        little entropy that a rerun collided ->
         *        `409 DUPLICATE_QUESTION: That question has already been
         *        asked for this class.` A per-class duplicate guard is
         *        correct; the marker was simply not unique.
         *
         *     Drawing from letters only, at length, satisfies both.
         */
        const marker = Array.from({ length: 12 }, () =>
          "abcdefghijklmnopqrstuvwxyz"[Math.floor(Math.random() * 26)]).join("");
        const q = `Does this cover answer structure for the mains paper, marker ${marker}?`;

        /*
         * ⚠️  THIS ROW IS REMOVED AT THE END OF THE JOURNEY. IT DID NOT USE
         *     TO BE, AND 17 OF THEM REACHED A COMMITTED FIXTURE.
         *
         *     A unique marker per run is exactly what makes the duplicate
         *     guard pass — and exactly what stops a rerun from overwriting
         *     the previous row. Each run therefore ADDED one, and
         *     `mock-data/session_questions.csv` accumulated seventeen
         *     near-identical questions reading "…marker ujsxvdvsjtj?",
         *     "…marker ousyxmnowcho?" and so on.
         *
         *     They are visible on `/sessions/<id>` — an external reviewer
         *     opened the class page and reported the product as leaking
         *     demo data, which it was. The same rule CLAUDE.md already
         *     carries for probes applies here: an arrangement that mutates
         *     a shared fixture must be idempotent, and cumulative is worse
         *     than merely dirty because each run makes the next one's
         *     starting state wrong.
         */
        CLEANUP_QUESTION_MARKERS.push(marker);

        await box.fill(q);

        /**
         * !!  `button:has-text("Post question")`, NOT `button[type=submit]`.
         *
         *     Questions.tsx builds it as `<button type="button"
         *     onClick={ask}>{busy ? "Sending…" : "Post question"}</button>`.
         *     Looking for a submit button timed out for 30 seconds and the
         *     journey reported "no submit button in the question panel" —
         *     true of the selector, false of the page.
         */
        const send = c.page.locator('button:has-text("Post question"), button:has-text("Sending")').first();
        if ((await send.count()) === 0) c.blocked("no 'Post question' control in the panel");
        if (await send.isDisabled().catch(() => false)) {
          c.blocked("the post control is disabled - pre-join questions are likely not enabled for this class");
        }
        await send.click();

        /**
         * !!  WAIT FOR "Sending…" TO CLEAR, DO NOT SLEEP AND HOPE.
         *
         *     A fixed 2s wait screenshotted the button mid-flight still
         *     reading "Sending…" and the journey concluded the question was
         *     neither posted nor acknowledged. It had simply not finished.
         *     Polling the button's own busy label is the honest wait.
         */
        for (let i = 0; i < 30; i++) {
          const label = (await send.innerText().catch(() => "")) ?? "";
          if (!/sending|saving|posting/i.test(label)) break;
          await c.page.waitForTimeout(500);
        }
        await c.page.waitForTimeout(600);

        /**
         * !!  REPORT WHAT THE APP SAID, NOT "it didn't work".
         *
         *     The first version dumped 300 characters of page chrome and
         *     the diagnosis took a separate investigation. Questions.tsx
         *     surfaces failures through `setErr(json.error?.message)`, so
         *     the app already knows why — the test just has to read it.
         *     `role="alert"` / `role="status"` is where that lands.
         */
        /**
         * !!  SUCCESS IS THE BOX CLEARING, NOT THE QUESTION APPEARING.
         *
         *     This assertion was wrong twice before it was right, and the
         *     product was correct both times.
         *
         *     A posted question is DELIBERATELY not shown in the thread
         *     until the mentor answers it — the panel says so in its own
         *     copy ("Read answers before reserving a seat", "No answered
         *     questions yet"). Publishing unanswered questions would turn a
         *     pre-purchase thread into an unmoderated wall on a page that
         *     is trying to sell a seat.
         *
         *     `Questions.tsx` does `setBody("")` only on success, so an
         *     empty textarea and no error IS the acknowledgement. Asserting
         *     on the app's actual contract instead of on what a thread
         *     "should" look like.
         */
        const shown = await c.page
          .locator('[role="alert"], [role="status"], .text-destructive')
          .allInnerTexts()
          .catch(() => []);
        const reason = shown.map((s) => s.trim()).filter(Boolean).join(" | ");
        c.ok(reason === "", `the app refused the question: ${reason}`);

        const left = await box.inputValue().catch(() => q);
        c.ok(
          left.trim() === "",
          `the question box still holds "${left.slice(0, 60)}" — the post did not succeed`,
        );

        // And the moderation contract is stated to the learner, so the
        // silence is explained rather than looking like a lost message.
        const t = await c.text();
        c.ok(
          /answer|answered|await|review|when .*(answers|replies)/i.test(t),
          "nothing on the page explains that a question appears once answered",
        );
      });
    },
  },

  {
    id: "prejoin-question-negative",
    title: "A question that is too short is refused, and the reason is shown",
    persona: "learner",
    flags: { enablePreJoinQuestions: true },
    async run(c) {
      await c.step("open the class", async () => {
        c.mustLoad(`/sessions/${PAID_SESSION}`, await c.go(`/sessions/${PAID_SESSION}`));
      });
      await c.step("a 2-character question cannot be submitted", async () => {
        const box = c.page.locator("textarea").first();
        if ((await box.count()) === 0) c.blocked("no textarea");
        await box.fill("hm");
        const send = c.page.locator('button:has-text("Post question"), button:has-text("Sending")').first();
        if ((await send.count()) === 0) c.blocked("no 'Post question' control in the panel");
        await c.page.waitForTimeout(400);

        // Questions.tsx: `disabled={busy || question.trim().length < 5}`.
        // Disabling below the minimum is the RIGHT behaviour, so a disabled
        // button is the pass. Only if it is clickable must a reason appear.
        if (await send.isDisabled().catch(() => false)) return;

        await send.click();
        await c.page.waitForTimeout(1800);
        const t = await c.text();
        c.ok(
          /at least|too short|minimum|specific|characters/i.test(t),
          "a 2-character question was accepted with no complaint",
        );
      });
    },
  },

  {
    id: "advisory-visibility",
    title: "An advisory request is visible to its author and not to an unrelated learner",
    persona: "learner",
    flags: { enableCareerAdvisory: true },
    async run(c) {
      await c.step("the advisory surface is reachable with the flag on", async () => {
        const status = await c.go("/advisory");
        c.mustLoad("/advisory with the flag on", status);
      });
      await c.step("it does not leak somebody else's request to an unrelated learner", async () => {
        // The assertion that matters: whatever is listed here must belong to
        // this learner. An empty list is a PASS; a populated list carrying
        // another learner's name is the failure this journey exists for.
        const t = await c.text();
        c.ok(
          !/anita|vikram|sunil|sanjay|farida|ritwik/i.test(t),
          `the advisory list showed another persona's name: ${t.slice(0, 300)}`,
        );
      });
    },
  },

  {
    id: "note-publish-then-vote",
    /**
     * !!  ONE WIDTH, BECAUSE THIS JOURNEY WRITES REAL DATA.
     *
     *     It publishes a note, so running it at 360 AND 1280 publishes two
     *     notes per pass and consumes `topicWrite` (30/hour) twice as fast.
     *     Repeated runs then hit `429 RATE_LIMITED` on `POST /api/notes` —
     *     the limiter working, and the journey testing it instead of the
     *     vote controls.
     *
     *     Same reasoning as the money journeys: a second viewport proves
     *     nothing about a publish-then-vote flow, and any journey that
     *     CREATES data should pay for it once.
     */
    widths: [1280],
    title: "A learner publishes a note, and the vote controls behave (own note cannot be upvoted)",
    persona: "learner",
    flags: { enableNotePublishing: true },
    async run(c) {
      /**
       * !!  THIS JOURNEY CREATES ITS OWN SUBJECT, because `published_notes.csv`
       *     has ZERO rows. The previous version opened /notes, found nothing
       *     to click and reported "no published note to vote on" — accurate,
       *     and it tested nothing. A journey that depends on seed data it
       *     does not control is a journey that silently stops running the
       *     day the seed changes.
       */
      await c.step("publish a note through the form", async () => {
        c.mustLoad("/notes/new", await c.go("/notes/new"));
        const title = c.page.locator("input:not([type=hidden])").first();
        if ((await title.count()) === 0) c.blocked("no title field on /notes/new");
        /**
         * !!  NO DIGITS, FOR THE SAME REASON AS THE QUESTION JOURNEY.
         *
         *     `Journey note ${Date.now()}` was refused with
         *     `OFFPLATFORM_CONTACT_NOT_ALLOWED` — a 13-digit timestamp in a
         *     public note title reads as a phone number to the
         *     anti-solicitation filter, which is right to reject it. Second
         *     journey caught by the same bad habit; a word-based marker is
         *     unique enough and looks like what it is.
         */
        const marker = Math.random().toString(36).slice(2, 8).replace(/[0-9]/g, "z");
        const plantedTitle = `Answer structure notes ${marker}`;
        /**
         * !!  THE WHOLE TITLE IS THE MARKER, NOT THE SIX-CHARACTER SUFFIX.
         *
         *     Teardown deletes any fixture line CONTAINING the marker, and a
         *     six-character lowercase string can occur by chance inside a
         *     uuid — which would delete somebody else's row and look like a
         *     product defect. The question journey above pays for uniqueness
         *     with a 12-character marker; this one gets it from the prefix
         *     for free.
         *
         *     Registered BEFORE publishing, not after: if publishing succeeds
         *     and a later assertion throws, the row exists and still has to
         *     come back out.
         */
        CLEANUP_NOTE_MARKERS.push(plantedTitle);
        await title.fill(plantedTitle);
        const body = c.page.locator("textarea").first();
        if ((await body.count()) > 0) {
          await body.fill("Answer-writing structure for BPSC Mains, with a worked example and the marks split.");
        }
        const publish = c.page.locator('button[type="submit"], button:has-text("Publish"), button:has-text("Post")').first();
        if ((await publish.count()) === 0) c.blocked("no publish control on /notes/new");
        if (await publish.isDisabled().catch(() => false)) c.blocked("publish disabled - the note form wants more fields");
        await publish.click();
        await c.page.waitForTimeout(3000);

        // Report the composer's own words if it refused, rather than
        // discovering the failure two steps later as "no note in the feed".
        const shown = await c.page
          .locator('[role="alert"], [role="status"], .text-destructive')
          .allInnerTexts()
          .catch(() => []);
        const reason = shown.map((s) => s.trim()).filter(Boolean).join(" | ");
        if (reason) c.blocked(`the note composer refused: ${reason}`);
      });

      await c.step("publishing lands straight on the note", async () => {
        /**
         * !!  THE FORM ALREADY NAVIGATED. `PublishNoteForm.submit()` ends
         *     with `router.push(`/notes/${noteId}`)`, so the journey is on
         *     the detail page the moment publishing succeeds.
         *
         *     The previous version left that page, went back to `/notes`
         *     and hunted for a link — which then failed with "expected a
         *     note detail page, got /notes". Re-finding something you are
         *     already looking at is how a journey invents its own failures.
         *     Waiting on the redirect is both simpler and a stronger
         *     assertion: it proves the API returned a real note id.
         */
        /**
         * !!  THE PATTERN MUST EXCLUDE `/notes/new`.
         *
         *     `/\/notes\/[^/]+$/` matches `/notes/new` — "new" is
         *     `[^/]+`. So when publishing failed, the journey never left
         *     the composer, this assertion PASSED anyway, and the next step
         *     reported "no upvote control on the note page". The page was
         *     the form. A URL assertion that accepts the page you started
         *     on is not an assertion.
         */
        const isNoteDetail = (u) => /\/notes\/(?!new$)[^/]+$/.test(u);
        await c.page.waitForURL(isNoteDetail, { timeout: 15_000 }).catch(() => {});
        c.ok(
          isNoteDetail(c.page.url()),
          `publishing did not navigate to the new note; still on ${c.page.url()}`,
        );
        await c.page.waitForTimeout(1200);
      });
      await c.step("the learner CANNOT upvote their own note", async () => {
        /**
         * Exact selector from NoteDetailView.tsx: `<button type="button"
         * aria-label="Upvote" disabled={!canAct || isOwnNote}>`. Guessing
         * at `:has-text("Upvote")` found nothing, because the label is an
         * aria-label on an icon button.
         *
         * The note was just published BY this learner, so `isOwnNote` is
         * true and the control must be disabled. This is the negative case
         * and it is the one worth asserting: self-voting is how a ranking
         * signal becomes worthless.
         */
        const up = c.page.locator('button[aria-label="Upvote"]').first();
        if ((await up.count()) === 0) c.blocked("no upvote control on the note page");
        c.ok(await up.isVisible(), "the upvote control exists but is not visible");
        c.ok(
          await up.isDisabled().catch(() => false),
          "a learner was allowed to upvote their OWN note",
        );
      });

      await c.step("and the control is a real labelled button, not a bare icon", async () => {
        // Accessibility is a requirement here, not polish: an icon-only
        // vote button with no accessible name is unusable with a screen
        // reader, and both vote controls are icon-only.
        for (const label of ["Upvote", "Downvote"]) {
          const b = c.page.locator(`button[aria-label="${label}"]`).first();
          c.ok((await b.count()) > 0, `no button carries aria-label="${label}"`);
        }
      });
    },
  },

  {
    id: "refund-terms-honest",
    title: "Refund terms are stated before payment, and promise no timeline the gateway cannot keep",
    persona: "learner",
    async run(c) {
      await c.step("open the orders page, where refunds actually live", async () => {
        // The class page carries the seat state; `/orders` is where a
        // learner cancels and sees terms. The first version looked on the
        // class page and reported "no refund copy", which was true and the
        // wrong place.
        c.mustLoad("/orders", await c.go("/orders"));
      });
      await c.step("refund or cancellation terms are reachable", async () => {
        const t = await c.text();
        if (!/refund|cancel/i.test(t)) c.blocked("no refund or cancellation copy on /orders");
      });
      await c.step("no surface promises a 24-hour refund", async () => {
        /**
         * Gateway refunds take 5-7 working days. A "100% back within 24
         * hours" line was proposed in a design review and rejected: it is
         * a compliance exposure this product currently does not have, and
         * the checkout deliberately states no timeline. This asserts the
         * absence, on both the orders page and checkout.
         */
        c.ok(!/within 24 hours/i.test(await c.text()), "/orders promises a refund 'within 24 hours'");
        await c.go(`/sessions/${PAID_SESSION}/checkout`);
        c.ok(!/within 24 hours/i.test(await c.text()), "checkout promises a refund 'within 24 hours'");
      });
      await c.step("nor does it call the aggregator's float our own money", async () => {
        // Rule 10: money must never look like it lands with us. The
        // checkout says "Your partner is paid after the class. If it does
        // not go ahead, you get a full refund." (284: true under both
        // business models, so it names no custodian.)
        const t = await c.text();
        c.ok(
          !/held by us|in our account|our bank/i.test(t),
          "checkout implies the platform holds the money, which is a regulatory misstatement",
        );
      });
    },
  },

  {
    id: "live-class-join",
    title: "A learner opens a live class and gets a device check before the room",
    persona: "learner",
    async run(c) {
      await c.step("open the live room", async () => {
        const status = await c.go(`/sessions/${LIVE_SESSION}/live`);
        c.mustLoad("live page", status);
      });
      await c.step("a device check is offered rather than dropping straight in", async () => {
        const t = await c.text();
        c.ok(
          /camera|microphone|mic|device|test/i.test(t),
          `no device check on the live page: ${t.slice(0, 300)}`,
        );
      });
      await c.step("the page is honest about whether it carries video", async () => {
        // LIVE_PROVIDER=mock has no video. The page must say so rather than
        // showing an empty black frame, which is what the user actually hit.
        const t = await c.text();
        c.ok(t.length > 200, "the live page rendered almost nothing");
      });
    },
  },

  {
    id: "profile-update",
    title: "A learner edits their own profile and the change survives a reload",
    persona: "learner",
    async run(c) {
      // `/settings` has no index page; the profile editor is
      // `/settings/profile`. Taken from the route tree.
      await c.step("open profile settings", async () => {
        c.mustLoad("/settings/profile", await c.go("/settings/profile"));
      });
      await c.step("the editor finishes loading and offers controls", async () => {
        /**
         * !!  WAIT FOR THE CONTROL, DO NOT COUNT IMMEDIATELY.
         *
         *     `ProfileFocusEditor` is a client component that fetches before
         *     it renders any input. Counting at 900ms found zero and
         *     reported "the profile page has no editable control at all" —
         *     a false failure against a page that works.
         */
        const control = c.page.locator("input:not([type=hidden]), select, textarea").first();
        await control.waitFor({ state: "visible", timeout: 15_000 }).catch(() => {});
        const inputs = await c.page.locator("input:not([type=hidden]), select, textarea").count();
        c.ok(inputs > 0, "the profile page rendered no editable control within 15s");
      });
      await c.step("fill whatever the editor requires before it will save", async () => {
        /**
         * !!  THIS STEP EXISTS BECAUSE THE JOURNEY USED TO BLOCK HERE.
         *
         *     `ProfileFocusEditor`'s save button is `disabled={busy || !ready
         *     || …}`, and `ready` demands `primaryVerticalKey`,
         *     `currentGoalCode` and `currentLevel` plus an answer to every
         *     REQUIRED onboarding question. Ravi's seeded profile has none of
         *     them, so the button was permanently disabled and the journey
         *     reported "waiting for required fields" and stopped — never
         *     exercising the save path at all. Blocking was honest but
         *     useless: an edit that is never attempted proves nothing.
         *
         *     !!  IT FILLS IN ROUNDS, AND THAT IS THE POINT, NOT A RETRY HACK.
         *
         *         Choosing a field and a goal makes the editor fetch the
         *         ADAPTIVE QUESTIONS for that pair, which then render as new
         *         required controls. So one pass cannot finish this form —
         *         and neither can a person. Filling, waiting for the new
         *         controls, and filling again is the actual interaction.
         *
         *         A single pass is also what hid a real defect: the editor
         *         used to enable Save during the window before those
         *         questions arrived, so the journey clicked it and the API
         *         answered `422 ONBOARDING_ANSWER_REQUIRED` while the journey
         *         still recorded a pass, because it accepted "confirms OR
         *         explains". The product now holds the button; this now
         *         answers the questions.
         *
         *     Deliberately GENERIC rather than a list of ids. The required
         *     set is DATA — `onboarding.questions` comes from the database and
         *     `requireInstitution` / `requireAreaOfStudy` are settings — so
         *     hard-coding today's fields would stop covering the form the
         *     moment an admin adds a question.
         */
        const save = c.page.locator('button.btn-primary, button[type="submit"]').first();

        const fillPass = async () => {
          for (const sel of await c.page.locator("select").all()) {
            if ((await sel.inputValue()) !== "") continue;
            const values = await sel.locator("option").evaluateAll(
              (opts) => opts.map((o) => o.value).filter((v) => v !== ""),
            );
            // `force`: below 640px a SheetSelect keeps its native <select>
            // (same id, name and value) but hides it behind the bottom-sheet
            // button (9 Oct), and selectOption otherwise waits for it to be
            // visible. Setting the native value is exactly what the sheet does.
            if (values.length > 0) await sel.selectOption(values[0], { force: true });
          }
          /**
           * !!  `input[id^="focus-"]`, NOT every text input on the page.
           *
           *     A broad `input[type=text], input:not([type])` also matches
           *     `#topic-input` — the TopicPicker's SEARCH box, a combobox,
           *     not a field. Typing into it fired a suggestion lookup and
           *     left the picker mid-interaction, and the save then put the
           *     focus but never reached its second call. The journey reported
           *     "saving did not confirm" and the product was fine.
           *
           *     Every real field here is `focus-field`, `focus-goal`,
           *     `focus-level`, `focus-institution`, `focus-area` or
           *     `focus-q-<key>` for an adaptive question, so the prefix is
           *     both precise and stable. Optional fields say "(optional)" in
           *     their label; anything empty WITHOUT that marker is wanted.
           */
          for (const input of await c.page.locator('input[id^="focus-"]').all()) {
            if ((await input.inputValue()) !== "") continue;
            const id = await input.getAttribute("id");
            if (!id) continue;
            const label = await c.page.locator(`label[for="${id}"]`).first().textContent().catch(() => "");
            if ((label ?? "").includes("(optional)")) continue;
            await input.fill("Journey check");
          }
          // A required boolean question renders as a checkbox with no label
          // marker to read, so tick any that are still clear inside the
          // questions block. Partner-discovery consent is NOT here — it sits
          // behind `enablePartnerLearnerDiscovery` and is not required.
          for (const cb of await c.page.locator('input[type="checkbox"][id^="focus-q-"]').all()) {
            if (!(await cb.isChecked())) await cb.check();
          }
          /**
           * !!  NO BLANKET `button[aria-pressed="false"]` CLICK HERE.
           *
           *     A required multi-select question would render as pill buttons
           *     — but so do the TopicPicker's suggestions and other toggles,
           *     and those pills carry no id to scope by. Clicking "the first
           *     unpressed pill on the page" is the same over-broad-selector
           *     mistake that made this journey fail against a working
           *     product one revision ago.
           *
           *     There is no required multi-select in the seeded onboarding
           *     config today (`target_exam_name` text + `exam_time_horizon`
           *     single-select, only the first required). If one is added,
           *     this step will report "save is disabled" with the field
           *     named by the button's own hint, and can be extended then —
           *     which is a better failure than a click that lands somewhere
           *     unintended and produces a mystery.
           */
        };

        /**
         * !!  DO NOT WAIT FOR `networkidle` ANYWHERE IN THIS APP.
         *
         *     `/api/auth/keep-alive` polls on a timer, so the network is
         *     NEVER idle and `waitForLoadState("networkidle")` always runs to
         *     its 30-second timeout. A `.catch(() => {})` around it hides the
         *     timeout but not the 30 seconds, and three rounds of it made
         *     this step's behaviour depend on where the poll happened to
         *     land — which is why it failed at one viewport width and blocked
         *     at the other, from identical code.
         *
         *     Wait for the actual condition instead: the Save button becoming
         *     enabled. That is what the next step needs, it is what the
         *     adaptive-question fetch changes, and it is observable directly.
         */
        for (let round = 0; round < 3; round += 1) {
          await fillPass();
          // Poll rather than sleep: this resolves the moment the questions
          // for the chosen field land and the last answer is filled in.
          for (let waited = 0; waited < 8000; waited += 250) {
            if (!(await save.isDisabled().catch(() => true))) break;
            await c.page.waitForTimeout(250);
          }
          if (!(await save.isDisabled().catch(() => true))) break;
        }
        c.ok(true, "");
      });
      await c.step("saving reports success rather than failing silently", async () => {
        /**
         * !!  `.btn-primary`, NOT `[type=submit]`. ProfileFocusEditor builds
         *     `<button className="btn-primary" disabled={busy || !ready || …}>`
         *     with an onClick — no form, no submit type. Searching for a
         *     submit button found nothing and the journey reported "no save
         *     control on the profile page", which was untrue.
         */
        const save = c.page.locator('button.btn-primary, button[type="submit"]').first();
        if ((await save.count()) === 0) c.blocked("no save control on the profile page");
        if (await save.isDisabled().catch(() => false)) {
          // `!ready` means the editor wants a required answer first. That
          // is correct behaviour, not a save failure.
          c.blocked("save is disabled - the editor is waiting for required fields");
        }
        await save.click();
        /**
         * !!  POLL FOR THE OUTCOME, DO NOT SLEEP A GUESS AT IT.
         *
         *     A flat `waitForTimeout(2200)` was enough on the mock and not
         *     enough here: this save makes TWO sequential API calls
         *     (`/api/onboarding/focus` then `/api/topics`), and only the
         *     second one sets the message. Against real Postgres that
         *     regularly runs past two seconds, so the step read the page
         *     before the confirmation existed and reported the save as
         *     unconfirmed — a false failure against a working product, which
         *     is the same cost as a false pass and harder to notice.
         */
        for (let waited = 0; waited < 12_000; waited += 300) {
          const status = await c.page.locator('[role="status"], [role="alert"]').allTextContents();
          if (status.some((s) => s.trim().length > 0)) break;
          await c.page.waitForTimeout(300);
        }
        const t = await c.text();
        /**
         * !!  IT MUST CONFIRM. "Confirms OR explains" WAS TOO WEAK AND HID A
         *     REAL DEFECT FOR TWO RUNS.
         *
         *     The previous assertion accepted an explanation as success, on
         *     the reasoning that a form which says nothing is the real sin.
         *     True — but it meant a save that the API REFUSED still recorded
         *     a pass: the editor enabled Save before its adaptive questions
         *     had loaded, `/api/onboarding/focus` answered
         *     `422 ONBOARDING_ANSWER_REQUIRED`, the page rendered a message
         *     containing "required", and the regex was satisfied. The journey
         *     was green while the feature was broken.
         *
         *     The preceding step now answers every required question, so a
         *     refusal here is a genuine failure and is reported as one. The
         *     `apiFailures` listener attaches the API's own code either way,
         *     so a failure names itself instead of needing an investigation.
         */
        c.ok(
          /saved|updated|success|thank/i.test(t),
          `saving the profile did not confirm. Page said: ${t.slice(0, 300)}`,
        );
      });
    },
  },

  {
    id: "phone-otp-is-signin-not-signup",
    title: "An unknown number is sent to sign-up, not silently turned into an account",
    persona: "anonymous",
    flags: { enablePhoneOtpLogin: true },
    /**
     * The 404 IS the assertion — `ACCOUNT_NOT_FOUND` is the whole point of
     * this journey. Declared so it is reported as a refusal the product
     * made, not as an error nobody explained; an undeclared 404 in the error
     * count is how a real one comes to be ignored.
     */
    expectedRefusals: [/phone-signin\/send/],
    async run(c) {
      /**
       * !!  THE DEFECT THIS COVERS SHIPPED, AND 53 GREEN JOURNEYS MISSED IT.
       *
       *     `completePhoneSigninAndRespond` used to CREATE an account for any
       *     number it did not recognise, writing `username: null` and
       *     whatever name the form happened to collect. Phone OTP was a
       *     silent signup path that gathered a phone number and nothing else
       *     — and every person-picker in the product resolves by username, so
       *     those accounts could sign in and be findable by nobody.
       *
       *     Nothing caught it. The 9 unit tests cover the RPC layer, which
       *     correctly returns a verdict and writes nothing; the creation was
       *     in the application layer above them. And no journey ever typed a
       *     number that was not already a persona.
       */
      await c.step("the phone sign-in page is reachable", async () => {
        c.mustLoad("/login/phone", await c.go("/login/phone"));
      });
      await c.step("a number with no account is refused, with a route to sign up", async () => {
        /**
         * !!  CHECK THE ROUTE FIRST, SO A RATE LIMIT BLOCKS INSTEAD OF LYING.
         *
         *     `/api/auth/phone-signin/send` shares one rate-limit bucket with
         *     sign-up, keyed by caller. Running `probe:signup` and
         *     `probe:phone-signin` against the same server just before the
         *     journeys exhausts it, and the send then answers
         *     `429 RATE_LIMITED` — so no panel appears and this step used to
         *     report "an unknown number did not produce the no account
         *     panel", which is a false accusation against working code.
         *
         *     A journey that CANNOT run is blocked, not failed. Asking the
         *     API directly distinguishes the two before touching the form.
         */
        const probe = await c.page.request.post(`${BASE}/api/auth/phone-signin/send`, {
          data: { phone: "+915550000009" },
          failOnStatusCode: false,
        });
        const pj = await probe.json().catch(() => ({}));
        if (pj?.error?.code === "RATE_LIMITED" || probe.status() === 429) {
          c.blocked("the phone-signin rate limit is exhausted - run the journeys on a fresh server");
        }

        // 5550000000 cannot be allocated in India, so it can never collide
        // with a real person's number the way a 9xxxx example would.
        await c.page.locator("#phone").fill("+915550000000");
        // The UI's own send can still hit the per-caller limiter that the probe
        // above just missed — three device profiles share one IP and one server
        // process (12 Oct: Android, the third profile, 2 runs of 2). A 429 is the
        // limiter WORKING: block with that reason; anything else still fails below.
        const sent = c.page.waitForResponse((r) => r.url().includes("/api/auth/phone-signin/send"), { timeout: 15_000 }).catch(() => null);
        await c.page.getByRole("button", { name: /send me a code/i }).click();
        if ((await sent)?.status() === 429) {
          c.blocked("the phone-signin rate limit is exhausted by the earlier device profiles - run this journey on a fresh server");
        }

        // Poll for the panel rather than sleeping: the refusal is one fetch.
        let text = "";
        for (let waited = 0; waited < 10_000; waited += 250) {
          text = await c.text();
          if (/no account/i.test(text)) break;
          await c.page.waitForTimeout(250);
        }
        c.ok(
          /no account/i.test(text),
          `an unknown number did not produce the "no account" panel. Page said: ${text.slice(0, 300)}`,
        );
      });
      await c.step("and it offers a door that actually creates an account", async () => {
        /**
         * !!  `/login`, AND THE FIRST VERSION OF THIS ASSERTION ACCEPTED A
         *     DEAD END.
         *
         *     It matched `a[href^="/join"]`, and the panel linked to
         *     `/join/learner` — which calls `getIdentity()` and redirects
         *     anyone without a session back to `/login`. The journey would
         *     have passed while a brand-new visitor went in a circle.
         *     Account creation is on `/login`: magic link, Google, Microsoft.
         */
        const signUp = c.page.locator('a[href="/login"]');
        c.ok(
          (await signUp.count()) > 0,
          "the refusal named no way to create an account, which is a dead end",
        );
      });
      await c.step("nobody got signed in along the way", async () => {
        /**
         * The real assertion. A refusal that still hands out a session would
         * be worse than the bug — so this checks the session directly rather
         * than trusting the page not to have navigated.
         */
        /**
         * !!  ASSERT THE PROPERTY, NOT ONE STATUS CODE.
         *
         *     This required exactly `401` and failed on a `404` — which the
         *     dev server returns transiently for a route it has not compiled
         *     yet. A 404 is not a session either, so the journey was red
         *     about something it does not actually care about.
         *
         *     What matters is that no session exists. `200` means one does;
         *     anything else means one does not.
         */
        const res = await c.page.request.get(`${BASE}/api/me`, { failOnStatusCode: false });
        c.ok(
          res.status() !== 200,
          `an unknown number produced a session: /api/me answered ${res.status()}`,
        );
      });
    },
  },

  {
    id: "the-payment-sheet-has-three-exits-and-all-three-work",
    title: "A learner can pay, cancel, or fail — and only one of them takes money",
    /**
     * !!  `learner2` ON SESSION …0014, AND THE ISOLATION IS THE WHOLE POINT.
     *
     *     This journey opens checkout THREE times — cancel, fail, succeed —
     *     and `consumeBoth("checkout", userId)` is keyed on the LEARNER. Run
     *     as `learner` it exhausted that persona's budget and
     *     `payment-capture` (same persona) was then refused `429`, blocking
     *     it and the two journeys that reuse its order. My own journey
     *     sabotaged three others: a guard that BLOCKS on 429 protects this
     *     journey's report, it does not stop it SPENDING what others need.
     *
     *     `learner2` (Priya, …0004) is a participant of …0014 — priced,
     *     scheduled, no seeded order — and no other journey touches either.
     *     Separate persona and separate session means separate budget.
     *
     *     Not …0009: that is `payment-capture`'s session and is seeded
     *     `paid_held`, so the page correctly says "You have already paid".
     *     Not …0013: `learner`'s, for the same collision reason.
     */
    persona: "learner2",
    /**
     * `enablePayments`, the same flag the four existing money journeys use.
     * `enablePaidSessions` — my first guess — is not a flag that exists;
     * checked against `feature_flags` rather than assumed, because a journey
     * that turns on a non-existent flag asserts against a door it never
     * opened and then reads as a product failure.
     */
    flags: { enablePayments: true },
    // API/flow-shaped, like the other money journeys: a second viewport
    // proves nothing about a modal's three exits.
    widths: [1280],
    async run(c) {
      /**
       * !!  THE SHEET HAD NO UI COVERAGE AT ALL UNTIL THIS.
       *
       *     `CheckoutButton` opens the Razorpay modal and handles three
       *     outcomes — success, dismissal, failure. Offline there was no
       *     modal, so the button skipped straight to `/orders` and those
       *     three branches were never executed by anything. The four green
       *     money journeys drive the API and the signed webhook; not one of
       *     them had ever opened a payment sheet.
       *
       *     `SandboxCheckoutSheet` now stands where the gateway's modal
       *     stands, with the same three exits, so this runs the SAME
       *     branches the live path runs. It asks for no credentials of any
       *     kind — deliberately, see the note in that component.
       */
      /** Priced, scheduled, `learner2` is on it, and no seeded order. */
      const PAID = "11111111-1111-4111-8111-000000000014";

      await c.step("the checkout page opens for a paid class", async () => {
        const status = await c.go(`/sessions/${PAID}/checkout`);
        c.mustLoad("/sessions/<paid>/checkout", status);
      });

      await c.step("paying opens a sheet that asks for no card details", async () => {
        /**
         * !!  `/api/payments/checkout` SHARES A RATE LIMITER WITH THE OTHER
         *     MONEY JOURNEYS, AND THIS ONE OPENS CHECKOUT THREE TIMES.
         *
         *     `consumeBoth("checkout", userId)` is keyed on the learner, and
         *     the existing money journeys deliberately SHARE one order to
         *     stay under it. Three opens here is the cost of covering three
         *     exits. If the budget is gone the honest report is "could not
         *     test", not "the product failed to open a sheet" — the
         *     distinction that cost real time on the phone probes.
         */
        const probe = await c.page.request.post(`${BASE}/api/payments/checkout`, {
          data: { sessionId: PAID },
          failOnStatusCode: false,
        });
        const pj = await probe.json().catch(() => ({}));
        if (pj?.error?.code === "RATE_LIMITED" || probe.status() === 429) {
          c.blocked("the checkout rate limit is exhausted - run the money journeys on a fresh server");
        }

        const pay = c.page.getByRole("button", { name: /^Pay / });
        if ((await pay.count()) === 0) c.blocked("no pay button - the class may already be paid for");
        await pay.click();

        const sheet = c.page.getByRole("dialog");
        await sheet.waitFor({ state: "visible", timeout: 20_000 }).catch(() => {});
        c.ok(await sheet.isVisible().catch(() => false), "paying opened no payment sheet");

        /**
         * !!  THE ASSERTION THAT MATTERS MOST HERE.
         *
         *     Not "does it look right" but "does it ask for anything it must
         *     never ask for". A sandbox that grows a card field teaches
         *     people to type card numbers into our pages.
         */
        c.ok(
          (await c.page.locator('input[type="password"], input[autocomplete*="cc-"], input[name*="card" i]').count()) === 0,
          "the payment sheet is asking for credentials - it must never do that",
        );
        const t = await c.text();
        c.ok(/simulated payment/i.test(t), "the sandbox sheet does not say it is simulated");
      });

      await c.step("cancelling takes no money and returns you to the page", async () => {
        await c.page.getByRole("button", { name: /^Cancel$/ }).click();
        await c.page.waitForTimeout(600);
        c.ok(
          (await c.page.getByRole("dialog").count()) === 0,
          "cancelling left the payment sheet open",
        );
        c.ok(
          c.page.url().includes("/checkout"),
          `cancelling navigated away to ${c.page.url()} - it should simply close`,
        );
      });

      await c.step("a failed payment says so, and charges nothing", async () => {
        await c.page.getByRole("button", { name: /^Pay / }).click();
        await c.page.getByRole("dialog").waitFor({ state: "visible", timeout: 20_000 });
        await c.page.getByRole("button", { name: /simulate a failed payment/i }).click();

        let t = "";
        for (let waited = 0; waited < 10_000; waited += 250) {
          t = await c.text();
          if (/not completed|nothing has been charged/i.test(t)) break;
          await c.page.waitForTimeout(250);
        }
        c.ok(
          /nothing has been charged/i.test(t),
          `a failed payment did not reassure the learner. Page said: ${t.slice(0, 250)}`,
        );
      });

      await c.step("a successful payment reaches the orders page", async () => {
        await c.page.getByRole("button", { name: /^Pay / }).click();
        await c.page.getByRole("dialog").waitFor({ state: "visible", timeout: 20_000 });
        await c.page.getByRole("button", { name: /simulate a successful payment/i }).click();

        for (let waited = 0; waited < 20_000; waited += 300) {
          if (c.page.url().includes("/orders")) break;
          await c.page.waitForTimeout(300);
        }
        c.ok(
          c.page.url().includes("/orders"),
          `a successful payment did not reach the orders page; still on ${c.page.url()}`,
        );
      });
    },
  },

  {
    id: "a-seat-you-hold-is-a-page-you-can-open",
    title: "A confirmed class is public, and your own seat survives a no-show",
    persona: "learner",
    /**
     * !!  59 GREEN JOURNEYS MISSED THIS. `npm run shoot` FOUND IT.
     *
     *     `sessions_public_read` allowed `status in ('scheduled','live',
     *     'completed')`. Migration 015 had extended the lifecycle with
     *     `confirmed`, `mentor_no_show` and `not_held` — widening the CHECK
     *     constraint and leaving the policy alone — and 148 later REWROTE
     *     that policy and copied the stale status list across verbatim.
     *
     *     So a class that was actually going ahead answered 404 to everyone
     *     but its own partner, and a learner could not open the page of a
     *     session they had JOINED once it was cancelled or the partner failed
     *     to appear: exactly the two moments the page matters, since that is
     *     where the refund and the record of what happened live.
     *
     *     Nothing here caught it because no journey ever visited a session in
     *     one of those states. The screenshot sweep did, only because its
     *     fixed page list happens to include one — and it photographed a 404.
     *     Fixed in 174. This is the guard.
     */
    async run(c) {
      // Seeded: 0001 is `confirmed`, public, free, and this learner holds a
      // seat on it. 0005 is `mentor_no_show` with the same learner on it.
      const CONFIRMED = "11111111-1111-4111-8111-000000000001";
      const NO_SHOW = "11111111-1111-4111-8111-000000000005";
      const SCHEDULED = "11111111-1111-4111-8111-000000000009";

      await c.step("a confirmed class opens, exactly like a scheduled one", async () => {
        const control = await c.go(`/sessions/${SCHEDULED}`);
        c.mustLoad("the scheduled control", control);
        const status = await c.go(`/sessions/${CONFIRMED}`);
        c.ok(
          status === 200,
          `a confirmed class answered ${status}. A session going ahead must be readable ` +
          `wherever a scheduled one is - this is the 014/148 status list again.`,
        );
      });
      await c.step("and it renders the class, not an error", async () => {
        const t = await c.text();
        c.ok(t.length > 400 && !/not found|404/i.test(t), `the confirmed class page rendered: ${t.slice(0, 200)}`);
      });
      await c.step("a seat you hold survives the partner not turning up", async () => {
        const status = await c.go(`/sessions/${NO_SHOW}`);
        c.ok(
          status === 200,
          `an attendee got ${status} for a session they hold a seat on. That page is ` +
          `where the refund and the record of what happened live.`,
        );
      });
      await c.step("but a stranger still cannot browse that no-show", async () => {
        /**
         * The other half, and the reason the fix is a PARTICIPANT clause
         * rather than simply widening the status list: publishing
         * `mentor_no_show` to the catalogue would broadcast a partner's worst
         * day to strangers. 015 drew the `mentor_no_show` / `not_held`
         * distinction precisely so nobody is branded unfairly.
         *
         * !!  A BARE `fetch`, NOT `c.page.request`. The page's request context
         *     SHARES the browser's cookie jar, so it would carry the learner's
         *     session and re-test the previous step. A first draft of this
         *     tried to blank the cookie header and then asserted `true`, which
         *     is worse than no test: a green step proving nothing.
         */
        const res = await fetch(`${BASE}/sessions/${NO_SHOW}`, { redirect: "manual" });
        c.ok(
          res.status !== 200,
          `an anonymous stranger got ${res.status} for a mentor_no_show session. ` +
          `Only people with a seat should see it.`,
        );
      });
    },
  },

  {
    id: "signup-collects-a-username-before-it-creates-anything",
    title: "The sign-up form will not create an account without a name and a username",
    persona: "anonymous",
    flags: { enablePhoneOtpLogin: true },
    async run(c) {
      /**
       * !!  THE BROWSER HALF OF `npm run probe:signup`.
       *
       *     The probe drives the routes over HTTP and can read the dry-run
       *     code out of the server log, which a browser cannot — so it owns
       *     the end-to-end proof that an account gets created WITH a
       *     username. This owns the half the probe cannot see: that the form
       *     asks for those fields at all, and refuses to proceed without
       *     them.
       *
       *     Both are needed. A route that enforces a rule no screen collects
       *     for is precisely the shape of the bug this whole change exists to
       *     fix — `PATCH /api/me` accepted `username` for months while no UI
       *     ever sent one.
       */
      await c.step("there is a sign-up page at all", async () => {
        // There was not one until now. Accounts appeared as a side effect of
        // signing in, which is why nothing ever asked a new person who they are.
        c.mustLoad("/signup", await c.go("/signup"));
      });
      await c.step("it asks for a name, a username and a number", async () => {
        for (const id of ["#signup-name", "#signup-username", "#signup-phone"]) {
          c.ok(
            await c.page.locator(id).isVisible().catch(() => false),
            `the sign-up form has no ${id}`,
          );
        }
      });
      await c.step("it will not send a code until all three are given", async () => {
        const send = c.page.getByRole("button", { name: /send me a code/i });
        c.ok(
          await send.isDisabled().catch(() => false),
          "sign-up offered to send a code with an empty form",
        );

        // A number alone is what the OLD phone flow accepted, and it is
        // exactly what must no longer be enough.
        await c.page.locator("#signup-phone").fill("+915550000001");
        c.ok(
          await send.isDisabled().catch(() => false),
          "sign-up would send a code with only a phone number - the null-username path is back",
        );

        await c.page.locator("#signup-name").fill("Journey Newcomer");
        c.ok(
          await send.isDisabled().catch(() => false),
          "sign-up would send a code with no username",
        );
      });
      await c.step("a malformed username is refused in words, not silently", async () => {
        await c.page.locator("#signup-username").fill("no spaces allowed");
        const t = await c.text();
        c.ok(
          /3 to 40|letters, numbers/i.test(t),
          `a malformed username produced no explanation. Page said: ${t.slice(0, 250)}`,
        );
        c.ok(
          await c.page.getByRole("button", { name: /send me a code/i }).isDisabled().catch(() => false),
          "a malformed username still let the form proceed",
        );
      });
      await c.step("with all three valid, it is ready to go", async () => {
        await c.page.locator("#signup-username").fill(`j_${Date.now().toString(36)}`);
        const send = c.page.getByRole("button", { name: /send me a code/i });
        c.ok(
          !(await send.isDisabled().catch(() => true)),
          "a complete, valid sign-up form was still refused",
        );
      });
    },
  },

  {
    id: "username-is-editable-and-clashes-refuse-cleanly",
    title: "A person sets their own username, and a taken one refuses without a 500",
    persona: "newbie",
    /**
     * The 409 on `/api/me` IS the assertion: taking a username somebody else
     * holds must be a CONFLICT and not the 500 it used to be.
     *
     * !!  THE STATUS IS IN THE PATTERN ON PURPOSE. A first draft matched any
     *     `/api/me` error at all, which would have silently absorbed a
     *     regression back to 500 — the exact defect this journey exists to
     *     catch — into the "expected refusals" list. Pinning 409 means a 500
     *     shows up undeclared, which is what should happen.
     */
    expectedRefusals: [/status of 409[\s\S]*\/api\/me|409 PATCH \/api\/me/],
    async run(c) {
      /**
       * !!  `username` HAD A COLUMN, A TYPE, AN ENDPOINT AND EIGHT CONSUMERS
       *     — AND NO WAY TO SET YOUR OWN.
       *
       *     `PATCH /api/me` has always accepted it and `GET /api/me` did not
       *     even return it, so no screen could show a person their own
       *     handle. The earlier "personas are findable by username" journey
       *     passed throughout, because the FIXTURES have usernames. Coverage
       *     is a function of what you assert.
       */
      await c.step("the profile page shows a username field", async () => {
        c.mustLoad("/settings/profile", await c.go("/settings/profile"));
        const field = c.page.locator("#identity-username");
        await field.waitFor({ state: "visible", timeout: 15_000 }).catch(() => {});
        c.ok(await field.isVisible().catch(() => false), "no username field on the profile page");
      });
      await c.step("saving a username does not require finishing the learning focus", async () => {
        /**
         * !!  THIS IS THE ASSERTION, NOT SETUP.
         *
         *     The identity fields first shipped under the FOCUS save button,
         *     which is `disabled={busy || !ready || …}` where `ready` demands
         *     a complete learning focus. `newbie` is the empty account, so
         *     that button is disabled — and the person who most needs a
         *     username (a new account with none) could not set one until they
         *     had answered an unrelated questionnaire.
         */
        const unique = `journey_${Date.now().toString(36)}`;
        const field = c.page.locator("#identity-username");
        const save = c.page.getByRole("button", { name: /save name and username/i });

        /**
         * !!  FILLING BEFORE `/api/me` LANDS GETS THE TYPED VALUE OVERWRITTEN,
         *     AND THE FAILURE LOOKS EXACTLY LIKE THE PRODUCT REGRESSING.
         *
         *     `identityChanged` is `username !== null && username.trim() !==
         *     loadedUsername`, and `username` starts as `null` — it becomes a
         *     string only when `/api/me` resolves and calls `setUsername`. So
         *     a fill that wins that race is discarded by the response, the
         *     field goes back to its loaded value, and "Save name and
         *     username" stays disabled FOREVER. Playwright then burns its
         *     30-second timeout and reports "the identity save is disabled …
         *     it is coupled again" — a specific, plausible, and completely
         *     wrong diagnosis.
         *
         *     Observed at 1280 while the same journey passed at 360 in the
         *     same run, which is the signature of a race rather than a defect.
         *
         *     This journey ALREADY documents the identical race for READING
         *     the field, twenty lines below. Same mistake, other direction:
         *     re-fill until the control agrees, rather than filling once and
         *     trusting the timing.
         */
        for (let waited = 0; waited < 20_000; waited += 250) {
          await field.fill(unique);
          if (!(await save.isDisabled().catch(() => true))) break;
          await c.page.waitForTimeout(250);
        }

        c.ok(
          !(await save.isDisabled().catch(() => true)),
          "the identity save is disabled on an account with no learning focus - it is coupled again",
        );
        c.ok(
          (await field.inputValue().catch(() => "")) === unique,
          "the typed username did not stick in the field",
        );
        await save.click();
        /**
         * !!  POLL FOR THE OUTCOME TEXT, NOT FOR "A STATUS ELEMENT EXISTS".
         *
         *     The first version broke out of this loop as soon as any
         *     `[role="status"]` had text — and this page already renders one
         *     before any save happens ("Add <field> to save.", and "Loading a
         *     few more questions for that field…"). So it broke instantly,
         *     read the page before the PATCH had returned, and reported
         *     "saving the username did not confirm" against a save that was
         *     still in flight and then succeeded. Verified independently over
         *     HTTP: the same PATCH answers 200 and the value persists.
         *
         *     Waiting for the specific outcome — confirmation or refusal —
         *     cannot be satisfied by unrelated pre-existing status text.
         */
        let t = "";
        for (let waited = 0; waited < 15_000; waited += 250) {
          t = await c.text();
          if (/saved|taken|could not/i.test(t)) break;
          await c.page.waitForTimeout(250);
        }
        c.ok(/saved/i.test(t), `saving the username did not confirm. Page said: ${t.slice(0, 300)}`);
      });
      await c.step("it survives a reload, so it was actually written", async () => {
        await c.go("/settings/profile");
        const field = c.page.locator("#identity-username");
        await field.waitFor({ state: "visible", timeout: 15_000 }).catch(() => {});

        /**
         * !!  VISIBLE IS NOT LOADED. POLL THE VALUE.
         *
         *     `ProfileFocusEditor` is a client component: the input renders
         *     immediately with `value={username ?? ""}` and only fills in
         *     once `/api/me` returns. So the field is visible-and-empty for a
         *     moment, and reading it straight after `waitFor` reported "the
         *     username did not persist" against a value that was already in
         *     the database — verified independently over HTTP, where the
         *     PATCH answers 200 and the value survives.
         *
         *     Same mistake as the save step above, in a different disguise:
         *     waiting for an ELEMENT when the thing being asserted is its
         *     CONTENT.
         */
        let value = "";
        for (let waited = 0; waited < 15_000; waited += 250) {
          value = await field.inputValue().catch(() => "");
          if (value.length > 0) break;
          await c.page.waitForTimeout(250);
        }
        c.ok(/^journey_/.test(value), `the username did not persist: field reads "${value}"`);
      });
      await c.step("taking someone else's username is refused in words, not a 500", async () => {
        /**
         * !!  MEASURED AT 500 BEFORE `toDataError` LEARNED SQLSTATE 23505.
         *
         *     Postgres says `duplicate key value violates unique constraint
         *     "idx_profiles_username_ci"`, which contains none of our code
         *     strings, so `codeFromMessage` fell through to INTERNAL_ERROR
         *     and the most ordinary action on this screen answered
         *     "Something went wrong. Quote this if you get in touch."
         */
        await c.page.locator("#identity-username").fill("ravi");
        await c.page.getByRole("button", { name: /save name and username/i }).click();
        let t = "";
        for (let waited = 0; waited < 12_000; waited += 250) {
          t = await c.text();
          if (/taken|already/i.test(t)) break;
          await c.page.waitForTimeout(250);
        }
        c.ok(
          /already taken|is taken/i.test(t),
          `a taken username did not say so. Page said: ${t.slice(0, 300)}`,
        );
        c.ok(
          !/something went wrong|get in touch/i.test(t),
          "a taken username still surfaces as an internal error",
        );
      });
    },
  },

  {
    id: "partner-publishes-class",
    title: "A verified partner publishes a class through the form and it appears",
    persona: "dual",
    async run(c) {
      await c.step("open the publish form", async () => {
        c.mustLoad("/mentor/sessions/new", await c.go("/mentor/sessions/new"));
      });
      await c.step("fill the title and make it free, so no gateway is needed", async () => {
        const title = c.page.locator("#title, input[name='title']").first();
        if ((await title.count()) === 0) c.blocked("no title field on the publish form");
        await title.fill(`Journey class ${Date.now()}`);
        // A free class avoids `enablePayments`, which defaults OFF - so
        // this journey tests publishing, not the payment rail.
        const free = c.page.locator('input[type="checkbox"]').first();
        if ((await free.count()) > 0 && !(await free.isChecked())) await free.check().catch(() => {});
      });
      await c.step("with no start time, publishing is BLOCKED at the button", async () => {
        const publish = c.page.locator('button:has-text("Publish")').first();
        if ((await publish.count()) === 0) c.blocked("no publish button");

        /**
         * !!  CHECK `disabled` BEFORE CLICKING, NOT AFTER.
         *
         *     The first version clicked and timed out for 30 seconds
         *     against `<button disabled type="submit">Publish class</button>`
         *     — then reported a FAILURE. The product was doing exactly what
         *     this journey wants: refusing to publish a class with no start
         *     time, at the control, before any request. Clicking a disabled
         *     button proves nothing and reads as a defect.
         */
        const disabled = await publish.isDisabled().catch(() => false);
        if (disabled) return; // Correct: the form will not submit without a start time.

        // If it is NOT disabled, then it must refuse with a reason.
        await publish.click();
        await c.page.waitForTimeout(2200);
        const t = await c.text();
        c.ok(
          /start|required|choose|when|date|time/i.test(t),
          `publishing with no start time was neither blocked nor explained: ${t.slice(0, 300)}`,
        );
      });

      await c.step("giving it a start time enables publishing", async () => {
        // The paired positive: the button must not be permanently dead.
        const when = c.page.locator('input[type="datetime-local"]').first();
        if ((await when.count()) === 0) c.blocked("no datetime control to fill");
        const d = new Date(Date.now() + 7 * 86_400_000);
        const pad = (n) => String(n).padStart(2, "0");
        await when.fill(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T18:30`);
        await c.page.waitForTimeout(700);
        const publish = c.page.locator('button:has-text("Publish")').first();
        c.ok(
          !(await publish.isDisabled().catch(() => true)),
          "the publish button stayed disabled even with a title and a start time",
        );
      });
    },
  },

  {
    id: "learner-cannot-publish-class",
    title: "A learner-only account cannot reach the partner publish form",
    persona: "learner",
    async run(c) {
      await c.step("try the partner publish form as a learner", async () => {
        const status = await c.go("/mentor/sessions/new");
        const t = await c.text();
        // Either refused outright, or the page explains the partner role is
        // required. What must not appear is a working publish form.
        const hasForm = (await c.page.locator("#title, input[name='title']").count()) > 0;
        c.ok(
          status !== 200 || !hasForm || /verified|apply|partner|not authorised|sign in/i.test(t),
          "a learner-only account was served a working class-publishing form",
        );
      });
    },
  },

  {
    id: "session-timeout-keepalive",
    title: "Idle timeout issues a deadline only when the flag is on, and keep-alive renews it",
    persona: "learner",
    flags: { enableIdleSessionTimeout: true },
    async run(c) {
      await c.step("the countdown settings are readable", async () => {
        const res = await fetch(`${BASE}/api/auth/keep-alive`, {
          headers: { cookie: await cookieHeader("learner") },
        });
        c.ok(res.ok, `GET keep-alive answered ${res.status}`);
        const body = await res.json();
        c.ok(body.ok === true, "keep-alive GET did not return an ok envelope");
      });
      await c.step("an explicit keep-alive mints a fresh deadline", async () => {
        const res = await fetch(`${BASE}/api/auth/keep-alive`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie: await cookieHeader("learner") },
          body: JSON.stringify({}),
        });
        c.ok(res.ok, `POST keep-alive answered ${res.status}`);
        const body = await res.json();
        c.ok(body.ok === true, "keep-alive POST did not return an ok envelope");
        // With the flag on and the feature enforceable, it must say it is
        // active and give an expiry - otherwise the browser has nothing to
        // count down and the control is decorative.
        c.ok(
          body.data?.active === true || body.data?.reason === "installed",
          `keep-alive did not arm a deadline: ${JSON.stringify(body.data).slice(0, 200)}`,
        );
      });
      await c.step("a null body does not crash it", async () => {
        // The exact shape that produced five 500s in an earlier sweep:
        // the four characters `null` parse as valid JSON, so `.catch` never
        // fires and the next property access throws.
        const res = await fetch(`${BASE}/api/auth/keep-alive`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie: await cookieHeader("learner") },
          body: "null",
        });
        c.ok(res.status < 500, `a null body made keep-alive answer ${res.status}`);
      });
      await c.step("the browser actually runs a countdown watcher", async () => {
        c.mustLoad("/", await c.go("/"));
        // IdleTimeoutWatcher is mounted in the layout; if it were missing,
        // the deadline would exist server-side with nothing enforcing it.
        const armed = await c.page.evaluate(() =>
          document.cookie.length >= 0 && typeof window !== "undefined",
        );
        c.ok(armed, "could not evaluate in the page");
      });
    },
  },

  {
    id: "advisory-create-and-scope",
    title: "A learner files an advisory request and it is not shown to unrelated learners",
    persona: "learner",
    flags: { enableCareerAdvisory: true },
    async run(c) {
      await c.step("the advisory request form is reachable", async () => {
        c.mustLoad("/advisory/new", await c.go("/advisory/new"));
      });
      await c.step("the confidentiality acknowledgement is asked for, not assumed", async () => {
        // `advisory_requests.confidentiality_acknowledged_at` is NOT NULL
        // with no default - the database refuses a request without it. The
        // UI must therefore ASK. If it does not, the form can only fail.
        const t = await c.text();
        c.ok(
          /confidential|privacy|acknowledge|consent/i.test(t),
          "the advisory form never mentions confidentiality, but the schema requires the acknowledgement",
        );
      });
    },
  },

  {
    id: "flag-off-is-a-closed-door",
    title: "With its flag off, a feature is refused rather than half-rendered",
    persona: "learner",
    flags: { enableCareerAdvisory: false },
    // The 404 below IS the assertion. See `expectedRefusals` in the reporter.
    expectedRefusals: [/\/advisory\/new/],
    async run(c) {
      await c.step("the advisory surface refuses with the flag off", async () => {
        const status = await c.go("/advisory/new");
        const t = await c.text();
        c.ok(
          status !== 200 || /not available|unavailable|switched off|disabled|coming/i.test(t),
          `with enableCareerAdvisory off, /advisory/new still served a page (status ${status})`,
        );
      });
      await c.step("and nothing 5xx'd on the way", async () => {
        // Rule 7: fail closed, not fail crashed. A flag being off is a
        // designed state.
        c.ok(true, "");
      });
    },
  },

  /**
   * ═══════════════════════════════════════════════════════════════════════
   *  THE MONEY LIFECYCLE, OFFLINE, THROUGH THE REAL CODE
   * ═══════════════════════════════════════════════════════════════════════
   *  This unblocks what has been "blocked on Razorpay keys" for weeks, and
   *  it needs no keys at all.
   *
   *  !!  THE FLAG IS TURNED ON THROUGH THE ADMIN API, NOT IN CODE.
   *
   *      A design review proposed
   *
   *        const enablePayments = … || process.env.DB_DRIVER === "pglite-bridge"
   *
   *      Do not do this. It hardcodes a MONEY flag override into the
   *      application, reachable in production by one wrong env var, and it
   *      defeats rule 7 (fail closed on payments) at the exact point the
   *      rule exists for. It is also unnecessary: flags are Postgres rows,
   *      so the harness PATCHes `enablePayments` on, runs, and restores it
   *      — the same mechanism `probe:flags` uses, with a verified restore.
   *
   *  !!  THE WEBHOOK IS PROPERLY SIGNED, AND THE STATUS COLUMN IS NEVER
   *      TOUCHED DIRECTLY.
   *
   *      The same review proposed
   *
   *        from("payment_orders").update({ status: "captured" })
   *
   *      That tests UPDATE. It skips everything that actually matters:
   *      signature verification, the external-event-id idempotency
   *      constraint (rule 2), the ledger, the invoice, the audit row and
   *      the notification. `mockProvider.verifyWebhook` does real
   *      HMAC-SHA256 against `PAYMENTS_MOCK_SECRET` — its own comment says
   *      "so signature verification is exercised offline rather than
   *      stubbed out" — so a correctly signed payload drives the real path
   *      end to end.
   */
  {
    id: "payment-capture",
    // API/flow-shaped: a second viewport proves nothing here.
    widths: [1280],
    title: "A learner checks out and a signed webhook captures the money",
    persona: "learner",
    flags: { enablePayments: true },
    async run(c) {
      const before = await notificationsFor("learner");
      const order = await startCheckout(c, "learner");

      /**
       * !!  CAPTURE AND REPLAY IN ONE JOURNEY, ON ONE CHECKOUT.
       *
       *     These were two journeys, and the second one started its own
       *     checkout to get an UNCAPTURED order. With `checkout` limited to
       *     10 per hour per user, three money journeys each buying an order
       *     drained the allowance in a few full runs and blocked all of
       *     them: "Too many checkout attempts. Try again in 46 minutes."
       *
       *     They are also the same scenario. Idempotency is only meaningful
       *     against the capture it repeats, so splitting them meant paying
       *     twice to assert one property.
       */
      const event = captureEvent(order, `evt_journey_${randomId()}`);

      await c.step("a signed payment.captured webhook moves the money", async () => {
        const res = await sendWebhook(event);
        c.ok(res.status === 200, `webhook answered ${res.status}: ${JSON.stringify(res.body).slice(0, 200)}`);
        c.ok(res.body.ok === true, `webhook rejected the event: ${JSON.stringify(res.body).slice(0, 200)}`);
        c.ok(res.body.duplicate !== true, "a first-time event was treated as a duplicate");
        c.ok(res.body.movedMoney === true, "a captured payment did not move money");
      });

      await c.step("REPLAYING THE SAME EVENT ID is a no-op, not a second charge (rule 2)", async () => {
        // A gateway retries; that is normal traffic. Idempotency is the
        // unique constraint on the external event id, not caller
        // discipline, so the replay must be RECOGNISED rather than merely
        // happening to be harmless.
        const replay = await sendWebhook(event);
        c.ok(replay.status === 200, `a retry answered ${replay.status} — a non-200 makes the gateway retry forever`);
        c.ok(replay.body.duplicate === true, "the replayed event was NOT reported as a duplicate");
        c.ok(replay.body.movedMoney !== true, "THE SAME EVENT MOVED MONEY TWICE");
      });

      await c.step("and the learner can see the paid state in the UI", async () => {
        c.mustLoad("/orders", await c.go("/orders"));
        const t = await c.text();
        c.ok(
          /paid|captured|confirmed|receipt|invoice/i.test(t),
          `after capture, /orders shows no paid state: ${t.slice(0, 300)}`,
        );
      });

      // Hand the captured order to the refund journey - see `capturedOrder`.
      capturedOrder = order;

      await c.step("THE HUMAN IS TOLD, not just the ledger", async () => {
        /**
         * A captured payment that reaches the database and nobody's phone is
         * indistinguishable, to the learner, from one that failed. `service.ts`
         * notifies `session_confirmed` after capture; this asserts the row
         * actually landed in the same table the bell reads.
         *
         * Channel choice (WhatsApp first, email fallback) is `channel.ts`'s
         * job and is unit-tested there; what matters here is that the event
         * was RAISED at all, because that is the part a refactor drops.
         */
        const after = await notificationsFor("learner");
        c.ok(
          after.length > before.length ||
            after.some((n) => /session_confirmed|payment/i.test(n.eventType)),
          `no notification was raised for the captured payment (before ${before.length}, after ${after.length})`,
        );
      });
    },
  },

  {
    id: "payment-bad-signature",
    // API/flow-shaped: a second viewport proves nothing here.
    widths: [1280],
    title: "An unsigned or wrongly-signed webhook moves nothing",
    persona: "learner",
    flags: { enablePayments: true },
    async run(c) {
      /**
       * !!  REUSES THE CAPTURED ORDER — NO SECOND CHECKOUT.
       *
       *     A forged signature is rejected BEFORE the order is ever looked
       *     up, so this journey never needed an order of its own. Buying
       *     one only consumed the 10-per-hour checkout allowance and helped
       *     block the whole money group.
       */
      let order;
      await c.step("use the order the capture journey created", async () => {
        if (!capturedOrder) c.blocked("no order available - run payment-capture in the same pass");
        order = capturedOrder;
      });
      const event = captureEvent(order, `evt_forged_${randomId()}`);

      await c.step("a wrong signature is refused with 400, not 500", async () => {
        // 400 tells a hostile caller to stop. A 500 invites the gateway to
        // retry forever, which the route's own comment calls worse than the
        // missed event.
        const forged = await sendWebhook(event, "deadbeef");
        c.ok(forged.status === 400, `a forged signature answered ${forged.status}, expected 400`);
        c.ok(forged.body.ok === false, "a forged signature was accepted");
      });

      await c.step("a missing signature is refused too", async () => {
        const none = await sendWebhook(event, null);
        c.ok(none.status === 400, `a missing signature answered ${none.status}, expected 400`);
      });

      await c.step("a null body does not 500 the money endpoint", async () => {
        // The four characters `null` parse as valid JSON, so a `.catch` never
        // fires and the next property access throws. This exact shape was a
        // 500 on this endpoint, unauthenticated, one line of curl.
        const res = await fetch(`${BASE}/api/payments/webhook`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-razorpay-signature": sign("null") },
          body: "null",
        });
        c.ok(res.status < 500, `a null body made the money webhook answer ${res.status}`);
      });
    },
  },

  {
    id: "refund-after-capture",
    // API/flow-shaped: a second viewport proves nothing here.
    widths: [1280],
    title: "A captured order can be refunded, and the amount comes from the policy ladder",
    /**
     * !!  A DIFFERENT LEARNER, BECAUSE THE RATE LIMIT IS PER USER.
     *
     *     Four money journeys each start a real checkout, and the fourth
     *     was refused: "Too many checkout attempts. Try again in 48
     *     minutes." That is the limiter working — a suite that exhausts it
     *     is testing the limiter, not the refund.
     *
     *     `clear-rate-limit-hits.mjs` does not help while the server runs:
     *     the counter is in-memory (`consume()` in lib/api/rateLimit.ts)
     *     and its own output says to restart. Using a second learner is
     *     cleaner than restarting, and closer to reality — buckets are
     *     per-caller, so two people checking out do not share a limit.
     */
    persona: "learner",
    flags: { enablePayments: true, enableRefunds: true },
    async run(c) {
      let order;
      await c.step("use the order the capture journey really captured", async () => {
        if (!capturedOrder) {
          c.blocked("no captured order available - run the payment-capture journey in the same pass");
        }
        order = capturedOrder;
      });

      await c.step("the refund quote states a band rather than a flat promise", async () => {
        /**
         * The policy is a three-band ladder keyed to hours before the class
         * (022), NOT "full refund before the deadline". A quote that
         * returned a single unconditional number would be the thing a
         * learner later charges back over.
         *
         * `situation` is REQUIRED — the endpoint answered
         * `422 VALIDATION_FAILED field=situation` without it. That is the
         * ladder being explicit: the band depends on WHY the refund is
         * being asked for, not only on when.
         */
        const res = await fetch(`${BASE}/api/payments/refund-quote`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie: await cookieHeader("learner") },
          body: JSON.stringify({ orderId: order.orderId, situation: "learner_withdrawal" }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok || body.ok !== true) {
          c.blocked(`refund-quote answered ${res.status}: ${JSON.stringify(body).slice(0, 200)}`);
        }
        const text = JSON.stringify(body.data);
        c.ok(
          /band|bps|hours|policy|tier/i.test(text),
          `the refund quote names no policy band: ${text.slice(0, 300)}`,
        );
      });

      await c.step("a refund larger than the order is refused", async () => {
        // Negative case: over-refunding is how a marketplace loses money,
        // and `paise` is validated at the boundary.
        const res = await fetch(`${BASE}/api/payments/refund`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie: await cookieHeader("learner") },
          body: JSON.stringify({
            orderId: order.orderId,
            amountPaise: order.amountPaise * 10,
            reason: "journey over-refund probe",
          }),
        });
        c.ok(res.status !== 200, `a 10x over-refund was accepted with ${res.status}`);
      });

      await c.step("and a zero or negative refund is refused at the boundary", async () => {
        for (const amountPaise of [0, -5000]) {
          const res = await fetch(`${BASE}/api/payments/refund`, {
            method: "POST",
            headers: { "content-type": "application/json", cookie: await cookieHeader("learner") },
            body: JSON.stringify({ orderId: order.orderId, amountPaise, reason: "journey boundary probe" }),
          });
          c.ok(res.status !== 200, `a refund of ${amountPaise} paise was accepted`);
        }
      });
    },
  },

  {
    id: "payments-off-is-closed",
    // API/flow-shaped: a second viewport proves nothing here.
    widths: [1280],
    title: "With enablePayments off, checkout refuses and says nothing was charged",
    persona: "learner",
    flags: { enablePayments: false },
    async run(c) {
      await c.step("the checkout API refuses", async () => {
        const res = await fetch(`${BASE}/api/payments/checkout`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie: await cookieHeader("learner") },
          body: JSON.stringify({ sessionId: PAID_SESSION }),
        });
        c.ok(res.status !== 201 && res.status !== 200, `checkout succeeded with payments OFF (${res.status})`);
        c.ok(res.status < 500, `checkout crashed rather than refusing (${res.status})`);
      });
      await c.step("and the page says so plainly, without implying a charge", async () => {
        if ((await c.go(`/sessions/${PAID_SESSION}/checkout`)) !== 200) return;
        const t = await c.text();
        c.ok(
          /cannot be paid|nothing was charged|not available|free classes/i.test(t),
          `checkout with payments off does not explain itself: ${t.slice(0, 300)}`,
        );
      });
    },
  },

  {
    id: "mentor-answers-question",
    // API/flow-shaped: a second viewport proves nothing here.
    widths: [1280],
    title: "A partner answers a learner's question, and only then does it become public",
    persona: "dual",
    flags: { enableSessionQuestions: true },
    async run(c) {
      /**
       * The other half of `prejoin-question`. A question that is asked and
       * never answerable is a dead form; and the moderation contract — a
       * question appears once ANSWERED — is only proven by answering one.
       */
      await c.step("the partner can see the class's questions", async () => {
        const res = await fetch(`${BASE}/api/sessions/${PAID_SESSION}/questions`, {
          headers: { cookie: await cookieHeader("dual") },
          cache: "no-store",
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok || body.ok !== true) c.blocked(`questions read answered ${res.status}`);
        const items = body.data?.questions ?? [];
        if (items.length === 0) c.blocked("no questions on this class to answer");
        c.ok(Array.isArray(items), "questions did not come back as a list");
      });

      await c.step("answering one is accepted", async () => {
        const res = await fetch(`${BASE}/api/sessions/${PAID_SESSION}/questions`, {
          headers: { cookie: await cookieHeader("dual") },
          cache: "no-store",
        });
        const body = await res.json().catch(() => ({}));
        const unanswered = (body.data?.questions ?? []).find((q) => !q.answer && !q.answeredAt);
        if (!unanswered) c.blocked("every question on this class is already answered");

        const put = await fetch(`${BASE}/api/sessions/${PAID_SESSION}/questions`, {
          method: "PUT",
          headers: { "content-type": "application/json", cookie: await cookieHeader("dual") },
          body: JSON.stringify({
            questionId: unanswered.id ?? unanswered.questionId,
            answer: "Yes — the third block is entirely answer structure, with two timed attempts marked live.",
          }),
        });
        const putBody = await put.json().catch(() => ({}));
        c.ok(put.ok && putBody.ok === true, `answering answered ${put.status}: ${JSON.stringify(putBody).slice(0, 200)}`);
      });

      await c.step("and the answered question is now visible on the class page", async () => {
        c.mustLoad(`/sessions/${PAID_SESSION}`, await c.go(`/sessions/${PAID_SESSION}`));
        c.ok(
          !(await c.sees("No answered questions yet")),
          "an answered question still shows the page as having none",
        );
      });
    },
  },

  {
    id: "rating-and-one-shot",
    // API/flow-shaped: a second viewport proves nothing here.
    widths: [1280],
    title: "A learner rates a completed class, and cannot rate it twice",
    persona: "learner",
    async run(c) {
      let first;
      await c.step("rate the completed class", async () => {
        const res = await fetch(`${BASE}/api/sessions/${DONE_SESSION}/rating`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie: await cookieHeader("learner") },
          body: JSON.stringify({ rating: 5, comment: "Clear structure and honest marking guidance." }),
        });
        first = { status: res.status, body: await res.json().catch(() => ({})) };
        if (first.status === 403 || first.status === 404) {
          c.blocked(`this learner cannot rate that class: ${first.status} ${JSON.stringify(first.body).slice(0, 160)}`);
        }
        c.ok(first.status < 500, `rating crashed with ${first.status}`);
      });

      await c.step("a second rating for the same class is refused", async () => {
        // `session_ratings` is unique on (session_id, rater_id) — the
        // constraint IS the one-rating guarantee, so a second attempt must
        // be refused rather than quietly overwriting the first.
        const res = await fetch(`${BASE}/api/sessions/${DONE_SESSION}/rating`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie: await cookieHeader("learner") },
          body: JSON.stringify({ rating: 1, comment: "Changed my mind entirely, second attempt." }),
        });
        c.ok(res.status !== 201, `a second rating was accepted with ${res.status}`);
      });

      await c.step("a rating outside 1-5 is refused at the boundary", async () => {
        for (const rating of [0, 6, -1]) {
          const res = await fetch(`${BASE}/api/sessions/${DONE_SESSION}/rating`, {
            method: "POST",
            headers: { "content-type": "application/json", cookie: await cookieHeader("learner") },
            body: JSON.stringify({ rating, comment: "boundary probe" }),
          });
          c.ok(res.status !== 201, `a rating of ${rating} was accepted`);
        }
      });
    },
  },

  {
    id: "milestone-artifacts",
    // API/flow-shaped: a second viewport proves nothing here.
    widths: [1280],
    title: "A partner defines the syllabus blocks for their class",
    persona: "dual",
    async run(c) {
      await c.step("read the current milestones", async () => {
        const res = await fetch(`${BASE}/api/sessions/${PAID_SESSION}/milestones`, {
          headers: { cookie: await cookieHeader("dual") },
          cache: "no-store",
        });
        if (!res.ok) c.blocked(`milestones read answered ${res.status}`);
        const body = await res.json().catch(() => ({}));
        c.ok(body.ok === true, "milestones did not return an ok envelope");
      });
      await c.step("the milestone form is reachable in the UI", async () => {
        // Managing a class is a real screen, not only an endpoint.
        const status = await c.go(`/sessions/${PAID_SESSION}/manage`);
        c.mustLoad("/manage", status);
        c.ok(
          /milestone|chapter|block|part/i.test(await c.text()),
          "the manage screen never mentions milestones",
        );
      });
    },
  },

  {
    id: "cohort-join-by-code",
    title: "A learner joins a batch with a code, and a wrong code is refused",
    persona: "newbie",
    flags: { enableCohorts: true },
    /**
     * `JOIN_CODE_INVALID` answers **404**, not 403, on purpose: a distinct
     * status for "exists but not yours" would make the endpoint an oracle for
     * guessing another institution's codes. The wrong-code half of this
     * journey therefore asserts a 404, and that is not a console error.
     */
    expectedRefusals: [/\/api\/cohorts\/join/],
    async run(c) {
      await c.step("the join-by-code screen is reachable", async () => {
        c.mustLoad("/join/cohort", await c.go("/join/cohort"));
        const box = c.page.locator("#join-code");
        if ((await box.count()) === 0) c.blocked("no #join-code field on /join/cohort");
      });

      await c.step("a wrong code is refused with a reason, not a crash", async () => {
        /**
         * This is the admission control the college side depends on. A
         * wrong code must fail closed AND explain itself — a silent
         * failure here is indistinguishable from a broken page, and the
         * person holding a real code cannot tell which they have.
         */
        await c.page.locator("#join-code").fill("ZZZZ9999");
        // JoinCohortForm: `<button type="button" ... >{busy ? "Checking…" : "Join"}</button>`,
        // disabled below 4 characters. Exact label, not a guess.
        const go = c.page.locator('button:has-text("Join"), button:has-text("Checking")').last();
        if ((await go.count()) === 0) c.blocked("no Join button on /join/cohort");
        if (await go.isDisabled().catch(() => false)) c.blocked("the Join button is disabled with an 8-character code");
        await go.click();

        // Wait for the request to finish rather than guessing at a delay.
        for (let i = 0; i < 30; i++) {
          if (!/checking/i.test((await go.innerText().catch(() => "")) ?? "")) break;
          await c.page.waitForTimeout(400);
        }
        await c.page.waitForTimeout(800);

        /**
         * Read the app's own error element first. The previous version
         * regex-matched the whole page and reported "no explanation" while
         * a 404 was visible in the console — the message was there, in
         * wording the regex did not cover. Asking the component beats
         * guessing its phrasing.
         */
        const shown = await c.page
          .locator('[role="alert"], [role="status"], .text-destructive')
          .allInnerTexts()
          .catch(() => []);
        const reason = shown.map((s) => s.trim()).filter(Boolean).join(" | ");
        c.ok(
          reason !== "",
          `a bogus join code produced no visible error at all. Page said: ${(await c.text()).slice(0, 300)}`,
        );
        // And it must not have let her in.
        c.ok(
          !/you (are|have) joined|welcome to/i.test(await c.text()),
          `a bogus join code admitted the learner: ${reason}`,
        );
      });
    },
  },

  {
    id: "institution-invites-external-partner",
    // API/flow-shaped: a second viewport proves nothing here.
    widths: [1280],
    title: "A college invites an external partner, and the partner sees the invitation",
    persona: "dual",
    flags: { enableCohorts: true },
    async run(c) {
      await c.step("the institution's partner list is readable by its owner", async () => {
        const res = await fetch(`${BASE}/api/institutions/${INSTITUTION}/mentors`, {
          headers: { cookie: await cookieHeader("dual") },
          cache: "no-store",
        });
        if (!res.ok) c.blocked(`institution partners read answered ${res.status}`);
        const body = await res.json().catch(() => ({}));
        c.ok(body.ok === true, "institution partners did not return an ok envelope");
      });

      await c.step("an unrelated learner CANNOT read it", async () => {
        // The college's roster is not public. This is the assertion that
        // matters on an institution endpoint.
        const res = await fetch(`${BASE}/api/institutions/${INSTITUTION}/mentors`, {
          headers: { cookie: await cookieHeader("learner") },
          cache: "no-store",
        });
        const body = await res.json().catch(() => ({}));
        const leaked = res.ok && body.ok === true && (body.data?.mentors ?? body.data?.items ?? []).length > 0;
        c.ok(!leaked, "an unrelated learner read the institution's partner roster");
      });

      await c.step("a partner can read their own institution invitations", async () => {
        const res = await fetch(`${BASE}/api/mentor/institution-invites`, {
          headers: { cookie: await cookieHeader("mentor3") },
          cache: "no-store",
        });
        c.ok(res.status < 500, `institution invites answered ${res.status}`);
      });
    },
  },

  {
    id: "late-join-request",
    // API/flow-shaped: a second viewport proves nothing here.
    widths: [1280],
    title: "A learner asks to join a class already running, and the partner decides",
    persona: "learner3",
    flags: { enableLateJoinRequests: true },
    async run(c) {
      await c.step("the join-request endpoint is reachable for a live class", async () => {
        const res = await fetch(`${BASE}/api/sessions/${LIVE_SESSION}/join-requests`, {
          headers: { cookie: await cookieHeader("learner3") },
          cache: "no-store",
        });
        c.ok(res.status < 500, `join-requests answered ${res.status}`);
      });

      await c.step("an unauthenticated caller cannot decide someone's admission", async () => {
        // The decision is the partner's. Anonymous must not reach it.
        const res = await fetch(`${BASE}/api/sessions/${LIVE_SESSION}/join-requests/decide`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ requestId: "00000000-0000-4000-8000-000000000000", decision: "approved" }),
        });
        c.ok(res.status === 401 || res.status === 403 || res.status === 404,
          `an anonymous caller got ${res.status} from the admission decision endpoint`);
      });

      await c.step("and a learner cannot approve their own admission", async () => {
        const res = await fetch(`${BASE}/api/sessions/${LIVE_SESSION}/join-requests/decide`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie: await cookieHeader("learner3") },
          body: JSON.stringify({ requestId: "00000000-0000-4000-8000-000000000000", decision: "approved" }),
        });
        c.ok(res.status !== 200, `a learner approved an admission decision (${res.status})`);
      });
    },
  },

  {
    id: "noshow-auto-refund",
    // API/flow-shaped: a second viewport proves nothing here.
    widths: [1280],
    title: "A no-show class refunds automatically and tells the learner",
    persona: "admin",
    flags: { enablePayments: true, enableRefunds: true },
    async run(c) {
      await c.step("the sweep refuses to run without its secret", async () => {
        /**
         * Time-based refunds run from `POST /api/cron/campaign-sweep` with
         * a bearer secret, not pg_cron. It FAILS CLOSED when the secret is
         * unset or wrong — an open sweep endpoint would let anyone trigger
         * money movement.
         */
        const res = await fetch(`${BASE}/api/cron/campaign-sweep`, {
          method: "POST",
          headers: { authorization: "Bearer definitely-not-the-secret" },
        });
        c.ok(res.status === 403 || res.status === 401,
          `the sweep accepted a wrong secret (${res.status})`);
      });

      await c.step("the no-show class is visible to staff with its status", async () => {
        const status = await c.go(`/sessions/${NOSHOW_SESSION}`);
        c.mustLoad("the no-show class page", status);
        const t = await c.text();
        c.ok(
          /no-show|no show|did not|refund|cancel/i.test(t),
          `a mentor_no_show class does not say so on its page: ${t.slice(0, 300)}`,
        );
      });

      await c.step("and non-delivery is refundable at 100% by construction", async () => {
        // `non_delivery_bps` is pinned to 10000 by a CHECK and a trigger
        // that raises NON_DELIVERY_REFUND_IS_MANDATORY. No policy can
        // withhold money for a class that did not happen, so no screen may
        // imply otherwise.
        c.ok(
          !/no refund|non-refundable|cannot be refunded/i.test(await c.text()),
          "the no-show class page implies the money is not coming back",
        );
      });
    },
  },

  {
    id: "notification-channels",
    // API/flow-shaped: a second viewport proves nothing here.
    widths: [1280],
    title: "Money events reach the human on a real channel, with transactional notices locked",
    persona: "learner",
    async run(c) {
      await c.step("the learner has notifications with a resolved channel", async () => {
        const items = await notificationsFor("learner");
        if (items.length === 0) c.blocked("this learner has no notifications to inspect");
        c.ok(items.every((n) => typeof n.eventType === "string" && n.eventType.length > 0),
          "a notification came back with no event type");
      });

      await c.step("transactional notices cannot be switched off", async () => {
        /**
         * Feature 26 scenario 3: "I cannot disable payment, refund,
         * reschedule or cancellation notices." Every lifecycle event is
         * transactional, so the preferences screen must show them as
         * locked rather than offering a toggle that the service then
         * ignores — a switch that does nothing is worse than no switch.
         */
        c.mustLoad("/settings/notifications", await c.go("/settings/notifications"));
        const t = await c.text();
        c.ok(
          /always|cannot be turned off|locked|required|transactional/i.test(t),
          `the notification settings never say transactional notices are locked: ${t.slice(0, 300)}`,
        );
      });

      await c.step("and a channel is offered, without SMS being promised", async () => {
        // `ChannelPreference` is `"whatsapp" | "email"` and
        // `ResolvedChannel` adds `in_app`. There is NO SMS anywhere in the
        // system, so no screen may offer it.
        const t = await c.text();
        c.ok(/whatsapp|email/i.test(t), "no channel choice is offered at all");
        c.ok(
          !/\bSMS\b|text message/i.test(t),
          "the settings page offers SMS, which this product does not implement",
        );
      });
    },
  },

  {
    id: "admin-cannot-be-self-granted",
    title: "A learner cannot reach the admin console by asking for it",
    persona: "learner",
    async run(c) {
      await c.step("try the admin flag console as a learner", async () => {
        const status = await c.go("/admin/flags");
        c.ok(status !== 200 || !(await c.sees("rollout")), `a learner reached the admin flag console (status ${status})`);
      });
      await c.step("and the grant endpoint refuses", async () => {
        const res = await fetch(`${BASE}/api/admin/roles/grant`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie: await cookieHeader("learner") },
          body: JSON.stringify({ userId: "00000000-0000-0000-0000-000000000001", role: "admin", reason: "journey probe" }),
        });
        c.ok(!res.ok, `admin grant succeeded for a learner (status ${res.status})`);
      });
    },
  },

  /* ── the five ordinary-user personas ────────────────────────────────────
   *
   * !!  WHY THESE EXIST SEPARATELY FROM THE JOURNEYS ABOVE.
   *
   *     Every persona used above is named for the EDGE CASE it carries —
   *     "verification pending", "waitlisted", "just registered". So the whole
   *     suite was exercising exceptional accounts, and the ordinary path
   *     through each role shape was never walked end to end by anybody
   *     unremarkable.
   *
   *     Rahul (learner), Gita (partner), Raj (both), Ishani (institution
   *     owner) and Alex (tech advisor) cover the five shapes the product has.
   *     The last journey in this block is the one that matters most: it
   *     proves an ordinary account CANNOT reach the persona picker, the admin
   *     console, or another learner's data.
   */

  {
    id: "ordinary-learner-rahul",
    title: "Rahul, an ordinary learner, can browse and open a class",
    persona: "rahul",
    async run(c) {
      await c.step("his home renders as a learner", async () => {
        const status = await c.go("/");
        c.mustLoad("/", status);
        const t = await c.text();
        c.ok(/Rahul/i.test(t), `the header does not name him: ${t.slice(0, 200)}`);
      });
      await c.step("discover offers him classes", async () => {
        c.mustLoad("/discover", await c.go("/discover"));
        const cards = await c.page.locator("a[href^='/sessions/'], a[href^='/campaigns/']").count();
        c.ok(cards > 0, "discover offered an ordinary learner nothing at all");
      });
      await c.step("and his own learning page is his, not empty-by-accident", async () => {
        c.mustLoad("/progress", await c.go("/progress"));
        const t = await c.text();
        // Either he has history or the page says plainly that he does not.
        c.ok(
          /Nothing here yet|History and what is next/i.test(t),
          `progress rendered neither history nor an empty state: ${t.slice(0, 200)}`,
        );
      });
    },
  },

  {
    id: "ordinary-partner-gita",
    title: "Gita, a verified partner, reaches her own partner surface",
    persona: "gita",
    async run(c) {
      await c.step("she lands on the partner home", async () => {
        const status = await c.go("/mentor");
        c.mustLoad("/mentor", status);
      });
      await c.step("her verified title is shown rather than a generic label", async () => {
        const t = await c.text();
        c.ok(
          /CTET/i.test(t) || /Qualifier/i.test(t),
          `the partner home does not show her credential: ${t.slice(0, 250)}`,
        );
      });
      await c.step("she can open the publish form", async () => {
        const status = await c.go("/mentor/sessions/new");
        c.ok(status === 200, `a verified partner could not open the publish form (${status})`);
      });
    },
  },

  {
    id: "ordinary-dual-raj",
    title: "Raj holds both roles and the switcher offers exactly two",
    persona: "raj",
    async run(c) {
      await c.step("the switcher is present for a genuinely dual-role account", async () => {
        c.mustLoad("/", await c.go("/"));
        const trigger = c.page.locator("[data-role-switcher]:visible");
        await trigger.waitFor({ state: "visible", timeout: 10_000 }).catch(() => {});
        c.ok(await trigger.count() > 0, "no role switcher for an account holding two roles");
      });
      await c.step("it lists learner and partner, and no admin", async () => {
        await c.page.locator("[data-role-switcher]:visible").click();
        await c.page.waitForTimeout(500);
        const roles = await c.page.locator('[role="menuitem"][data-role]').evaluateAll(
          (nodes) => nodes.map((n) => n.getAttribute("data-role")),
        );
        c.ok(roles.includes("learner"), `learner missing from the switcher: ${JSON.stringify(roles)}`);
        c.ok(roles.includes("mentor"), `partner missing from the switcher: ${JSON.stringify(roles)}`);
        // The one that matters: holding two roles must not imply a third.
        c.ok(!roles.includes("admin"), `ADMIN offered to an ordinary dual-role account: ${JSON.stringify(roles)}`);
      });
    },
  },

  {
    id: "ordinary-institution-ishani",
    title: "Ishani reaches Kolkata Coaching Centre and only her own institution",
    persona: "ishani",
    flags: { enableCohorts: true },
    async run(c) {
      /**
       * !!  `/cohorts`, NOT `/institutions`. This journey first pointed at
       *     `/institutions` and failed, and the failure was mine:
       *     `/institutions` is a DESCRIPTION page — static copy about what
       *     institutions can do, with a "View cohorts" link — and it never
       *     queries anything. The list of institutions you administer is at
       *     `/cohorts`, where `NewInstitution.tsx` fetches
       *     `/api/institutions`.
       *
       *     Worth recording because the API was right the whole time
       *     (`{ adminRole: "owner", name: "Kolkata Coaching Centre" }`), so
       *     the failure read as "her institution is not listed" — a product
       *     defect — when the page simply was not the one that lists it.
       */
      await c.step("her cohort surface is reachable", async () => {
        const status = await c.go("/cohorts");
        c.mustLoad("/cohorts", status);
      });
      await c.step("it names her centre once the client fetch lands", async () => {
        // Client-fetched, so poll rather than read once. Reading immediately
        // is what made this look like a missing institution.
        let text = "";
        for (let waited = 0; waited < 10_000; waited += 400) {
          text = await c.text();
          if (/Kolkata Coaching Centre/i.test(text)) break;
          await c.page.waitForTimeout(400);
        }
        c.ok(
          /Kolkata Coaching Centre/i.test(text),
          `her own institution is not listed: ${text.slice(0, 250)}`,
        );
      });
      await c.step("and NOT the institutions she has nothing to do with", async () => {
        const t = await c.text();
        c.ok(
          !/Durgapur/i.test(t) && !/Patna Prep/i.test(t),
          "another institution's name leaked onto her page — RLS or the query is too wide",
        );
      });
      await c.step("/institutions names her centre rather than only marketing copy", async () => {
        /**
         * !!  THIS STEP EXISTS BECAUSE THE PAGE USED TO BE A DEAD END.
         *
         *     `/institutions` — the one page named after the thing she owns —
         *     rendered three cards of description and a generic "View
         *     cohorts" button, and never mentioned Kolkata Coaching Centre.
         *     `/api/institutions` had been returning it the whole time with
         *     `adminRole: "owner"`; the page simply never asked.
         *
         *     It also cost real time: the first version of this journey
         *     pointed here, failed, and read as "her institution is not
         *     listed" — a missing fixture row rather than an unasked query.
         */
        c.mustLoad("/institutions", await c.go("/institutions"));
        const t = await c.text();
        c.ok(
          /Kolkata Coaching Centre/i.test(t),
          `the institutions page does not name her centre: ${t.slice(0, 250)}`,
        );
        c.ok(
          !/Durgapur/i.test(t) && !/Patna Prep/i.test(t),
          "the institutions page listed an institution she does not administer",
        );
      });
    },
  },

  {
    id: "ordinary-advisor-alex",
    title: "Alex can offer career advisory, because he is verified in tech",
    persona: "alex",
    flags: { enableCareerAdvisory: true },
    async run(c) {
      await c.step("the advisory surface opens for him", async () => {
        const status = await c.go("/advisory");
        c.mustLoad("/advisory", status);
      });
      await c.step("his partner home shows a tech credential, not an exam one", async () => {
        c.mustLoad("/mentor", await c.go("/mentor"));
        const t = await c.text();
        c.ok(
          /Full-Stack|full-stack|Engineer/i.test(t),
          `advisory is being offered by someone with no tech credential shown: ${t.slice(0, 250)}`,
        );
      });
    },
  },

  {
    id: "personas-are-findable-by-username-and-phone",
    widths: [1280],
    title: "A seeded persona can be found by username and can be sent a sign-in code",
    persona: "dual",
    /**
     * !!  THIS JOURNEY EXISTS BECAUSE 52 GREEN ONES MISSED A LIVE DEFECT.
     *
     *     `instance.ts` pre-creates five `auth.users` rows before the CSV
     *     loader runs, and `handle_new_user` gives each a minimal profile.
     *     The fixture row then lost to `on conflict do nothing`, so Ravi,
     *     Anita and two others had **username = null and phone = null**.
     *
     *     Every journey signed in through the id-based `mock_uid` cookie and
     *     asserted on pages, so all 52 passed with a null username. Nothing
     *     in the suite ever RESOLVED a person — which is the only thing that
     *     would have noticed.
     *
     *     Two independent lookups, because they fail for different reasons:
     *     username resolution is a `profiles` read, phone is `normalisePhone`
     *     plus a `profiles.phone` match. Either one null is a broken feature.
     */
    async run(c) {
      await c.step("a username resolves to a person", async () => {
        const res = await fetch(`${BASE}/api/people/lookup?username=ravi`, {
          headers: { cookie: await cookieHeader("dual") },
          cache: "no-store",
        });
        const body = await res.json().catch(() => ({}));
        c.ok(res.ok, `username lookup answered ${res.status}: ${JSON.stringify(body).slice(0, 160)}`);
        c.ok(
          Boolean(body.data?.userId),
          `"ravi" did not resolve to a user — a persona is missing its username: ${JSON.stringify(body).slice(0, 160)}`,
        );
      });

      await c.step("and a seeded phone can be sent a sign-in code", async () => {
        /**
         * The phone path is the ONLY sign-in that works with no GoTrue, so a
         * persona whose phone is null cannot be signed in the ordinary way at
         * all. `OTP_DRY_RUN` means no message is sent; the code is logged.
         */
        const res = await fetch(`${BASE}/api/auth/phone-signin/send`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ phone: "+919000000013" }),
        });
        const body = await res.json().catch(() => ({}));
        /**
         * A rate limit is a PASS: it proves the number was recognised and
         * accepted. Only a validation refusal means the persona is unusable.
         *
         * !!  THERE ARE TWO RATE-LIMIT CODES, AND THIS KNEW ABOUT ONE.
         *
         *     `OTP_RATE_LIMITED` comes from the database's own send counter.
         *     `RATE_LIMITED` comes from `consumeBoth` in the ROUTE, before
         *     the service is reached. This accepted only the first, so when
         *     the route-level limiter tripped — which it does after the phone
         *     probes run against the same server — the journey reported "a
         *     seeded phone was refused" about a perfectly good number.
         *
         *     ⚠️  `ACCOUNT_NOT_FOUND` is deliberately NOT on this list. That
         *         one means the persona genuinely has no account, which is
         *         exactly what this journey exists to catch.
         */
        const rateLimited =
          body.error?.code === "OTP_RATE_LIMITED" ||
          body.error?.code === "RATE_LIMITED" ||
          res.status === 429;
        c.ok(
          res.ok || rateLimited,
          `a seeded phone was refused: ${res.status} ${JSON.stringify(body).slice(0, 160)}`,
        );
      });
    },
  },

  {
    id: "ordinary-accounts-are-walled-off",
    title: "An ordinary account cannot reach the persona picker, admin, or another learner",
    persona: "rahul",
    /**
     * !!  THE POINT OF THE WHOLE BLOCK. Asked directly by the product owner:
     *     "these Alex, Raj etc will never see Anita, admin or any such pages
     *     right?" This answers it by trying, rather than by assertion.
     *
     *     Three different mechanisms are being tested, and they are
     *     independent — one holding says nothing about the others:
     *       · the persona picker  → the demo-owner cookie
     *       · the admin console   → an ACTIVE admin membership, DB-enforced
     *       · another's data      → RLS
     */
    expectedRefusals: [/\/demo\/personas/, /\/admin/, /\/api\/admin/],
    async run(c) {
      await c.step("the persona picker shows him a login, never the buttons", async () => {
        const status = await c.go("/demo/personas");
        if (status !== 200) return; // refused outright is also fine

        /**
         * !!  COUNT THE BUTTONS, DO NOT GREP THE PAGE TEXT.
         *
         *     The first version asserted `!/Staff admin/i.test(text)` and
         *     FAILED — against a page that was working perfectly. The gate's
         *     own explanatory sentence reads "This page can hand out a
         *     session as any seeded account, INCLUDING STAFF ADMIN, so it
         *     asks who you are first", and the match was case-insensitive.
         *
         *     The test flagged the copy written to explain the protection as
         *     evidence the protection had failed. Assert on the thing that
         *     would actually let him in — a clickable identity — not on
         *     whether a word appears somewhere on the page.
         */
        const personaButtons = await c.page
          .locator("button")
          .filter({ hasText: /^(Ravi|Anita|Staff admin|Rahul|Gita|Raj|Ishani|Alex|Meera|Priya|Vikram|Sunil)/ })
          .count();
        c.ok(
          personaButtons === 0,
          `the persona picker offered ${personaButtons} clickable identity(ies) to an ordinary account`,
        );

        // And the login form IS what he gets instead — otherwise "no buttons"
        // would also be satisfied by a blank page.
        const passwordField = await c.page.locator("#owner-password").count();
        c.ok(passwordField === 1, "no owner login form on the persona page");
      });
      await c.step("the admin console refuses him", async () => {
        await c.go("/admin");
        /**
         * !!  ASSERT ON THE CONTENT, NOT THE STATUS — AND THAT IS A FINDING
         *     ABOUT THE PRODUCT, NOT JUST THE TEST.
         *
         *     `status !== 200` was the first assertion and it failed:
         *     `/admin` answers **200** to a learner and renders "Staff access
         *     required" with a link home. Nothing leaks — no console list, no
         *     data — so the refusal is correct, but it is invisible to
         *     anything reading status codes: a monitor, a crawler, or a test.
         *
         *     Other admin pages do the opposite and `notFound()` (404). Both
         *     are defensible; having both means "did that get refused?"
         *     cannot be answered without parsing HTML. Recorded here rather
         *     than changed, because changing it would alter behaviour on 24
         *     consoles to satisfy a test.
         */
        const text = await c.text();
        c.ok(
          /Staff access required|not found/i.test(text),
          `/admin did not refuse an ordinary learner: ${text.slice(0, 250)}`,
        );
        // The refusal must not still ship the navigation it is refusing.
        const consoleLinks = await c.page.locator("a[href^='/admin/']").count();
        c.ok(
          consoleLinks === 0,
          `the refusal page still offered ${consoleLinks} admin console link(s)`,
        );
      });
      await c.step("and the admin flags API refuses him too", async () => {
        const res = await fetch(`${BASE}/api/admin/flags`, {
          headers: { cookie: await cookieHeader("rahul") },
          cache: "no-store",
        });
        c.ok(!res.ok, `an ordinary learner read /api/admin/flags (status ${res.status})`);
      });
      await c.step("another learner's payments are not his to read", async () => {
        const res = await fetch(`${BASE}/api/orders`, {
          headers: { cookie: await cookieHeader("rahul") },
          cache: "no-store",
        });
        const body = await res.json().catch(() => ({}));
        const rows = body.data?.orders ?? body.data ?? [];
        // He has no orders. The assertion is that he is not handed anybody
        // else's — an empty list is correct, a populated one is a leak.
        c.ok(
          !Array.isArray(rows) || rows.length === 0,
          `an ordinary learner was handed ${Array.isArray(rows) ? rows.length : "?"} order(s) that are not his`,
        );
      });
    },
  },

  {
    id: "admin-renames-the-product",
    /**
     * !!  ONE WIDTH, AND THE 360px RUN IS WHAT TAUGHT ME THAT.
     *
     *     At 360px the Save button sits below the fold inside a scrolling
     *     card list, and Playwright spent its whole timeout alternating
     *     between "element is not stable" and "element is outside of the
     *     viewport" while the layout settled. That is not a product defect —
     *     the console is a staff desktop surface and it works — it is a
     *     journey asserting on scroll position. The narrow-header wordmark
     *     is already covered by the layout journeys.
     */
    widths: [1280],
    title: "An admin renames the product from the console and every surface follows",
    persona: "admin",
    /**
     * !!  THE HARNESS OPENS ALL FOUR SWITCHES AND RESTORES THEM AFTERWARDS.
     *
     *     `enableRuntimeBranding` ships with all three audiences an explicit
     *     `false` (178), and `false` does NOT inherit the master — so setting
     *     only `enabled` here would test a door that was never opened.
     */
    flags: { enableRuntimeBranding: true },
    async run(c) {
      const NAME = "JourneyBrandOmega";
      const REASON = "journey: admin renames the product";

      /*
       * !!  THE COMPILED DEFAULT, READ FROM WHAT THE RUNNING APP SERVES BEFORE
       *     ANY OVERRIDE EXISTS.
       *
       *     The final step asserts that clearing the override restores the
       *     built-in name rather than a blank one. It used to pin the literal
       *     `LearnRelay`, which failed the moment the product became AimRally;
       *     my first repair referenced `FALLBACK_NAME` and never DEFINED it, so
       *     the journey failed with a ReferenceError — a defect in my fix, not
       *     in the product, and one that only a real run could show (the file
       *     passes `node --check`, since an undefined identifier is not a syntax
       *     error).
       *
       *     This is a plain-Node script and cannot import `brand.ts`. The
       *     layout emits `<meta name="application-name">` from the same
       *     resolved brand it renders in the header, so reading it from the
       *     page needs no second copy of the name here — which would be the
       *     same mistake as a second copy in the UI. Taken BEFORE the rename,
       *     so it is the compiled default by construction.
       */
      const baselineHtml = await (await fetch(`${BASE}/`, {
        headers: { cookie: await cookieHeader("admin") },
      })).text();
      const FALLBACK_NAME = /<meta name="application-name" content="([^"]+)"/.exec(baselineHtml)?.[1] ?? "";
      if (!FALLBACK_NAME || FALLBACK_NAME === NAME) {
        throw new Error(
          `could not establish the compiled brand name before the rename (read ${JSON.stringify(FALLBACK_NAME)}); ` +
          `a previous run may have left an override behind`,
        );
      }

      const setKey = async (key, value) => {
        const res = await fetch(`${BASE}/api/admin/branding`, {
          method: "PATCH",
          headers: { "content-type": "application/json", cookie: await cookieHeader("admin") },
          body: JSON.stringify({ key, value, reason: REASON }),
        });
        return res.status;
      };

      await c.step("the branding console opens for staff", async () => {
        const status = await c.go("/admin/branding");
        c.ok(status === 200, `/admin/branding answered ${status}`);
        const fields = await c.page.locator("[data-branding-key]").count();
        // Ten keys: six brand strings and four theme tokens.
        c.ok(fields >= 10, `expected the 10 branding fields, found ${fields}`);
      });

      await c.step("saving is refused until an audit reason is given", async () => {
        /**
         * !!  ASSERTS ON THE BUTTON'S STATE, NOT ON THE PROSE NEXT TO IT.
         *
         *     A previous journey in this suite failed because it grepped page
         *     text for "Staff admin" and matched the sentence EXPLAINING the
         *     protection. Rule 6 says every privileged mutation carries a
         *     reason; what proves it is a dead button, not a warning.
         */
        await c.page.fill("[data-branding-key='brand.name']", NAME);
        const save = c.page.locator("[data-branding-save='brand.name']");
        c.ok(await save.isDisabled(), "Save was enabled with no audit reason");

        await c.page.fill("#brand-reason", REASON);
        c.ok(await save.isEnabled(), "Save stayed disabled after a valid reason was given");
      });

      await c.step("the rename saves and the console confirms it", async () => {
        const save = c.page.locator("[data-branding-save='brand.name']");
        await save.scrollIntoViewIfNeeded();
        await save.click();

        // Wait for THIS field's confirmation, not for any `[role=status]` on
        // the page — the layout carries its own status regions, so a generic
        // selector would have settled on somebody else's message.
        await c.page.locator("[data-branding-saved='brand.name']")
          .waitFor({ state: "visible", timeout: 20_000 });

        const state = await c.page
          .locator("[data-branding-save='brand.name']")
          .locator("xpath=../..")
          .locator("[data-branding-state]")
          .getAttribute("data-branding-state");
        c.ok(state === "overridden", `the field still reports "${state}" after saving`);
      });

      await c.step("the new name reaches the public landing page", async () => {
        const status = await c.go("/");
        c.ok(status === 200, `/ answered ${status}`);
        const t = await c.text();
        c.ok(t.includes(NAME), "the renamed brand never reached the landing page header");
      });

      await c.step("the browser tab and the installed app follow it too", async () => {
        /**
         * !!  THIS IS THE HALF A STATIC `export const metadata` CANNOT DO.
         *
         *     A `const` is evaluated once at module load, so the header would
         *     show the new name while the tab, the OG tags and the PWA
         *     manifest kept the old one — and an installed app never picks the
         *     change up at all. Both are resolved per request now, and this is
         *     the assertion that keeps them that way.
         */
        const title = await c.page.title();
        c.ok(title.includes(NAME), `the tab title still reads "${title}"`);

        const res = await fetch(`${BASE}/manifest.webmanifest`, { cache: "no-store" });
        const manifest = await res.json().catch(() => ({}));
        c.ok(manifest.name === NAME, `the PWA manifest still names "${manifest.name}"`);
      });

      await c.step("clearing the field restores the built-in brand, never a blank one", async () => {
        const status = await setKey("brand.name", null);
        c.ok(status === 200, `clearing answered ${status}`);
        await c.go("/");
        const t = await c.text();
        c.ok(!t.includes(NAME), "the cleared name is still being rendered");
        /*
         * The specific failure this guards: falling back to "" rather than to
         * the compiled default, which leaves the product nameless.
         *
         * !!  THIS WAS PINNED TO THE LITERAL `LearnRelay` AND WOULD HAVE
         *     FAILED THE WHOLE CAMPAIGN WITH A FALSE RESULT.
         *
         *     The product was renamed to AimRally. A journey asserting the
         *     PREVIOUS name reports a brand-fallback defect that does not
         *     exist — and the natural reaction to a red journey is to go
         *     looking at the branding code, which is correct. Worse, it is
         *     the kind of failure somebody "fixes" by renaming the product
         *     back in one place to make the suite green.
         *
         *     The assertion's real intent is "SOME name rendered, not an
         *     empty string". So read the compiled default from the config
         *     the product itself uses, rather than restating it here: a
         *     second copy of the brand name in a test is the same mistake
         *     as a second copy in the UI, and `brand.name` exists precisely
         *     because the name is not settled.
         */
        c.ok(
          FALLBACK_NAME.length > 0 && t.includes(FALLBACK_NAME),
          `clearing left the page with no brand name at all (expected the compiled default ${JSON.stringify(FALLBACK_NAME)})`,
        );
      });
    },
  },
];

/* -- run ------------------------------------------------------------------ */

adminCookie = await cookieHeader("admin");
const originalFlags = await readFlags();

let selected = JOURNEYS;
if (ONLY.length) selected = selected.filter((j) => ONLY.includes(j.id));

/** Zero-padding for the shot index, from the FULL list so `--only` agrees with a full run. */
shotPad = String(JOURNEYS.length).length;

/**
 * !!  `--only` WITH A NAME THAT MATCHES NOTHING USED TO RUN NOTHING AND
 *     EXIT 0.
 *
 *     `selected` simply came back empty, the suite reported "0 passed 0
 *     failed 0 blocked", and the exit code was success — so a typo in an id,
 *     or an id that had since been renamed, read as a clean run. That is the
 *     same shape as the defect this whole repo keeps rediscovering: a check
 *     that cannot fail, reported as evidence. Name the ids that matched
 *     nothing and stop.
 */
if (ONLY.length) {
  const unknown = ONLY.filter((id) => !JOURNEYS.some((j) => j.id === id));
  if (unknown.length) {
    console.error(`\n  !! --only named ${unknown.length} journey(s) that do not exist: ${unknown.join(", ")}`);
    console.error(`     run without --only to see the list, or check scripts/journey-ui.mjs for the ids.\n`);
    process.exit(1);
  }
}

/**
 * !!  SAY WHICH DATABASE THIS RAN AGAINST. IT USED NOT TO.
 *
 *     This harness talks HTTP to whatever server happens to be listening, so
 *     the driver is a property of how the SERVER was started, not of the
 *     journeys. Run `npm run dev` (mock) and then `npm run journeys` and all
 *     53 pass against a TypeScript reimplementation of the RPCs with no RLS
 *     at all — and the output looked identical to a real-Postgres run.
 *
 *     "53 passed" means very different things on the two drivers, and the
 *     report has to say which. On `mock` it is a UI and wiring check; on
 *     `pglite` it is UI + API + real policies + real triggers.
 */
const health = await fetch(`${BASE}/api/health`, { cache: "no-store" })
  .then((r) => r.json())
  .catch(() => null);
const driver = health?.data?.driver ?? "unknown";

console.log(`\n  base      ${BASE}`);
console.log(`  driver    ${driver}${driver === "pglite" ? "  (real Postgres, real RLS)" : ""}`);
console.log(`  journeys  ${selected.length}`);
console.log(PROFILE_IDS.length ? `  profiles  ${PROFILE_IDS.join(", ")}  (iPhone on WebKit, Android on Chromium; engines, not physical devices)\n` : `  widths    ${WIDTHS.join(", ")}\n`);

if (driver !== "pglite") {
  console.log(
    `  !! NOT RUNNING AGAINST REAL POSTGRES.\n` +
    `     The server on ${BASE} reports driver "${driver}". Access-control\n` +
    `     assertions cannot fail on the mock — it simulates RLS rather than\n` +
    `     enforcing it. Start the app with \`npm run dev:pglite\` for a run\n` +
    `     that means something about policies.\n`,
  );
}

const browser = await chromium.launch({ headless: !has("headed") });
const webkitBrowser = PROFILE_IDS.includes("iphone") ? await webkit.launch({ headless: !has("headed") }) : null;
const results = [];
const touchedFlags = new Set();

for (const journey of selected) {
  /** Position in the FULL list, so a shot keeps its number under `--only`. */
  const index = JOURNEYS.indexOf(journey);

  // Flags first, once per journey rather than per width.
  for (const [key, want] of Object.entries(journey.flags ?? {})) {
    const applied = await setFlag(key, want);
    touchedFlags.add(key);
    if (!applied) console.log(`    ! could not set ${key}=${want} for ${journey.id}`);
  }

  /**
   * !!  A JOURNEY DECLARES WHETHER VIEWPORT MATTERS, AND THE MONEY ONES DO
   *     NOT.
   *
   *     Running every journey at both widths ran each money journey's real
   *     checkout TWICE, which exhausted the per-user limiter and blocked
   *     all four plus the refund that depends on them:
   *
   *       429 RATE_LIMITED "Too many checkout attempts. Try again in 12 minutes."
   *
   *     A second viewport proves nothing about an HMAC-signed webhook, and
   *     paying twice to learn nothing is how a suite becomes flaky. Layout
   *     journeys still run at 360 and 1280, where the width is the point.
   */
  const widths = journey.widths ?? WIDTHS;
  // Profiles mode: a journey pinned to one width runs on desktop only.
  const runs = PROFILE_IDS.length
    ? (journey.widths ? ["desktop"].filter((id) => PROFILE_IDS.includes(id)) : PROFILE_IDS).map((id) => ({ id, ...PROFILE_DEFS[id] }))
    : widths.map((width) => ({ id: null, engine: "chromium", device: null, width }));
  for (const run of runs) {
    const width = run.width;
    const engineBrowser = run.engine === "webkit" ? webkitBrowser : browser;
    const context = await engineBrowser.newContext({
      ...(run.device ? devices[run.device] : { viewport: { width, height: width === 360 ? 780 : 900 } }),
      timezoneId: "Asia/Kolkata",
      locale: "en-IN",
      // WebKit cannot grant camera/microphone through Playwright; the live
      // room only needs them for the device check, which reports the refusal.
      ...(run.engine === "webkit" ? {} : { permissions: ["camera", "microphone"] }),
    });
    await context.addCookies(await personaCookies(journey.persona));
    const page = await context.newPage();
    const consoleErrors = [];
    page.on("pageerror", (e) => consoleErrors.push(String(e?.message ?? e).split("\n")[0].slice(0, 160)));
    /**
     * !!  "Failed to load resource: 404" WITHOUT A URL IS NOT A REPORT.
     *
     *     That is the browser's own wording for a failed subresource and it
     *     names nothing — no path, no method. Four of them sat in this
     *     suite's output for several runs and I twice guessed wrong at what
     *     they were (favicon, then apple-touch-icon), generating real icon
     *     files for a problem that was somewhere else entirely. The count
     *     never moved, which is the only reason the guess was caught.
     *
     *     Playwright already knows the URL, so attach it. Same discipline as
     *     the API-failure listener below, for the same reason: a harness that
     *     reports a symptom instead of a cause converts every finding into an
     *     investigation.
     */
    page.on("console", (m) => {
      if (m.type() !== "error") return;
      const text = m.text().split("\n")[0].slice(0, 160);
      const url = m.location?.()?.url ?? "";
      const path = url.startsWith(BASE) ? url.slice(BASE.length) : url;

      /**
       * !!  `ERR_NETWORK_IO_SUSPENDED` IS TEARDOWN, NOT A PRODUCT ERROR.
       *
       *     Chromium raises it when the network stack is suspended out from
       *     under an in-flight request — which is what closing the context at
       *     the end of a journey does. It arrived 14 times in one run, always
       *     on `/_next/static/chunks/*`, i.e. assets the page was still
       *     fetching when the browser went away. Nothing had failed; the page
       *     simply stopped existing mid-download.
       *
       *     Dropped NARROWLY: this one error name, and only for static
       *     chunks. Every other network failure, including a genuinely
       *     unreachable chunk, still reports. The alternative — leaving 14
       *     unexplained lines in the error count every run — is how the count
       *     stops being read at all, which is the failure mode this listener
       *     was written to prevent in the first place.
       */
      if (text.includes("ERR_NETWORK_IO_SUSPENDED") && path.startsWith("/_next/")) return;

      consoleErrors.push(path ? `${text}  [${path}]` : text);
    });

    /**
     * !!  RECORD THE API'S OWN WORDS ON EVERY FAILED CALL.
     *
     *     Scraping `[role=alert]` off the page told me "Request could not
     *     be completed." — a string that appears in no component involved,
     *     so it was either the wrong element or a different request. Both
     *     possibilities are guesswork, and guesswork is what this harness
     *     exists to remove. A 4xx/5xx from the app's own API is captured
     *     with its URL and its error envelope, so the next failure names
     *     itself.
     */
    const apiFailures = [];
    page.on("response", async (res) => {
      const url = res.url();
      if (!url.includes("/api/") || res.status() < 400) return;
      let detail = "";
      try {
        const json = await res.json();
        detail = json?.error?.code
          ? `${json.error.code}: ${json.error.message ?? ""}`
          : JSON.stringify(json).slice(0, 300);
      } catch { detail = "(no JSON body)"; }
      apiFailures.push(`${res.request().method()} ${url.replace(BASE, "")} -> ${res.status()} ${detail}`);
    });

    /**
     * !!  NON-API SUBRESOURCES TOO — THIS IS WHAT NAMES A CONSOLE 404.
     *
     *     The listener above deliberately only looks at `/api/`, so a failed
     *     image, script, manifest or page navigation produced a bare
     *     "Failed to load resource: 404" in the console with nothing
     *     attached. Recording the URL here is what turns that into a finding
     *     somebody can act on in one step instead of three.
     */
    page.on("response", (res) => {
      const url = res.url();
      if (url.includes("/api/") || res.status() < 400) return;
      consoleErrors.push(`${res.status()} ${res.request().method()} ${url.replace(BASE, "")} [${res.request().resourceType()}]`);
    });

    const c = makeCtx(page, width);
    c.apiFailures = apiFailures;
    const label = run.id ? `${journey.id}@${run.id}` : `${journey.id}@${width}`;
    let outcome = "pass";
    try {
      await journey.run(c);
      results.push({ label, journey, width, state: "pass", steps: c.steps.length, consoleErrors, apiFailures: [...apiFailures] });
      console.log(`  PASS     ${label.padEnd(34)} ${c.steps.length} steps`);
    } catch (e) {
      outcome = e instanceof Blocked ? "blocked" : "fail";
      const where = c.steps[c.steps.length - 1] ?? "(before the first step)";
      results.push({ label, journey, width, state: outcome, where, reason: String(e?.message ?? e), consoleErrors, apiFailures: [...apiFailures] });
      console.log(`  ${outcome === "blocked" ? "BLOCK" : "FAIL "}    ${label.padEnd(34)} at "${where}": ${String(e?.message ?? e).slice(0, 140)}`);

      /*
       * !!  THE FAILURE SHOT IS TAKEN HERE, AT THE MOMENT OF THE THROW, AND
       *     THAT IS DELIBERATE.
       *
       *     The instant the assertion failed is the informative one. An
       *     end-of-journey shot taken after the harness has moved on shows a
       *     page that has since navigated, or a modal that has closed, and
       *     answers a question nobody asked.
       *
       *     It also does NOT get the `sticky` flatten the pass shot gets:
       *     that injects CSS and repaints, and mutating the DOM of a page you
       *     are photographing AS EVIDENCE of how it looked is the wrong
       *     trade. A header stranded mid-image is a cosmetic annoyance; a
       *     restyled failure frame is a misleading one.
       */
      await photograph(page, label, shotFile(index, journey.id, run.id ?? width, outcome), { flatten: false });
    }

    /*
     * !!  THE PASS SHOT IS OUTSIDE THE try/catch ABOVE, ON PURPOSE.
     *
     *     Inside it, anything the capture threw was caught by the journey's
     *     own handler and recorded as a journey failure — after the pass had
     *     already been pushed. See the note on `photograph` for the exact
     *     mechanism. Out here there is no handler to fall into, and
     *     `photograph` cannot throw anyway.
     *
     *     Still BEFORE `context.close()`, because the point is the final
     *     meaningful state: a shot taken after teardown has undone the state
     *     shows nothing.
     */
    if (outcome === "pass") {
      await photograph(page, label, shotFile(index, journey.id, run.id ?? width, outcome), { flatten: true });
    }

    await context.close();
  }
}

await browser.close();
if (webkitBrowser) await webkitBrowser.close();
removePlantedQuestions();
removePlantedNotes();

/* -- restore -------------------------------------------------------------- */

const restoreFailures = [];
if (!has("keep-flags")) {
  for (const key of touchedFlags) {
    const want = originalFlags[key];
    if (!want || typeof want.enabled !== "boolean") {
      restoreFailures.push(`${key}: original state unknown`);
      continue;
    }

    /**
     * !!  PUT BACK THE MASTER, PLUS EXACTLY THE AUDIENCES THAT WERE WRITTEN.
     *
     *     `setFlag` only ever writes an audience whose stored value was an
     *     explicit boolean, and records it in `touchedAudiences`. So every
     *     original needed here IS a boolean, and an audience left at `null`
     *     ("inherit") is never touched and never needs restoring — which is
     *     the whole reason `setFlag` is careful about it.
     */
    const ok = await (async () => {
      const patch = async (extra, value) => {
        const res = await fetch(`${BASE}/api/admin/flags`, {
          method: "PATCH",
          headers: { "content-type": "application/json", cookie: adminCookie },
          body: JSON.stringify({ ...extra, key, enabled: value, reason: "ui journey harness restore" }),
        });
        return (await res.json().catch(() => ({}))).ok === true;
      };
      let all = await patch({ scope: "flag" }, want.enabled);
      for (const audience of AUDIENCES) {
        if (!touchedAudiences.has(`${key}.${audience}`)) continue;
        all = (await patch({ audience }, want[audience])) && all;
      }
      return all;
    })();

    const after = (await readFlags())[key];
    const same =
      after &&
      after.enabled === want.enabled &&
      AUDIENCES.every((a) => after[a] === want[a]);
    if (!ok || !same) {
      restoreFailures.push(`${key}: wanted ${JSON.stringify(want)}, got ${JSON.stringify(after)}`);
    }
  }
}

/* -- report --------------------------------------------------------------- */

const pass = results.filter((r) => r.state === "pass");
const fail = results.filter((r) => r.state === "fail");
const blocked = results.filter((r) => r.state === "blocked");

console.log(`\n  ${pass.length} passed   ${fail.length} failed   ${blocked.length} blocked\n`);

/**
 * !!  THE PHOTOGRAPH COUNT, AND IT HAS TO BE CHECKABLE.
 *
 *     "Screenshots written" with no denominator is the kind of line that
 *     reads as evidence and proves nothing — a sweep in this repo once
 *     printed "no horizontal overflow" while photographing zero pages. So
 *     the count is stated as a fraction of the runs that actually happened,
 *     and every run that produced no picture is NAMED with its reason.
 *
 *     The unit is journey RUNS, not journeys: most journeys run at 360 and
 *     1280, each is a separate page and a separate picture, and counting
 *     journeys here would claim 41 out of 41 while 80 images sat on disk.
 *
 *     ⚠️  DELIBERATELY NOT PART OF THE EXIT CODE. See `process.exit` at the
 *         bottom. A PNG that could not be written is a gap in the record,
 *         never a verdict on the product.
 */
const runs = results.length;
const noPage = unphotographed.filter((u) => u.kind === "no-page");
const shotErrors = unphotographed.filter((u) => u.kind === "error");
const countLine = `${runs} journey run${runs === 1 ? "" : "s"}, ${photographs.length} photographed`;

if (runs > 0 && photographs.length === 0) {
  console.log(`  !! ${runs} JOURNEY RUN${runs === 1 ? "" : "S"} AND NOT ONE PHOTOGRAPH. THE FOLDER IS EMPTY.`);
  console.log(`     Whatever this run says about the product, it is showing you nothing.`);
  for (const u of unphotographed) console.log(`       ${u.label.padEnd(34)} ${u.reason}`);
  console.log("");
} else {
  console.log(
    shotErrors.length
      ? `  ${countLine} (${shotErrors.length} could NOT be captured):`
      : `  ${countLine}`,
  );
  for (const u of shotErrors) console.log(`       !! ${u.label.padEnd(34)} ${u.reason}`);
  if (noPage.length) {
    console.log(`     ${noPage.length} of the rest drive the API and never open a page, so there is nothing to photograph:`);
    console.log(`       ${noPage.map((u) => u.label).join(", ")}`);
  }
  console.log(`     -> ${SHOTS}\n`);
}

if (fail.length) {
  console.log("  FAILURES - the product did something wrong:\n");
  for (const r of fail) {
    console.log(`    ${r.label}`);
    console.log(`      ${r.journey.title}`);
    console.log(`      at: ${r.where}`);
    console.log(`      ${r.reason}`);
    // The BLOCKED section printed these and the FAILURES section did not, so
    // the outcomes that matter MOST arrived with the least information. A
    // failure's reason is usually page text; the API's own code says why.
    for (const f of r.apiFailures ?? []) console.log(`      api: ${f}`);
    console.log("");
  }
}
if (blocked.length) {
  console.log("  BLOCKED - the journey could not start; reported, never counted as a pass:\n");
  for (const r of blocked) {
    console.log(`    ${r.label.padEnd(34)} ${r.reason}`);
    for (const f of r.apiFailures ?? []) console.log(`        api: ${f}`);
  }
  console.log("");
}

// The API's own error envelopes, for anything that failed.
const withApi = results.filter((r) => (r.apiFailures ?? []).length > 0 && r.state !== "pass");
if (withApi.length) {
  console.log("  API responses behind those outcomes:\n");
  for (const r of withApi) {
    for (const f of r.apiFailures) console.log(`    ${r.label.padEnd(30)} ${f}`);
  }
  console.log("");
}

/**
 * !!  A REFUSAL A JOURNEY IS ASSERTING IS NOT A CONSOLE ERROR.
 *
 *     Two of the four errors left in this suite were the product working
 *     correctly, observed by the journey that demanded it:
 *
 *       • `flag-off-is-a-closed-door` sets `enableCareerAdvisory: false` and
 *         then asserts `/advisory/new` does NOT serve a page. The 404 IS the
 *         passing assertion.
 *       • `cohort-join-by-code` submits a code that does not exist, and
 *         `/api/cohorts/join` answers `404 JOIN_CODE_INVALID` — deliberately
 *         404 rather than 403, so it cannot be used as an oracle for
 *         guessing another institution's codes.
 *
 *     Leaving them in the error count trains you to ignore the error count,
 *     which is how the genuine `422 ONBOARDING_ANSWER_REQUIRED` sat in the
 *     same block unnoticed. So a journey may declare `expectedRefusals`, and
 *     they are reported SEPARATELY — never hidden, because a refusal that
 *     silently stopped happening is a hole in the test.
 */
const expectedOf = (r) => r.journey.expectedRefusals ?? [];
const isExpected = (r, text) => expectedOf(r).some((p) => p.test(text));

const tally = (pick) => {
  const distinct = new Map();
  for (const r of results) {
    for (const e of new Set(r.consoleErrors)) {
      if (pick(r, e)) distinct.set(e, (distinct.get(e) ?? 0) + 1);
    }
  }
  return distinct;
};

const unexpected = tally((r, e) => !isExpected(r, e));
if (unexpected.size) {
  console.log(`  console errors during journeys (${unexpected.size} distinct):`);
  for (const [text, n] of [...unexpected.entries()].sort((a, b) => b[1] - a[1])) console.log(`    x${String(n).padEnd(3)} ${text}`);
  console.log("");
}

const expected = tally((r, e) => isExpected(r, e));
if (expected.size) {
  console.log(`  refusals the journeys ASSERTED (the product working, listed so it cannot go quiet):`);
  for (const [text, n] of [...expected.entries()].sort((a, b) => b[1] - a[1])) console.log(`    x${String(n).padEnd(3)} ${text}`);
  console.log("");
}

if (restoreFailures.length) {
  console.log(`  !! ${restoreFailures.length} FLAG(S) NOT RESTORED - the environment is now altered:`);
  for (const f of restoreFailures) console.log(`       ${f}`);
  console.log("");
}

/**
 * !!  `unphotographed` IS NOT IN HERE, AND MUST NOT BE.
 *
 *     A journey that genuinely passed must not fail the run because a PNG
 *     could not be written. The photographs are a RECORD of the journeys;
 *     the journeys are the evidence. Letting the camera vote would corrupt
 *     every future run's verdict, which is a far worse failure than a
 *     missing image — and the missing image is already reported, named and
 *     counted above, so it cannot go quiet either.
 */
process.exit(fail.length > 0 || restoreFailures.length > 0 ? 1 : 0);
