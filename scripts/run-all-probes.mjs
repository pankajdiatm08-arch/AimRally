#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  EVERY PROBE, IN ONE PASS, WITH ONE SUMMARY
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *  There are ~45 `probe:*` scripts. Run individually they are 45 commands and
 *  45 separate verdicts to keep in your head; a run that goes green except
 *  for one probe nobody re-read is indistinguishable from a clean run.
 *
 *  ⚠️  SEQUENTIAL, DELIBERATELY. Several probes toggle feature flags and put
 *      them back. Run concurrently they would observe each other's flags and
 *      report failures that are really interference — the worst kind of
 *      flake, because it looks like a product defect.
 *
 *  ⚠️  A PROBE THAT CANNOT RUN IS NOT A PROBE THAT PASSED. Anything that
 *      exits non-zero is reported with its last lines, and the runner's own
 *      exit code is non-zero. Nothing is silently skipped.
 *
 *  Usage: node scripts/run-all-probes.mjs [--only pattern] [--skip pattern]
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const args = process.argv.slice(2);
const argOf = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : null; };
const ONLY = argOf("only");
const SKIP = argOf("skip");
const BASE = argOf("base") ?? "http://127.0.0.1:3000";

/**
 * ⚠️  THE PROBES DISAGREE ABOUT HOW TO BE TOLD WHERE THE SERVER IS, AND SIX
 *     OF THEM "FAILED" FOR THAT REASON ALONE.
 *
 *     Three conventions are in use — `process.env.PROBE_BASE`,
 *     `process.env.BASE_URL`, and `process.argv[2]` — and most default to
 *     port **3100** while the journeys and the screenshot sweep use 3000.
 *     Run without help, a probe simply gets ECONNREFUSED and reports a
 *     failure that says nothing about the product.
 *
 *     That is the worst kind of red: it looks exactly like a defect, costs
 *     real time to chase, and trains you to ignore the suite. So the runner
 *     satisfies all three conventions rather than leaving each probe to
 *     fall over on setup.
 *
 * ⚠️  AND TWO NEED SECRETS. `probe:credit-expiry` and
 *     `probe:partner-rung` drive `/api/cron/*`, which fails closed without
 *     `CRON_SECRET`; `probe:finished-classes` needs `E2E_ARRANGE_SECRET`.
 *     Both live in `.env.local`, which a child `npm run` does not read.
 *     Read here and passed down, so "the secret was not set" stops being
 *     indistinguishable from "the endpoint refused me".
 */
const envFromDotLocal = (() => {
  const out = {};
  if (!existsSync(".env.local")) return out;
  for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
})();

const childEnv = {
  ...process.env,
  ...envFromDotLocal,
  BASE_URL: BASE,
  PROBE_BASE: BASE,
  E2E_BASE_URL: BASE,
  /*
   * ⚠️  THIS COVERS THE PROBES, NOT THE SERVER — AND THE SERVER IS WHERE A
   *     LEAD WOULD ACTUALLY BE WRITTEN.
   *
   *     A probe drives the app over HTTP, so the CSV is written by the
   *     process serving `${BASE}`, which this runner did not start and
   *     cannot re-environ. Setting it here only protects a probe that
   *     touches the files directly (none do today, and one might).
   *
   *     The reminder below is the honest half of the mechanism. Start the
   *     server with LEADOPS_DATA_DIR set, or accept that a probe which
   *     reaches /api/sales/* writes into the real store.
   */
  LEADOPS_DATA_DIR: process.env.LEADOPS_DATA_DIR ?? ".leadops-test-data",
};

if (!process.env.LEADOPS_DATA_DIR) {
  console.log(
    `\n  note  the server at ${BASE} decides where a lead write lands, not this\n` +
    "        runner. If it was started without LEADOPS_DATA_DIR it is writing to\n" +
    "        leadops-data/ — the protected store. Restart it with\n" +
    "        LEADOPS_DATA_DIR=.leadops-test-data to sandbox the run.\n"
  );
}

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
let probes = Object.keys(pkg.scripts).filter((k) => k.startsWith("probe:")).sort();

/*
 * Excluded by default, with reasons — never silently.
 *   · razorpay-live reaches the real gateway and creates real test orders;
 *     it is a deliberate act, not part of a sweep.
 *   · concurrency needs a Supabase URL, not the local dev server.
 */
const NEEDS_EXPLICIT_RUN = new Set([
  "probe:razorpay-live",   // reaches the real gateway and creates real test orders
  "probe:concurrency",     // needs a Supabase URL and several connections
  "probe:cross-tenant",    // needs a Supabase URL; PGlite has no `authenticated` role
]);
probes = probes.filter((p) => !NEEDS_EXPLICIT_RUN.has(p));
/*
 * !!  COMMA LISTS, AND A FILTER THAT MATCHES NOTHING IS A FAILURE.
 *
 *     `--only` took one substring. A background task here is killed at about
 *     30 minutes (measured: the earlier campaign log spans exactly 30), and the
 *     sweep of 41 probes is longer than that, so it has to be run in chunks —
 *     which a single substring cannot express. A comma list can.
 *
 *     The matching rule is `includes`, so `probe:branding` also selects
 *     `probe:branding-race`; name the longer one first if that matters.
 *
 *     And the failure mode this repository keeps meeting: a filter that
 *     matches NOTHING used to print "Running 0 probe(s)" and "0/0 probe(s)
 *     passed" and exit 0 — a typo in `--only` was indistinguishable from a
 *     clean sweep. Zero probes selected is now an error.
 */
const matchesAny = (list, name) =>
  list.split(",").map((s) => s.trim()).filter(Boolean).some((s) => name.includes(s));
