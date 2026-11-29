#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  probe-owner-s3-s10-existing — THE OWNER'S S3 AND S10 CASES THAT ALREADY
 *  HAVE A CHECK, EXECUTED AND JUDGED AGAINST THE OWNER'S OWN WORDING
 * ═══════════════════════════════════════════════════════════════════════
 *  S3-campaign-acquisition-138 (the consolidated acceptance suite, 3 Oct)
 *  and S10-external-provenance-15 ("every externally discovered lead …").
 *  Only the cases whose checks exist (LeadOps, Promote, the recommendation
 *  eval, calls isolation, the wider network, mentor links). The cases that
 *  need the multilingual demand-signals feature (235) are written by that
 *  feature's own probe, and the rest by their owners — this file writes NO
 *  row for them (see MINE below).
 *
 *  What it runs, every time:
 *    1. the vitest files named in tests/owner-cases/cases.json `coveredBy`
 *       (one run, JSON reporter) — they boot their own process / PGlite and
 *       read none of this server's flags, so their OFF and ON are one run;
 *    2. the 65-case recommendation evaluation (RUN_REC_EVAL=1), whose two
 *       modes ARE the related flag: classic = `enableHyperPersonal…` OFF,
 *       hyper = ON;
 *    3. scripts/probe-promote-channels.mjs against THIS server twice — with
 *       the new-feature flags (demand signals, promote connections, any
 *       `enableAi*`) OFF, then ON — in a scratch cwd, so its cards never
 *       overwrite the Promote suite's own evidence;
 *    4. a search call with those flags OFF and ON (#80: the AI layer down
 *       must not stop search).
 *  Then one evidence card per case (scripts/lib/evidence-card.mjs) with the
 *  real page at 390 and 1280, and one row per case in
 *    reports/owner-suites/S3-campaign-acquisition-138.existing.json
 *    reports/owner-suites/S10-external-provenance-15.existing.json
 *  written incrementally. Every flag it touches is restored in `finally`.
 *
 *  ⚠️  A PASSING CHECK IS NOT A PASSING CASE. Each case also carries the
 *      judgement of the owner's ORIGINAL pass condition: where the check
 *      proves less than the owner wrote, the result is `updated` (or `fail`
 *      where the product does the opposite), never `pass`.
 *
 *  usage:  node scripts/probe-owner-s3-s10-existing.mjs <baseUrl> [--skip-eval] [--skip-promote]
 *  exit:   0 no case failed · 1 a case failed · 2 could not run
 *  LOCAL DRIVERS ONLY (it flips flags and the Promote probe writes rows).
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { CannotRun, createEvidence } from "./lib/evidence-card.mjs";
import { flagSwitch } from "./lib/flag-switch.mjs";
import { cookieHeader, cookiesFor, driverOf } from "./lib/session.mjs";

