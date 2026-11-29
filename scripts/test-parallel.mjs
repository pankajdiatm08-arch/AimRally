/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE WHOLE BROWSER-AND-HTTP SUITE, SHARDED ACROSS ISOLATED DATABASES
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY THIS IS SAFE HERE AND WOULD NOT BE AGAINST SUPABASE.
 *
 *      PGlite runs INSIDE the Next.js process. So `dev:pglite -p 3101` and
 *      `dev:pglite -p 3102` are not two clients of one database — they are
 *      two separate Postgres instances, each built from the same 194
 *      migrations and the same seed CSVs, sharing nothing.
 *
 *      That turns pglite's single-connection limit from an obstacle into
 *      the thing that makes sharding trivial: probes cannot contend for
 *      rows, cannot see each other's writes, and cannot leave state behind
 *      for the next shard. Running this same fan-out against one shared
 *      Supabase project would be the opposite — a probe that pays for a
 *      seat would break another probe asserting the seat is free.
 *
 *  ⚠️  AND IT IS WHY SEQUENTIAL WAS NEVER MERELY SLOW. Against ONE server,
 *      `probe-input-validation` cancelled a class and the next suite saw a
 *      cancelled class; that mutation then reached the committed seed and
 *      failed a journey. Isolation per shard removes the whole category.
 *
 *  ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  MEASURED ON THIS MACHINE: THE DEFAULT IS 1. READ THIS BEFORE
 *      RAISING IT.
 *  ═══════════════════════════════════════════════════════════════════════
 *
 *      A `next dev` process with pglite inside it GROWS UNBOUNDEDLY under
 *      probe load. Measured: after one shard of six money probes, the
 *      server on port 3102 held **6.5 GB resident** with 2086s of CPU. Two
 *      such servers took a 16 GB machine to 3.6 GB free; five took it to
 *      1.2 GB.
 *
 *      What memory starvation looks like here is NOT an out-of-memory
 *      error. It looks like PRODUCT BUGS:
 *
 *        · probes received Next's HTML error page where JSON was expected
 *          and reported `404 undefined`;
 *        · suites aborted with "no paid class with spare seats in the
 *          seed" — about a seeded class the same server had served
 *          correctly minutes earlier.
 *
 *      Every one of those was investigated as a regression. None was one.
 *
 *      So extra shards buy wall-clock and pay in FALSE FAILURES, which is
 *      the worst trade available to a harness: a red run nobody believes
 *      is no better than a green run nobody checked. The bottleneck is
 *      memory and Turbopack compilation, NOT the database.
 *
 *      Budget roughly 4 GB per shard, and if something fails in a way that
 *      looks impossible, check free memory before reading the diff.
 *
 *  Usage:
 *      node scripts/test-parallel.mjs              sequential, fresh DB per shard
 *      node scripts/test-parallel.mjs --shards 2   only with ~8 GB spare
 *      node scripts/test-parallel.mjs --keep       leave servers running
 *
 *  Unit tests are NOT here: vitest already runs them across worker threads
 *  in one process with no server at all, and `npm run test:unit` is faster
 *  than anything this could add.
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const argOf = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const KEEP = args.includes("--keep");
const BASE_PORT = Number(argOf("port", 3101));
const LOG_DIR = join(process.cwd(), ".parallel-logs");

/**
 * The work, grouped into shards. Each group runs SEQUENTIALLY on its own
 * server; the groups run in parallel with each other.
 *
 * Balanced by rough wall-clock, not by count — `journeys` alone is worth
 * about as much as a dozen probes.
 */
const SHARDS = [
  {
    name: "journeys",
    jobs: [["node", ["scripts/journey-ui.mjs"]]],
  },
  {
    name: "probes-money",
    jobs: [
      ["node", ["scripts/probe-seat-payment.mjs"]],
      ["node", ["scripts/probe-seat-holds.mjs"]],
      ["node", ["scripts/probe-webhook-replay.mjs"]],
      ["node", ["scripts/probe-series-resume.mjs"]],
      ["node", ["scripts/probe-money-recovery.mjs"]],
      ["node", ["scripts/probe-first-time-purchase.mjs"]],
    ],
  },
  {
    name: "probes-state",
    jobs: [
      ["node", ["scripts/probe-finished-classes.mjs"]],
      ["node", ["scripts/probe-audit-p1s.mjs"]],
      ["node", ["scripts/probe-profile-photos.mjs"]],
      ["node", ["scripts/probe-404s.mjs"]],
      ["node", ["scripts/probe-input-validation.mjs"]],
    ],
  },
  {
    name: "probes-flags-identity",
    jobs: [
      ["node", ["scripts/probe-flag-console.mjs"]],
      ["node", ["scripts/probe-flag-hierarchy.mjs"]],
      ["node", ["scripts/probe-persona-flag-matrix.mjs"]],
      ["node", ["scripts/probe-phone-signin-is-not-signup.mjs"]],
      ["node", ["scripts/probe-signup.mjs"]],
      ["node", ["scripts/probe-demo-owner.mjs"]],
    ],
  },
  {
    name: "monkey",
    jobs: [
      ["node", ["scripts/monkey.mjs", "--persona", "learner", "--seed", "5001", "--steps", "90"]],
      ["node", ["scripts/monkey.mjs", "--persona", "dual", "--seed", "5002", "--steps", "90"]],
      ["node", ["scripts/monkey.mjs", "--persona", "admin", "--seed", "5003", "--steps", "90"]],
      ["node", ["scripts/monkey.mjs", "--persona", "anonymous", "--seed", "5004", "--steps", "90"]],
    ],
  },
];

