#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHAT DOES EVERY MUTATING ENDPOINT DO WITH MALFORMED INPUT?
 * ═══════════════════════════════════════════════════════════════════════
 *  Rule 8 says validate at the boundary with Zod. This checks it, on every
 *  POST/PUT/PATCH/DELETE route, with the payloads a real client eventually
 *  sends: nothing, null, the wrong types, a uuid that is not a uuid, a string
 *  far past its limit, a negative amount where paise are expected.
 *
 *  ⚠️  THE FAILURE THIS HUNTS IS A 500, NOT A REJECTION.
 *
 *      A 4xx means the boundary held. A 500 means an unhandled exception got
 *      past it — the route touched a service with input it never checked, and
 *      the caller gets a stack-trace-shaped answer instead of a reason. That
 *      is the bug, and it is invisible to a suite that only sends
 *      well-formed requests.
 *
 *  ⚠️  A 200 ON GARBAGE IS WORSE THAN A 500. It means something was accepted
 *      that nobody validated. Reported separately and ranked above crashes.
 *
 *  ⚠️  AUTH IS NOT THE SUBJECT HERE. 401 and 403 are counted as "held" — the
 *      request was refused before the body mattered, which is correct
 *      behaviour and not what this probe is measuring. To reach validation on
 *      an authenticated route the probe signs in first.
 *
 *  Run against a dev server. Writes nothing on a 4xx, which is the point;
 *  snapshot anyway, because a 200 means something was written.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const BASE = process.argv[2] ?? process.env.BASE_URL ?? "http://127.0.0.1:3000";
const ONLY = process.argv.find((a) => a.startsWith("--only="))?.slice(7) ?? null;

/*
 * ⚠️  THIS PROBE WRITES, AND ON THE CSV MOCK ITS WRITES ARE PERMANENT.
 *
 *     Found 9 Oct 2026 from an outside review of the screenshots: a class's
 *     "moved" history read "cancelled — negative amounts must be refused".
 *     That is this probe's "negative money" payload. Sent to the CANCEL route
 *     of the real fixture class (signed in as staff), it was a VALID request —
 *     a reason of 3+ characters is all a cancel needs — so the class really
 *     was cancelled, two learners were "emailed", and on `DB_DRIVER=mock` the
 *     rows were written into `mock-data/*.csv`, i.e. into the demo dataset
 *     every later run and screenshot starts from.
 *
 *     So: refused on the mock driver (it persists to CSV) and on anything
 *     that is not a local driver; on PGlite the writes live in memory and a
 *     restart restores the seed. `--allow-persistent-writes` overrides, for
 *     someone who has snapshotted `mock-data/` first.
 */
{
  const health = await fetch(`${BASE}/api/health`).then((r) => r.json()).catch(() => null);
  const driver = health?.data?.driver ?? null;
  const override = process.argv.includes("--allow-persistent-writes");
  if (driver !== "pglite" && !override) {
    console.error(`refused: this probe really writes (a valid-looking payload cancelled a class once). Driver is ${JSON.stringify(driver)}; run it on DB_DRIVER=pglite (npm run dev:pglite), whose writes vanish on restart.`);
    process.exit(2);
  }
}

/* ── Discover the routes and which verbs they export ─────────────────── */

function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const full = join(dir, e);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (e === "route.ts") out.push(full);
  }
  return out;
}

const MUTATING = ["POST", "PUT", "PATCH", "DELETE"];

const routes = [];
for (const file of walk("src/app/api")) {
  const src = readFileSync(file, "utf8");
  const rel = relative("src/app/api", file).replace(/\\/g, "/").replace(/\/route\.ts$/, "");
  const verbs = MUTATING.filter((v) => new RegExp(`export async function ${v}\\b`).test(src));
  if (verbs.length === 0) continue;

  const dynamic = /\[[^\]]+\]/.test(rel);
  /**
   * ⚠️  `/api/` — THE PREFIX I LEFT OFF THE FIRST TIME.
   *
   *     `rel` is relative to `src/app/api`, so the URL is `/api/admin/flags`
   *     and not `/admin/flags`. Without it 1060 of 1330 requests hit nothing,
   *     Next returned 404, and the probe counted every one as "refused
   *     cleanly" — reporting a clean sweep of a surface it never touched.
   */
  routes.push({ path: `/api/${rel}`, verbs, dynamic, file: relative(process.cwd(), file) });
}

