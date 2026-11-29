#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  probe:search-discover-golden — existing Search & Discover, frozen
 * ═══════════════════════════════════════════════════════════════════════
 *  The owner's rule for every new feature (personalization gate, promote
 *  channels, in-app calls, any AI layer): "if every new feature is switched
 *  off, AimRally must behave exactly as it did before these additions
 *  existed." This is that rule as a test.
 *
 *  It records, for a fixed list of searches and pages, as fixed personas,
 *  the ORDERED ids a person is shown — classes, pools, series, partners —
 *  plus the flag state each persona resolved. `--record` writes the golden
 *  file; a plain run compares and fails on ANY difference in membership or
 *  order. Strict equality is the point: "the same results in a different
 *  order" is a ranking change.
 *
 *  ⚠️  RECORD AND COMPARE ON A FRESHLY STARTED SERVER, BEFORE ANY PROBE OR
 *      JOURNEY. Those mutate the seed (joins, seats, flags, searches), and
 *      seat counts and recent-search history legitimately move rankings.
 *      Fresh-to-fresh is the comparison that isolates CODE changes. The
 *      golden was first recorded on two independent fresh servers and
 *      compared against itself, which is how determinism was established.
 *
 *  ⚠️  A FLAG DIFFERENCE IS REPORTED AS SUCH, NOT AS A REGRESSION. If the
 *      resolved flags differ from the golden's, the comparison stops with
 *      exit 3 and lists them — a different door is not a broken one.
 *
 *  Exit: 0 identical · 1 differences · 2 could not run (server down, or the
 *  capture saw zero ids anywhere — a snapshot of nothing proves nothing) ·
 *  3 flag state differs from the golden.
 *
 *  Usage: node scripts/probe-search-discover-golden.mjs [baseUrl] [--record]
 *         [--golden tests/golden/search-discover.json]
 * ═══════════════════════════════════════════════════════════════════════
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const BASE = (args.find((a) => a.startsWith("http")) ?? process.env.BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const RECORD = args.includes("--record");
const GOLDEN = argOf("golden", "tests/golden/search-discover.json");

const PERSONAS = ["anonymous", "learner", "dual", "rahul", "raj", "gita"];
const QUERIES = ["", "bpsc", "polity", "history", "ssc", "interview", "sql", "anita", "geography", "zzzxxqqq123"];
const FILTERS = [
  {},
  { vertical: "bpsc" },
  { language: "hi" },
  { vertical: "bpsc", language: "en" },
  { freeOnly: "true" },
];
const PAGES = ["/", "/discover", "/search", "/search?q=bpsc", "/search?q=interview", "/for-you"];

const ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const LINK_RE = new RegExp(`href="/(sessions|campaigns|series|mentors|learners)/(${ID})`, "g");

async function health() {
  try {
    const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(120_000) });
    const j = await r.json();
    if (j?.data?.driver === "supabase") throw new Error("refusing: this server is on the Supabase driver");
    return j?.data?.driver ?? "unknown";
  } catch (e) {
    console.error(`  cannot use ${BASE}: ${e.message}`);
    process.exit(2);
  }
}

const cookies = new Map();
async function cookieFor(persona) {
  if (persona === "anonymous") return "";
  if (cookies.has(persona)) return cookies.get(persona);
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ as: persona }),
  });
  const pairs = r.headers.getSetCookie().map((c) => c.split(";")[0]);
  if (!r.ok || pairs.length === 0) throw new Error(`mock-signin as ${persona}: ${r.status}, ${pairs.length} cookie(s)`);
  const header = pairs.join("; ");
  cookies.set(persona, header);
  return header;
}

async function get(persona, path) {
  const r = await fetch(`${BASE}${path}`, { headers: { cookie: await cookieFor(persona) }, signal: AbortSignal.timeout(180_000) });
  return { status: r.status, text: await r.text() };
}

/**
 * ⚠️  RANKING READS THE CLOCK, SO "IDENTICAL" NEEDS ONE CAREFUL EXCEPTION.
 *
 *     The first cross-server comparison reported 16 order-only differences.
 *     Cause: search adds +1 and the reason "starts within a week" when
 *     `scheduled_at < now() + interval '7 days'` (028/077/082), the seeded
 *     classes are re-anchored to the current time, and one of them sits
 *     EXACTLY seven days out — so whether it earns the point depends on the
 *     millisecond of the request, and it swaps places with an equal-scored
 *     class. That is the product working; it is not a code change.
 *
 *     So for API cases the score and reasons are recorded too, and an
 *     order-only difference is classified TIME-WINDOW (reported, not
 *     failing) only when every item's reasons are identical apart from these
 *     clock-derived ones. A membership change, a status change, or a reorder
 *     with any other reason difference still fails.
 */