/**
 * ⚠️  CONCURRENCY, NOT SELECTION. `--shards 3` used to `slice(0, 3)` and
 *     silently DROP the other two shards' work while still printing a
 *     green summary — a harness quietly testing less than it claims is the
 *     exact failure this repo keeps finding. Every shard always runs; this
 *     only controls how many servers are alive at once.
 *
 * ⚠️  AND THE DEFAULT IS 2, NOT "all". Each shard is a full `next dev`
 *     process: Turbopack compiles every route on first request, per
 *     instance, with no cache shared between them. Five at once took this
 *     machine to 1.2 GB free and probes started receiving HTML error pages
 *     instead of JSON — failures that looked like product bugs and were
 *     memory exhaustion. The bottleneck here is RAM and compilation, NOT
 *     the database, so more shards past a point makes the run slower and
 *     less trustworthy at the same time.
 */
const CONCURRENCY = Math.max(1, Math.min(Number(argOf("shards", 1)), SHARDS.length));
const active = SHARDS;

mkdirSync(LOG_DIR, { recursive: true });

/* ── servers ───────────────────────────────────────────────────────────── */

const servers = [];

function startServer(port) {
  /*
   * `dev-pglite.mjs` passes extra argv through to `next dev`. It also sets
   * DB_DRIVER=pglite and PGLITE_SEED_CSV=1 — both matter, and setting only
   * the first yields an empty database.
   */
  /*
   * ⚠️  ITS OWN LEADOPS STORE, PER SHARD.
   *
   *     This is the one harness that STARTS the servers it drives, so it is
   *     the one that can guarantee a run never writes a lead into
   *     `leadops-data/`. Per-port rather than shared, for the same reason
   *     each shard gets its own database: two shards writing one CSV would
   *     interleave whole-file rewrites.
   */
  const child = spawn(process.execPath, ["scripts/dev-pglite.mjs", "-p", String(port)], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      LEADOPS_DATA_DIR: `.leadops-test-data-${port}`,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const log = [];
  child.stdout.on("data", (d) => log.push(String(d)));
  child.stderr.on("data", (d) => log.push(String(d)));
  servers.push({ port, child, log });
  return child;
}

async function waitHealthy(port, timeoutMs = 300_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (res.ok) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 2_000));
  }
  return false;
}

function stopOne(entry) {
  try {
    // Windows: killing the node wrapper leaves `next dev` behind, so kill
    // the whole tree.
    if (process.platform === "win32") {
      spawn("taskkill", ["/pid", String(entry.child.pid), "/t", "/f"], { stdio: "ignore" });
    } else {
      entry.child.kill("SIGTERM");
    }
  } catch {
    /* already gone */
  }
}

function stopAll() {
  for (const s of servers) stopOne(s);
}

/**
 * ⚠️  A FRESH DATABASE PER SHARD, NOT PER PORT.
 *
 *     These probes are not re-runnable against a database another suite
 *     has already used — and that is not a flaw in them, it is the point.
 *     `probe-seat-holds` asserts that opening checkout CREATES a held seat
 *     row; run it where that learner already holds a seat and it fails,
 *     truthfully, on a precondition it never claimed to establish.
 *
 *     Proven rather than assumed: the same probe fails on a reused
 *     instance and passes on a pristine one, with no code change between.
 *
 *     Booting costs ~90s (194 migrations + 215 seed CSVs). That is the
 *     price of a result that means something, and it is still parallel
 *     across ports.
 */
async function recycle(port) {
  const old = servers.find((s) => s.port === port);
  if (old) {
    stopOne(old);
    servers.splice(servers.indexOf(old), 1);
    // Give the OS the port back before rebinding it.
    await new Promise((r) => setTimeout(r, 3_000));
  }
  startServer(port);
  return waitHealthy(port);
}

