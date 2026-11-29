#!/usr/bin/env node
/**
 * ===========================================================================
 *  THE CAMPAIGN - EVERY SUITE THIS REPOSITORY HAS, IN ONE PASS, ONE VERDICT
 * ===========================================================================
 *
 *  `npm run campaign`
 *
 *  Static checks, unit tests, the real-Postgres cucumber chain, then a real
 *  `dev:pglite` server with the journeys, the monkey, all the probes and the
 *  screenshot sweep driven against it, and finally the external Razorpay
 *  probes. One summary table, one verdict line, one `campaign-results.json`.
 *
 *  ---- WHY THIS FILE IS SHAPED THE WAY IT IS -------------------------------
 *
 *  !!  THE RECURRING DEFECT IN THIS REPOSITORY IS A CHECK THAT CANNOT FAIL
 *      BEING REPORTED AS EVIDENCE.
 *
 *      A `VALIDATE CONSTRAINT` that no-ops. A sweep missing the one SQLSTATE
 *      its target family raises. `session.enrolled === true` asserted on a
 *      field that does not exist. A filtered screenshot run that captured
 *      ZERO shots and still printed "every page fits its viewport".
 *
 *      Every one of those is green. So an aggregate runner that only adds up
 *      exit codes is not a safety net - it is a louder way to be wrong. This
 *      file therefore refuses to treat three different things as one:
 *
 *        PASS      the step ran, did measurable work, and that work was good
 *        FAIL      the step ran and something was wrong - INCLUDING the case
 *                  where it exited 0 having done nothing
 *        SKIPPED   the step did not run, and the reason is printed
 *
 *      SKIPPED never contributes to a green total and is never omitted from
 *      the verdict line. "12 passed" and "12 passed, 3 skipped" are different
 *      claims and the second one is the honest one.
 *
 *  !!  ZERO UNITS OF WORK IS A FAILURE, NOT A PASS.
 *
 *      Each step declares what it produces - tests, scenarios, journeys,
 *      probes, screenshots, assertions - and the count is PARSED OUT OF THE
 *      OUTPUT, not inferred from the exit code. Zero fails. So does a count
 *      that cannot be found at all: an output format that changed is a
 *      measuring apparatus that stopped measuring, and this file fails closed
 *      on that (rule 7) rather than quietly reporting a tick.
 *
 *      Steps that genuinely have no unit - `typecheck` either compiles or it
 *      does not - declare `work: null` and print `-` in the table. The legend
 *      says so, so `-` can never be misread as zero.
 *
 *  !!  A STEP THAT CANNOT FAIL IS CLASSIFIED `SKIPPED`, NOT `PASS`.
 *
 *      `probe:razorpay-route` prints HTTP responses and never sets an exit
 *      code. It is a useful diagnostic and it is not evidence, so it runs,
 *      its output is shown, and it is filed as SKIPPED with that as the
 *      reason. Counting it green would be exactly the defect above.
 *
 *  !!  OUTPUT IS STREAMED, NOT BUFFERED. A run that reports nothing until it
 *      finishes reports nothing when it hangs - and this run can take over an
 *      hour. Child output is echoed live, and a silent step gets a heartbeat
 *      so "still working" is distinguishable from "wedged".
 *
 *  !!  THE SEED IS REFRESHED BEFORE THE SERVER BOOTS, NOT AFTER.
 *
 *      `shoot` refuses on a drifted demo seed, and pglite loads the CSVs at
 *      BOOT. Refreshing a seed underneath a running server changes the files
 *      and nothing else - the server keeps serving the dataset it read at
 *      startup, so the shots are stale and the drift check passes anyway.
 *      Order matters more than the individual steps here.
 *
 *  !!  THE ROUTES ARE WARMED BEFORE ANY TIMED STEP RUNS.
 *
 *      A previous run had the monkey time out at 45s against a 17.7s cold
 *      Turbopack compile. That step was not measuring the app, it was
 *      measuring the compiler - and the cost fell entirely on whichever step
 *      happened to touch a route first. `warmup` pays it once, deliberately,
 *      where it is labelled as arrangement and cannot be mistaken for
 *      evidence. It is time-bounded, because warming is not the point of the
 *      run, and it never fails the campaign on a non-200: a route that
 *      answers 404 or 500 is the next step's finding to report, not this
 *      one's to pre-empt.
 *
 *  Usage:
 *    node scripts/run-campaign.mjs [--only pat[,pat]] [--skip pat[,pat]]
 *                                  [--port 3000] [--no-server] [--no-razorpay]
 *                                  [--quiet] [--list] [--probe-timeout 600]
 *                                  [--server-timeout 420] [--warmup-budget 600]
 *                                  [--no-warmup] [--out FILE] [--log]
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { connect } from "node:net";

const STARTED = Date.now();
const args = process.argv.slice(2);
const has = (n) => args.includes(`--${n}`);
const argOf = (n, d = null) => {
  const i = args.indexOf(`--${n}`);
  if (i < 0) return d;
  const v = args[i + 1];
  return v && !v.startsWith("--") ? v : d;
};

// Comma-separated so `--skip shoot,journeys` works. A bare `--only monkey`
// behaves exactly as before.
const listOf = (n) => (argOf(n) ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const ONLY = listOf("only");
const SKIP = listOf("skip");
const QUIET = has("quiet");
const NO_SERVER = has("no-server");
const NO_RAZORPAY = has("no-razorpay");
const NO_WARMUP = has("no-warmup");
const WARMUP_BUDGET_MS = Number(argOf("warmup-budget", "600")) * 1000;
const RESULTS_FILE = argOf("out", "campaign-results.json");
const WANT_PORT = Number(argOf("port", "3000"));
const SERVER_TIMEOUT_MS = Number(argOf("server-timeout", "420")) * 1000;
/**
 * Passed down to `run-all-probes.mjs` as its PER-PROBE cap. Its own default
 * is 360s, and `input-validation`, `live-room`, `money-recovery` and
 * `page-height` have each exceeded that honestly - a timeout that fires on a
 * working probe is a false red, which is the one thing worse than a slow run.
 */
const PROBE_TIMEOUT_MS = Number(argOf("probe-timeout", "600")) * 1000;

/* ── secrets ──────────────────────────────────────────────────────────────
 * `.env.local` is read by Next for the server, but a child `npm run` does
 * not see it, so several probes fail with "the endpoint refused me" when the
 * truth is "the secret was never passed down". Same approach as
 * run-all-probes.mjs, with one addition it does not make:
 *
 * !!  `\$` IS UNESCAPED HERE. `TEST_LOGIN_PASSWORD_SCRYPT` is stored as
 *     `scrypt\$32768\$8\$...` because dotenv-expand would otherwise eat the
 *     field separators. dotenv-expand turns `\$` back into `$`; a raw read
 *     does not, and the resulting value is a hash that matches nothing, so
 *     every persona login reads as "wrong password".
 */
const dotLocal = (() => {
  const out = {};
  if (!existsSync(".env.local")) return out;
  for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "").replace(/\\\$/g, "$");
  }
  return out;
})();
// A variable exported in the real environment beats the file, so an operator
// can override one credential without editing anything.
const baseEnv = { ...dotLocal, ...process.env };