const TIME_WINDOW_REASONS = new Set(["starts within a week", "starts soon", "recent learning intent"]);

/** Ordered, de-duplicated ids from an API payload, whatever its item shape. */
function idsFromJson(text) {
  try {
    const j = JSON.parse(text);
    const items = j?.data?.results ?? j?.data?.items ?? [];
    const out = [];
    const detail = {};
    for (const it of items) {
      const id = it.id ?? it.sessionId ?? it.campaignId ?? it.entityId ?? it.userId;
      const kind = it.kind ?? it.type ?? it.entityType ?? "";
      if (!id) continue;
      const key = kind ? `${kind}:${id}` : String(id);
      out.push(key);
      const reasons = it.rankReasons ?? it.reasons ?? it.why ?? [];
      detail[key] = { score: it.score ?? it.rankScore ?? null, reasons: Array.isArray(reasons) ? reasons.map(String) : [] };
    }
    return { ok: j?.ok === true, code: j?.error?.code ?? null, ids: [...new Set(out)], detail };
  } catch {
    return { ok: false, code: "NOT_JSON", ids: [], detail: {} };
  }
}

/** True when two captures differ only by clock-derived reasons. */
function explainedByTimeWindow(want, got) {
  if (!want.detail || !got.detail) return false;
  for (const id of want.ids) {
    const a = (want.detail[id]?.reasons ?? []).filter((r) => !TIME_WINDOW_REASONS.has(r));
    const b = (got.detail[id]?.reasons ?? []).filter((r) => !TIME_WINDOW_REASONS.has(r));
    if (JSON.stringify(a) !== JSON.stringify(b)) return false;
  }
  return true;
}

function idsFromHtml(html) {
  const out = [];
  for (const m of html.matchAll(LINK_RE)) out.push(`${m[1]}:${m[2]}`);
  return [...new Set(out)];
}

async function flagsFor(persona) {
  const { text } = await get(persona, "/api/config");
  try {
    const flags = JSON.parse(text)?.data?.flags ?? {};
    return Object.fromEntries(Object.entries(flags).filter(([, v]) => typeof v === "boolean").sort());
  } catch {
    return {};
  }
}

const driver = await health();
console.log(`\n  golden Search/Discover — ${BASE} (driver ${driver})${RECORD ? "  [RECORD]" : ""}\n`);

const capture = { recordedAt: new Date().toISOString(), base: BASE, flags: {}, cases: {} };
let totalIds = 0;
for (const persona of PERSONAS) {
  capture.flags[persona] = await flagsFor(persona);
  for (const q of QUERIES) {
    for (const f of FILTERS) {
      const qs = new URLSearchParams({ ...(q ? { query: q } : {}), ...f }).toString();
      const key = `api/search?${qs} as ${persona}`;
      const { status, text } = await get(persona, `/api/search${qs ? `?${qs}` : ""}`);
      const r = idsFromJson(text);
      capture.cases[key] = { status, ok: r.ok, code: r.code, ids: r.ids, detail: r.detail };
      totalIds += r.ids.length;
    }
    const rq = new URLSearchParams({ ...(q ? { q } : {}) }).toString();
    const rkey = `api/recommendations?${rq} as ${persona}`;
    const rr = await get(persona, `/api/recommendations${rq ? `?${rq}` : ""}`);
    const rj = idsFromJson(rr.text);
    capture.cases[rkey] = { status: rr.status, ok: rj.ok, code: rj.code, ids: rj.ids, detail: rj.detail };
    totalIds += rj.ids.length;
  }
  for (const p of PAGES) {
    const { status, text } = await get(persona, p);
    const ids = idsFromHtml(text);
    capture.cases[`page ${p} as ${persona}`] = { status, ids };
    totalIds += ids.length;
  }
  process.stdout.write(`  captured ${persona}\n`);
}

if (totalIds === 0) {
  console.error("\n  the capture saw ZERO ids on every surface — refusing to record or compare nothing");
  process.exit(2);
}

if (RECORD) {
  mkdirSync(dirname(GOLDEN), { recursive: true });
  writeFileSync(GOLDEN, JSON.stringify(capture, null, 2) + "\n");
  console.log(`\n  recorded ${Object.keys(capture.cases).length} case(s), ${totalIds} id(s) → ${GOLDEN}\n`);
  process.exit(0);
}