const argv = process.argv.slice(2);
const BASE = (argv.find((a) => !a.startsWith("--")) ?? process.env.BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const SKIP_EVAL = argv.includes("--skip-eval");
const SKIP_PROMOTE = argv.includes("--skip-promote");
/** `--reuse` (all) or `--reuse=promote,eval,vitest`: take a step's saved
 *  output from the last run in OUT instead of re-running it
 *  (vitest-results.json, rec-eval-results.json, a COMPLETED
 *  promote-probe-<phase>.log). For finishing an interrupted run; every card
 *  says which outputs were reused. A full registry run never passes it — and
 *  after a product fix, leave `vitest` out so the fix's tests actually run. */
const reuseArg = argv.find((a) => a === "--reuse" || a.startsWith("--reuse="));
const REUSE_SET = reuseArg === "--reuse" ? new Set(["vitest", "eval", "promote"]) : new Set((reuseArg?.split("=")[1] ?? "").split(",").filter(Boolean));
const ROOT = process.cwd();
const RUN = Date.now().toString(36);
const WORK = join(tmpdir(), `owner-s3-s10-${RUN}`);
const OUT = resolve("screenshots", "owner-cases", "s3-s10-existing");
const S3 = "S3-campaign-acquisition-138";
const S10 = "S10-external-provenance-15";
const REPORT = { [S3]: resolve("reports", "owner-suites", `${S3}.existing.json`), [S10]: resolve("reports", "owner-suites", `${S10}.existing.json`) };
const ORGANISER = "rahul";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(WORK, { recursive: true });
mkdirSync(resolve("reports", "owner-suites"), { recursive: true });

/* ── the cases this file owns, the owner's pass condition, and the judgement ─
 *  J: P = the check proves the owner's wording · U = proves less (updated) ·
 *  F = the product does not do what the owner wrote. `page` picks the shot.  */
const C = (suite, id, page, j, owner, why) => ({ suite, id: String(id), page, j, owner, why });
const MINE = [
  C(S3, 19, "sales", "U", "Public post 'Need JEE physics help' -> candidate found with source, date, post link and relevance reason.", "LeadOps finds and scores public posts with labelled reasons (pipeline tested with stubbed connectors), but the Reddit connector itself is untested and relevance is to exam tracks, not to a campaign."),
  C(S3, 20, "sales", "U", "Comment asks for Python mentor -> extracted as potential learner lead.", "A YouTube comments connector exists (one video per source, enforced); extracting a comment into a lead is not tested."),
  C(S3, 21, "sales", "U", "Public profile 'Available for weekend NEET Biology mentoring' -> identified as potential mentor with correct domain.", "Offer-to-teach intent and the NEET track are detected from text at unit level only; no end-to-end mentor lead."),
  C(S3, 22, "sales", "U", "Relevant post from 18 months ago -> lower rank than an equally relevant post from yesterday.", "Recency is a monotonic step in the lead score; two equal posts of different ages are never ranked against each other."),
  C(S3, 23, "sales", "U", "'Looking for mentor now' vs 'Interesting topic' -> explicit seeker ranks materially higher.", "Explicit intent scores above chatter per component; no ranked comparison of two leads."),
  C(S3, 25, "sales", "U", "Same person found from multiple public posts -> one lead profile, multiple source/evidence records.", "Signals dedupe on stable keys and people merge on email/phone only; no test shows one lead holding several evidence rows."),
  C(S3, 26, "sales", "U", "Two 'Rahul Sharma' accounts on different platforms -> not merged solely on name.", "Only an email or phone can merge two people (migration 215), so a name alone cannot; there is no two-'Rahul Sharma' fixture."),
  C(S3, 27, "sales", "P", "Public email in a public professional profile -> contact stored with exact source/provenance.", "Every stored contact route carries its basis, and a route with no stated basis is dropped rather than defaulted."),
  C(S3, 28, "sales", "U", "Relevant post, no public contact -> lead still shown with original platform/post; no fabricated phone/email.", "No contact is invented from a handle; that the lead is still shown with its original post is not asserted."),
  C(S3, 29, "pool", "U", "Public JEE Physics group -> surfaced as a potential outreach channel.", "Places are curated by staff, not discovered; a matching place is listed for the pool (B7). No Facebook-kind fixture."),
  // S3 #30 moved to scripts/probe-promote-insights.mjs: 246 built the
  // activity assessment, and that probe executes it through the real panel.
  C(S3, 31, "pool", "U", "Subject-specific subreddit -> recommended when campaign relevance is high.", "A Reddit place is listed for a matching pool; places are filtered by track and language, never scored for campaign relevance."),
  C(S3, 33, "pool", "P", "Hindi JEE campaign; Hindi-heavy community -> higher rank than a comparable English-only community.", "The pool's own language is ordered first, then any-language; an English-only place is hidden from a Hindi pool unless All languages is on."),
  C(S3, 36, "pool", "U", "Private/restricted group -> shows 'Request to join / admin permission required'; does not bypass access.", "'Requested' is recorded (C13) and no bypass control exists (G30); the join-mode label shown to the organiser is not asserted."),
  C(S3, 39, "admin", "U", "Add a new approved forum/RSS/API connector -> usable without changing campaign ranking code.", "A new Promote place is data and is listed without code changes; a new LeadOps connector TYPE (forum/RSS/API) still needs code."),
  C(S3, 40, "admin", "P", "User adds subreddit/video/channel under an approved connector -> available after required validation.", "Suggestion -> pending -> staff approval -> listed (E23, A3, E25)."),
  C(S3, 41, "admin", "P", "Organizer submits a new education site -> enters review, not arbitrary scraping.", "A submission is a pending suggestion that nobody else sees until reviewed (E23, E24); nothing is fetched."),
  C(S3, 42, "sales", "U", "Admin pauses a source -> no new scans; existing evidence remains auditable.", "A paused source is never queued or scanned; no check that its existing evidence stays auditable."),
  C(S3, 43, "sales", "U", "Toggle source off/on -> queries, video IDs and connector config remain intact.", "Postgres keeps the stored config when a source is switched off with config omitted (218/220); the repository/toggle call path and switching back on are not driven."),
  C(S3, 45, "sales", "U", "Rate limit reached -> backoff/retry without hammering the source or failing the whole campaign.", "A 429 fails only that source and claims stop after five; no backoff timing is asserted."),
  C(S3, 46, "sales", "P", "Reddit unavailable -> YouTube/Telegram/other sources still return results.", "One failing source keeps the others' leads and does not fail the run."),
  C(S3, 47, "sales", "U", "WhatsApp inbound source -> shown under listening/inbound, not treated as a searchable web source.", "The registry classifies inbound/unknown kinds as listening, never searchable; the /sales/sources grouping itself is not asserted (the staff sign-in has no test credential)."),
  C(S3, 48, "sales", "P", "Search across 5 sources -> per-source success/failure/count recorded independently.", "Fixed in 243: each run stores one result per source (status, found, new, already known, refused, error) in lead_ingestion_runs.source_results, listed per source under each run on /sales/sources. Proven by runExecution.test.ts 'records each source's counts on the run (243 · S3 #48)' and 243's in-chain proof."),
  C(S3, 49, "search", "E", "User usually studies Java but searches French -> French results dominate the current session.", ""),
  C(S3, 50, "search", "E", "User changed goal from JEE to Data Analytics -> recommendation mix shifts toward analytics.", ""),
  C(S3, 51, "search", "U", "User saves React courses -> relevant React content gets a moderate positive boost.", "Saves are graded together with opens and a join (eval #19); a save alone is not isolated."),
  C(S3, 52, "search", "U", "User joins a Python interview campaign -> similar opportunities get a stronger positive signal.", "A join is graded inside the combined behaviour case (eval #19); a join alone is not isolated."),
  C(S3, 53, "search", "E", "Beginner course completed -> intermediate/next-step content rises.", ""),
  C(S3, 54, "search", "E", "User marks a class irrelevant -> similar class family reduced.", ""),
  C(S3, 58, "search", "E", "Coding learner searches spoken English -> session reflects it without rewriting the profile.", ""),
  C(S3, 59, "search", "E", "Popular generic course vs niche exact match -> exact personalised match ranks higher.", ""),
  C(S3, 60, "search", "E", "User mainly studies Python -> a small number of related SQL/data opportunities can appear.", ""),
  C(S3, 61, "search", "U", "User repeatedly rejects SQL exploration -> exploration toward SQL decreases.", "Graded with the explicit 'explore outside my field = off' switch (eval #27); repeated rejections are not modelled."),
  C(S3, 62, "search", "E", "Qualified new mentor with zero bookings -> controlled exposure, not permanent invisibility.", ""),
  C(S3, 63, "search", "E", "Python mentor vs Python campaign -> strong match.", ""),
  C(S3, 64, "search", "E", "Biology mentor vs Python campaign -> strongly suppressed.", ""),
  C(S3, 65, "search", "E", "Self-claimed AI vs verified AI evidence -> verified mentor ranks higher.", ""),
  C(S3, 69, "search", "E", "High completion/ratings vs poor outcomes -> quality affects rank after domain fit.", ""),
  C(S3, 70, "search", "E", "Mentor opens every opportunity -> raw activity alone does not cause universal top ranking.", ""),
  C(S3, 71, "search", "E", "'Product analytics interview clinic' for 'SQL analytics interview help' -> relevance recognised.", ""),
  C(S3, 72, "search", "E", "Java programming vs Java tourism -> wrong-domain result rejected.", ""),
  C(S3, 75, "search", "E", "Candidate has no certificate -> explanation cannot claim a certificate.", ""),
  C(S3, 76, "search", "E", "'Hindi ✓ Weekend ✓' shown -> every claim traceable to stored facts/evidence.", ""),
  C(S3, 80, "search", "E", "Gemini/DeepSeek/Kimi/etc. unavailable -> core search/recommendation still functions.", ""),
  C(S3, 82, "search", "U", "Simple exact search -> external AI not called unnecessarily.", "eval #42 grades it PASS BY ABSENCE; an AI layer (src/lib/ai, enableAi* flags) now exists in the tree and no check observes whether a simple search calls it."),
  C(S3, 84, "search", "E", "'Basic algebra tutor' -> no unnecessary real-time web search.", ""),
  C(S3, 88, "pool", "U", "Relevant Facebook group found -> status = Discovered.", "A listed place starts with no status (C19); there is no explicit 'Discovered' state."),
  C(S3, 89, "pool", "P", "Organizer requests to join -> status = Access requested.", "'Requested' is recorded with its time (C13)."),
  C(S3, 90, "pool", "U", "Group admin allows posting -> status = Approved for outreach.", "'Joined' records that the organiser got in (C14); there is no separate 'Approved for outreach' state."),
  C(S3, 91, "pool", "U", "Admin rejects -> status recorded; no automated repost attempts.", "No automated posting exists (G30), so nothing reposts; recording a 'declined' outcome is not asserted."),
  C(S3, 92, "pool", "P", "Organizer shares campaign -> source/channel attribution stored.", "The copied link carries ?src=<place> (C15); 'Posted' is recorded with its time (C17)."),
  C(S3, 93, "pool", "P", "Learner joins via a shared link -> conversion credited to the proper source/campaign.", "A visit through ?src= is recorded and a later join is attributed (Postgres every run; the probe on a first run)."),
  C(S3, 96, "sales", "U", "'Need mentor this week' posted yesterday -> high score.", "Score bands and the intent/recency components are unit-tested; no end-to-end recent explicit lead is shown landing in 'high'."),
  C(S3, 97, "sales", "U", "'Nice content' 9 months ago -> low score.", "Component level only; no ranked comparison of an old vague comment against a fresh one."),
  C(S3, 98, "sales", "P", "Domain + language + urgency, exact fit -> score increases appropriately.", "Fixed in leadops-v2: 'Writes in the class's language' (up to 6 points) compares the post's detected language with the languages the source's classes are taught in (config.languages); it only adds, and plays no part when none is declared. Track fit, intent and recency still raise the score. Proven by scoring.test.ts 'language fit only raises the score' and runStatus.test.ts 'language fit'."),
  C(S3, 99, "sales", "P", "Relevant but no public contact -> relevance can be high; contactability scored separately.", "Contactability is its own component and is shown even when it contributed nothing."),
  C(S3, 100, "sales", "U", "87% lead -> UI shows reasons, not an unexplained number.", "Every stored score carries labelled reasons (rendered by /sales/[id] ScoreBreakdown); the UI rendering is not asserted."),
  C(S3, 102, "sales", "U", "Lead says 'do not contact' -> outreach becomes blocked/suppressed.", "A suppressed lead scores zero and the suppression is recorded with its operator; blocking of outreach actions is not asserted."),
  C(S3, 103, "pool", "U", "User not a member of a private group -> no bypass/scraping of private content.", "Organisers are offered no scrape/import control (G30); nothing tests that LeadOps connectors cannot read private groups."),
  C(S3, 104, "pool", "U", "Login-wall site, credentials not authorised -> no attempt to circumvent access.", "No sign-in-elsewhere control exists (G30); connector behaviour at a login wall is not tested."),
  C(S3, 105, "sales", "U", "Profile does not expose a number -> no inference of a private number from unrelated sources.", "Routes without a stated basis are dropped and a handle never becomes a number; inference from unrelated sources is not tested."),
  C(S3, 106, "sales", "U", "Public professional email -> can be stored with provenance.", "An accounted public route is kept with its basis; no public-business-email fixture specifically."),
  C(S3, 107, "pool", "U", "Campaign A organiser cannot see Campaign B's private lead notes.", "Organisers are isolated per pool in Postgres; organisers have no lead notes, so the case's subject does not exist yet."),
  C(S3, 109, "sales", "U", "Sales employee edits a lead -> actor/date/change recorded.", "Assignment and source edits are audited with the operator; other lead edits are not covered."),
  C(S3, 110, "sales", "U", "Lead opts out -> all automated outreach blocked.", "The suppression is recorded and the lead scores zero; nothing asserts that outreach is blocked."),
  C(S3, 111, "sales", "P", "Call is recorded -> stored/linked only where consent/legal basis is recorded.", "A LeadOps recording with no captured consent is refused; in-app calls record nothing."),
  C(S3, 113, "pool", "P", "Reddit post leads a visitor to the campaign -> source attribution present.", "A ?src= arrival is recorded for that place (G33, Postgres)."),
  C(S3, 114, "pool", "P", "Visitor joins the pool -> join attributed.", "A later join is attributed to the place (H34, Postgres)."),
  C(S3, 121, "sales", "U", "Reddit times out -> other sources continue.", "Proven for a thrown error (a 429) on one source; no test drives an actual timeout."),
  C(S3, 122, "sales", "P", "YouTube key invalid -> source marked failed with an actionable admin error.", "Fixed in 243: the source itself is marked failed (last_status, last_failure_kind = credential) with an action naming the setting to fix (YOUTUBE_API_KEY in the server environment), shown on its card; a later success clears it. Proven by runExecution.test.ts 'marks a source that failed on its credential with a kind and an action (243 · S3 #122)' and 243's in-chain proof."),
  C(S3, 123, "sales", "P", "3 of 5 sources succeed -> run status reflects partial success, not 'all successful'.", "Fixed in 243: a run where some sources failed is stored as 'partial' and shown as 'Partly successful: N of M sources failed' — never 'success', and never 'failed'. Proven by runExecution.test.ts 'keeps the working source's leads and NAMES the failing one' (asserts partial), runStatus.test.ts and 243's in-chain proof."),
  C(S3, 124, "sales", "U", "Same scan triggered twice -> no duplicate leads/posts.", "Signals dedupe on stable keys, a queued run is claimed exactly once, 'posted twice' keeps one row; no end-to-end double-triggered scan."),
  C(S3, 125, "sales", "U", "YouTube paginated scan restarts -> correct per-video/per-source cursor resumes.", "Cursors advance only for sources that returned one; a restart resuming from the saved cursor is not driven."),
  C(S3, 126, "sales", "U", "Worker crashes halfway -> safe retry without duplicated conversions/evidence.", "A run a dead worker left is re-claimed and a live worker's is not; no check for duplicated evidence after a retry."),
  C(S3, 132, "pool", "U", "User can see a concise relevance explanation.", "LeadOps scores always carry reasons; Promote place cards show no relevance explanation; no UI check exists."),
  C(S3, 133, "pool", "U", "One click opens/identifies the original public evidence where permitted.", "One click opens a Promote place's real address (B11); LeadOps and wider-network evidence links are not asserted."),
  C(S3, 135, "pool", "U", "'Request access', 'Awaiting approval', 'Approved' visually distinct.", "Each status has its own data-status and button; visual distinctness is not asserted."),
  C(S3, 136, "sales", "U", "Loading shows scanning/queued/running, not fake completion counts.", "Runs have real queued/running/success/failed states in Postgres; the UI's loading state is not checked."),
  C(S3, 137, "pool", "P", "No relevant leads -> suggest widening or persistent demand, not random low-quality results.", "Promote shows an honest empty state plus the suggest form (B12)."),
  C(S3, 138, "pool", "U", "Keyboard/focus/screen-reader labels work on lead/channel controls.", "The probe drives the controls by accessible name; focus visibility and screen-reader labels are not checked."),
  C(S10, "P1", "sales", "U", "Every externally discovered lead -> source/platform/external ID stored.", "Wider-network evidence items all carry an https source and entities without evidence are never returned; LeadOps signal keys are namespaced by platform. No check that every stored lead carries a source URL and external id."),
  C(S10, "P4", "pool", "P", "Community result -> opens the actual community/channel.", "Open's href is the place's own URL, new tab, safe rel, hostname shown (B11)."),
  C(S10, "P5", "pool", "P", "Restricted community -> opens the normal platform access/join page; no bypass.", "Open goes to the place's own URL (B11) and no bypass/import/sign-in-elsewhere control exists (G30)."),
  C(S10, "P6", "search", "U", "Multiple evidence items -> user can inspect each separately.", "Several evidence items per wider-network entity, strongest first (mock driver); the UI listing is not asserted."),
  C(S10, "P9", "sales", "U", "Result imported from CSV -> clearly labelled 'Imported', not presented as public-web.", "Every route from an authorised export is marked authorised_export; the 'Imported' UI label is not asserted."),
  C(S10, "P10", "sales", "U", "Inbound WhatsApp lead -> labelled inbound conversation; no fake public source URL.", "The sender's number is recorded with basis they_messaged_us and inbound kinds classify as listening; the UI label is not asserted."),
  C(S10, "P11", "sales", "U", "Duplicate retrieval -> one lead can retain several source URLs.", "A wider-network entity carries several sourced evidence items; a LeadOps lead holding several source URLs is not checked."),
  C(S10, "P12", "admin", "U", "Redirect/malicious URL -> only validated https/approved platform links rendered safely.", "Evidence URLs are https, Promote refuses non-https everywhere (A6), mentor links use an exact-host allowlist; no redirect/shortener check on LeadOps evidence."),
  C(S10, "P13", "pool", "U", "External link -> opens in a safe new tab and cannot take control of the page.", "Promote links are asserted target=_blank rel=noopener noreferrer nofollow (B11); LeadOps and wider-network links are not asserted."),
  C(S10, "P15", "pool", "P", "Source click analytics -> may record source_opened, never confused with conversion.", "Arrivals (visits) are counted separately from joins (G33/H34) and the organiser's own visit is not recorded."),
];

/* ── catalogue ─────────────────────────────────────────────────────────── */
const catalogue = JSON.parse(readFileSync(resolve("tests", "owner-cases", "cases.json"), "utf8"));
const catRow = (suite, id) => catalogue.find((r) => r.suite === suite && String(r.id) === String(id));
for (const m of MINE) {
  const r = catRow(m.suite, m.id);
  if (!r) throw new Error(`case ${m.suite}#${m.id} is not in cases.json`);
  m.title = r.title;
  m.checks = (r.coveredBy ?? []).map(parseCheck);
}
function parseCheck(s) {
  let m;
  if ((m = /^vitest:([^:]+?)(?:::(.+))?$/.exec(s))) return { kind: "vitest", file: m[1], name: m[2] ?? null, raw: s };
  if ((m = /^probe:promote-channels#([A-H]\d+)$/.exec(s))) return { kind: "promote", pid: m[1], raw: s };
  if ((m = /^eval:recommendation#(\d+)$/.exec(s))) return { kind: "eval", n: Number(m[1]), raw: s };
  return { kind: "unknown", raw: s };
}

/* ── child processes ───────────────────────────────────────────────────── */
function run(label, args, { cwd = ROOT, env = {}, timeoutMs = 25 * 60_000 } = {}) {
  return new Promise((done) => {
    const started = Date.now();
    const child = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    const timer = setTimeout(() => { out += `\n[killed after ${timeoutMs / 60_000} min]`; child.kill(); }, timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      console.log(`  ${label}: exit ${code} in ${Math.round((Date.now() - started) / 1000)}s`);
      done({ code, out });
    });
  });
}

const VITEST = join(ROOT, "node_modules", "vitest", "vitest.mjs");
async function runVitest() {
  const files = [...new Set(MINE.flatMap((m) => m.checks.filter((c) => c.kind === "vitest").map((c) => c.file)))];
  const saved = join(OUT, "vitest-results.json");
  if (REUSE_SET.has("vitest") && existsSync(saved)) {
    const j = JSON.parse(readFileSync(saved, "utf8"));
    console.log(`  vitest: REUSED ${saved}`);
    return { files, results: j.testResults ?? [], summary: { passed: j.numPassedTests, failed: j.numFailedTests, total: j.numTotalTests }, reused: new Date(j.startTime ?? Date.now()).toISOString() };
  }
  const outFile = join(WORK, "vitest.json");
  const r = await run(`vitest (${files.length} files)`, [VITEST, "run", ...files, "--reporter=json", `--outputFile=${outFile}`], { timeoutMs: 25 * 60_000 });
  if (!existsSync(outFile)) return { files, error: `vitest wrote no JSON (exit ${r.code}): ${r.out.slice(-600)}`, results: [] };
  const j = JSON.parse(readFileSync(outFile, "utf8"));
  writeFileSync(join(OUT, "vitest-results.json"), JSON.stringify(j, null, 2));
  return { files, results: j.testResults ?? [], summary: { passed: j.numPassedTests, failed: j.numFailedTests, total: j.numTotalTests } };
}
const norm = (p) => String(p).replace(/\\/g, "/").toLowerCase();
function vitestStatus(vt, file, name) {
  const fileRes = vt.results.find((t) => norm(t.name).endsWith(norm(file)));
  if (!fileRes) return { status: "not-run", detail: vt.error ?? "file not in the vitest output" };
  if (!name) {
    const a = fileRes.assertionResults ?? [];
    const failed = a.filter((x) => x.status === "failed").length;
    return { status: fileRes.status === "passed" && failed === 0 ? "pass" : "fail", detail: `${a.length - failed}/${a.length} tests passed in the file` };
  }
  const a = (fileRes.assertionResults ?? []).find((x) => x.title === name || x.fullName === name || x.fullName?.endsWith(` ${name}`))
    ?? (fileRes.assertionResults ?? []).find((x) => x.title?.includes(name) || name.includes(x.title ?? "\u0000"));
  if (!a) return { status: "not-run", detail: "test name not found in the file's results" };
  return { status: a.status === "passed" ? "pass" : a.status === "failed" ? "fail" : a.status, detail: a.failureMessages?.[0]?.slice(0, 300) ?? "" };
}

async function runEval() {
  const saved = join(OUT, "rec-eval-results.json");
  if (REUSE_SET.has("eval") && existsSync(saved)) {
    const j = JSON.parse(readFileSync(saved, "utf8"));
    console.log(`  eval: REUSED ${saved}`);
    return { cases: j.cases ?? [], summary: j.summary, reused: j.generatedAt ?? j.at ?? "earlier run" };
  }
  const dir = join(WORK, "rec-eval");
  const r = await run("recommendation eval", [VITEST, "run", "src/lib/db/pglite/eval/recommendationEval.test.ts"], {
    env: { RUN_REC_EVAL: "1", REC_EVAL_OUT: relative(ROOT, dir), REC_EVAL_LABEL: `owner S3 ${RUN}` }, timeoutMs: 25 * 60_000,
  });
  const file = join(dir, "results.json");
  if (!existsSync(file)) return { error: `the eval wrote no results.json (exit ${r.code}): ${r.out.slice(-600)}`, cases: [] };
  const j = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(join(OUT, "rec-eval-results.json"), JSON.stringify(j, null, 2));
  return { cases: j.cases ?? [], summary: j.summary };
}
const verdictToStatus = (v) => ({ PASS: "pass", FAIL: "fail", PARTIAL: "partial", NA: "n/a" })[v] ?? (v ? String(v).toLowerCase() : "not-run");

async function runPromote(phase) {
  const cwd = join(WORK, `promote-${phase}`);
  mkdirSync(cwd, { recursive: true });
  const savedLog = join(OUT, `promote-probe-${phase}.log`);
  const prior = REUSE_SET.has("promote") && existsSync(savedLog) ? readFileSync(savedLog, "utf8") : "";
  const completed = /\d+ passed, \d+ failed/.test(prior) && !/BLOCKED|\[killed after/.test(prior);
  const r = completed
    ? (console.log(`  probe-promote-channels (${phase}): REUSED ${savedLog}`), { code: 0, out: prior, reused: true })
    : await run(`probe-promote-channels (${phase})`, [join(ROOT, "scripts", "probe-promote-channels.mjs"), BASE], { cwd, timeoutMs: 60 * 60_000 });
  if (!r.reused) writeFileSync(savedLog, r.out);
  const ids = {};
  for (const line of r.out.split(/\r?\n/)) {
    const m = /^\s*(PASS|FAIL)\s+([A-H]\d+)\s/.exec(line);
    if (m) ids[m[2]] = m[1] === "PASS" ? "pass" : "fail";
  }
  const blocked = /BLOCKED — (.*)/.exec(r.out)?.[1] ?? null;
  return { ids, blocked, code: r.code, reused: Boolean(r.reused), tail: r.out.split(/\r?\n/).filter((l) => /passed|failed|BLOCKED|restored/.test(l)).slice(-4).join(" · ") };
}

/* ── main ──────────────────────────────────────────────────────────────── */
const cookie = (p) => cookieHeader(BASE, p);
const flags = flagSwitch(BASE, cookie, "probe-owner-s3-s10-existing");
const rows = { [S3]: [], [S10]: [] };
const writeRows = () => { for (const s of [S3, S10]) writeFileSync(REPORT[s], JSON.stringify(rows[s], null, 2) + "\n"); };
let ev = null;
let exitCode = 0;
const notExecuted = [];

async function api(method, path, persona, body) {
  const headers = { "content-type": "application/json" };
  if (persona) headers.cookie = await cookie(persona);
  const r = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store" });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { method, path, persona, status: r.status, json, text };
}

async function main() {
  const health = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(60_000) }).then((r) => r.json()).catch(() => null);
  if (!health) throw new CannotRun(`${BASE}/api/health is not answering`);
  const driver = await driverOf(BASE);
  if (driver === "supabase") throw new CannotRun("refusing a Supabase-driver server: this probe flips flags and the Promote probe writes rows");
  mkdirSync(OUT, { recursive: true });
  console.log(`\n  probe-owner-s3-s10-existing · ${BASE} (${driver}) · run ${RUN}\n  scratch: ${WORK}\n`);

  // Which new-feature flags exist on this server.
  const flagRes = await api("GET", "/api/admin/flags", "admin");
  const allFlags = flagRes.json?.data?.flags ?? flagRes.json?.data ?? [];
  if (!Array.isArray(allFlags) || allFlags.length === 0) throw new CannotRun(`could not read /api/admin/flags as admin: HTTP ${flagRes.status}`);
  const NEW = allFlags.map((f) => f.key).filter((k) => ["enableCampaignDemandSignals", "enablePromoteChannelConnections"].includes(k) || /^enableAi[A-Z]/.test(k));
  console.log(`  new-feature flags switched OFF then ON: ${NEW.join(", ") || "(none found)"}`);

  // Vitest + eval run beside the server phases (they boot their own PGlite).
  const unitWork = (async () => {
    const vt = await runVitest();
    const evalRes = SKIP_EVAL ? { error: "--skip-eval", cases: [] } : await runEval();
    return { vt, evalRes };
  })();

  const phase = {};
  const searchCheck = {};
  for (const p of ["off", "on"]) {
    for (const k of NEW) await flags.set(k, p === "on");
    await sleep(6_000); // getConfig caches 5s
    searchCheck[p] = await api("GET", "/api/search?q=python", ORGANISER);
    phase[p] = SKIP_PROMOTE ? { ids: {}, blocked: "--skip-promote" } : await runPromote(p);
    console.log(`  promote ${p.toUpperCase()}: ${Object.values(phase[p].ids).filter((v) => v === "pass").length} pass / ${Object.values(phase[p].ids).filter((v) => v === "fail").length} fail ${phase[p].blocked ? `· BLOCKED ${phase[p].blocked}` : ""}`);
  }

  // Shots: new-feature flags still ON, Promote switched on for the pool page.
  ev = await createEvidence({ outDir: OUT, base: BASE, cookiesFor: (p) => cookiesFor(BASE, p), runId: RUN });
  await flags.set("enablePromoteChannels", true);
  await sleep(6_000);
  const mine = await api("GET", "/api/campaigns?scope=mine", ORGANISER);
  const pool = (mine.json?.data?.campaigns ?? []).find((c) => c.title === "Promote probe · BPSC pool taught in Hindi")
    ?? (mine.json?.data?.campaigns ?? [])[0];
  const PAGES = {
    pool: pool ? { persona: ORGANISER, path: `/campaigns/${pool.id}`, target: '[data-testid="promote-panel"]', waitFor: "main" } : { persona: ORGANISER, path: "/campaigns", target: "main" },
    admin: { persona: "admin", path: "/admin/promotion-channels?vertical=bpsc", target: "main" },
    sales: { persona: null, path: "/sales", target: "main" },
    search: { persona: ORGANISER, path: "/search?q=python", target: "main" },
  };
  const shotsFor = async (key) => {
    const pg = PAGES[key];
    try { return await ev.shots(pg.persona, pg.path, { target: pg.target, waitFor: pg.waitFor ?? pg.target, reuse: true }); } catch (e) { console.error(`  shot ${pg.path}: ${e.message}`); return []; }
  };
  for (const k of Object.keys(PAGES)) await shotsFor(k); // fill the cache while the flags are on

  // #36 extension: the organiser is SHOWN that a place needs a join request
  // (the owner's "Request to join / admin permission required"), read from
  // the real panel rather than inferred from the stored join mode.
  let panelText = "";
  if (pool) {
    const { page } = await ev.openPage(ORGANISER, 1280, `/campaigns/${pool.id}`, { waitFor: '[data-testid="promote-panel"]' });
    try { panelText = await page.locator('[data-testid="promote-panel"]').first().innerText({ timeout: 30_000 }); } catch { /* no panel */ } finally { await page.close(); }
  }
  const m36 = MINE.find((m) => m.suite === S3 && m.id === "36");
  const joinLabel = /join by request/i.test(panelText) && /how to join/i.test(panelText);
  m36.extra = `UI (1280px, ${ORGANISER}, Promote ON + new-feature flags ON): the panel text ${joinLabel ? "SHOWS" : "does NOT show"} 'Join by request' with its 'How to join' instructions${panelText ? "" : " (panel not found)"}.`;
  if (joinLabel) { m36.j = "P"; m36.why = "The panel shows 'Join by request' and the place's 'How to join' instructions to the organiser (asserted in the rendered text), 'Requested' is recorded (C13), and no bypass/import/sign-in-elsewhere control exists (G30)."; }

  const { vt, evalRes } = await unitWork;
  console.log(`  vitest: ${vt.summary ? `${vt.summary.passed}/${vt.summary.total} passed` : vt.error}`);
  console.log(`  eval: ${evalRes.error ?? `${evalRes.cases.length} cases`}`);

  // #123 is decided by one rule. Since 243 that rule is `settleRunStatus`
  // (src/lib/leadops/runStatus.ts), which can return "partial". If the old
  // two-way expression ever comes back, or the rule loses `partial`, the
  // case fails again rather than staying green on a stale judgement.
  {
    const svc = readFileSync(resolve("src", "lib", "leadops", "service.ts"), "utf8").split(/\r?\n/);
    const rule = readFileSync(resolve("src", "lib", "leadops", "runStatus.ts"), "utf8");
    const old = svc.findIndex((l) => /everySourceFailed\s*\|\|\s*everySignalRefused\s*\?\s*"failed"\s*:\s*"success"/.test(l));
    const uses = svc.findIndex((l) => /settleRunStatus\(/.test(l));
    const m123 = MINE.find((m) => m.suite === S3 && m.id === "123");
    if (old >= 0) {
      m123.j = "F";
      m123.why = `A run where some sources failed is stored as status 'success' (src/lib/leadops/service.ts:${old + 1}: \`${svc[old].trim()}\`); there is no 'partial' status.`;
    } else if (uses < 0 || !/return "partial"/.test(rule)) {
      m123.j = "F";
      m123.why = "src/lib/leadops/service.ts no longer settles runs through settleRunStatus, or the rule no longer returns 'partial'; re-judge.";
    } else {
      m123.why += ` (rule: src/lib/leadops/service.ts:${uses + 1} -> runStatus.ts settleRunStatus)`;
    }
  }
  const inputs = `Inputs this run: vitest ${vt.reused ? `REUSED (saved ${vt.reused})` : "run now"} · eval ${evalRes.reused ? "REUSED" : "run now"} · promote OFF ${phase.off.reused ? "REUSED (completed earlier run on this code)" : "run now"} · promote ON ${phase.on.reused ? "REUSED" : "run now"} · new-feature flags: ${NEW.join(", ")}`;
  let n = 0;
  for (const m of MINE) {
    n++;
    const lines = [`Owner's pass condition (original wording): ${m.owner}`, inputs];
    const per = { off: [], on: [] };
    const exchanges = [];
    for (const c of m.checks) {
      if (c.kind === "vitest") {
        const s = vitestStatus(vt, c.file, c.name);
        per.off.push(s.status); per.on.push(s.status);
        lines.push(`vitest ${c.file}${c.name ? ` :: "${c.name}"` : " (whole file)"} -> ${s.status.toUpperCase()}${s.detail && s.status !== "pass" ? ` (${s.detail})` : ""} [own process/PGlite: reads no server flag, so OFF = ON]`);
      } else if (c.kind === "promote") {
        const off = phase.off.ids[c.pid] ?? "not-run", on = phase.on.ids[c.pid] ?? "not-run";
        per.off.push(off); per.on.push(on);
        lines.push(`probe-promote-channels ${c.pid} -> new-feature flags OFF: ${off.toUpperCase()} · ON: ${on.toUpperCase()}`);
      } else if (c.kind === "eval") {
        const ec = evalRes.cases.find((x) => Number(x.id) === c.n);
        const cl = ec?.modes?.classic, hy = ec?.modes?.hyper;
        const off = verdictToStatus(cl?.verdict), on = verdictToStatus(hy?.verdict);
        per.off.push(off); per.on.push(on);
        lines.push(`eval:recommendation #${c.n} -> classic (enableHyperPersonalRecommendations OFF): ${off.toUpperCase()}${cl?.byAbsence ? " by absence" : ""} · hyper (ON): ${on.toUpperCase()}${hy?.byAbsence ? " by absence" : ""}`);
        if (hy?.rationale) lines.push(`   hyper rationale: ${String(hy.rationale).slice(0, 260)}`);
        if (!ec) lines.push(`   (eval case not found: ${evalRes.error ?? "missing"})`);
      } else {
        per.off.push("not-run"); per.on.push("not-run");
        lines.push(`unrecognised check ${c.raw}`);
      }
    }
    if (m.extra) lines.push(m.extra);
    // #80 is also driven over HTTP: search with the AI and other new flags OFF and ON.
    if (m.id === "80") {
      for (const p of ["off", "on"]) {
        const r = searchCheck[p];
        const ok = r.status === 200 && r.json?.ok !== false;
        per[p].push(ok ? "pass" : "fail");
        lines.push(`GET /api/search?q=python as ${ORGANISER}, flags ${p.toUpperCase()} (${NEW.join(", ")}) -> HTTP ${r.status}${ok ? " ok" : " FAILED"}`);
        exchanges.push(ev.exchange(`search with new-feature flags ${p.toUpperCase()}`, r, ok));
      }
    }
    const agg = (xs) => (xs.length === 0 ? "not-run" : xs.includes("fail") ? "fail" : xs.includes("not-run") ? "not-run" : xs.includes("partial") ? "partial" : xs.every((x) => x === "n/a") ? "n/a" : "pass");
    const statusOff = agg(per.off), statusOn = agg(per.on);
    // Judgement against the owner's wording.
    let result, note;
    const hasEval = m.checks.some((c) => c.kind === "eval");
    const decisive = hasEval ? statusOn : (statusOff === "fail" || statusOn === "fail" ? "fail" : statusOff === "not-run" || statusOn === "not-run" ? "not-run" : statusOff);
    // A case whose check did not execute gets NO row and NO card: the merge
    // reports it as NOT EXECUTED, which is the truth, and a skipped case must
    // never be counted as a failure (or as anything else).
    if (decisive === "not-run") {
      notExecuted.push(`${m.suite}#${m.id}`);
      console.log(`  NOT EXECUTED  ${m.suite}#${m.id} — a check did not run (statusOff=${statusOff}, statusOn=${statusOn}); no row written`);
      exitCode = 1;
      continue;
    }
    if (decisive === "fail") {
      result = "fail"; note = `A check FAILED (${hasEval ? "hyper mode" : statusOff === "fail" ? "flags OFF" : "flags ON"}). ${m.why}`.trim();
    } else if (m.j === "F") {
      result = "fail"; note = `Checks pass, but the product does not do what the owner wrote: ${m.why}`;
    } else if (m.j === "U" || decisive === "partial") {
      result = "updated"; note = `Checks pass for what exists; not proven as written: ${m.why || "the eval grades it PARTIAL (see card)."}`;
    } else if (m.j === "E") {
      const byAbsence = m.checks.some((c) => c.kind === "eval" && evalRes.cases.find((x) => Number(x.id) === c.n)?.modes?.hyper?.byAbsence);
      result = "pass"; note = `Graded on real Postgres by the recommendation eval: hyper ${statusOn.toUpperCase()}, classic ${statusOff.toUpperCase()}${byAbsence ? " (by absence: no such capability exists to misbehave)" : ""}.`;
      if (statusOff !== "pass") note += " With enableHyperPersonalRecommendations OFF (the default) the classic engine does not meet it.";
    } else {
      result = "pass"; note = m.why;
    }
    if (m.id === "123" && m.j === "F") note += " The test 'does not fail the run when one source of three failed' must assert 'partial'; if it asserts 'success' again, a partial run is being recorded as a success.";
    lines.push(`statusOff=${statusOff} · statusOn=${statusOn} · RESULT: ${result.toUpperCase()}`);
    lines.push(`Why: ${note}`);
    const imgs = await shotsFor(m.page);
    await ev.runCase(n, `${m.suite.startsWith("S10") ? "S10" : "S3"}#${m.id}`, `${m.suite.startsWith("S10") ? "s10" : "s3"}-${m.id}`.toLowerCase(), `${m.title} [${result}]`, async () => ({
      pass: result === "pass", details: lines, exchanges, imgs,
    }));
    if (result === "fail") exitCode = 1;
    rows[m.suite].push({
      suite: m.suite, id: m.id, title: m.title,
      check: m.checks.map((c) => c.raw).concat(m.id === "80" ? ["http:GET /api/search?q=python (new-feature flags OFF/ON)"] : []).join(" ; "),
      statusOff, statusOn, result, note,
    });
    writeRows();
  }
}

process.on("SIGINT", async () => {
  console.log("\n  interrupted — restoring flags…");
  await flags.restore().catch(() => {});
  process.exit(2);
});

let blocked = null;
try {
  await main();
} catch (e) {
  blocked = e instanceof CannotRun ? e.message : `unexpected: ${e?.stack ?? e}`;
} finally {
  const restored = await flags.restore().catch((e) => [`restore failed: ${e.message}`]);
  console.log(`  restored flags: ${restored.join(", ") || "(none touched)"}`);
  if (ev) await ev.close().catch(() => {});
}
if (blocked) {
  console.log(`\n  BLOCKED — ${blocked}\n`);
  process.exit(2);
}
const all = [...rows[S3], ...rows[S10]];
const count = (r) => all.filter((x) => x.result === r).length;
if (notExecuted.length) console.log(`\n  NOT EXECUTED (no row): ${notExecuted.join(", ")}`);
console.log(`\n  ${all.length} rows · pass ${count("pass")} · updated ${count("updated")} · fail ${count("fail")}\n  rows: ${REPORT[S3]}\n        ${REPORT[S10]}\n  cards: ${OUT}\n`);
process.exit(exitCode);