/**
 * ⚠️  THE CAMPAIGN MUST NOT WRITE INTO THE REAL LEAD STORE, AND IT IS THE
 *     ONLY HARNESS THAT CAN GUARANTEE THAT.
 *
 *     LeadOps rows are the one dataset here that is NOT reproducible. A
 *     learner fixture can be re-seeded; a lead somebody actually spoke to on
 *     Tuesday cannot. They live in `leadops-data/`, deliberately outside
 *     `mock-data/` so `mock:reset --force`, `mock-snapshot restore` and
 *     `seed:refresh` cannot reach them.
 *
 *     But a WRITE is performed by the server process, not by the harness
 *     driving it. `journeys`, `monkey` and the probes all talk HTTP to a
 *     server they did not start, so none of them can redirect where the CSV
 *     lands — only the server's own environment can. This script DOES start
 *     that server, which makes it the one place the redirect is possible.
 *
 *     Set here, once, so it reaches the server AND every child step: the
 *     monkey types hostile input into forms, and a campaign that left
 *     fabricated leads sitting in the salesperson's console — indistinguish-
 *     able from real ones — would be a worse outcome than deleting them,
 *     because nobody would know to distrust them.
 *
 * ⚠️  NOT DEFAULTED FOR `dev:pglite` ITSELF, on purpose. That command is
 *     also how LeadOps is genuinely USED, and silently diverting real work
 *     to a throwaway directory would lose leads rather than protect them.
 *     A test campaign is unambiguous; a dev server is not.
 *
 *     An explicit `LEADOPS_DATA_DIR` in the environment still wins, so an
 *     operator can point a run somewhere specific.
 */
const LEADOPS_SANDBOX = ".leadops-campaign-data";
if (!String(process.env.LEADOPS_DATA_DIR ?? "").trim()) {
  baseEnv.LEADOPS_DATA_DIR = LEADOPS_SANDBOX;
}
const credential = (k) => String(process.env[k] ?? dotLocal[k] ?? "").trim();