if (!existsSync(GOLDEN)) {
  console.error(`  no golden at ${GOLDEN} — run with --record on a fresh server first`);
  process.exit(2);
}
const golden = JSON.parse(readFileSync(GOLDEN, "utf8"));

const flagDiffs = [];
// A flag that did not EXIST when the golden was recorded and resolves OFF now
// is a new feature shipped off — the exact state the owner's rule is about
// ("with every new feature off, behaviour must be identical"). It cannot be
// the cause of a result difference, so it is reported, not a reason to stop.
const shippedOff = [];
// `GOLDEN_SWITCHED_ON=a,b` names flags a run turned ON deliberately, to prove
// a new feature switched on changes nothing here. Their difference is the
// point of that run, so it is reported rather than a reason to stop.
const switchedOn = new Set((process.env.GOLDEN_SWITCHED_ON ?? "").split(",").map((s) => s.trim()).filter(Boolean));
if (switchedOn.size) console.log(`  deliberately switched on for this run: ${[...switchedOn].join(", ")}`);
for (const persona of PERSONAS) {
  const a = golden.flags[persona] ?? {}, b = capture.flags[persona] ?? {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (a[k] === b[k] || switchedOn.has(k)) continue;
    if (a[k] === undefined && b[k] === false) { shippedOff.push(`${persona}: ${k}`); continue; }
    flagDiffs.push(`${persona}: ${k} ${a[k]} → ${b[k]}`);
  }
}
if (shippedOff.length) {
  const keys = [...new Set(shippedOff.map((s) => s.split(": ")[1]))];
  console.log(`  new since the golden and OFF for every persona checked (not a difference): ${keys.join(", ")}`);
}
if (flagDiffs.length) {
  console.log(`  FLAG STATE DIFFERS from the golden (${flagDiffs.length}) — not comparing results:`);
  for (const d of flagDiffs.slice(0, 40)) console.log(`    ${d}`);
  process.exit(3);
}

let same = 0;
const diffs = [];
const timeFlips = [];
for (const [key, want] of Object.entries(golden.cases)) {
  const got = capture.cases[key];
  if (!got) { diffs.push({ key, why: "case missing from this run" }); continue; }
  const a = JSON.stringify([want.status, want.code ?? null, want.ids]);
  const b = JSON.stringify([got.status, got.code ?? null, got.ids]);
  if (a === b) { same++; continue; }
  const lost = want.ids.filter((x) => !got.ids.includes(x));
  const added = got.ids.filter((x) => !want.ids.includes(x));
  if (want.status === got.status && !lost.length && !added.length) {
    // Same members, different order. API cases carry reasons, so a clock
    // flip can be told apart from a ranking change; page cases cannot, and
    // are reported as time-sensitive only when the API case for the same
    // persona flipped too (otherwise they fail).
    if (key.startsWith("api/") && explainedByTimeWindow(want, got)) { timeFlips.push(key); continue; }
    if (key.startsWith("page ")) {
      const persona = key.split(" as ").pop();
      const apiFlipped = timeFlips.some((k) => k.endsWith(` as ${persona}`));
      if (apiFlipped) { timeFlips.push(`${key} (page, same persona's API case flipped)`); continue; }
    }
  }
  diffs.push({
    key,
    why: want.status !== got.status ? `status ${want.status} → ${got.status}`
      : lost.length || added.length ? `membership: -${lost.length} +${added.length}`
      : "same items, different ORDER, not explained by the clock",
  });
}
for (const key of Object.keys(capture.cases)) if (!golden.cases[key]) diffs.push({ key, why: "new case not in the golden" });

console.log(`\n  ${same} identical, ${timeFlips.length} time-window flip(s), ${diffs.length} different, of ${Object.keys(golden.cases).length} golden case(s)\n`);
for (const t of timeFlips.slice(0, 30)) console.log(`  TIME  ${t}`);
for (const d of diffs.slice(0, 60)) {
  console.log(`  DIFF  ${d.key}\n        ${d.why}`);
  // A golden recorded before reasons were captured cannot be explained
  // automatically, so show what a human needs to judge it: the order then
  // and now, with this run's score and reasons per item.
  const want = golden.cases[d.key], got = capture.cases[d.key];
  if (want && got && d.why.startsWith("same items") && got.detail) {
    want.ids.forEach((id, i) => {
      const g = got.detail[got.ids[i]] ?? {};
      console.log(`          ${String(i).padStart(2)} then ${id.slice(-4)}  now ${String(got.ids[i]).slice(-4)}  score ${g.score ?? "-"}  ${JSON.stringify(g.reasons ?? [])}`);
    });
  }
}
process.exit(diffs.length ? 1 : 0);