/* ── jobs ──────────────────────────────────────────────────────────────── */

function runJob([cmd, jobArgs], port) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(cmd, jobArgs, {
      cwd: process.cwd(),
      env: { ...process.env, BASE_URL: `http://127.0.0.1:${port}` },
      // Probes that take the URL positionally get it through BASE_URL too;
      // those that don't read it fall back to their own argv default, which
      // is why every one of them was made port-aware first.
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
    });
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    child.on("close", (code) => {
      resolve({ name: jobArgs[0], code: code ?? 1, ms: Date.now() - started, out });
    });
    child.on("error", (e) => {
      resolve({ name: jobArgs[0], code: 1, ms: Date.now() - started, out: String(e) });
    });
  });
}

async function runShard(shard, port) {
  const results = [];
  for (const job of shard.jobs) {
    const r = await runJob(job, port);
    results.push(r);
    console.log(
      `  ${r.code === 0 ? "PASS" : "FAIL"}  ${shard.name.padEnd(22)} ` +
      `${r.name.replace("scripts/", "").padEnd(42)} ${(r.ms / 1000).toFixed(1)}s`
    );
  }
  writeFileSync(
    join(LOG_DIR, `${shard.name}.log`),
    results.map((r) => `### ${r.name} (exit ${r.code})\n${r.out}`).join("\n\n")
  );
  return results;
}

/* ── run ───────────────────────────────────────────────────────────────── */

console.log(`\n  ${active.length} shard(s) of work across ${CONCURRENCY} isolated pglite database(s)\n`);

const ports = Array.from({ length: CONCURRENCY }, (_, i) => BASE_PORT + i);
for (const p of ports) startServer(p);

console.log("  booting (each applies all migrations and seeds)…");
const health = await Promise.all(ports.map((p) => waitHealthy(p)));
const dead = ports.filter((_, i) => !health[i]);

if (dead.length) {
  console.log(`\n  !! ${dead.length} server(s) never became healthy: ${dead.join(", ")}`);
  for (const s of servers.filter((s) => dead.includes(s.port))) {
    console.log(`\n  --- port ${s.port} ---\n${s.log.join("").slice(-2000)}`);
  }
  stopAll();
  process.exit(1);
}
console.log(`  all ${ports.length} up: ${ports.join(", ")}\n`);

const started = Date.now();

/*
 * A worker per port, pulling the next shard off a shared queue. Keeps every
 * server busy without ever running more than `CONCURRENCY` of them, and a
 * slow shard cannot leave a port idle.
 *
 * ⚠️  ISOLATION IS BETWEEN CONCURRENT SHARDS, NOT ABSOLUTE. When there are
 *     more shards than ports, a port runs a second shard against the same
 *     database the first one left behind — the ordinary sequential risk,
 *     not a new one.
 *
 *     `journeys` is FIRST in `SHARDS` deliberately and must stay first: it
 *     is the suite that asserts against seeded state, and it is the one
 *     that broke when `probe-input-validation` cancelled a class out from
 *     under it. Running first means no probe can have mutated its database
 *     beforehand. Anything added that mutates seed data belongs after it.
 */
const queue = [...active];
const all = await Promise.all(
  ports.map(async (port) => {
    const out = [];
    let usedThisPort = false;
    for (;;) {
      const shard = queue.shift();
      if (!shard) return out;
      // The servers booted above are still pristine — only recycle once a
      // port has actually been used by a previous shard.
      if (usedThisPort) {
        const ok = await recycle(port);
        if (!ok) {
          out.push({ name: shard.name, code: 1, ms: 0, out: `server on ${port} did not come back` });
          continue;
        }
      }
      usedThisPort = true;
      out.push(...(await runShard(shard, port)));
    }
  })
);
const flat = all.flat();
const failed = flat.filter((r) => r.code !== 0);
const wall = (Date.now() - started) / 1000;
const serial = flat.reduce((s, r) => s + r.ms, 0) / 1000;

console.log(`\n  ${flat.length - failed.length}/${flat.length} passed`);
console.log(`  wall clock ${wall.toFixed(0)}s  ·  same work sequentially ${serial.toFixed(0)}s  ·  ${(serial / wall).toFixed(1)}x`);

if (failed.length) {
  console.log(`\n  FAILURES (full output in ./.parallel-logs/):\n`);
  for (const f of failed) {
    console.log(`  ── ${f.name}`);
    console.log(f.out.split("\n").slice(-25).map((l) => `     ${l}`).join("\n"));
  }
}

if (!KEEP) stopAll();
else console.log(`\n  --keep: servers left running on ${ports.join(", ")}`);

process.exit(failed.length ? 1 : 0);