/* ── tiny helpers ─────────────────────────────────────────────────────── */
const stripAnsi = (s) => s.replace(/\u001b\[[0-9;]*m/g, "");
const secs = (ms) => `${(ms / 1000).toFixed(1)}s`;
const clock = (ms) => {
  const t = Math.round(ms / 1000);
  return t < 60 ? `${t}s` : `${Math.floor(t / 60)}m${String(t % 60).padStart(2, "0")}s`;
};
const write = (s) => process.stdout.write(s);
const line = (s = "") => write(`${s}\n`);

/* ═══════════════════════════════════════════════════════════════════════
 *  THE STEPS
 * ═══════════════════════════════════════════════════════════════════════
 *  counts : [{ re, keys }]  numbers lifted out of the child's own report
 *  work   : { unit, of(counts) -> number|null }
 *             null  -> the step has no countable unit; `-` in the table
 *             0     -> FAIL, whatever the exit code said
 *             null from of() -> FAIL: the count could not be found
 */
const STEPS = [
  /* ── 1. static, no server ─────────────────────────────────────────── */
  {
    id: "verify:framework", group: "static", npm: "verify:framework", timeout: 5 * 60_000,
    counts: [{ re: /satisfied \(([\d.]+)\)/, keys: ["nextVersion"], text: true }],
    work: null, why: "boolean: the Next security baseline holds or it does not",
  },
  {
    id: "typecheck", group: "static", npm: "typecheck", timeout: 20 * 60_000,
    counts: [{ re: /Found (\d+) errors?/, keys: ["errors"] }],
    work: null, why: "boolean: tsc --noEmit prints nothing when it is happy",
  },
  {
    id: "lint", group: "static", npm: "lint", timeout: 20 * 60_000,
    counts: [{ re: /(\d+) problems?/, keys: ["problems"] }],
    work: null, why: "boolean: next lint prints one line when clean",
  },
  {
    id: "verify:migrations", group: "static", npm: "verify:migrations", timeout: 10 * 60_000,
    counts: [
      { re: /Defined:\s*(\d+) tables?,\s*(\d+) functions?/, keys: ["tables", "functions"] },
      { re: /(\d+) error\(s\), (\d+) warning\(s\)/, keys: ["errors", "warnings"] },
    ],
    work: { unit: "tables", of: (c) => c.tables },
  },
  {
    id: "verify:replay", group: "static", npm: "verify:replay", timeout: 10 * 60_000,
    counts: [
      { re: /Replaying (\d+) migrations/, keys: ["migrations"] },
      { re: /Simulated (\d+) tables?, (\d+) policies, (\d+) triggers/, keys: ["tables", "policies", "triggers"] },
    ],
    work: { unit: "migrations", of: (c) => c.migrations },
  },
  {
    id: "verify:redefinitions", group: "static", npm: "verify:redefinitions", timeout: 10 * 60_000,
    counts: [{ re: /Checked the live definition of (\d+) redefined function/, keys: ["functions"] }],
    work: { unit: "functions", of: (c) => c.functions },
  },
  {
    id: "verify:flag-parity", group: "static", npm: "verify:flag-parity", timeout: 10 * 60_000,
    counts: [{ re: /(\d+) divergence\(s\)\.\s*(\d+) of them are the severe direction/, keys: ["divergences", "severe"] }],
    work: null, why: "boolean: mock CSV and database agree, or they do not",
  },
  {
    id: "docs:verify", group: "static", npm: "docs:verify", timeout: 10 * 60_000,
    /*
     * !!  THE SUCCESS PATTERN DID NOT MATCH WHAT THE SCRIPT ACTUALLY PRINTS,
     *     SO A PASSING STEP WAS FILED AS A FAILURE - TWICE, AND I CALLED THE
     *     FIRST ONE TRANSIENT.
     *
     *     `docs-verify.mjs` ends on "13 checks passed - STATUS.md matches the
     *     tree." This step looked for "all N checks pass", which that line
     *     never contains. With no count found, the campaign's
     *     zero-work guard (correctly built to stop a step that did nothing
     *     reporting success) reported "exited 0 but the checks count could
     *     not be found". Every one of the 13 checks was green both times.
     *
     *     The guard did its job; the pattern was wrong. It is the same
     *     family as the harness bugs this file exists to prevent, pointed
     *     the other way: a check that cannot PASS is as useless as one that
     *     cannot fail, because the red it produces gets explained away.
     *
     *     Keep both spellings: "N of M checks failed" is the failure line.
     */
    counts: [
      { re: /(\d+) of (\d+) checks? failed/, keys: ["checksFailed", "checks"] },
      { re: /all (\d+) checks? pass/i, keys: ["checks"] },
      { re: /(\d+) checks? passed/i, keys: ["checks"] },
    ],
    work: { unit: "checks", of: (c) => c.checks },
  },
  {
    id: "a11y:scan", group: "static", npm: "a11y:scan", timeout: 10 * 60_000,
    counts: [{ re: /(\d+) warning\(s\)/, keys: ["warnings"] }],
    /**
     * !!  work: null AND THAT IS A REAL GAP, NOT A CONVENIENCE.
     *     a11y:scan does not report how many files it scanned, so "no
     *     findings" over zero files is indistinguishable from "no findings"
     *     over four hundred - the exact filtered-screenshot trap. Fixing it
     *     means editing that script; recorded here so it is not forgotten.
     */
    work: null, why: "a11y:scan prints findings but never says how many files it scanned",
  },
  {
    id: "verify:contracts", group: "static", npm: "verify:contracts", timeout: 30 * 60_000,
    /**
     * A chain of 16 sub-verifiers. There is no single total to read, so the
     * unit is "assertions that printed a tick" - crude, but it is a real
     * measure of work done and it goes to zero if the chain dies early.
     */
    counts: [{ re: /(?:^|\n)\s*[✓✔][^\n]*/g, keys: ["ticks"], tally: true }],
    work: { unit: "ticks", of: (c) => c.ticks },
  },
  {
    id: "verify:copy", group: "static", npm: "verify:copy", timeout: 10 * 60_000,
    counts: [{ re: /scanned (\d+) non-admin files/, keys: ["files"] }],
    work: { unit: "files", of: (c) => c.files },
  },

  /* ── 2. unit ──────────────────────────────────────────────────────── */
  {
    id: "test:unit", group: "unit", npm: "test:unit", timeout: 45 * 60_000,
    counts: [
      { re: /Test Files\s+(\d+) passed/, keys: ["files"] },
      { re: /Tests\s+(\d+) passed/, keys: ["passed"] },
      { re: /Tests\s+(\d+) failed/, keys: ["failed"] },
      // Tolerant last resort: vitest always parenthesises the total, whatever
      // mix of passed/failed/skipped precedes it.
      { re: /\n\s*Tests\s+[^\n]*\((\d+)\)/, keys: ["total"] },
    ],
    work: { unit: "tests", of: (c) => c.total ?? c.passed },
  },

  /* ── 3. real Postgres, no server ──────────────────────────────────── */
  {
    id: "test:db", group: "db", npm: "test:db", timeout: 45 * 60_000,
    counts: [
      { re: /(\d+) scenarios? \(/, keys: ["scenarios"] },
      { re: /(\d+) steps? \(/, keys: ["steps"] },
    ],
    work: { unit: "scenarios", of: (c) => c.scenarios },
  },
  {
    /**
     * !!  THIS WAS MISSING FROM THE CAMPAIGN AND IS THE ONE CHECK BUILT FOR
     *     THE DEFECT FAMILY THIS REPO KEEPS SHIPPING.
     *
     *     `create function` validates plpgsql syntactically and never
     *     resolves identifiers, so a function applies cleanly and is
     *     incapable of running. That has now happened SEVEN times (164, 065,
     *     117, 060, 125, 207, 211). `test:db` runs the migration CHAIN and
     *     proves every migration applies - which is exactly the thing that
     *     proves nothing about a body. The bridge CALLS all 609 functions
     *     and classifies the failures by SQLSTATE, so structural codes fail
     *     the run and business refusals do not.
     *
     *     A campaign that applies every migration and calls none of the
     *     functions would have reported green through all seven.
     *
     * !!  IT IS NECESSARY AND NOT SUFFICIENT, so do not let a pass here
     *     retire the journeys. The sweep runs UNAUTHENTICATED, and plpgsql
     *     compiles a statement only when that statement executes - so
     *     anything behind an `auth.uid()` branch is never reached (that is
     *     why 117 was invisible) and anything behind `require_scope` is
     *     filed as a business refusal (which is why 125 was).
     */
    id: "test:bridge", group: "db", npm: "test:bridge", timeout: 45 * 60_000,
    counts: [{ re: /Tests\s+(\d+) passed/, keys: ["tests"] }],
    work: { unit: "bridge tests", of: (c) => c.tests },
  },

  /* ── 4. flag matrices - every flag, on and off ────────────────────────
   *
   * !!  THIS GROUP IS THE STATIC HALF ONLY, AND THE SPLIT IS NOT ARBITRARY.
   *
   *     Of the seven flag suites, three drive real HTTP and three do not:
   *
   *       static  test:v21-flags, test:v22-flags, verify:flag-pages,
   *               verify:flag-chain-impact        <- here
   *       HTTP    probe:flags, probe:flag-hierarchy, probe:flag-ui
   *                                               <- inside the `probes` step
   *
   *     The HTTP three cannot run before the server boots, so they are not
   *     duplicated here. They are `probe:*` scripts and run-all-probes.mjs
   *     discovers those DYNAMICALLY from package.json, so the sweep already
   *     runs all three. Lifting them out would mean either running them
   *     twice - `probe:flags` is the most expensive probe in the repo - or
   *     passing the sweep `--skip flag`, which would displace `--skip
   *     razorpay` and let the sweep reach api.razorpay.com ungated, because
   *     run-all-probes takes exactly ONE skip pattern.
   *
   *     So the sweep keeps them, and the `probes` step parses its per-probe
   *     PASS/FAIL lines back out (see `subProbes`) so each one still gets its
   *     own reported row. Visibility without duplication.
   *
   * !!  AND THE MODEL TESTS ARE NOT THE MATRIX. test:v21/v22 assert a
   *     JavaScript model of the on/off behaviour against itself - their own
   *     header says so. They prove the model self-consistent and nothing
   *     about the app. `probe:flags` is the one that toggles a real flag in a
   *     real database and re-reads the resolved value over HTTP. Both are
   *     worth running; only the second is evidence about the product.
   */
  {
    id: "flags:coverage", group: "flags", fn: () => flagCoverage(), timeout: 5 * 60_000,
    work: { unit: "probeable flags", of: (c) => c.probeable },
    /**
     * This does NOT fail on uncovered flags. Most of the 181 are uncovered
     * today, that is a pre-existing condition rather than a regression, and
     * a campaign that is red from the first run gets ignored by the second.
     *
     * But it must not be quiet either, because "every flag, on and off" is
     * what the matrix is called and roughly a third of them is what it does.
     * The fraction goes in the summary table so the caveat outlives the
     * scrollback.
     */
    warnOn: (c) =>
      c.probeable < c.declared
        ? `probe:flags exercises ${c.probeable} of ${c.declared} declared flags. ${c.dynamicOnly} are read only behind a dynamic [id] route and ${c.unreferenced} are read by no surface at all - both are invisible to the matrix. Named in the step output above.`
        : null,
  },
  {
    id: "test:v21-flags", group: "flags", npm: "test:v21-flags", timeout: 10 * 60_000,
    // "behavioural" here, "behavioral" in v22 - the scripts genuinely differ.
    counts: [{ re: /V21 ON\/OFF behavioural model: (\d+)\/(\d+)/, keys: ["passed", "total"] }],
    work: { unit: "model checks", of: (c) => c.total },
  },
  {
    id: "test:v22-flags", group: "flags", npm: "test:v22-flags", timeout: 10 * 60_000,
    counts: [{ re: /V22 OFF\/ON\/OFF behaviora?l model: (\d+)\/(\d+)/, keys: ["passed", "total"] }],
    work: { unit: "model checks", of: (c) => c.total },
  },
  {
    id: "verify:flag-pages", group: "flags", npm: "verify:flag-pages", timeout: 10 * 60_000,
    counts: [{ re: /(\d+) page\(s\) read a feature flag/, keys: ["pages"] }],
    work: { unit: "pages", of: (c) => c.pages },
  },
  {
    id: "verify:flag-chain-impact", group: "flags", npm: "verify:flag-chain-impact", timeout: 10 * 60_000,
    /**
     * !!  ASSERTIONLESS, VERIFIED BY READING IT. measure-flag-chain-impact.mjs
     *     ends on a `console.log` and never touches process.exitCode, so it
     *     exits 0 whether the suppression picture is healthy, alarming or
     *     unparsed - it even prints "(none parsed - check the regex against
     *     160)" and still exits 0. It measures; it does not judge.
     *
     *     Counting that green would be the exact defect this file exists to
     *     avoid, so it runs, its output is shown, and it is filed SKIPPED.
     */
    assertionless: "measures flag-chain suppression and prints it, but never sets an exit code, so it cannot fail",
    counts: [
      { re: /(\d+) seeded flags read from the mock seed/, keys: ["seededFlags"] },
      { re: /(\d+) flag\(s\) change state in total/, keys: ["changeState"] },
    ],
    work: null, why: "diagnostic",
  },

  /* ── 4a. arrange, then boot ───────────────────────────────────────── */
  {
    id: "seed:refresh", group: "arrange", npm: "seed:refresh", timeout: 10 * 60_000,
    counts: [{ re: /shifted (\d+) timestamps across (\d+) files/, keys: ["timestamps", "files"] }],
    /**
     * Zero shifted timestamps is legitimate - the seed may already be fresh -
     * so the unit here is FILES CONSIDERED, and the step is about the epoch
     * file being rewritten rather than about how much moved.
     */
    work: null, why: "a seed that is already fresh shifts nothing, so zero is a valid result",
  },
  { id: "server:start", group: "arrange", server: true, timeout: SERVER_TIMEOUT_MS, work: null, why: "lifecycle" },
  {
    id: "warmup", group: "arrange", fn: () => warmRoutes(), needsServer: true,
    timeout: WARMUP_BUDGET_MS + 60_000,
    work: { unit: "routes warmed", of: (c) => c.warmed },
  },

  /* ── 4b. server-dependent ─────────────────────────────────────────── */
  {
    id: "journeys", group: "server", node: ["scripts/journey-ui.mjs"], needsServer: true, timeout: 90 * 60_000,
    counts: [{ re: /(\d+) passed\s+(\d+) failed\s+(\d+) blocked/, keys: ["passed", "failed", "blocked"] }],
    work: { unit: "journeys", of: (c) => (c.passed == null ? null : c.passed + c.failed + c.blocked) },
    /**
     * A blocked journey is not a pass and the journey runner knows it - it
     * prints them separately and still exits 0, because a journey that could
     * not START is an environment problem rather than a product defect. That
     * judgement is the runner's to make, so the exit code stands; but the
     * number is lifted into the summary table and the verdict so it cannot go
     * quiet the way "63 passed / 0 failed" once did over an unbuyable product.
     */
    warnOn: (c) => (c.blocked > 0 ? `${c.blocked} journey(s) BLOCKED - reported by the runner, never counted as passes` : null),
  },
  {
    id: "monkey", group: "server", node: ["scripts/monkey.mjs", "--steps", "160"], needsServer: true, timeout: 30 * 60_000,
    counts: [{ re: /(\d+) actions \((\d+) clicks, (\d+) hostile fills\) across (\d+) distinct paths/, keys: ["actions", "clicks", "fills", "paths"] }],
    work: { unit: "actions", of: (c) => c.actions },
  },
  {
    id: "probes", group: "server", needsServer: true, timeout: 180 * 60_000,
    /**
     * !!  REUSED, NOT REIMPLEMENTED. run-all-probes.mjs already knows which
     *     probes need explicit consent, that they must run sequentially
     *     because several toggle flags, and that the probes disagree about
     *     which env var names the base URL. Re-deriving any of that here
     *     would be a second thing to keep correct.
     *
     * !!  `--skip razorpay` IS LOAD-BEARING. run-all-probes excludes
     *     `probe:razorpay-live` but NOT `probe:razorpay-route`, so a plain
     *     sweep silently reaches api.razorpay.com. External calls belong in
     *     one place, gated and labelled, which is step 5.
     */
    node: () => ["scripts/run-all-probes.mjs", "--base", BASE, "--skip", "razorpay", "--timeout", String(PROBE_TIMEOUT_MS)],
    counts: [
      { re: /(\d+)\/(\d+) probe\(s\) passed/, keys: ["passed", "total"] },
      { re: /(?:^|\n)\s{2}FAIL\s{2}probe:/g, keys: ["failedProbes"], tally: true },
    ],
    work: { unit: "probes", of: (c) => c.total },
    /**
     * run-all-probes prints one `  PASS  probe:name   12.3s` line per probe.
     * Lifting them back out gives every probe - including the three flag
     * matrices that live in here rather than in the `flags` group - its own
     * row in campaign-results.json, so two runs can be diffed probe by probe
     * instead of only "43/45 passed" against "44/45 passed".
     */
    subProbes: true,
  },
  /**
   * !!  WITHOUT THIS, `shoot` PROBABLY REFUSES TO RUN AT ALL - AND IT IS THE
   *     LAST AND MOST EXPENSIVE STEP IN THE CAMPAIGN.
   *
   *     shoot-screens.mjs aborts before launching a browser if the demo seed
   *     has drifted more than 0.15 DAYS - about three and a half hours. That
   *     is not a lot: `seed:refresh` runs before the server boots, and then
   *     the journeys, the monkey and ~45 probes all run before `shoot` is
   *     reached. On the measured timings that sequence can comfortably exceed
   *     3.6h, at which point the campaign's final step dies on arrangement
   *     rather than on anything about the product.
   *
   *     Refreshing the seed is not enough by itself: pglite reads the CSVs at
   *     BOOT, so the running server would keep serving the stale dataset and
   *     shoot's own drift check - which reads the file, not the server -
   *     would pass while every shot stayed stale. That combination is worse
   *     than the failure, because it is green.
   *
   *     So this re-measures the drift, and if it has gone stale it refreshes
   *     the seed, restarts the server and re-warms the routes. When the seed
   *     is still fresh it does nothing and says so.
   */
  {
    id: "seed:recheck", group: "server", fn: () => recheckSeed(), needsServer: true,
    timeout: SERVER_TIMEOUT_MS + WARMUP_BUDGET_MS + 10 * 60_000,
    work: null, why: "arrangement: either the seed was still fresh or it was refreshed and the server restarted",
  },
  {
    id: "shoot", group: "server", node: ["scripts/shoot-screens.mjs"], needsServer: true, timeout: 120 * 60_000,
    counts: [
      { re: /(\d+) screenshot\(s\) under/, keys: ["screenshots"] },
      { re: /(\d+) platform\(s\) SKIPPED/, keys: ["platformsSkipped"] },
      { re: /(\d+) page\(s\) SIDE-SCROLL/, keys: ["overflow"] },
      { re: /(\d+) distinct console error\(s\)/, keys: ["consoleErrors"] },
    ],
    work: { unit: "screenshots", of: (c) => c.screenshots },
    warnOn: (c) => (c.platformsSkipped > 0 ? `${c.platformsSkipped} device profile(s) skipped - those screens were photographed on no engine` : null),
  },

  /* ── 5. external, credential-gated ────────────────────────────────── */
  {
    id: "probe:razorpay-live", group: "external", npm: "probe:razorpay-live", timeout: 10 * 60_000,
    needs: ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET"],
    external: "api.razorpay.com - test keys, creates real test orders, moves no real money",
    counts: [{ re: /(\d+)\/(\d+) check\(s\) passed/, keys: ["passed", "total"] }],
    work: { unit: "checks", of: (c) => c.total },
  },
  {
    id: "probe:razorpay-route", group: "external", npm: "probe:razorpay-route", timeout: 10 * 60_000,
    needs: ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET"],
    external: "api.razorpay.com - read-only unless --create is passed to it directly",
    /**
     * !!  ASSERTIONLESS. This probe prints HTTP responses and never sets
     *     process.exitCode, so it exits 0 whether Route is entitled, refused
     *     or unreachable. Its output is worth reading and its exit code is
     *     worth nothing, so it is filed SKIPPED rather than counted green.
     */
    assertionless: "prints HTTP responses and never sets an exit code, so it cannot fail",
    counts: [{ re: /HTTP (\d{3})/g, keys: ["httpResponses"], tally: true }],
    work: null, why: "diagnostic",
  },
];

/* ── selection ────────────────────────────────────────────────────────── */
if (has("list")) {
  line("\n  campaign steps, in order:\n");
  for (const s of STEPS) line(`    ${s.group.padEnd(9)} ${s.id}`);
  // Printed here so the warm list can be inspected without booting anything.
  const warm = warmTargets();
  line(`\n  warmup would GET ${warm.length} route(s) before the first timed step, e.g.`);
  for (const u of warm.slice(0, 8)) line(`    ${u}`);
  line(`    ... and ${Math.max(0, warm.length - 8)} more`);
  line("");
  process.exit(0);
}

const selected = (s) => {
  if (ONLY.length && !ONLY.some((p) => s.id.includes(p))) return `not selected by --only ${ONLY.join(",")}`;
  if (SKIP.some((p) => s.id.includes(p))) return `excluded by --skip ${SKIP.join(",")}`;
  if (NO_SERVER && (s.needsServer || s.server)) return "--no-server";
  if (NO_RAZORPAY && s.group === "external") return "--no-razorpay";
  if (NO_WARMUP && s.id === "warmup") return "--no-warmup";
  return null;
};

/**
 * !!  THE ARRANGE STEPS FOLLOW THE SERVER STEPS, NOT THE FILTER.
 *
 *     `--only monkey` names a step that cannot run without a booted server,
 *     and a literal reading of the filter drops `seed:refresh` and
 *     `server:start` with it - leaving the one step you asked for skipped
 *     "because the server is not up". So the arrangement is decided by
 *     whether anything downstream needs it, and is skipped with that as the
 *     stated reason when nothing does.
 */
const exclusion = new Map(STEPS.map((s) => [s.id, selected(s)]));
/**
 * Group "server", NOT `needsServer`. `warmup` is itself an arrange step that
 * needs the server, so testing `needsServer` here would let the arrangement
 * justify its own existence and boot a server for nothing under, say,
 * `--only typecheck`.
 */
const anyServerStep = STEPS.some((s) => s.group === "server" && !exclusion.get(s.id));
for (const s of STEPS) {
  if (s.group !== "arrange") continue;
  if (NO_SERVER) exclusion.set(s.id, "--no-server");
  else if (!anyServerStep) exclusion.set(s.id, "no server-dependent step is selected, so nothing needs the arrangement");
  else exclusion.set(s.id, null);
}

/* ── port ─────────────────────────────────────────────────────────────── */
const portFree = (port) =>
  new Promise((resolve) => {
    const sock = connect({ host: "127.0.0.1", port });
    const done = (free) => { sock.destroy(); resolve(free); };
    sock.setTimeout(1500);
    sock.on("connect", () => done(false));
    sock.on("timeout", () => done(true));
    sock.on("error", () => done(true));
  });

let PORT = WANT_PORT;
let BASE = `http://127.0.0.1:${PORT}`;

/* ── process plumbing ─────────────────────────────────────────────────── */
/**
 * !!  KILL THE TREE, NOT THE SHELL. `npm run x` on Windows is cmd.exe ->
 *     node; killing the parent leaves the real worker holding the port, and
 *     the next step then measures a server this run does not control.
 */
const killTree = (pid) =>
  new Promise((resolve) => {
    if (!pid) return resolve();
    if (process.platform === "win32") {
      const k = spawn("taskkill", ["/pid", String(pid), "/t", "/f"], { stdio: "ignore" });
      k.on("close", () => resolve());
      k.on("error", () => resolve());
    } else {
      try { process.kill(-pid, "SIGKILL"); } catch { /* already gone */ }
      resolve();
    }
  });

const transcript = [];
/**
 * Stream the child's output as it arrives, prefixed so it is obviously not
 * this runner talking, and keep a copy for parsing and for the tail that goes
 * into campaign-results.json.
 */
function runChild(step) {
  return new Promise((resolve) => {
    const started = Date.now();
    const nodeArgs = typeof step.node === "function" ? step.node() : step.node;
    const child = nodeArgs
      ? spawn(process.execPath, nodeArgs, {
          env: { ...baseEnv, BASE_URL: BASE, PROBE_BASE: BASE, E2E_BASE_URL: BASE },
          detached: process.platform !== "win32",
        })
      /**
       * ONE STRING, NOT A COMMAND PLUS AN ARGS ARRAY. Node 24 warns
       * (DEP0190) when `shell: true` is combined with an args array, because
       * the arguments are concatenated rather than escaped. `npm` is a `.cmd`
       * shim on Windows and Node refuses to spawn one without a shell, so the
       * shell has to stay - handing it a single pre-formed line is the form
       * that does not warn, and there is nothing here to escape.
       */
      : spawn(`npm run ${step.npm} --silent`, {
          shell: true,
          env: { ...baseEnv, BASE_URL: BASE, PROBE_BASE: BASE, E2E_BASE_URL: BASE },
          detached: process.platform !== "win32",
        });

    let out = "";
    let lastOutputAt = Date.now();
    let pending = "";
    const onChunk = (d) => {
      const s = d.toString();
      out += s;
      lastOutputAt = Date.now();
      if (QUIET) return;
      pending += s;
      const parts = pending.split(/\r?\n/);
      pending = parts.pop() ?? "";
      for (const l of parts) line(`    | ${l}`);
    };
    child.stdout?.on("data", onChunk);
    child.stderr?.on("data", onChunk);

    // A silent step is indistinguishable from a wedged one without this.
    const beat = setInterval(() => {
      const quietFor = Math.round((Date.now() - lastOutputAt) / 1000);
      if (quietFor >= 55) line(`    . ${step.id} still running - ${clock(Date.now() - started)} elapsed, silent for ${quietFor}s`);
    }, 60_000);

    let settled = false;
    const finish = (code, note) => {
      if (settled) return;
      settled = true;
      clearInterval(beat);
      clearTimeout(timer);
      if (!QUIET && pending) line(`    | ${pending}`);
      transcript.push(`\n===== ${step.id} (exit ${code}) =====\n${out}`);
      resolve({ code, out, ms: Date.now() - started, note });
    };

    const timer = setTimeout(async () => {
      await killTree(child.pid);
      finish(124, `TIMED OUT: "${step.id}" exceeded ${Math.round(step.timeout / 1000)}s and was killed`);
    }, step.timeout);

    child.on("close", (code) => finish(code ?? 0));
    child.on("error", (e) => finish(1, `could not start "${step.id}": ${e.message}`));
  });
}

/* ── the server ───────────────────────────────────────────────────────── */
let serverProc = null;

async function health() {
  try {
    const res = await fetch(`${BASE}/api/health`, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const body = await res.json();
    return body?.data ?? body ?? null;
  } catch {
    return null;
  }
}

async function startServer() {
  const started = Date.now();

  if (!(await portFree(PORT))) {
    /**
     * Something already holds the port. Reusing it would be worse than
     * failing: that server booted before `seed:refresh` ran, so the dataset
     * it serves is the drifted one, and it may not even be the pglite driver.
     * Move to a free port instead - loudly, because a handful of probes
     * hardcode 3000 rather than reading the environment.
     */
    let found = null;
    for (let p = PORT + 1; p <= PORT + 12; p++) if (await portFree(p)) { found = p; break; }
    if (!found) return { ok: false, reason: `port ${PORT} is in use and nothing in ${PORT + 1}..${PORT + 12} is free` };
    line(`    ! port ${PORT} is already in use - moving to ${found}.`);
    line(`    ! any probe that hardcodes :${PORT} will now talk to the OTHER server, not this one.`);
    PORT = found;
    BASE = `http://127.0.0.1:${PORT}`;
  }

  line(`    starting: node scripts/dev-pglite.mjs -p ${PORT}   (DB_DRIVER=pglite, PGLITE_SEED_CSV=1)`);
  /*
   * Stated, not assumed. The whole protection rests on this variable
   * reaching the SERVER process — the harnesses only drive it over HTTP and
   * cannot influence where a row lands. If this line ever reads
   * `leadops-data`, the run is about to write test leads into the real
   * store and the operator needs to see that before the journeys start,
   * not afterwards in a diff.
   */
  line(`    lead store: ${baseEnv.LEADOPS_DATA_DIR ?? "leadops-data (PROTECTED — real leads!)"}`);
  serverProc = spawn(process.execPath, ["scripts/dev-pglite.mjs", "-p", String(PORT)], {
    env: baseEnv,
    detached: process.platform !== "win32",
  });
  let serverLog = "";
  let exited = null;
  const tee = (d) => {
    const s = d.toString();
    serverLog += s;
    if (!QUIET) for (const l of s.split(/\r?\n/)) if (l.trim()) line(`    [server] ${l}`);
  };
  serverProc.stdout?.on("data", tee);
  serverProc.stderr?.on("data", tee);
  serverProc.on("close", (code) => { exited = code ?? 0; });

  while (Date.now() - started < SERVER_TIMEOUT_MS) {
    if (exited !== null) {
      return { ok: false, reason: `dev:pglite exited with ${exited} before it was ready`, log: serverLog, ms: Date.now() - started };
    }
    const h = await health();
    if (h?.status === "up") {
      /**
       * !!  A SERVER THAT IS UP ON THE WRONG DRIVER PROVES NOTHING. The mock
       *     reimplements the RPCs in TypeScript and enforces no RLS at all -
       *     everything below would pass and nothing would be demonstrated.
       *     This is the single most valuable assertion in the whole file.
       */
      if (h.driver !== "pglite") {
        return { ok: false, reason: `the server answered on driver "${h.driver}", not pglite - nothing below would be evidence`, log: serverLog, ms: Date.now() - started };
      }
      return { ok: true, ms: Date.now() - started, driver: h.driver, bootId: h.bootId ?? null, profile: h.deploymentProfile ?? null };
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  return { ok: false, reason: `/api/health never returned status "up" within ${Math.round(SERVER_TIMEOUT_MS / 1000)}s`, log: serverLog, ms: Date.now() - started };
}

async function stopServer() {
  if (!serverProc) return;
  line(`\n  stopping the dev:pglite server (pid ${serverProc.pid}) ...`);
  await killTree(serverProc.pid);
  serverProc = null;
  // A port still held means something outlived the kill, and the next run
  // would silently measure it. Say so rather than assume.
  await new Promise((r) => setTimeout(r, 1200));
  const free = await portFree(PORT);
  line(free ? `  port ${PORT} released.` : `  !! port ${PORT} is STILL HELD - a stray process outlived the kill.`);
}

/* ── counting ─────────────────────────────────────────────────────────── */
function extract(step, raw) {
  const text = stripAnsi(raw);
  const counts = {};
  for (const spec of step.counts ?? []) {
    if (spec.tally) {
      const re = new RegExp(spec.re.source, spec.re.flags.includes("g") ? spec.re.flags : `${spec.re.flags}g`);
      counts[spec.keys[0]] = (text.match(re) ?? []).length;
      continue;
    }
    const m = text.match(spec.re);
    if (!m) continue;
    spec.keys.forEach((k, i) => {
      if (m[i + 1] === undefined) return;
      if (counts[k] !== undefined) return; // first pattern to match a key wins
      counts[k] = spec.text ? m[i + 1] : Number(m[i + 1]);
    });
  }
  return counts;
}

/**
 * run-all-probes prints `  PASS  probe:name    12.3s` per probe. Recovering
 * those gives per-probe rows without re-running anything.
 */
function parseSubProbes(raw) {
  const re = /^ {2}(PASS|FAIL) {2}(probe:[A-Za-z0-9:_-]+)\s+([\d.]+)s\s*$/gm;
  const out = [];
  for (const m of stripAnsi(raw).matchAll(re)) {
    out.push({ id: m[2], status: m[1].toLowerCase(), durationMs: Math.round(Number(m[3]) * 1000) });
  }
  return out;
}

/* ── in-process steps ─────────────────────────────────────────────────── */

/**
 * !!  DOES THE FLAG MATRIX ACTUALLY COVER THE FLAGS THAT EXIST?
 *
 *     probe-persona-flag-matrix.mjs builds its flag list at runtime from
 *     `map-flag-surfaces.mjs --json`, which is itself derived by reading
 *     src/app for `isEnabled("...")` calls. So it is genuinely dynamic - a
 *     flag added today is picked up today, with no list to update here or
 *     anywhere else. That was worth confirming rather than assuming, and it
 *     is why this step asserts the property instead of hardcoding names.
 *
 *     But dynamic is not the same as complete, and the gap is silent:
 *
 *       · a flag no page or route reads      -> never appears in the map
 *       · a flag read only on a dynamic URL  -> `probeable: []`, and the
 *         matrix filters it out without comment
 *
 *     In both cases the matrix reports a clean sweep having never touched
 *     the flag. That is the filtered-screenshot defect again, so the numbers
 *     are surfaced here: probeable flags are the real coverage figure, and
 *     the uncovered ones are NAMED. The full list is written to
 *     campaign-results.json, so two runs can be diffed to confirm a newly
 *     added flag actually entered the matrix rather than landing uncovered.
 */
function flagCoverage() {
  const log = [];
  const say = (s) => { log.push(s); if (!QUIET) line(`    | ${s}`); };

  let map;
  try {
    const raw = execFileSync(process.execPath, ["scripts/map-flag-surfaces.mjs", "--json"], {
      encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
    });
    map = JSON.parse(raw);
  } catch (e) {
    return { ok: false, counts: {}, log: log.join("\n"), reason: `map-flag-surfaces.mjs --json failed: ${e?.message ?? e}` };
  }

  const entries = map.flags ?? [];
  const probeable = entries.filter((f) => f.probeable.length > 0).map((f) => f.flag).sort();
  const dynamicOnly = entries.filter((f) => f.probeable.length === 0).map((f) => f.flag).sort();

  // The universe of declared flags, read from the seed the mock and pglite
  // both load. Read-only - this step never writes to mock-data/.
  let declared = [];
  try {
    const csv = readFileSync("mock-data/feature_flags.csv", "utf8").split(/\r?\n/).slice(1);
    declared = csv.map((l) => l.split(",")[0].trim()).filter(Boolean).sort();
  } catch {
    say("!! mock-data/feature_flags.csv is unreadable - the declared-flag universe is unknown.");
  }

  const referenced = new Set(entries.map((f) => f.flag));
  const unreferenced = declared.filter((f) => !referenced.has(f));

  say(`${declared.length} flags declared in mock-data/feature_flags.csv`);
  say(`${entries.length} of them are read by at least one page or route`);
  say(`${probeable.length} have a statically-addressable surface - THIS is what probe:flags exercises`);
  if (dynamicOnly.length) {
    say(`${dynamicOnly.length} are read only behind a dynamic [id] route, so the matrix skips them:`);
    say(`   ${dynamicOnly.join(", ")}`);
  }
  if (unreferenced.length) {
    say(`${unreferenced.length} are declared but read by no page or route - zero matrix coverage:`);
    say(`   ${unreferenced.join(", ")}`);
  }
  say("the matrix flag list is derived at runtime from map-flag-surfaces.mjs, not hardcoded,");
  say("so a flag added by another branch enters the matrix as soon as a surface reads it.");

  return {
    ok: true,
    counts: { declared: declared.length, referenced: entries.length, probeable: probeable.length, dynamicOnly: dynamicOnly.length, unreferenced: unreferenced.length },
    log: log.join("\n"),
    detail: { probeable, dynamicOnly, unreferenced },
  };
}

/** Every non-dynamic page URL under src/app, plus the two cheap JSON reads. */
function warmTargets() {
  const ROOT = "src/app";
  const urls = new Set(["/api/health", "/api/config", "/"]);
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry === "page.tsx") {
        const parts = relative(ROOT, full).split(sep);
        parts.pop();
        const url = "/" + parts.filter((p) => !(p.startsWith("(") && p.endsWith(")"))).join("/");
        // A `[id]` cannot be requested blind, and inventing an id would warm
        // a 404 path rather than the real one.
        if (!/\[[^\]]+\]/.test(url)) urls.add(url === "/" ? "/" : url.replace(/\/$/, ""));
      }
    }
  };
  try { walk(ROOT); } catch { /* fall back to the core three */ }
  return [...urls];
}

/**
 * Warm every route a timed step might hit, so the first such step is not
 * charged for the Turbopack compile of the whole app. Deliberately
 * sequential: parallel cold compiles contend for the same single-threaded
 * bundler and make the wall clock worse, not better.
 */
async function warmRoutes() {
  const log = [];
  const say = (s) => { log.push(s); if (!QUIET) line(`    | ${s}`); };
  const targets = warmTargets();
  const started = Date.now();

  say(`warming ${targets.length} route(s) so the first timed step is not charged for the cold compile.`);
  say(`budget ${Math.round(WARMUP_BUDGET_MS / 1000)}s. This is ARRANGEMENT, not evidence - nothing here can fail the campaign.`);

  let warmed = 0;
  let failed = 0;
  let budgetHit = false;
  let slowest = { url: null, ms: 0 };

  for (const url of targets) {
    if (Date.now() - started > WARMUP_BUDGET_MS) { budgetHit = true; break; }
    const t0 = Date.now();
    try {
      // A non-200 still compiled the route, which is the whole point. The
      // status is the next step's business to judge, not this one's.
      await fetch(`${BASE}${url}`, { cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(90_000) })
        .then((r) => r.arrayBuffer().catch(() => null));
      warmed++;
    } catch {
      failed++;
    }
    const ms = Date.now() - t0;
    if (ms > slowest.ms) slowest = { url, ms };
    if (ms > 5000) say(`  ${url} took ${secs(ms)} to compile`);
  }

  say(`warmed ${warmed} route(s) in ${clock(Date.now() - started)}; ${failed} unreachable; slowest ${slowest.url ?? "-"} at ${secs(slowest.ms)}`);
  if (budgetHit) say(`!! the ${Math.round(WARMUP_BUDGET_MS / 1000)}s warmup budget ran out with ${targets.length - warmed - failed} route(s) uncompiled - they will be paid for by whichever step reaches them first.`);

  return {
    ok: true,
    counts: { warmed, unreachable: failed, slowestMs: slowest.ms, budgetExhausted: budgetHit ? 1 : 0 },
    log: log.join("\n"),
    detail: { slowest, targets: targets.length },
  };
}

/**
 * Keep equal to `STALE_AFTER_DAYS` in refresh-seed-clock.mjs and to the
 * threshold in shoot-screens.mjs. Those two drifted apart once already and
 * the result was a sweep that refused to run while the fix it recommended
 * did nothing.
 */
const STALE_AFTER_DAYS = 0.15;

function seedDriftDays() {
  try {
    const epoch = Date.parse(readFileSync(join("mock-data", ".seed-epoch"), "utf8").trim());
    if (!Number.isFinite(epoch)) return null;
    return (Date.now() - epoch) / 86_400_000;
  } catch {
    return null;
  }
}

/** Re-arrange between the probes and the screenshot sweep. See the step. */
async function recheckSeed() {
  const log = [];
  const say = (s) => { log.push(s); if (!QUIET) line(`    | ${s}`); };

  const drift = seedDriftDays();
  if (drift === null) {
    say("mock-data/.seed-epoch is missing or unparseable - cannot measure drift, leaving the seed alone.");
    say("shoot will make its own judgement; if it refuses, that refusal is the real finding.");
    return { ok: true, counts: { driftHours: -1, refreshed: 0 }, log: log.join("\n") };
  }

  say(`seed drift is now ${(drift * 24).toFixed(2)}h; shoot refuses above ${(STALE_AFTER_DAYS * 24).toFixed(1)}h.`);
  if (drift <= STALE_AFTER_DAYS) {
    say("still fresh - no refresh and no restart needed.");
    return { ok: true, counts: { driftHours: Number((drift * 24).toFixed(2)), refreshed: 0 }, log: log.join("\n") };
  }

  say("STALE. Refreshing the seed, then restarting the server so pglite reloads the CSVs at boot.");
  const refresh = await runChild({ id: "seed:recheck/seed:refresh", npm: "seed:refresh", timeout: 10 * 60_000 });
  if (refresh.code !== 0) {
    return { ok: false, counts: { driftHours: Number((drift * 24).toFixed(2)), refreshed: 0 }, log: log.join("\n"),
      reason: `the seed had drifted ${(drift * 24).toFixed(2)}h and seed:refresh failed (exit ${refresh.code}), so shoot would refuse to start` };
  }

  await stopServer();
  const restarted = await startServer();
  if (!restarted.ok) {
    serverUp = false;
    serverFailure = restarted.reason;
    return { ok: false, counts: { driftHours: Number((drift * 24).toFixed(2)), refreshed: 1 }, log: log.join("\n"),
      reason: `seed refreshed, but the server did not come back: ${restarted.reason}` };
  }
  say(`server restarted on ${BASE} in ${clock(restarted.ms)}, driver=${restarted.driver}.`);

  const warm = await warmRoutes();
  const after = seedDriftDays();
  say(`drift after refresh: ${after === null ? "unknown" : `${(after * 24).toFixed(2)}h`}. Re-warmed ${warm.counts.warmed} route(s).`);

  return {
    ok: true,
    counts: { driftHours: Number((drift * 24).toFixed(2)), refreshed: 1, rewarmed: warm.counts.warmed },
    log: log.join("\n"),
  };
}

async function runFn(step) {
  const started = Date.now();
  try {
    const r = await step.fn();
    return { code: r.ok ? 0 : 1, out: r.log ?? "", ms: Date.now() - started, note: r.reason, counts: r.counts ?? {}, detail: r.detail };
  } catch (e) {
    return { code: 1, out: "", ms: Date.now() - started, note: `threw: ${e?.message ?? e}`, counts: {} };
  }
}

/* ═══════════════════════════════════════════════════════════════════════
 *  RUN
 * ═══════════════════════════════════════════════════════════════════════ */
line("");
line("  ".padEnd(78, "="));
line("   CAMPAIGN - every suite in this repository, one verdict");
line("  ".padEnd(78, "="));
line(`   node ${process.version} on ${process.platform}   started ${new Date().toISOString()}`);
line(`   ${STEPS.length} step(s)${ONLY ? `, --only ${ONLY}` : ""}${SKIP ? `, --skip ${SKIP}` : ""}`);
line("");

const results = [];
let serverUp = false;
let serverFailure = null;

const record = (step, status, extra) => {
  const r = { id: step.id, group: step.group, status, counts: {}, durationMs: 0, ...extra };
  results.push(r);
  return r;
};

for (const step of STEPS) {
  const excluded = exclusion.get(step.id);
  if (excluded) {
    record(step, "skipped", { reason: excluded });
    line(`  SKIP  ${step.id.padEnd(22)} ${excluded}`);
    continue;
  }

  /* credentials */
  if (step.needs) {
    const missing = step.needs.filter((k) => !credential(k));
    if (missing.length) {
      const reason = `credential not set: ${missing.join(", ")} (looked in the environment and .env.local)`;
      record(step, "skipped", { reason, missingCredentials: missing });
      line(`  SKIP  ${step.id.padEnd(22)} ${reason}`);
      continue;
    }
  }

  /* the server step itself */
  if (step.server) {
    line(`\n  --- ${step.id} ------------------------------------------------`);
    const r = await startServer();
    if (r.ok) {
      serverUp = true;
      record(step, "pass", { durationMs: r.ms, counts: { readySeconds: Math.round(r.ms / 1000) }, note: `driver=${r.driver} base=${BASE}` });
      line(`  PASS  ${step.id.padEnd(22)} ready in ${clock(r.ms)} on ${BASE}, driver=${r.driver}`);
    } else {
      serverFailure = r.reason;
      record(step, "fail", { durationMs: r.ms ?? 0, reason: r.reason });
      line(`  FAIL  ${step.id.padEnd(22)} ${r.reason}`);
    }
    continue;
  }

  if (step.needsServer && !serverUp) {
    const reason = `the dev:pglite server is not up: ${serverFailure ?? "it was never started"}`;
    record(step, "skipped", { reason });
    line(`  SKIP  ${step.id.padEnd(22)} ${reason}`);
    continue;
  }

  line(`\n  --- ${step.id} ------------------------------------------------`);
  if (step.external) line(`    ! EXTERNAL: this step reaches ${step.external}`);
  const run = step.fn ? await runFn(step) : await runChild(step);
  const counts = step.fn ? run.counts : extract(step, run.out);

  /* classify */
  let status = "pass";
  let reason = null;

  if (step.assertionless) {
    status = "skipped";
    reason = `not evidence: ${step.assertionless}`;
  } else if (run.code === 124) {
    status = "fail";
    reason = run.note;
  } else if (run.code !== 0) {
    status = "fail";
    reason = run.note ?? `exited ${run.code}`;
  } else if (step.work) {
    const n = step.work.of(counts);
    if (n === null || n === undefined || Number.isNaN(n)) {
      /**
       * Fail closed. An output whose totals cannot be found is a measuring
       * apparatus that stopped measuring, and "exit 0" is precisely the
       * signal that is worthless in that situation.
       */
      status = "fail";
      reason = `exited 0 but the ${step.work.unit} count could not be found in the output - the step may have done nothing, or its report format changed`;
    } else if (n === 0) {
      status = "fail";
      reason = `exited 0 having produced ZERO ${step.work.unit} - a step that did no work is not evidence`;
    }
  }

  const warn = status === "pass" && step.warnOn ? step.warnOn(counts) : null;
  const tail = stripAnsi(run.out).split(/\r?\n/).filter((l) => l.trim()).slice(-30);
  const subProbes = step.subProbes ? parseSubProbes(run.out) : undefined;
  /**
   * The sweep said "N/M passed" and also printed a line per probe. If those
   * two disagree, one of them is not measuring what it claims - fail rather
   * than pick a favourite.
   */
  if (subProbes && counts.total !== undefined && subProbes.length !== counts.total && status === "pass") {
    status = "fail";
    reason = `the sweep reported ${counts.total} probe(s) but printed ${subProbes.length} per-probe result line(s) - the two disagree, so neither is trustworthy`;
  }
  record(step, status, {
    durationMs: run.ms, exitCode: run.code, counts, reason,
    warning: warn ?? undefined,
    work: step.work ? { unit: step.work.unit, value: step.work.of(counts) } : null,
    workNote: step.work ? undefined : step.why,
    detail: run.detail,
    subProbes,
    outputTail: status === "pass" && !warn ? undefined : tail,
  });

  const shown = Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(" ") || "-";
  line(`  ${status.toUpperCase().padEnd(5)} ${step.id.padEnd(22)} ${clock(run.ms)}  ${shown}`);
  if (reason) line(`        ${reason}`);
  if (warn) line(`        note: ${warn}`);
}

await stopServer();

/* ═══════════════════════════════════════════════════════════════════════
 *  SUMMARY
 * ═══════════════════════════════════════════════════════════════════════ */
const pass = results.filter((r) => r.status === "pass");
const fail = results.filter((r) => r.status === "fail");
const skip = results.filter((r) => r.status === "skipped");
const totalMs = Date.now() - STARTED;

line("");
line("  ".padEnd(78, "="));
line("   SUMMARY");
line("  ".padEnd(78, "="));
line("");
const W = { step: 22, status: 8, counts: 30 };
line(`  ${"STEP".padEnd(W.step)}${"STATUS".padEnd(W.status)}${"COUNTS".padEnd(W.counts)}TIME`);
line(`  ${"-".repeat(W.step - 1)} ${"-".repeat(W.status - 1)} ${"-".repeat(W.counts - 1)} ------`);
for (const r of results) {
  const c = Object.entries(r.counts ?? {}).map(([k, v]) => `${k}=${v}`).join(" ");
  const shown = (c || "-").slice(0, W.counts - 1);
  line(`  ${r.id.padEnd(W.step)}${r.status.toUpperCase().padEnd(W.status)}${shown.padEnd(W.counts)}${r.durationMs ? clock(r.durationMs) : "-"}`);
  if (r.status !== "pass" && r.reason) line(`  ${"".padEnd(W.step)}  ^ ${r.reason}`);
  if (r.warning) line(`  ${"".padEnd(W.step)}  ^ note: ${r.warning}`);
}
line("");
line(`  legend: COUNTS "-" means the step has no countable unit (a boolean check), NOT zero.`);
line(`          SKIPPED is never a pass. Every skip names its reason above.`);
line("");

/**
 * The three HTTP flag matrices run inside the `probes` sweep rather than as
 * their own steps (see the `flags` group for why). Without this they would
 * be invisible in the summary - folded into a single "43/45" - and the
 * owner asked specifically for the on/off matrices, so they are named.
 */
const sweep = results.find((r) => r.id === "probes");
if (sweep?.subProbes?.length) {
  const flagProbes = sweep.subProbes.filter((p) => p.id.includes("flag"));
  if (flagProbes.length) {
    line("  flag matrices, run inside the `probes` sweep:");
    for (const p of flagProbes) line(`    ${p.status.toUpperCase().padEnd(5)} ${p.id.padEnd(26)} ${clock(p.durationMs)}`);
  } else {
    line("  !! the `probes` sweep printed no flag-matrix probe at all - probe:flags did not run.");
  }
  const otherFails = sweep.subProbes.filter((p) => p.status === "fail" && !p.id.includes("flag"));
  if (otherFails.length) {
    line(`  other failing probes: ${otherFails.map((p) => p.id).join(", ")}`);
  }
  line("");
}

if (fail.length) {
  line("  FAILURES:\n");
  for (const f of fail) {
    line(`   ${f.id} - ${f.reason}`);
    for (const l of (f.outputTail ?? []).slice(-12)) line(`      ${l}`);
    line("");
  }
}

/**
 * The skipped list names the CREDENTIAL where one is missing and the step
 * otherwise, because "skipped: RAZORPAY_KEY_ID" tells you what to do next and
 * "skipped: 3" tells you nothing. Capped so the verdict stays one readable
 * line; the table above is the complete record.
 */
const skipNames = [...new Set(skip.flatMap((s) => s.missingCredentials ?? [s.id]))];
const shownSkips = skipNames.slice(0, 6).join(", ") + (skipNames.length > 6 ? `, +${skipNames.length - 6} more` : "");
/**
 * !!  A RUN THAT PASSED NOTHING IS NOT A CLEAN RUN.
 *
 *     `--only typoed-name` selected no step, every step was filed SKIPPED,
 *     and the campaign exited 0 reporting "no failures". That is the same
 *     shape as the zero-screenshot sweep this whole file is built against -
 *     the aggregate cannot be allowed to do what it refuses to let its
 *     steps do.
 */
const ranNothing = pass.length === 0;
const verdict =
  `${pass.length} passed · ${fail.length} failed · ${skip.length} skipped` +
  (skip.length ? ` (${shownSkips})` : "");

line(`  VERDICT: ${verdict}`);
if (ranNothing) {
  line(`  NO STEP PASSED. ${skip.length === results.length ? "Every step was skipped - check the --only/--skip patterns against `--list`." : ""}`);
}
line(`  ${clock(totalMs)} wall clock. ${
  fail.length ? "THE CAMPAIGN FAILED."
  : ranNothing ? "THE CAMPAIGN PROVED NOTHING - zero steps passed, which is a failure, not a clean run."
  : skip.length ? "No failures, but the run was NOT complete - see the skips."
  : "Clean run."
}`);
line("");

/* machine-readable, so the next run can diff against this one */
const payload = {
  startedAt: new Date(STARTED).toISOString(),
  finishedAt: new Date().toISOString(),
  durationMs: totalMs,
  host: { node: process.version, platform: process.platform, cwd: process.cwd() },
  base: BASE,
  invocation: args,
  verdict: {
    passed: pass.length, failed: fail.length, skipped: skip.length,
    ok: fail.length === 0 && !ranNothing,
    complete: fail.length === 0 && skip.length === 0,
    ranNothing,
    line: verdict,
  },
  steps: results,
};
writeFileSync(RESULTS_FILE, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
line(`  wrote ${RESULTS_FILE}`);
if (has("log")) {
  writeFileSync("campaign-log.txt", transcript.join("\n"), "utf8");
  line(`  wrote campaign-log.txt`);
}
line("");

process.exit(fail.length || ranNothing ? 1 : 0);