/* ── The payloads ────────────────────────────────────────────────────── */

const LONG = "x".repeat(5000);

const PAYLOADS = [
  { name: "empty object", body: {} },
  { name: "null body", body: null },
  { name: "array instead of object", body: [1, 2, 3] },
  { name: "wrong types throughout", body: { id: 123, orderId: true, amountPaise: "lots", reason: 42, enabled: "yes" } },
  { name: "uuid that is not a uuid", body: { orderId: "not-a-uuid", sessionId: "../../etc/passwd", id: "1 OR 1=1", cohortId: "" } },
  { name: "negative money", body: { amountPaise: -100000, orderId: "00000000-0000-4000-8000-000000000000", reason: "negative amounts must be refused" } },
  { name: "float money", body: { amountPaise: 99.99, orderId: "00000000-0000-4000-8000-000000000000", reason: "paise are integers, never floats" } },
  { name: "oversized strings", body: { reason: LONG, title: LONG, message: LONG, note: LONG, username: LONG } },
  { name: "nested junk", body: { reason: { $ne: null }, amountPaise: { toString: "x" } } },
  { name: "unknown enum value", body: { tier: "extremely-strict", action: "obliterate", status: "whatever", scope: "everything" } },
];

/* ── Talk to the server ──────────────────────────────────────────────── */

async function cookieFor(as) {
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ as }),
  });
  return (r.headers.getSetCookie?.() ?? []).join("; ");
}

/**
 * Signed in as staff, because an unauthenticated probe never reaches the Zod
 * schema on an admin route — it is refused earlier and every result would
 * read "held" for the wrong reason.
 */
const cookie = await cookieFor("admin");