if (ONLY) probes = probes.filter((p) => matchesAny(ONLY, p));
if (SKIP) probes = probes.filter((p) => !matchesAny(SKIP, p));
if (!probes.length) {
  console.error(`\n  ✗ No probes matched --only "${ONLY ?? ""}" --skip "${SKIP ?? ""}". Running nothing is not a pass.\n`);
  process.exit(2);
}

/**
 * ⚠️  A HUNG PROBE USED TO STALL THE WHOLE SWEEP. `probe:input-validation`
 *     sat for sixteen minutes with no output and the run simply stopped
 *     progressing — which looks identical to "still working" and is the
 *     reason two earlier sweeps had to be killed with most probes never
 *     reached.
 *
 *     A timeout turns that into one reported failure instead of a dead run.
 *     6 minutes is comfortably longer than the slowest honest probe measured
 *     here (`probe:404s` at 198s) and short enough that a hang costs the
 *     sweep one slot rather than the afternoon.
 */
const TIMEOUT_MS = Number(argOf("timeout") ?? 360_000);

const run = (name) => new Promise((resolve) => {
  const started = Date.now();
  /**
   * ⚠️  NO POSITIONAL ARGUMENT. An earlier version passed `-- <base>`, on the
   *     assumption that argv[2] always means "base url". It does not:
   *     `probe-signup.mjs` is `<serverLogPath> [baseUrl]`, so the base URL
   *     arrived where the log path was expected and the probe failed
   *     claiming the OTP never reached the server log.
   *
   *     That is a runner bug wearing a product bug's clothes, which is
   *     exactly what this file exists to avoid. Configuration goes through
   *     the ENVIRONMENT, which every probe reads the same way; a probe with
   *     its own positional convention is run on its own terms, not guessed
   *     at from here.
   */
  const child = spawn("npm", ["run", name, "--silent"], { shell: true, env: childEnv });
  let out = "";
  child.stdout.on("data", (d) => { out += d.toString(); });
  child.stderr.on("data", (d) => { out += d.toString(); });
  let settled = false;
  const finish = (code, note) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    resolve({ name, code, out: note ? `${out}\n${note}` : out, ms: Date.now() - started });
  };

  const timer = setTimeout(() => {
    // `tree-kill` is not available; killing the shell leaves the node child,
    // so the sweep moves on and the stray exits with its own parent shell.
    try { child.kill("SIGKILL"); } catch { /* already gone */ }
    finish(124, `TIMED OUT after ${Math.round(TIMEOUT_MS / 1000)}s — killed so the sweep could continue.`);
  }, TIMEOUT_MS);

  child.on("close", (code) => finish(code));
  child.on("error", (e) => finish(1, `could not start: ${e.message}`));
});

/*
 * !!  REFUSE TO RUN AGAINST THE WRONG KIND OF SERVER.
 *
 *     On 3 Oct 2026 nine probes in a row failed with "mock-signin answered
 *     404" and "Sign in required", each looking like a different product
 *     defect. They were not: the process on port 3000 was a plain dev server
 *     that had started on the REAL Supabase driver, because the QA URL and key
 *     had just been added to `.env.local` and `client.ts` auto-selects
 *     Supabase when they exist. Persona sign-in is refused there by design, so
 *     every probe that needs a persona aborted. Nine red results, one cause,
 *     and an hour of reading them as findings.
 *
 *     Worse, had a legacy key worked, the probes would have been toggling
 *     feature flags and writing data in a live QA project.
 *
 *     `/api/health` reports the driver. These probes are for the local
 *     drivers; `probe:concurrency` and `probe:cross-tenant`, which want a real
 *     project, are excluded above for exactly that reason. `--allow-supabase`
 *     exists for the day someone means it.
 */
if (!args.includes("--allow-supabase")) {
  let health = null;
  try {
    const res = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(20_000) });
    health = (await res.json())?.data ?? null;
  } catch (e) {
    console.error(`\n  ✗ Nothing is answering at ${BASE}/api/health (${e.message}). Running probes against nothing is not a pass.\n`);
    process.exit(2);
  }
  if (health?.driver === "supabase") {
    console.error(
      `\n  ✗ The server at ${BASE} is running the SUPABASE driver, i.e. a real project.\n` +
      `    Probes toggle feature flags and write data; they belong on \`npm run dev:pglite\`.\n` +
      `    (If you really mean it: --allow-supabase.)\n`
    );
    process.exit(2);
  }
  console.log(`\n  server: driver=${health?.driver ?? "?"} at ${BASE}`);
}

console.log(`\n  Running ${probes.length} probe(s) sequentially\n`);
const results = [];
for (const name of probes) {
  const r = await run(name);
  results.push(r);
  const mark = r.code === 0 ? "PASS" : "FAIL";
  console.log(`  ${mark}  ${name.padEnd(34)} ${(r.ms / 1000).toFixed(1)}s`);
}

const failed = results.filter((r) => r.code !== 0);
console.log(`\n  ${results.length - failed.length}/${results.length} probe(s) passed\n`);

for (const f of failed) {
  console.log(`\n── ${f.name} (exit ${f.code}) ${"─".repeat(Math.max(0, 50 - f.name.length))}`);
  const lines = f.out.split("\n").filter((l) => l.trim());
  for (const l of lines.slice(-18)) console.log(`   ${l}`);
}

if (NEEDS_EXPLICIT_RUN.size) {
  console.log(`\n  not run here (deliberate): ${[...NEEDS_EXPLICIT_RUN].join(", ")}`);
}
process.exitCode = failed.length ? 1 : 0;