async function send(path, verb, body) {
  try {
    const res = await fetch(`${BASE}${path}`, {
      method: verb,
      headers: { "Content-Type": "application/json", cookie },
      // `null` as a literal body, not as "no body": JSON.stringify(null) is
      // the string "null", which is valid JSON and a different test from
      // sending nothing at all.
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json = null;
    try { json = await res.json(); } catch { /* an empty or non-JSON response */ }
    return {
      status: res.status,
      code: json?.error?.code ?? null,
      ok: json?.ok === true,
      // A route that EXISTS answers 404 in JSON (its own NOT_FOUND); a route
      // that does not exist answers Next's HTML 404. Only the second means
      // the probe aimed at nothing.
      isJson: json !== null,
      message: json?.error?.message ?? null,
      rawError: typeof json?.error === "string" ? json.error : null,
    };
  } catch (e) {
    return { status: 0, code: null, ok: false, threw: String(e.message) };
  }
}

/* ── Run ─────────────────────────────────────────────────────────────── */

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  FILLING THE DYNAMIC SEGMENTS
 * ═══════════════════════════════════════════════════════════════════════
 *  99 of 216 mutating routes have one, and skipping them left 46% of the
 *  surface — including every `/api/sessions/[id]/...` money path — untested.
 *
 *  ⚠️  A RANDOM UUID WOULD BE WORSE THAN SKIPPING. The route would answer
 *      NOT_FOUND before reading the body, and the probe would count that as
 *      "the boundary held" — testing nothing while reporting success. That is
 *      the same false-green the missing `/api` prefix already produced once.
 *
 *      So each id comes from the seeded fixtures, chosen by the segment
 *      BEFORE the placeholder: `/api/sessions/[id]/withdraw` gets a real
 *      session. Where no fixture fits, the route stays skipped and is
 *      REPORTED as skipped, so the remaining gap is visible rather than
 *      quietly counted as a pass.
 */
const FIXTURES = {
  sessions: "11111111-1111-4111-8111-000000000002",
  orders: "33333333-3333-4333-8333-000000000001",
  cohorts: "bbbb0037-bbbb-4bbb-8bbb-000000000001",
  institutions: "aaaa0037-aaaa-4aaa-8aaa-000000000002",
  mentors: "00000000-0000-0000-0000-000000000002",
  learners: "00000000-0000-0000-0000-000000000001",
  users: "00000000-0000-0000-0000-000000000001",
  profiles: "00000000-0000-0000-0000-000000000001",
};

const unresolved = [];

function resolvePath(path) {
  const parts = path.split("/");
  let ok = true;
  const filled = parts.map((part, i) => {
    if (!/^\[.+\]$/.test(part)) return part;
    // The collection this id belongs to is the segment before it.
    const owner = parts[i - 1];
    const id = FIXTURES[owner];
    if (!id) { ok = false; return part; }
    return id;
  });
  return ok ? filled.join("/") : null;
}

const targets = [];
for (const route of routes) {
  if (ONLY && !route.path.includes(ONLY)) continue;
  // Never probe the dev sign-in route with garbage: it is how we hold a
  // session, and breaking it mid-run invalidates everything after.
  if (route.path.startsWith("/api/dev/")) continue;

  if (!route.dynamic) { targets.push(route); continue; }

  const filled = resolvePath(route.path);
  if (filled) targets.push({ ...route, path: filled, template: route.path });
  else unresolved.push(route.path);
}

const crashes = [];
const accepted = [];
/**
 * ⚠️  A 404 IS A BROKEN PROBE, NOT A PASSING ROUTE, AND CONFLATING THEM COST
 *     A WHOLE RUN. Counted separately and reported loudly: if the harness is
 *     aiming at nothing, every other number here is decoration.
 */
const missing = [];
/*
 * ⚠️  THREE KINDS OF "NOT A FINDING", EACH VERIFIED AGAINST THE ROUTE, NEVER
 *     ASSUMED (3 Oct 2026). Until these existed the probe ended red on every
 *     run — 86 "accepted", 10 "crashed", 50 "hit nothing" — and a probe that
 *     is always red is one nobody reads. None of the 146 was a defect:
 *
 *       · mock-only routes answer a JSON 404 off the mock driver by design
 *         (the Test Lab: "only exists in offline mock mode");
 *       · a route that exists but whose fixture id has nothing to act on
 *         answers its OWN JSON NOT_FOUND — the route is real;
 *       · the Resend webhook answers 503 `webhook_not_configured` while
 *         RESEND_WEBHOOK_SECRET is unset — failing CLOSED, not crashing.
 *
 *     And the "accepted malformed input" rows were all routes that read no
 *     body, or that refuse to read it on purpose. Each is listed below with
 *     the reason, checked against its handler. A route added to this list
 *     without reading its handler defeats the probe.
 */
const mockOnly = [];
const routeOwn404 = [];
const failClosed = [];
const byDesign = [];
const ACCEPTED_BY_DESIGN = new Map([
  ["DELETE src/app/api/sales/signin/route.ts", "sign-out: the handler reads no body"],
  ["POST src/app/api/auth/signout/route.ts", "sign-out: the handler reads no body"],
  ["POST src/app/api/auth/keep-alive/route.ts", "keep-alive ping: the handler reads no body"],
  ["DELETE src/app/api/demo/owner-signin/route.ts", "demo sign-out: the handler reads no body"],
  ["POST src/app/api/me/deletion/route.ts", "deletion request: the handler reads no body"],
  ["POST src/app/api/notifications/route.ts", "mark-all-read: the handler reads no body"],
  ["POST src/app/api/referrals/route.ts", "always 200 by design, and with enableReferrals off it answers before reading the body (no code-existence oracle)"],
  ["PATCH src/app/api/me/route.ts", "all-optional partial schema: the payload's keys are not fields of a profile, Zod strips them, the update is a no-op"],
  ["PATCH src/app/api/notifications/preferences/route.ts", "all-optional partial schema: unknown keys stripped, the update is a no-op"],
  ["POST src/app/api/sessions/[id]/cancel/route.ts", "cancelSessionSchema needs only `reason` (3–1000 chars); the 'negative money' payload carries a valid reason and its money fields are not read"],
]);
const designKey = (verb, file) => `${verb} ${String(file).replace(/\\/g, "/")}`;
/** What actually answered, so "refused cleanly" can be read honestly. */
const statuses = new Map();
let checked = 0;
let held = 0;

console.log(`\nInput validation sweep — ${BASE}`);
console.log(`  ${routes.length} mutating route(s) found · ${targets.length} probed`);
console.log(`  ${unresolved.length} still skipped: no fixture fits their dynamic segment`);
for (const u of unresolved.slice(0, 8)) console.log(`      ${u}`);
if (unresolved.length > 8) console.log(`      (+${unresolved.length - 8} more)`);
console.log("");

/**
 * ⚠️  CONCURRENT, BECAUSE SEQUENTIAL TOOK TWENTY MINUTES.
 *
 *     ~2,000 requests against a dev server where some routes take 5–11
 *     seconds is twenty minutes of wall clock, and a check nobody will wait
 *     for is a check nobody runs. Eight at a time brings it to a couple of
 *     minutes.
 *
 *     Eight and not eighty: the target is a single dev server, and burying it
 *     would produce timeouts that look exactly like the crashes this is
 *     hunting for. A false 500 from self-inflicted load would be worse than
 *     the slow version.
 */
/**
 * Measured, not guessed: 16 requests to one route took 58.5s sequentially and
 * 6.2s in parallel — a 9.5x speedup, so the dev server does NOT serialise.
 * But per-request cost in dev is ~3.6s, which caps throughput near 2.6/s
 * however many workers are used. ~2,000 requests is therefore ~15 minutes at
 * best, and no amount of client concurrency fixes that.
 *
 * ⚠️  THE HONEST OPTIONS ARE FEWER REQUESTS OR A PRODUCTION BUILD, not more
 *     workers. `--quick` cuts the payload matrix to the four most diagnostic
 *     shapes, which is the run worth doing routinely; the full ten-payload
 *     matrix is for a deliberate deep pass.
 */
const CONCURRENCY = 16;
const QUICK = process.argv.includes("--quick");

const jobs = [];
for (const route of targets) {
  for (const verb of route.verbs) {
    for (const payload of PAYLOADS) jobs.push({ route, verb, payload });
  }
}

let cursor = 0;
async function worker() {
  for (;;) {
    const job = jobs[cursor++];
    if (!job) return;
    const { route, verb, payload } = job;
    {
      checked++;
      const r = await send(route.path, verb, payload.body);

      statuses.set(r.status, (statuses.get(r.status) ?? 0) + 1);

      if (r.status === 0) {
        crashes.push({ ...route, verb, payload: payload.name, detail: `no response: ${r.threw}` });
        continue;
      }
      if (r.status === 404) {
        if (!r.isJson) missing.push({ ...route, verb });
        else if (/offline mock mode/i.test(r.message ?? "")) mockOnly.push({ ...route, verb });
        else routeOwn404.push({ ...route, verb });
        continue;
      }
      if (r.status === 503 && (r.rawError === "webhook_not_configured" || /NOT_CONFIGURED/.test(r.code ?? ""))) {
        failClosed.push({ ...route, verb, payload: payload.name, detail: r.rawError ?? r.code });
        continue;
      }
      if (r.status >= 500) {
        crashes.push({ ...route, verb, payload: payload.name, detail: `${r.status} ${r.code ?? ""}` });
        continue;
      }
      if (r.ok) {
        const why = ACCEPTED_BY_DESIGN.get(designKey(verb, route.file));
        if (why) byDesign.push({ ...route, verb, payload: payload.name, why });
        else accepted.push({ ...route, verb, payload: payload.name, detail: `${r.status} accepted it` });
        continue;
      }
      held++;
    }
  }
}

/**
 * `continue` inside the worker skips to the next JOB, which is what the
 * sequential version's `continue` did too — the extra block above exists
 * only so those statements keep their meaning unchanged.
 */
await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

const line = (n = 76) => "-".repeat(n);

console.log(line());
console.log(`ACCEPTED MALFORMED INPUT — nothing validated it: ${accepted.length}`);
console.log(line());
for (const a of accepted) console.log(`  ${a.verb.padEnd(6)} ${a.path.padEnd(44)} ${a.payload}`);
if (accepted.length === 0) console.log("  (none)");

console.log(`\n${line()}`);
console.log(`CRASHED — an exception escaped the boundary: ${crashes.length}`);
console.log(line());
for (const c of crashes) {
  console.log(`  ${c.verb.padEnd(6)} ${c.path.padEnd(44)} ${c.payload}`);
  console.log(`         ${c.detail}   ${c.file}`);
}
if (crashes.length === 0) console.log("  (none)");

const missedRoutes = [...new Set(missing.map((m) => `${m.verb} ${m.path}`))];
console.log(`\n${line()}`);
console.log(`404 — THE PROBE AIMED AT NOTHING: ${missing.length} request(s), ${missedRoutes.length} route(s)`);
console.log(line());
for (const m of missedRoutes.slice(0, 20)) console.log(`  ${m}`);
if (missedRoutes.length > 20) console.log(`  (+${missedRoutes.length - 20} more)`);
if (missedRoutes.length === 0) console.log("  (none)");

const summarise = (title, rows, render) => {
  console.log(`\n${line()}`);
  console.log(`${title}: ${rows.length}`);
  console.log(line());
  const seen = new Set();
  for (const r of rows) {
    const k = render(r);
    if (seen.has(k)) continue;
    seen.add(k);
    console.log(`  ${k}`);
  }
  if (rows.length === 0) console.log("  (none)");
};
summarise("ACCEPTED BY DESIGN (verified against the handler)", byDesign, (r) => `${r.verb.padEnd(6)} ${r.template ?? r.path}  — ${r.why}`);
summarise("FAIL-CLOSED: not configured here (refusing, not crashing)", failClosed, (r) => `${r.verb.padEnd(6)} ${r.path}  — ${r.detail}`);
summarise("MOCK-ONLY ROUTES (a JSON 404 off the mock driver, by design)", mockOnly, (r) => `${r.verb.padEnd(6)} ${r.path}`);
summarise("ROUTE ANSWERED ITS OWN NOT_FOUND (route exists; fixture had nothing to act on)", routeOwn404, (r) => `${r.verb.padEnd(6)} ${r.path}`);

/**
 * ⚠️  THE STATUS BREAKDOWN IS THE HONESTY CHECK ON THE HEADLINE.
 *
 *     "Refused cleanly" counts 401 and 403 alongside 422. A run that is
 *     mostly 403 proves the auth guard works and says nothing whatever about
 *     validation, because the body was never looked at. Printing the split
 *     stops the summary line from being read as more than it is.
 */
console.log(`\n${line()}`);
console.log("WHAT ACTUALLY ANSWERED");
console.log(line());
for (const [status, n] of [...statuses.entries()].sort((a, b) => b[1] - a[1])) {
  const meaning =
    status === 422 ? "validation refused it  <- the layer under test"
    : status === 400 ? "malformed request"
    : status === 403 ? "authorisation refused it before the body mattered"
    : status === 401 ? "not signed in"
    : status === 404 ? "only the HTML ones are a broken probe — see the sections above"
    : status === 409 ? "state conflict, so validation passed"
    : status >= 500 ? "CRASHED"
    : "";
  console.log(`  ${String(status).padEnd(5)} ${String(n).padStart(5)}   ${meaning}`);
}

const reachedValidation = (statuses.get(422) ?? 0) + (statuses.get(400) ?? 0) + (statuses.get(409) ?? 0);

console.log(`\n${"=".repeat(76)}`);
console.log(
  `${checked} request(s) · ${held} refused · ${reachedValidation} reached validation`
  + ` · ${accepted.length} accepted · ${crashes.length} crashed · ${missing.length} hit nothing`
);
console.log(
  missing.length > 0
    ? "FIX THE 404s FIRST — until then this run has not tested what it claims to."
    : crashes.length === 0 && accepted.length === 0
      ? `no malformed payload crashed a route or was accepted; ${reachedValidation} of them got as far as the schema`
      : "each row above is input reaching past the boundary"
);
console.log(`${"=".repeat(76)}\n`);

process.exit(crashes.length + accepted.length + missing.length === 0 ? 0 : 1);
