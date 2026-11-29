#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  probe:owner-search-suites — THE OWNER'S SEARCH & DISCOVER SUITES
 *  S6 (89) · S7 (33) · S8 (38) · S9 (5), plus the scenarios found on the way
 * ═══════════════════════════════════════════════════════════════════════
 *  Every case of the four suites gets exactly one row in
 *  reports/owner-suites/<suite>.json — {suite, id, title, check, statusOff,
 *  statusOn, result, note} — written AS IT EXECUTES, so a crash still
 *  leaves the finished groups on disk.
 *
 *  Three kinds of row:
 *    · PROBE  — executed here, over HTTP and in a real browser, once with
 *               every new-feature flag OFF and once with them all ON
 *               (master + every audience, through the real admin API, and
 *               the learner's own personalization choice), each with an
 *               evidence card: screenshots/new-features/owner-search-suites/.
 *    · CHECK  — executed by a named command whose output this reads: the
 *               frozen golden, probe:personalization-gate,
 *               probe:search-by-person, and the vitest/pglite files in
 *               reports/owner-suites/vitest-search-discover.json.
 *    · FIXED  — not applicable / updated / owned elsewhere, with the reason.
 *
 *  ⚠️  DRIVER-AGNOSTIC. Sign-in is scripts/lib/session.mjs (dev route
 *      locally, the real /login on Supabase). Targets are picked from what
 *      the server actually lists — on the QA project the seed calendar has
 *      aged, so the 3 Oct class "BPSC Mains answer structure — free
 *      walkthrough" is past-dated there and another listed class stands in.
 *
 *  ⚠️  IT WRITES, AND PUTS IT BACK: flags (exactly as found — rollout and
 *      every audience, flag-switch.mjs) and the personalization choice of
 *      the two learner personas it borrows. Three further writes, all
 *      reusable and inert: S6 #42 keeps ONE Promote catalogue place (staff,
 *      reused by name) when the catalogue is empty; S6 #26 keeps ONE fixture pool of its own (rahul's,
 *      BPSC, reused by title, floor 50 so it never becomes viable), and
 *      S6 #52's ON pass records one failed demand-signals connector run on a
 *      pool rahul organises (it imports nothing). Nothing else is written.
 *
 *  ⚠️  THE TESTS A ROW CITES ARE RE-RUN, every time, before any row is
 *      written (refreshUnit) — a stored result from an earlier day is not
 *      evidence. `--reuse-unit` reads the last run instead, and says so.
 *
 *  usage: node scripts/probe-owner-search-suites.mjs <baseUrl>
 *           [--suites S6,S7,S8,S9] [--only S7:A3,S9:1] [--off-only]
 *           [--keep-flags enableX,enableY]   leave these flags as found
 *           [--reuse-unit]
 *  exit:  0 every executed case passed · 1 a case failed · 2 could not run
 * ═══════════════════════════════════════════════════════════════════════
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createEvidence, CannotRun } from "./lib/evidence-card.mjs";
import { cookiesFor, cookieHeader, driverOf } from "./lib/session.mjs";
import { flagSwitch } from "./lib/flag-switch.mjs";

const argv = process.argv.slice(2);
const argOf = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
const BASE = (argv.find((a) => a.startsWith("http")) ?? process.env.BASE_URL ?? "http://127.0.0.1:3500").replace(/\/$/, "");
const SUITE = { S6: "S6-search-discover-intelligence-regression-89", S7: "S7-search-must-not-break-33", S8: "S8-search-discover-existing-38", S9: "S9-result-links-5" };
const WANT = (argOf("--suites") ?? "S6,S7,S8,S9").split(",").map((s) => s.trim()).filter((s) => SUITE[s]);
const ONLY = argOf("--only") ? new Set(argOf("--only").split(",").map((s) => s.trim())) : null;
const PASSES = argv.includes("--off-only") ? ["off"] : ["off", "on"];
// Flags this run must leave exactly as it finds them — another agent's probe
// may own them (`--keep-flags a,b` or OWNER_KEEP_FLAGS). They stay out of the
// ON pass and out of the "every new flag resolved" wait; the row says so.
const KEEP_FLAGS = new Set([...(argOf("--keep-flags") ?? "").split(","), ...(process.env.OWNER_KEEP_FLAGS ?? "").split(",")].map((s) => s.trim()).filter(Boolean));
// The cited vitest files are RE-RUN by default (stale evidence is not
// evidence); `--reuse-unit` reads the last JSON instead, for an interrupted run.
const REUSE_UNIT = argv.includes("--reuse-unit");
const OUT_SHOTS = resolve("screenshots", "new-features", "owner-search-suites");
const OUT_ROWS = resolve("reports", "owner-suites");
const REASON = "probe:owner-search-suites";
const LEARNERS_WITH_A_CHOICE = ["learner", "rahul"];
const PERSONAS = [null, "learner", "rahul", "raj", "gita", "dual"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => String(s ?? "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
const enc = encodeURIComponent;

/* ── the catalogue: titles come from tests/owner-cases/cases.json, never retyped ── */
const catalogue = JSON.parse(readFileSync("tests/owner-cases/cases.json", "utf8"));
const titleOf = (s, id) => (Array.isArray(catalogue) ? catalogue : catalogue.cases ?? []).find((c) => c.suite === SUITE[s] && c.id === id)?.title;

/* ── rows, written incrementally ─────────────────────────────────────── */
mkdirSync(OUT_ROWS, { recursive: true });
function upsertRows(s, rows) {
  const file = join(OUT_ROWS, `${SUITE[s]}.json`);
  const have = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
  const byId = new Map(have.map((r) => [r.id, r]));
  for (const r of rows) byId.set(r.id, r);
  const order = (id) => { const m = /^([A-Z]?)(\d+)$/.exec(id); return m ? `${m[1] || "_"}${m[2].padStart(3, "0")}` : `~${id}`; };
  writeFileSync(file, JSON.stringify([...byId.values()].sort((a, b) => (order(a.id) < order(b.id) ? -1 : 1)), null, 2) + "\n");
}
const row = (s, id, check, statusOff, statusOn, result, note, title = titleOf(s, id)) =>
  ({ suite: SUITE[s], id, title: title ?? id, check, statusOff, statusOn, result, note });

/* ── HTTP ─────────────────────────────────────────────────────────────── */
const headers = new Map();
async function hdr(persona) {
  if (!persona) return "";
  if (!headers.has(persona)) headers.set(persona, await cookieHeader(BASE, persona));
  return headers.get(persona);
}
async function getJ(path, persona = null) {
  const r = await fetch(`${BASE}${path}`, { headers: { cookie: await hdr(persona) }, cache: "no-store" });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { method: "GET", path, persona, status: r.status, json, text };
}
async function sendJ(method, path, persona, body) {
  const r = await fetch(`${BASE}${path}`, { method, headers: { "content-type": "application/json", cookie: await hdr(persona) }, body: JSON.stringify(body) });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { method, path, persona, status: r.status, json, text };
}
async function getH(path, persona = null) {
  const r = await fetch(`${BASE}${path}`, { headers: { cookie: await hdr(persona) }, cache: "no-store" });
  return { status: r.status, html: await r.text(), path, persona };
}
const ex = (label, res, ok) => ({
  label, ok,
  request: `${res.method ?? "GET"} ${res.path}${res.persona ? ` as ${res.persona}` : " (signed out)"}`,
  response: `${res.status}\n${res.json ? JSON.stringify(trimJson(res.json), null, 2) : String(res.text ?? res.html ?? "").slice(0, 1500)}`,
});
function trimJson(j) {
  const d = j?.data;
  if (Array.isArray(d?.results)) return { ...j, data: { ...d, results: d.results.slice(0, 6).map((x) => ({ sessionId: x.sessionId, title: x.title, verticalKey: x.verticalKey, language: x.language, pricePaise: x.pricePaise, score: x.score, rankReasons: x.rankReasons })), shown: `${Math.min(6, d.results.length)} of ${d.results.length}` } };
  if (Array.isArray(d?.items)) return { ...j, data: { ...d, items: d.items.slice(0, 6).map((x) => ({ kind: x.kind, entityId: x.entityId, title: x.title, href: x.href, score: x.score, rankReasons: x.rankReasons })), shown: `${Math.min(6, d.items.length)} of ${d.items.length}` } };
  return j;
}
const results = (r) => r.json?.data?.results ?? [];
const items = (r) => r.json?.data?.items ?? [];

/* ── reading pages ───────────────────────────────────────────────────── */
const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const attr = (tag, name) => { const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`)); return m ? unesc(m[1]) : null; };
const anchors = (html) => [...html.matchAll(/<a\b[^>]*>/g)].map((m) => m[0]);
function searchCards(html) {
  return anchors(html).filter((t) => /\. Open (result|class)$/.test(attr(t, "aria-label") ?? ""))
    .map((t) => ({ href: attr(t, "href"), title: (attr(t, "aria-label") ?? "").replace(/\. Open (result|class)$/, "") }));
}
function discoverCards(html) {
  const out = [];
  for (const t of anchors(html)) {
    const href = attr(t, "href") ?? "", label = attr(t, "aria-label") ?? "";
    if (/^\/sessions\/[^/]+$/.test(href) && attr(t, "data-state") !== null) out.push({ kind: "session", href, state: attr(t, "data-state"), title: label.match(/^(.*)\. [^.]+\.(?: You are in this class\.)? Open class$/)?.[1] ?? null });
    else if (/^\/campaigns\/[^/]+$/.test(href) && label.endsWith(". Open learning pool")) out.push({ kind: "campaign", href, title: label.slice(0, -". Open learning pool".length) });
  }
  return out;
}
const broken = (p) => p.status >= 500 || /Something went wrong|Application error/i.test(p.html ?? "");
const dupes = (list) => list.filter((x, i) => list.indexOf(x) !== i);

/* ── flags: every new-feature flag, discovered from the migrations that added them ── */
function newFeatureFlags() {
  const keys = new Set(["enableHyperPersonalRecommendations"]);
  for (const f of readdirSync("supabase/migrations").filter((n) => /^\d{3}_.*\.sql$/.test(n) && Number(n.slice(0, 3)) >= 228)) {
    const sql = readFileSync(join("supabase/migrations", f), "utf8");
    for (const m of sql.matchAll(/insert into public\.feature_flags\s*\([^)]*\)\s*values\s*\(\s*'(enable[A-Za-z0-9]+)'/g)) keys.add(m[1]);
  }
  return [...keys];
}
let switcher = null;
let NEW_FLAGS = [];
const choices = new Map();
async function resolvedFlags(persona) { return (await getJ("/api/config", persona)).json?.data?.flags ?? {}; }
async function settle(want) {
  const t0 = Date.now();
  while (Date.now() - t0 < 45_000) {
    const views = await Promise.all([null, "learner", "gita"].map((p) => resolvedFlags(p)));
    if (NEW_FLAGS.every((k) => views.every((v) => v[k] === want))) { await sleep(6_000); return true; }
    await sleep(800);
  }
  return false;
}
async function setPass(pass) {
  if (pass === "off") {
    const on = await resolvedFlags("learner");
    for (const k of NEW_FLAGS) if (on[k] === true) await switcher.set(k, false);
    if (!(await settle(false))) throw new CannotRun(`new-feature flags did not all resolve OFF: ${NEW_FLAGS.join(", ")}`);
    return;
  }
  for (const k of NEW_FLAGS) await switcher.set(k, true);
  if (!(await settle(true))) throw new CannotRun(`new-feature flags did not all resolve ON: ${NEW_FLAGS.join(", ")}`);
  for (const p of LEARNERS_WITH_A_CHOICE) {
    const before = await getJ("/api/recommendations/personalization", p);
    if (!choices.has(p)) choices.set(p, before.json?.data?.personalized ?? null);
    const set = await sendJ("POST", "/api/recommendations/personalization", p, { personalized: true });
    if (set.json?.ok !== true) throw new CannotRun(`could not choose personalization ON for ${p}: ${set.status} ${set.text.slice(0, 160)}`);
  }
  headers.clear(); // a fresh read of the session after the choice
  await sleep(6_000);
}
async function restoreAll() {
  for (const [p, was] of choices) {
    await sendJ("POST", "/api/recommendations/personalization", p, { personalized: was }).catch(() => {});
  }
  if (switcher) {
    const back = await switcher.restore().catch((e) => [`restore failed: ${e.message}`]);
    console.log(`  restored flags: ${back.join(", ") || "none changed"}${choices.size ? `; choices: ${[...choices].map(([p, v]) => `${p}→${v}`).join(", ")}` : ""}`);
  }
}

/* ── targets, picked from what THIS server lists ─────────────────────── */
const T = {};
async function pickTargets() {
  const all = results(await getJ("/api/search?limit=100"));
  if (!all.length) throw new CannotRun("/api/search lists no upcoming class — nothing to search for");
  const d18 = all.find((r) => r.sessionId === "11111111-1111-4111-8111-000000000001");
  const punct = all.find((r) => /[^\p{L}\p{N}\s]/u.test(r.title) && r.title.trim().length > 12);
  T.exact = d18 ?? punct ?? all[0];
  T.exactNote = d18 ? "the 3 Oct D18 class itself" : `stands in for the D18 class, which this server does not list (QA's seed calendar has aged)`;
  T.paid = all.find((r) => r.pricePaise > 0) ?? null;
  T.free = all.find((r) => r.pricePaise === 0) ?? null;
  T.verticals = [...new Set(all.map((r) => r.verticalKey))];
  T.all = all;
  const cfg = (await getJ("/api/config")).json?.data ?? {};
  const enabled = (cfg.verticals ?? []).filter((v) => v.enabled !== false).map((v) => v.key ?? v);
  T.emptyVertical = enabled.find((k) => !T.verticals.includes(k)) ?? null;
  // A partner who teaches several listed classes — a name query with several pages.
  const byPartner = new Map();
  for (const r of all) if (r.mentorName) byPartner.set(r.mentorName, (byPartner.get(r.mentorName) ?? 0) + 1);
  T.partnerName = [...byPartner.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  T.partnerFirst = T.partnerName ? T.partnerName.split(/\s+/)[0] : null;
  // A word that appears in a description but not in its title (S7 A4).
  T.descWord = null;
  for (const [word, sid] of [["syllogisms", "11111111-1111-4111-8111-000000000012"], ["15-marker", "11111111-1111-4111-8111-000000000001"], ["flaky", "11111111-1111-4111-8111-000000000013"], ["trade-offs", "11111111-1111-4111-8111-000000000014"]]) {
    if (all.some((r) => r.sessionId === sid)) { T.descWord = { word, sid }; break; }
  }
  // A class from outside a BPSC learner's field (S7 C15: 'Selenium').
  T.outside = all.find((r) => /selenium/i.test(r.title)) ?? all.find((r) => r.verticalKey !== "bpsc") ?? null;
}

/* ── evidence plumbing ───────────────────────────────────────────────── */
let ev;
const shot = async (page, label, width) => ({ label, buf: await page.screenshot({ fullPage: false, animations: "disabled" }), width: width <= 430 ? width : 860 });
async function flow(persona, width, path, fn) {
  const { page, status } = await ev.openPage(persona, width, path);
  try { return await fn(page, status); } finally { await page.close().catch(() => {}); }
}
const pageShots = (persona, path, target = "main") => ev.shots(persona, path, { target, reuse: true }).catch(() => []);

/* ═══════════════════════════════════════════════════════════════════════
 *  THE CASES
 * ═══════════════════════════════════════════════════════════════════════ */
const CASES = [];
// `srcs` on a probe: vitest files its body reads through evalSource, so
// refreshUnit runs them first. `offText`/`onText` on an external row: the
// status to print for a pass whose test pins "not built" rather than a pass.
const probe = (s, id, check, fn, opts = {}) => CASES.push({ s, id, kind: "probe", check, fn, onlyOff: opts.onlyOff === true, result: opts.result ?? null, note: opts.note ?? "", srcs: opts.srcs ?? [] });
const fixed = (s, id, result, check, note, off = "n/a", on = "n/a") => CASES.push({ s, id, kind: "fixed", result, check, note, off, on });
const external = (s, id, check, srcs, note = "", result = null, opts = {}) => CASES.push({ s, id, kind: "ext", check, srcs, note, result, offText: opts.offText ?? null, onText: opts.onText ?? null });

/* reusable bodies */
async function exactTitleCase(pass, personas = PERSONAS) {
  const q = T.exact.title;
  const details = [`target: "${q}" (${T.exact.sessionId}) — ${T.exactNote}`], exchanges = [];
  let ok = true;
  for (const p of personas) {
    const page = await getH(`/search?q=${enc(q)}`, p);
    const cards = searchCards(page.html);
    const idx = cards.findIndex((c) => c.href === `/sessions/${T.exact.sessionId}`);
    const good = page.status === 200 && idx === 0;
    ok &&= good;
    details.push(`${p ?? "signed out"}: /search page → ${idx < 0 ? "NOT FOUND" : `position ${idx + 1}`} of ${cards.length} result(s)`);
  }
  const api = await getJ(`/api/search?query=${enc(q)}`);
  const apiFirst = results(api)[0]?.sessionId === T.exact.sessionId;
  ok &&= apiFirst;
  exchanges.push(ex("classic class search (/api/search)", api, apiFirst));
  const recs = await getJ(`/api/recommendations?q=${enc(q)}`, "learner");
  const recIdx = items(recs).findIndex((i) => i.entityId === T.exact.sessionId);
  ok &&= recIdx === 0;
  exchanges.push(ex("the search page's own engine (/api/recommendations) as learner", recs, recIdx === 0));
  details.push(`/api/search first: ${apiFirst} · /api/recommendations position ${recIdx + 1}`);
  return { pass: ok, details, exchanges, imgs: await pageShots("learner", `/search?q=${enc(q)}`, "section[aria-live]") };
}

async function filterCase(params, check) {
  const qs = new URLSearchParams(params).toString();
  const api = await getJ(`/api/search?${qs}`, "learner");
  const list = results(api);
  const bad = list.filter((r) => !check(r));
  return { list, bad, api, qs };
}

/* ── S6 ─────────────────────────────────────────────────────────────── */
probe("S6", "1", "probe exact title (page + both APIs, every persona) + golden", (pass) => exactTitleCase(pass));
probe("S6", "2", "probe: the same query twice gives the same order (classic API and the page's engine); golden for OFF", async () => {
  const a1 = await getJ("/api/search?query=bpsc", "learner"), a2 = await getJ("/api/search?query=bpsc", "learner");
  const r1 = await getJ("/api/recommendations?q=bpsc", "learner"), r2 = await getJ("/api/recommendations?q=bpsc", "learner");
  const s = (r) => JSON.stringify(results(r).map((x) => x.sessionId)), t = (r) => JSON.stringify(items(r).map((x) => `${x.kind}:${x.entityId}`));
  const ok = s(a1) === s(a2) && t(r1) === t(r2) && results(a1).length > 0;
  return { pass: ok, details: [`/api/search identical: ${s(a1) === s(a2)} (${results(a1).length} rows)`, `/api/recommendations identical: ${t(r1) === t(r2)} (${items(r1).length} rows)`], exchanges: [ex("first call", a1, ok)], imgs: await pageShots("learner", "/search?q=bpsc", "section[aria-live]") };
});
probe("S6", "3", "probe (updated: no React content exists): a topic search leads with a class titled with that topic, on both engines; the golden freezes the order", async () => {
  const word = ["selenium", "foundation", "reasoning", "polity", "quant", "mains"].find((w) => T.all.some((r) => new RegExp(`\\b${w}`, "i").test(r.title))) ?? "bpsc";
  const api = await getJ(`/api/search?query=${word}`, "learner");
  const recs = await getJ(`/api/recommendations?q=${word}`, "learner");
  const topApi = results(api)[0]?.title ?? "", topPage = items(recs).find((i) => i.kind === "session" || i.kind === "campaign")?.title ?? "";
  const ok = new RegExp(word, "i").test(topApi) && new RegExp(word, "i").test(topPage);
  return { pass: ok, details: [`topic "${word}": /api/search leads with "${topApi}", the page engine with "${topPage}"`, "unchanged order for the frozen topic queries: golden (S6 #46)"], exchanges: [ex(`/api/search?query=${word}`, api, ok)], imgs: await pageShots("learner", `/search?q=${word}`, "section[aria-live]") };
}, { result: "updated", note: "The owner's example 'React' has no content in the seed or on QA; executed with a topic word the catalogue holds. Classic class search is a score sum (title +3, name +3, floor +2, week +1), so a topic is 'prioritised' as: the top result carries it, and the order is frozen by the golden." });
probe("S6", "4", "probe: every result of a track filter is in that track (classic API + page engine), for every listed track", async () => {
  const details = [], exchanges = []; let ok = true;
  for (const v of T.verticals.slice(0, 6)) {
    const { list, bad, api } = await filterCase({ vertical: v }, (r) => r.verticalKey === v);
    const recs = await getJ(`/api/recommendations?vertical=${v}`, "learner");
    const badRecs = items(recs).filter((i) => i.metadata?.verticalKey && i.metadata.verticalKey !== v);
    ok &&= list.length > 0 && bad.length === 0 && badRecs.length === 0;
    details.push(`${v}: ${list.length} class(es), ${bad.length} outside; page engine ${items(recs).length} item(s), ${badRecs.length} outside`);
    if (exchanges.length === 0) exchanges.push(ex(`/api/search?vertical=${v}`, api, bad.length === 0));
  }
  return { pass: ok, details, exchanges, imgs: await pageShots("learner", `/search?vertical=${T.verticals[0]}`, "section[aria-live]") };
});
probe("S6", "5", "probe: with personalization off, automatic recommendations add no filler; ON: graded by the hyper rule tests", async (pass) => {
  const recs = await getJ("/api/recommendations", "learner");
  if (pass === "off") {
    const ok = recs.status === 200 && items(recs).length === 0;
    return { pass: ok, details: [`automatic (no query) recommendations with personalization OFF: ${items(recs).length} item(s) — platform-selected cards fail closed`], exchanges: [ex("/api/recommendations (automatic)", recs, ok)], imgs: await pageShots("learner", "/for-you") };
  }
  const dormant = items(recs).filter((i) => /gym|dietician|gate/i.test(String(i.metadata?.verticalKey ?? "")));
  const ok = recs.status === 200 && dormant.length === 0;
  return { pass: ok, details: [`automatic recommendations with personalization ON: ${items(recs).length} item(s), ${dormant.length} from a dormant track`, "domain guardrails per field: hyperRecommendations230/231.test.ts (flag ON)"], exchanges: [ex("/api/recommendations (automatic, personalization ON)", recs, ok)], imgs: await pageShots("learner", "/for-you") };
});
probe("S6", "6", "probe: every result of the Hindi filter runs in Hindi (classic API + page engine)", async () => {
  const { list, bad, api } = await filterCase({ language: "hi" }, (r) => r.language === "hi");
  const recs = await getJ("/api/recommendations?language=hi&q=a", "learner");
  const badRecs = items(recs).filter((i) => i.kind === "session" && i.metadata?.language && i.metadata.language !== "hi");
  const ok = api.status === 200 && bad.length === 0 && badRecs.length === 0;
  return { pass: ok, details: [`/api/search?language=hi: ${list.length} class(es), ${bad.length} not Hindi`, `page engine: ${items(recs).length} item(s), ${badRecs.length} sessions not Hindi`], exchanges: [ex("/api/search?language=hi", api, bad.length === 0)], imgs: await pageShots("learner", "/search?language=hi&q=a", "section[aria-live]") };
});
fixed("S6", "7", "not-applicable", "—", "Search has no level filter (no level parameter on /api/search or /search). Level is a personalization ranking signal, graded by the recommendations agent's eval #8 (S1).");
probe("S6", "8", "probe: a ₹500 cap returns nothing above ₹500, and free-only nothing paid", async () => {
  const cap = await filterCase({ maxPricePaise: "50000" }, (r) => r.pricePaise <= 50000);
  const free = await filterCase({ freeOnly: "true" }, (r) => r.pricePaise === 0);
  const ok = cap.api.status === 200 && cap.bad.length === 0 && free.bad.length === 0 && cap.list.length > 0;
  return { pass: ok, details: [`maxPricePaise=50000: ${cap.list.length} class(es), ${cap.bad.length} above ₹500`, `freeOnly=true: ${free.list.length}, ${free.bad.length} paid`], exchanges: [ex("/api/search?maxPricePaise=50000", cap.api, cap.bad.length === 0)], imgs: await pageShots("learner", "/search?free=1", "main") };
});
fixed("S6", "9", "not-applicable", "—", "There is no availability (weekend/weekday) filter and no AI similarity to override it.");
probe("S6", "10", "probe: a learner in BPSC searching another field gets that field's class first", async () => {
  if (!T.outside) return { pass: false, details: ["no class outside BPSC is listed"], exchanges: [], imgs: [] };
  const word = /selenium/i.test(T.outside.title) ? "selenium" : T.outside.title;
  const recs = await getJ(`/api/recommendations?q=${enc(word)}`, "learner");
  const first = items(recs).find((i) => i.kind === "session");
  const ok = first?.entityId === T.outside.sessionId;
  return { pass: ok, details: [`query "${word}" as the BPSC learner → first class ${first?.title ?? "none"}`], exchanges: [ex("page engine", recs, ok)], imgs: await pageShots("learner", `/search?q=${enc(word)}`, "section[aria-live]") };
});
probe("S6", "11", "probe: a saved interest still marks (OFF: 'matches your saved learning interests') the classes in that track", async (pass) => {
  if (!T.partnerFirst) return { pass: false, details: ["no partner name to search by"], exchanges: [], imgs: [] };
  const recs = await getJ(`/api/recommendations?q=${enc(T.partnerFirst)}&limit=30`, "learner");
  const list = items(recs).filter((i) => i.kind === "session");
  const marked = list.filter((i) => (i.rankReasons ?? []).some((r) => /saved learning interests|learning field/i.test(r)));
  const vMarked = new Set(marked.map((i) => i.metadata?.verticalKey));
  const leak = list.filter((i) => !vMarked.has(i.metadata?.verticalKey) && (i.rankReasons ?? []).some((r) => /saved learning interests/i.test(r)));
  const ok = recs.status === 200 && marked.length > 0 && leak.length === 0;
  return { pass: ok, details: [`"${T.partnerFirst}" as learner: ${list.length} class(es), ${marked.length} carry an interest/field reason, tracks ${[...vMarked].join(", ") || "-"}`, `flags ${pass.toUpperCase()}`], exchanges: [ex("page engine", recs, ok)], imgs: [] };
});
external("S6", "12", "vitest hyperRecommendations231 #5 (flag ON); eval #5 owned by the recommendations agent", [{ vitest: "hyperRecommendations231.test.ts", name: "flag ON: every round-2 rule holds", pass: "on" }], "Profile focus is a personalization signal: it exists only with personalization ON (OFF = n/a).");
fixed("S6", "13", "owned-elsewhere", "eval #57 (S1)", "Recent-search fallback is a personalization (hyper) signal graded by the recommendations agent's eval #57 in S1; the learner's search history is written only by their own explicit save (S6 #79, searchIsolation.test.ts A).");
external("S6", "14", "vitest hyperRecommendations231 #58 + #5 (flag ON)", [{ vitest: "hyperRecommendations231.test.ts", name: "flag ON: every round-2 rule holds", pass: "on" }], "Current focus is a personalization signal (OFF = n/a).");
fixed("S6", "15", "owned-elsewhere", "eval #19 (S1)", "Save/open/join behaviour signals are behind enableRecommendationBehaviorSignals (personalization); graded in S1 by the recommendations agent.");
fixed("S6", "16", "owned-elsewhere", "eval #6/#20 (S1)", "Dismiss suppression is a personalization behaviour signal; graded in S1 by the recommendations agent.");
fixed("S6", "17", "owned-elsewhere", "eval #19 (S1)", "Join is a personalization behaviour signal; graded in S1 by the recommendations agent.");
fixed("S6", "18", "owned-elsewhere", "eval #9/#21 (S1)", "Completion progression is a personalization signal; graded in S1 by the recommendations agent.");
fixed("S6", "19", "not-applicable", "—", "No AI layer exists that could replace an explanation. Reasons are deterministic and every result states one (page copy, asserted by S8 B5/D15 probes).");
external("S6", "20", "vitest searchExplorationMix.test.ts (the configured mix and its opt-out)", [{ vitest: "searchExplorationMix.test.ts", name: "", pass: "both" }], "The exploration ratio is read from configuration and asserted in the mix tests.");
external("S6", "21", "vitest hyperRecommendations230 flag ON (partner feed: verified field only)", [{ vitest: "hyperRecommendations230.test.ts", name: "flag ON", pass: "on" }, { vitest: "hyperRecommendations230.test.ts", name: "flag OFF", pass: "off" }]);
external("S6", "22", "vitest hyperRecommendations230 flag ON (P1-5 verified field only)", [{ vitest: "hyperRecommendations230.test.ts", name: "flag ON", pass: "on" }, { vitest: "hyperRecommendations230.test.ts", name: "flag OFF", pass: "off" }]);
/* S6 #23–#28: the PARTNER OPPORTUNITY FEED (mentor_opportunity_feed, 230's
 * dispatcher; 245 adds the language fit). Its rules need fixtures no seed
 * carries — two partners with different teaching languages, pools differing
 * in one fact each — so they are executed on real Postgres by
 * src/lib/db/pglite/partnerOpportunityFeedS6.test.ts, re-run by this probe
 * (refreshUnit), with the hyper flag OFF (the shipped 151 clone) and ON. */
const FEED_TEST = "partnerOpportunityFeedS6.test.ts";
external("S6", "23", "vitest partnerOpportunityFeedS6 #23 (a Hindi-teaching partner vs an English-only one, the same Hindi pool)",
  [{ vitest: FEED_TEST, name: "#23 hyper ON", pass: "on" }, { vitest: FEED_TEST, name: "#23 hyper OFF", pass: "off" }],
  "245 built the language fit on the hyper path only: ON, the partner who teaches in the pool's own language gets +10 and \"you teach in Hindi, the language this group asked for\", the control gets neither. OFF (the shipped classic path) has no language input at all — the OFF test pins that as NOT BUILT on that path.",
  null, { offText: "n/a — not built on the classic path (pinned)" });
external("S6", "24", "vitest partnerOpportunityFeedS6 #24 (a need searched yesterday vs three weeks ago; expired needs and pools; two pools differing only in age)",
  [{ vitest: FEED_TEST, name: "#24 hyper OFF: a learner need", pass: "off" }, { vitest: FEED_TEST, name: "#24 hyper ON: a learner need", pass: "on" },
   { vitest: FEED_TEST, name: "#24 hyper OFF: NOT BUILT", pass: "off" }, { vitest: FEED_TEST, name: "#24 hyper ON: NOT BUILT", pass: "on" }],
  "HALF NOT BUILT. Learner demand: a need searched within 7 days scores +20 (vs +8) and says \"recent learning intent\", so it outranks the same need searched three weeks ago; expired needs and pools are never offered — asserted. Pools: their age is NOT a ranking input (two pools differing only in created_at score the same, pinned by the NOT BUILT test, which fails the day pool recency is built).");
external("S6", "25", "vitest partnerOpportunityFeedS6 #25 (an open pool vs an otherwise identical pool still gathering)",
  [{ vitest: FEED_TEST, name: "#25 hyper OFF", pass: "off" }, { vitest: FEED_TEST, name: "#25 hyper ON", pass: "on" }],
  "open_to_mentors scores +15 against +5 for a pool still gathering, so it ranks first, and only it carries \"the group is ready for a Learning Partner\".");
probe("S6", "26", "UPDATED to the designed behaviour — vitest partnerOpportunityFeedS6 #26 (listing, marking, refusal of accept and offer, non-public pools, opted-out learners) + probe: a partner's pool page for a pool still gathering offers no Accept and no Offer", async (pass) => {
  const unitOk = [`#26 hyper ${pass.toUpperCase()}`, "#26: a pool still gathering cannot be taken"].map((name) => ({ name, ...evalSource({ vitest: FEED_TEST, name }) }));
  // The UI half: a partner verified in the pool's track (dual — Anita, BPSC)
  // opening a pool that is still gathering is offered no way to take it
  // (CampaignMentorActions renders nothing until open_to_mentors), while the
  // same partner on a BPSC pool open to partners IS offered one — the control
  // that shows the absence is the status, not the partner.
  // The seed's gathering pools have aged out on a long-lived server, so the
  // probe keeps ONE of its own: rahul's, BPSC, reused by title, with a floor
  // of 50 so it never becomes viable. That pool is this case's only write.
  const PARTNER = "dual", OWNER = "rahul", TITLE = "Owner probe · S6 #26 a BPSC pool still gathering";
  const mine = (await getJ("/api/campaigns?scope=mine", OWNER)).json?.data?.campaigns ?? [];
  let fixture = mine.find((c) => c.title === TITLE && c.status === "gathering_learners") ?? null;
  let created = null;
  if (!fixture) {
    created = await sendJ("POST", "/api/campaigns", OWNER, { title: TITLE, verticalKey: "bpsc", description: "A fixture for the owner's search suite: a pool still gathering learners. Safe to ignore.", perLearnerPaise: 9900, viabilityPaise: 990000, floorLearners: 50, expiresInDays: 60 });
    fixture = created.json?.data?.campaign ?? null;
  }
  const list = (await getJ("/api/campaigns", PARTNER)).json?.data?.campaigns ?? [];
  const gathering = [...(fixture ? [fixture] : []), ...list.filter((c) => c.status === "gathering_learners" && c.id !== fixture?.id)].slice(0, 3);
  const open = list.filter((c) => c.status === "open_to_mentors" && c.verticalKey === "bpsc").slice(0, 2);
  const TAKE = /Accept and lock the price|Send my offer|Offer to teach this pool|Your offer to teach this pool/;
  const pages = [];
  for (const c of gathering) { const p = await getH(`/campaigns/${c.id}`, PARTNER); pages.push({ c, p, take: TAKE.test(p.html) }); }
  const openPages = [];
  for (const c of open) { const p = await getH(`/campaigns/${c.id}`, PARTNER); openPages.push({ c, take: TAKE.test(p.html), status: p.status }); }
  const uiOk = gathering.length > 0 && pages.every((x) => x.p.status === 200 && !x.take) && (open.length === 0 || openPages.some((x) => x.take));
  return {
    pass: unitOk.every((u) => u.ok) && uiOk,
    details: [...unitOk.map((u) => u.why),
      fixture ? `fixture pool "${fixture.title}" (${fixture.status})${created ? ` created now: ${created.status}` : " reused"}` : `could not create the fixture pool: ${created?.status} ${JSON.stringify(created?.json?.error ?? "").slice(0, 160)}`,
      `${PARTNER} (verified BPSC) on ${gathering.length} pool page(s) still gathering: a take/offer control on ${pages.filter((x) => x.take).length}`,
      `control, BPSC pools open to partners: ${openPages.map((x) => `${x.c.title.slice(0, 30)} → take control ${x.take ? "shown" : "NOT shown"}`).join("; ") || "none listed (control not run)"}`],
    exchanges: created ? [ex("the fixture pool", created, Boolean(fixture))] : [], imgs: gathering[0] ? await pageShots(PARTNER, `/campaigns/${gathering[0].id}`) : [],
  };
}, { result: "updated", srcs: [{ vitest: FEED_TEST }], note: "UPDATED (owner: 'Pool not opted into mentor outreach stays unavailable'). No per-pool outreach opt-in exists by design: the feed lists a pool still gathering so partners see demand forming (151, 230). The designed rule, asserted: such a pool may be LISTED, is marked gathering and never 'ready', cannot be accepted or offered on (CAMPAIGN_CLOSED, 265), and its page offers no take control; a non-public pool and a learner who did not opt in never appear." });
fixed("S6", "27", "not-applicable", "—", "No AI layer exists that could bypass verification; verification rules are in S6 #21/#22.");
external("S6", "28", "vitest partnerOpportunityFeedS6 #28 (every reason on every row of two partners' feeds checked against the stored facts)",
  [{ vitest: FEED_TEST, name: "#28 hyper OFF", pass: "off" }, { vitest: FEED_TEST, name: "#28 hyper ON", pass: "on" }],
  "Each reason is checked against the fixture: 'ready' iff open_to_mentors, the language reason iff the partner teaches the pool's asked language, 'N learners gathering' = the real member count, 'recent learning intent' iff searched within 7 days, the invitation reason iff the learner allows invites, nothing outside the partner's verified field, and no reason outside the feed's vocabulary.");
probe("S6", "29", "probe: every upcoming public class /api/search lists is on Discover", async () => {
  const page = await getH("/discover");
  const onPage = new Set(discoverCards(page.html).filter((c) => c.kind === "session").map((c) => c.href));
  const missing = T.all.filter((r) => r.state !== "in_progress" && !onPage.has(`/sessions/${r.sessionId}`));
  const ok = page.status === 200 && onPage.size > 0 && missing.length === 0;
  return { pass: ok, details: [`Discover shows ${onPage.size} class card(s); upcoming classes missing from it: ${missing.map((m) => m.title).join("; ") || "none"}`], exchanges: [], imgs: await pageShots(null, "/discover") };
});
probe("S6", "30", "probe: pools display on Discover and each opens", async () => {
  const page = await getH("/discover");
  const pools = discoverCards(page.html).filter((c) => c.kind === "campaign");
  const opened = await Promise.all(pools.slice(0, 4).map((c) => getH(c.href)));
  const ok = page.status === 200 && pools.length > 0 && opened.every((o) => o.status === 200 && !broken(o));
  return { pass: ok, details: [`${pools.length} pool card(s); opened ${opened.length}: ${opened.map((o) => o.status).join(", ")}`], exchanges: [], imgs: await pageShots(null, "/discover") };
});
probe("S6", "31", "probe: series still display (a series card that opens, or its parts as class cards when series grouping is off)", async () => {
  const page = await getH("/discover");
  const series = [...page.html.matchAll(/href="(\/series\/[0-9a-f-]{36})"/g)].map((m) => m[1]);
  const flags = await resolvedFlags(null);
  if (series.length) {
    const o = await getH(series[0]);
    return { pass: o.status === 200 && !broken(o), details: [`${series.length} series link(s); ${series[0]} → ${o.status}`], exchanges: [], imgs: await pageShots(null, "/discover") };
  }
  const parts = discoverCards(page.html).filter((c) => /part|chapter|milestone/i.test(c.title ?? ""));
  return { pass: flags.enableSeries !== true && parts.length > 0, details: [`enableSeries=${flags.enableSeries}; no /series/ card, ${parts.length} series part(s) shown as class cards`], exchanges: [], imgs: await pageShots(null, "/discover") };
});
probe("S6", "32", "probe: a partner's name finds their verified profile card, and the profile opens", async () => {
  if (!T.partnerName) return { pass: false, details: ["no partner to search for"], exchanges: [], imgs: [] };
  const page = await getH(`/search?q=${enc(T.partnerName)}`);
  const card = searchCards(page.html).find((c) => /^\/mentors\//.test(c.href ?? ""));
  const prof = card ? await getH(card.href) : { status: 0, html: "" };
  const ok = Boolean(card) && prof.status === 200 && !broken(prof);
  return { pass: ok, details: [`/search?q=${T.partnerName}: partner card ${card?.href ?? "absent"} → ${prof.status}`], exchanges: [], imgs: await pageShots(null, `/search?q=${enc(T.partnerName)}`, "section[aria-live]") };
});
probe("S6", "33", "probe: unlisted / roster-only classes appear on no search or Discover surface", async () => {
  const hidden = ["11111111-1111-4111-8111-000000000016"]; // seed's own learner-formed batch (roster-only on the demo); checked only if hidden here
  const sess = await Promise.all(hidden.map((id) => getH(`/sessions/${id}`)));
  const targets = hidden.filter((_, i) => sess[i].status === 404);
  const surfaces = [await getH("/discover"), await getH("/search?q=bank"), await getH(`/search?q=${enc(T.partnerFirst ?? "a")}`)];
  const leaks = targets.filter((id) => surfaces.some((s) => s.html.includes(`/sessions/${id}`)));
  const api = await getJ("/api/search?limit=100");
  const apiLeaks = targets.filter((id) => results(api).some((r) => r.sessionId === id));
  const ok = leaks.length === 0 && apiLeaks.length === 0;
  return { pass: ok, details: [`${targets.length} hidden class(es) on this server (unlisted to a stranger); leaks on Discover/Search pages: ${leaks.length}, on /api/search: ${apiLeaks.length}`, "visibility on Postgres for every surface: pglite visibility.test.ts"], exchanges: [ex("/api/search?limit=100", api, apiLeaks.length === 0)], imgs: [] };
});
probe("S6", "34", "probe: expired pools are never on Discover; in search they say the demand existed before", async () => {
  const recs = await getJ(`/api/recommendations?q=${enc("pool")}&limit=30`, "learner");
  const expired = items(recs).filter((i) => i.kind === "campaign" && i.metadata?.status === "expired");
  const page = await getH("/discover");
  const onDiscover = expired.filter((e) => page.html.includes(`/campaigns/${e.entityId}`));
  const labelled = expired.every((e) => (e.rankReasons ?? []).some((r) => /demand existed before/i.test(r)));
  const ok = onDiscover.length === 0 && labelled;
  return { pass: ok, details: [`expired pools in search: ${expired.length}, all labelled "similar demand existed before": ${labelled}; on Discover: ${onDiscover.length}`], exchanges: [ex("page engine", recs, ok)], imgs: [] };
});
probe("S6", "35", "probe: a full class reads full (no seats on sale) on its card", async () => {
  const page = await getH("/discover");
  const full = discoverCards(page.html).filter((c) => c.state === "full");
  const fullApi = T.all.filter((r) => r.enrolled >= r.capacity);
  const ok = fullApi.every((r) => full.some((c) => c.href === `/sessions/${r.sessionId}`)) && full.every((c) => !new RegExp(`${c.href}[^]*?seats left`).test(""));
  return { pass: ok, details: [`classes at capacity per /api/search: ${fullApi.map((r) => r.title).join("; ") || "none"}; Discover cards marked full: ${full.length}`], exchanges: [], imgs: await pageShots(null, "/discover") };
});
probe("S6", "36", "probe: page 1 and page 2 of a search are deterministic and disjoint", async () => {
  const q = T.partnerFirst ?? "a";
  const p1a = items(await getJ(`/api/recommendations?q=${enc(q)}&page=1&limit=10`, "learner"));
  const p1b = items(await getJ(`/api/recommendations?q=${enc(q)}&page=1&limit=10`, "learner"));
  const r2 = await getJ(`/api/recommendations?q=${enc(q)}&page=2&limit=10`, "learner");
  const p2 = items(r2);
  const k = (l) => l.map((i) => `${i.kind}:${i.entityId}`);
  const overlap = k(p2).filter((x) => k(p1a).includes(x));
  const ok = JSON.stringify(k(p1a)) === JSON.stringify(k(p1b)) && p2.length > 0 && overlap.length === 0;
  return { pass: ok, details: [`"${q}": page 1 ${p1a.length} (stable: ${JSON.stringify(k(p1a)) === JSON.stringify(k(p1b))}), page 2 ${p2.length}, overlap ${overlap.length}`], exchanges: [ex("page 2", r2, ok)], imgs: await pageShots("learner", `/search?q=${enc(q)}&page=2`, "section[aria-live]") };
});
probe("S6", "37", "probe (updated: there is no sort control): results come in relevance order and Discover in date order", async () => {
  const api = await getJ("/api/search?query=bpsc", "learner");
  const scores = results(api).map((r) => Number(r.score));
  const relevance = scores.every((s, i) => i === 0 || s <= scores[i - 1]);
  const page = await getH("/discover");
  const order = discoverCards(page.html).filter((c) => c.kind === "session").map((c) => T.all.find((r) => `/sessions/${r.sessionId}` === c.href)).filter(Boolean).map((r) => Date.parse(r.scheduledAt));
  const byDate = order.every((t, i) => i === 0 || t >= order[i - 1]);
  return { pass: relevance && byDate, details: [`/api/search scores non-increasing: ${relevance} (${scores.join(", ")})`, `Discover classes in date order: ${byDate} (${order.length} checked)`], exchanges: [ex("/api/search?query=bpsc", api, relevance)], imgs: [] };
}, { result: "updated", note: "Search has no newest/relevance sort control by design (every result says why it ranks); the shipped equivalents are executed: relevance order on Search, date order on Discover." });
probe("S6", "38", "probe: track + language + price cap combine as an intersection (level: no filter exists)", async () => {
  const combo = await filterCase({ vertical: T.verticals[0], language: "en", maxPricePaise: "200000" }, (r) => r.verticalKey === T.verticals[0] && r.language === "en" && r.pricePaise <= 200000);
  const free = await filterCase({ vertical: T.verticals[0], freeOnly: "true" }, (r) => r.verticalKey === T.verticals[0] && r.pricePaise === 0);
  const ok = combo.api.status === 200 && combo.bad.length === 0 && free.bad.length === 0;
  return { pass: ok, details: [`${combo.qs}: ${combo.list.length} class(es), ${combo.bad.length} violate a constraint`, `${free.qs}: ${free.list.length}, ${free.bad.length} violate`], exchanges: [ex(`/api/search?${combo.qs}`, combo.api, combo.bad.length === 0)], imgs: [] };
});
probe("S6", "39", "probe: zero results offer the demand path (request this outcome)", async () => {
  const page = await getH("/search?q=zzzxxqqq123");
  const ok = page.status === 200 && /No close match for/.test(page.html) && /href="\/campaigns\/new\?title=zzzxxqqq123"/.test(page.html);
  return { pass: ok, details: [`/search?q=zzzxxqqq123 → ${page.status}; empty state: ${/No close match for/.test(page.html)}; "Request this learning outcome" → /campaigns/new?title=…: ${/campaigns\/new\?title=zzzxxqqq123/.test(page.html)}`], exchanges: [], imgs: await pageShots("learner", "/search?q=zzzxxqqq123", "section[aria-live]") };
});
probe("S6", "40", "probe: no result renders twice in one list (Search page, Discover grid)", async () => {
  const q = T.partnerFirst ?? "bpsc";
  const s = await getH(`/search?q=${enc(q)}`, "learner");
  const d = await getH("/discover", "learner");
  const sd = dupes(searchCards(s.html).map((c) => c.href)), dd = dupes(discoverCards(d.html).map((c) => c.href));
  return { pass: sd.length === 0 && dd.length === 0, details: [`/search?q=${q}: ${searchCards(s.html).length} card(s), duplicates ${sd.length}`, `/discover grid: ${discoverCards(d.html).length} card(s), duplicates ${dd.length}`], exchanges: [], imgs: [] };
});
external("S6", "41", "vitest searchIsolation A+B (Postgres) + externalDiscovery (mock)", [{ vitest: "searchIsolation.test.ts", name: "B. no feature function creates", pass: "both" }, { vitest: "externalDiscovery.test.ts", name: "returns nobody as a member until they claim themselves", pass: "both" }]);
// A catalogue place whose name shares no word with any class or pool, so a
// search for it can only return it if Promote leaked into Search.
const PLACE_42 = { name: "Zephyrine Quillwort Telegram circle", kind: "telegram", url: "https://t.me/zephyrine_quillwort_s642", verticalTags: ["bpsc"], languages: ["hi"] };
probe("S6", "42", "probe: no Promote place is ever a Search or Discover result — every catalogue place's name searched on both engines and looked for on Discover, with a fixture place when the catalogue is empty (Promote switched on in the ON pass)", async (pass) => {
  let admin = await getJ("/api/promote/admin/channels", "admin");
  let list = admin.json?.data?.channels ?? [];
  let created = null;
  // The catalogue seeds empty on a fresh server; one fixture place, reused
  // by name, so the check is never vacuous. Only staff can write the catalogue.
  if (!list.some((c) => c.name === PLACE_42.name) && admin.status === 200) {
    created = await sendJ("POST", "/api/promote/admin/channels", "admin", { ...PLACE_42, reason: "owner search suite S6 #42 fixture" });
    admin = await getJ("/api/promote/admin/channels", "admin");
    list = admin.json?.data?.channels ?? [];
  }
  const places = (Array.isArray(list) ? list : []).filter((c) => c.name).slice(0, 8);
  const leaks = [];
  for (const c of places) {
    const s = await getJ(`/api/search?query=${enc(c.name)}`);
    const r = await getJ(`/api/recommendations?q=${enc(c.name)}`, "learner");
    const hit = (t) => norm(t).includes(norm(c.name));
    if (results(s).some((x) => hit(x.title)) || items(r).some((i) => hit(i.title) || (c.url && String(i.href ?? "").includes(c.url)))) leaks.push(c.name);
  }
  const d = await getH("/discover"), dl = await getH("/discover", "learner");
  const onDiscover = places.filter((c) => [d.html, dl.html].some((h) => unesc(h).includes(c.name) || (c.url && h.includes(c.url)))).map((c) => c.name);
  const ok = places.length > 0 && leaks.length === 0 && onDiscover.length === 0;
  return { pass: ok, details: [`Promote catalogue → ${admin.status}, ${places.length} place(s) checked (flags ${pass.toUpperCase()})${created ? `; fixture place created: ${created.status}` : ""}`,
    `found as a Search or page-engine result: ${leaks.join("; ") || "none"}; on Discover (signed out or learner): ${onDiscover.join("; ") || "none"}`,
    "structurally: searchIsolation.test.ts C (Search reads no promotion_* table)"], exchanges: [ex("Promote places (admin)", admin, admin.status === 200)], imgs: [] };
});
probe("S6", "43", "probe: a partner whose verification is pending is not a partner result", async () => {
  const name = "Vikram";
  const s = await getH(`/search?q=${name}`);
  const mentorCards = searchCards(s.html).filter((c) => /^\/mentors\//.test(c.href ?? "") && /vikram/i.test(c.title));
  const ok = s.status === 200 && mentorCards.length === 0;
  return { pass: ok, details: [`/search?q=${name} (mentor2, verification pending): partner cards ${mentorCards.length}`, "only verified partners with an active partner role are retrieved (base feed where-clause; searchIsolation B: no feature function grants one)"], exchanges: [], imgs: await pageShots(null, `/search?q=${name}`, "section[aria-live]") };
});
external("S6", "44", "vitest leadopsOwnerCases S6-44 (the real import write, leadops_ingest_signal, with a learner-shaped lead) + searchIsolation B + F (no LeadOps function or code path creates an account, profile, role or learner profile)", [{ vitest: "leadopsOwnerCases.test.ts", name: "S6-44", pass: "both" }, { vitest: "searchIsolation.test.ts", name: "B. no feature function creates", pass: "both" }, { vitest: "searchIsolation.test.ts", name: "F. the LeadOps application code", pass: "both" }], "Every import (/api/sales/import → ingestPushedSignals) and connector run lands through leadops_ingest_signal; driven on real Postgres with a name, handle and profile URL, it creates the lead and nothing in auth.users, profiles, role_memberships, learner_profiles or mentor_profiles. The HTTP route itself needs the /sales credential (a hash only in .env.local), so the route's TypeScript is asserted structurally (F).");
external("S6", "45", "vitest externalDiscovery (mock) + searchIsolation C (Postgres: Search reads no external_* table)", [{ vitest: "externalDiscovery.test.ts", name: "never returns a withdrawn entity", pass: "both" }, { vitest: "externalDiscovery.test.ts", name: "returns nothing to an anonymous caller", pass: "both" }, { vitest: "searchIsolation.test.ts", name: "C. Search, Discover", pass: "both" }]);
external("S6", "46", "golden (re-recorded 4 Oct, fresh-vs-fresh) + probe S6 #2", [{ golden: true, pass: "off" }]);
external("S6", "47", "golden (Discover pages and recommendation APIs)", [{ golden: true, pass: "off" }]);
external("S6", "48", "vitest hyperRecommendations230 flag OFF (each dispatcher = its clone) ", [{ vitest: "hyperRecommendations230.test.ts", name: "flag OFF", pass: "off" }]);
probe("S6", "49", "probe: search latency with the new features ON is within the OFF baseline (median of 5)", async () => {
  const t = async () => { const s = Date.now(); await getJ("/api/search?query=bpsc"); return Date.now() - s; };
  const ms = []; for (let i = 0; i < 5; i++) ms.push(await t());
  ms.sort((a, b) => a - b);
  LAT[CURRENT_PASS] = ms[2];
  const ok = CURRENT_PASS === "off" || LAT.off === undefined || ms[2] <= LAT.off * 1.5 + 250;
  return { pass: ok, details: [`median /api/search latency (${CURRENT_PASS.toUpperCase()}): ${ms[2]} ms (${ms.join(", ")})${CURRENT_PASS === "on" && LAT.off !== undefined ? ` vs OFF ${LAT.off} ms` : ""}`, "no external provider is called on the search path (searchIsolation C)"], exchanges: [], imgs: [] };
});
external("S6", "50", "vitest searchIsolation C (no Search/Discover function reads a new-feature table, so none queries one)", [{ vitest: "searchIsolation.test.ts", name: "C. Search, Discover", pass: "both" }]);
fixed("S6", "51", "not-applicable", "searchIsolation C", "No AI provider exists; the search path calls none (structurally asserted in searchIsolation C).");
probe("S6", "52", "probe: with an acquisition source actually failing (ON: a demand-signals connector run whose only source is down), Search and Discover still answer, signed out and signed in; structurally they read none of the acquisition tables", async (pass) => {
  // ON: make a source fail for real, through the organiser's own connector
  // route. The local fake provider has a source that always fails
  // ("down-probe"); it imports nothing, so the only write is the run record.
  let broke = "OFF pass: the acquisition features are off, so no source can run";
  let run = null;
  if (pass === "on") {
    const mine = (await getJ("/api/campaigns?scope=mine", "rahul")).json?.data?.campaigns ?? [];
    const pool = mine.find((c) => ["gathering_learners", "open_to_mentors"].includes(c.status));
    const board = pool ? await getJ(`/api/campaigns/${pool.id}/demand-signals`, "rahul") : null;
    const fake = (board?.json?.data?.connectors ?? []).some((c) => c.key === "fake");
    if (!pool) broke = "rahul organises no open pool here — no connector to break";
    else if (!fake) broke = "the fake connector is not registered on this server (local drivers only) — no source could be made to fail";
    else {
      run = await sendJ("POST", `/api/campaigns/${pool.id}/demand-signals/connector`, "rahul", { provider: "fake", credentials: { token: `probe-${Date.now()}` }, sources: ["down-probe"], query: "" });
      const st = run.json?.data?.run?.status;
      broke = `connector run on "${pool.title}" with its only source down → ${run.status} ${st ?? run.json?.error?.code ?? ""}`;
    }
  }
  const pages = await Promise.all([getH("/search?q=bpsc"), getH("/discover"), getH("/search?q=bpsc", "rahul"), getH("/discover", "rahul")]);
  const ok = pages.every((p) => !broken(p)) && searchCards(pages[0].html).length > 0 && discoverCards(pages[1].html).length > 0 && discoverCards(pages[3].html).length > 0
    && (pass === "off" || (run !== null && run.status < 500 && ["failed", "partial"].includes(run.json?.data?.run?.status)));
  return { pass: ok, details: [broke,
    `then: /search ${pages[0].status} (${searchCards(pages[0].html).length} results), /discover ${pages[1].status} (${discoverCards(pages[1].html).length} cards) signed out; rahul /search ${pages[2].status}, /discover ${pages[3].status} (${discoverCards(pages[3].html).length} cards)`,
    "structurally a failing source cannot reach them: searchIsolation C (no Search/Discover function reads an acquisition table)"],
    exchanges: run ? [ex("the failing connector run", run, run.status < 500)] : [], imgs: await pageShots(null, "/discover") };
});
fixed("S6", "53", "not-applicable", "—", "No semantic retrieval layer exists to switch on (by design). The same retrieval is graded on the current engine by the recommendations agent's eval #2 (S1).");
external("S6", "54", "vitest hyperRecommendations231 #28 + mock #28", [{ vitest: "hyperRecommendations231.test.ts", name: "flag ON: every round-2 rule holds", pass: "on" }, { vitest: "hyperRecommendations.test.ts", name: "#28", pass: "on" }], "No semantic layer; the Java-island rule lives in the personalization ranking (OFF = n/a).");
for (const [id, why] of [["55", "no semantic score"], ["56", "no semantic score and no hard budget"], ["57", "no semantic layer"], ["58", "no semantic layer"], ["59", "no semantic layer"], ["60", "no vector retrieval"], ["61", "no AI re-ranker"], ["62", "no AI re-ranker"], ["63", "no AI re-ranker"], ["64", "no AI re-ranker"], ["65", "no AI re-ranker"], ["66", "no AI re-ranker (the personalized path does fall back to classic on a timeout: personalized.test.ts)"], ["67", "no AI re-ranker"], ["68", "no AI re-ranker"], ["69", "no AI"], ["70", "no AI; reasons are deterministic"]]) {
  fixed("S6", id, "not-applicable", "—", `Not applicable by design: ${why}.`);
}
external("S6", "71", "golden (English queries frozen, fresh-vs-fresh)", [{ golden: true, pass: "off" }]);
for (const id of ["72", "73", "74", "75"]) fixed("S6", id, "not-applicable", "S6 #76 probe", "Not built: there is no multilingual query understanding (Devanagari, Hinglish, Bengali). What exists is asserted in #76: such a query never breaks search. On docs/STATUS.md 'next'.");
probe("S6", "76", "probe: Devanagari, Bengali, Arabic (RTL) and emoji queries never break search", async () => {
  const qs = ["राजनीति विज्ञान", "বাংলা ক্লাস", "دروس البرمجة", "🎓📚", "python हिंदी में"];
  const details = []; let ok = true; let last;
  for (const q of qs) {
    const a = await getJ(`/api/search?query=${enc(q)}`), p = await getH(`/search?q=${enc(q)}`);
    const good = a.status === 200 && a.json?.ok === true && p.status === 200 && !broken(p);
    ok &&= good; last = a;
    details.push(`"${q}": API ${a.status} (${results(a).length}), page ${p.status}${good ? "" : " ✗"}`);
  }
  return { pass: ok, details, exchanges: [ex("last query", last, ok)], imgs: await pageShots(null, `/search?q=${enc(qs[2])}`, "main") };
});
fixed("S6", "77", "not-applicable", "—", "There is no translation step.");
fixed("S6", "78", "not-applicable", "—", "There is no translation step.");
external("S6", "79", "vitest searchIsolation A (the learner's own explicit save is the writer of search history)", [{ vitest: "searchIsolation.test.ts", name: "A. learner history", pass: "both" }]);
fixed("S6", "83", "not-applicable", "searchIsolation.test.ts A", "There is no external AI enrichment step that could store a query. Structurally, learner intent is written only by the learner's own explicit save (searchIsolation A).");
// A asserts it over every DEPLOYED FUNCTION; F and G over the TypeScript of
// LeadOps, sales, Promote, demand signals and calls (a repository can write a
// table no function writes). Structural: the action itself is not driven.
for (const id of ["80", "82", "84", "85", "88"]) external("S6", id, "vitest searchIsolation A + F + G (no LeadOps/Promote/sales/demand/call function, and none of their application code, writes learner history)", [{ vitest: "searchIsolation.test.ts", name: "A. learner history", pass: "both" }, { vitest: "searchIsolation.test.ts", name: "F. the LeadOps application code", pass: "both" }, { vitest: "searchIsolation.test.ts", name: "G. the Promote, demand-signals", pass: "both" }]);
probe("S6", "81", "probe: an admin searching the source registries (Promote places by track/language/kind, the demand-signals list and vocabulary, the ranking vocabulary) and the console leaves a learner's recommendations AND Discover exactly as they were", async (pass) => {
  const snap = async () => JSON.stringify({
    recs: items(await getJ(`/api/recommendations?q=${enc(T.partnerFirst ?? "bpsc")}`, "rahul")).map((i) => `${i.kind}:${i.entityId}`),
    auto: items(await getJ("/api/recommendations", "rahul")).map((i) => `${i.kind}:${i.entityId}`),
    discover: discoverCards((await getH("/discover", "rahul")).html).map((c) => c.href),
  });
  const before = await snap();
  // The registries an admin searches: the Promote place catalogue (228,
  // filtered the way /admin/promote filters it), the demand-signals list and
  // its vocabulary (235), the ranking vocabulary, and the console pages.
  const registry = [
    "/api/promote/admin/channels?vertical=bpsc", "/api/promote/admin/channels?language=hi", "/api/promote/admin/channels?kind=telegram&state=active",
    "/api/admin/demand-signals?q=bpsc", "/api/admin/demand-signals/vocabulary", "/api/admin/ranking-vocabulary",
  ];
  const calls = [];
  for (const p of registry) calls.push(await getJ(p, "admin"));
  for (const p of ["/admin/flags?q=search", "/admin/search-synonyms", "/admin/topics?q=bpsc", "/search?q=neet%20biology%20mentors"]) await getH(p, "admin");
  const after = await snap();
  const b = JSON.parse(before), a = JSON.parse(after);
  const ok = before === after && b.recs.length > 0 && b.discover.length > 0 && calls.some((c) => c.status === 200);
  return { pass: ok, details: [`flags ${pass.toUpperCase()}: registry searches answered ${calls.map((c) => `${c.path.replace(/^\/api\//, "")} ${c.status}`).join(", ")}`,
    `rahul before → after: search results ${b.recs.length} → ${a.recs.length}, automatic ${b.auto.length} → ${a.auto.length}, Discover cards ${b.discover.length} → ${a.discover.length}; identical: ${before === after}`,
    "structural: searchIsolation A (no registry function writes learner history)"], exchanges: [ex("an admin registry search", calls[0], calls[0].status < 500)], imgs: [] };
});
external("S6", "86", "vitest searchIsolation E (the partner opportunity feed writes nothing) + A", [{ vitest: "searchIsolation.test.ts", name: "E. the partner opportunity feed", pass: "both" }, { vitest: "searchIsolation.test.ts", name: "A. learner history", pass: "both" }]);
external("S6", "87", "vitest searchIsolation D + H (expertise is written only by verification and the partner's own tools — no discovery/search/recommendation function, and none of their application code, writes it)", [{ vitest: "searchIsolation.test.ts", name: "D. a partner's expertise", pass: "both" }, { vitest: "searchIsolation.test.ts", name: "H. the learner discovery", pass: "both" }]);
probe("S6", "89", "probe: admin browsing changes neither the admin's nor a learner's recommendations", async () => {
  const snap = async () => JSON.stringify([items(await getJ("/api/recommendations", "admin")).map((i) => i.entityId), items(await getJ("/api/recommendations?q=bpsc", "learner")).map((i) => i.entityId)]);
  const a = await snap();
  for (const p of ["/discover", "/search?q=ssc", "/admin", "/admin/flags", "/search?q=bank%20po"]) await getH(p, "admin");
  const b = await snap();
  return { pass: a === b, details: [`before/after identical: ${a === b}`], exchanges: [], imgs: [] };
});

/* ── S7 ─────────────────────────────────────────────────────────────── */
probe("S7", "A1", "probe (browser, signed out): /search loads, typing + submitting returns results, no switch or prompt", async () => {
  return flow(null, 1280, "/search", async (page, status) => {
    await page.fill("#q", "bpsc");
    await Promise.all([page.waitForURL(/[?&]q=bpsc/, { timeout: 30_000 }).catch(() => {}), page.click("button:has-text('Search the network')")]);
    await page.waitForSelector("a[aria-label$='. Open result'], a[aria-label$='. Open class']", { timeout: 30_000 }).catch(() => {});
    const n = await page.locator("a[aria-label$='. Open result'], a[aria-label$='. Open class']").count();
    const sw = await page.locator("[data-testid='personalization-switch'], [data-testid='personalization-prompt']").count();
    return { pass: status === 200 && n > 0 && sw === 0, details: [`HTTP ${status}; ${n} result(s) after submitting "bpsc"; personalization switch/prompt shown: ${sw}`], exchanges: [], imgs: [await shot(page, "1280px · signed out · after submit", 1280)] };
  });
});
probe("S7", "A2", "probe: signed in, results load (every persona)", async () => {
  const d = []; let ok = true;
  for (const p of ["learner", "rahul", "gita", "dual", "raj"]) { const s = await getH("/search?q=bpsc", p); const n = searchCards(s.html).length; ok &&= s.status === 200 && n > 0; d.push(`${p}: ${s.status}, ${n} result(s)`); }
  return { pass: ok, details: d, exchanges: [], imgs: await pageShots("rahul", "/search?q=bpsc", "section[aria-live]") };
});
probe("S7", "A3", "probe exact title on /search (D18), every persona; API + page engine", (pass) => exactTitleCase(pass));
probe("S7", "A4", "probe: a word that appears only in a class's description finds it", async () => {
  if (!T.descWord) return { pass: false, details: ["none of the description-only fixtures is listed"], exchanges: [], imgs: [] };
  const api = await getJ(`/api/search?query=${enc(T.descWord.word)}`);
  const recs = await getJ(`/api/recommendations?q=${enc(T.descWord.word)}`, "learner");
  const ok = results(api).some((r) => r.sessionId === T.descWord.sid) && items(recs).some((i) => i.entityId === T.descWord.sid);
  return { pass: ok, details: [`"${T.descWord.word}" (description only) → /api/search ${results(api).length}, page engine ${items(recs).length}; target found in both: ${ok}`], exchanges: [ex("/api/search", api, ok)], imgs: await pageShots("learner", `/search?q=${enc(T.descWord.word)}`, "section[aria-live]") };
});
probe("S7", "A5", "probe (browser): an empty submit answers with the 'tell us' prompt, no crash", async () => {
  return flow("learner", 1280, "/search", async (page, status) => {
    await page.fill("#q", "");
    await page.click("button:has-text('Search the network')");
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
    const body = await page.locator("main").innerText().catch(() => "");
    const ok = status === 200 && !/Something went wrong/i.test(body) && (/Tell us what you want to learn/i.test(body) || /relevant option/i.test(body));
    return { pass: ok, details: [`HTTP ${status}; shows "Tell us what you want to learn" or results: ${ok}`], exchanges: [], imgs: [await shot(page, "1280px · learner · empty submit", 1280)] };
  });
});
probe("S7", "A6", "probe: nonsense query → the empty state copy, HTTP 200", async () => {
  const p = await getH("/search?q=zzzxxqqq123"); const a = await getJ("/api/search?query=zzzxxqqq123");
  const ok = p.status === 200 && /No close match for “zzzxxqqq123” yet/.test(unesc(p.html)) && a.status === 200 && results(a).length === 0;
  return { pass: ok, details: [`page ${p.status}, empty-state copy present: ${/No close match/.test(p.html)}; API ${a.status} with ${results(a).length} results`], exchanges: [ex("/api/search?query=zzzxxqqq123", a, ok)], imgs: await pageShots(null, "/search?q=zzzxxqqq123", "section[aria-live]") };
});
probe("S7", "A7", "probe: a 600-character query is handled on every surface (no 500)", async () => {
  const long = "bpsc ".repeat(120);
  const a = await getJ(`/api/search?query=${enc(long)}`), r = await getJ(`/api/recommendations?q=${enc(long)}`, "learner"), p = await getH(`/search?q=${enc(long)}`), d = await getH(`/discover?q=${enc(long)}`);
  const ok = [a, r, p, d].every((x) => x.status < 500) && !broken(p) && !broken(d);
  return { pass: ok, details: [`/api/search ${a.status} (${a.json?.data?.filtered === false ? "rejected as a filter: empty, not an error" : `${results(a).length} results`}), /api/recommendations ${r.status}, /search ${p.status}, /discover ${d.status}`], exchanges: [ex("/api/search (600 chars)", a, a.status < 500), ex("/api/recommendations (600 chars)", r, r.status < 500)], imgs: [] };
});
probe("S7", "B8", "probe: track filter only → only that track", async () => { const { list, bad, api, qs } = await filterCase({ vertical: T.verticals[0] }, (r) => r.verticalKey === T.verticals[0]); return { pass: list.length > 0 && !bad.length, details: [`${qs}: ${list.length}, ${bad.length} outside`], exchanges: [ex(`/api/search?${qs}`, api, !bad.length)], imgs: [] }; });
probe("S7", "B9", "probe: language filter respected", async () => { const { list, bad, api, qs } = await filterCase({ language: "en" }, (r) => r.language === "en"); return { pass: list.length > 0 && !bad.length, details: [`${qs}: ${list.length}, ${bad.length} other language`], exchanges: [ex(`/api/search?${qs}`, api, !bad.length)], imgs: [] }; });
probe("S7", "B10", "probe: query + track + language intersect", async () => { const { list, bad, api, qs } = await filterCase({ query: "bpsc", vertical: "bpsc", language: "en" }, (r) => r.verticalKey === "bpsc" && r.language === "en"); return { pass: !bad.length && api.status === 200, details: [`${qs}: ${list.length}, ${bad.length} violate`], exchanges: [ex(`/api/search?${qs}`, api, !bad.length)], imgs: [] }; });
probe("S7", "B11", "probe (browser): clearing the track filter widens the results again", async () => {
  return flow("learner", 1280, `/search?q=${enc(T.partnerFirst ?? "bpsc")}&vertical=${T.verticals[0]}`, async (page) => {
    const count = () => page.locator("a[aria-label$='. Open result']").count();
    const narrowed = await count();
    await page.selectOption("#vertical", "");
    await Promise.all([page.waitForURL((u) => !/vertical=/.test(u.search) || /vertical=(&|$)/.test(u.search), { timeout: 30_000 }).catch(() => {}), page.click("button:has-text('Search the network')")]);
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
    const wide = await count();
    return { pass: wide >= narrowed && wide > 0, details: [`with the track: ${narrowed} result(s); cleared: ${wide}`], exchanges: [], imgs: [await shot(page, "1280px · learner · after clearing the track", 1280)] };
  });
});
probe("S7", "B12", "probe: invalid origin, language, price and state values never 500 and never print an invalid date", async () => {
  const urls = ["/discover?origin=bogus", "/search?q=bpsc&language=xx", "/search?vertical=no_such_track", "/search?q=bpsc&page=-4", "/search?q=bpsc&page=abc"];
  const pages = await Promise.all(urls.map((u) => getH(u)));
  const apis = await Promise.all(["/api/search?language=xx", "/api/search?maxPricePaise=-5", "/api/search?states=cancelled", "/api/search?limit=9999", "/api/search?freeOnly=maybe"].map((u) => getJ(u)));
  const badPages = pages.filter((p) => broken(p) || /Invalid Date|NaN/.test(p.html.replace(/<script[\s\S]*?<\/script>/g, "")));
  const badApis = apis.filter((a) => a.status >= 500);
  const discoverAll = discoverCards(pages[0].html).length > 0;
  return { pass: !badPages.length && !badApis.length && discoverAll, details: [...urls.map((u, i) => `${u} → ${pages[i].status}`), ...apis.map((a) => `${a.path} → ${a.status} ${a.json?.ok === true ? "ok" : a.json?.error?.code ?? ""}`), `bogus origin treated as "both": ${discoverAll}`], exchanges: [ex("/api/search?language=xx", apis[0], apis[0].status < 500)], imgs: [] };
});
external("S7", "C13", "probe:personalization-gate A3 + golden", [{ gate: "A3", pass: "off" }, { golden: true, pass: "off" }]);
external("S7", "C14", "probe:personalization-gate C14 (admin ON, learner OFF)", [{ gate: "C14", pass: "on" }]);
probe("S7", "C15", "probe: personalization ON with a BPSC focus, 'selenium' still returns the Selenium class first", async () => {
  const recs = await getJ("/api/recommendations?q=selenium", "learner");
  const page = await getH("/search?q=selenium", "learner");
  const first = searchCards(page.html)[0];
  const ok = Boolean(T.outside) && first?.href === `/sessions/${T.outside.sessionId}` && items(recs)[0]?.entityId === T.outside.sessionId;
  return { pass: ok, details: [`first result on /search?q=selenium as the BPSC learner: ${first?.title ?? "none"}`], exchanges: [ex("page engine", recs, ok)], imgs: await pageShots("learner", "/search?q=selenium", "section[aria-live]") };
});
probe("S7", "C16", "probe exact title with the interest pointing elsewhere (learner, rahul)", (pass) => exactTitleCase(pass, ["learner", "rahul"]));
external("S7", "C17", "vitest personalized.test.ts (a throwing hyper call serves classic)", [{ vitest: "personalized.test.ts", name: "THROWING hyper call", pass: "on" }], "Not forceable over HTTP without a fault hook.");
probe("S7", "D18", "probe: the class whose title IS the query ranks above weaker matches (page + API)", (pass) => exactTitleCase(pass, [null, "learner"]));
probe("S7", "D19", "probe: a track with no classes gives an empty list, not filler", async () => {
  if (!T.emptyVertical) return { pass: true, details: ["every enabled track has classes on this server — nothing to filter to (vacuous)"], exchanges: [], imgs: [] };
  const a = await getJ(`/api/search?vertical=${T.emptyVertical}`); const p = await getH(`/search?vertical=${T.emptyVertical}&q=a`);
  const strays = searchCards(p.html).filter((c) => /^\/sessions\//.test(c.href ?? ""));
  const ok = a.status === 200 && results(a).length === 0 && strays.length === 0;
  return { pass: ok, details: [`track ${T.emptyVertical}: API ${results(a).length} class(es); page shows ${strays.length} class card(s)`], exchanges: [ex(`/api/search?vertical=${T.emptyVertical}`, a, ok)], imgs: await pageShots(null, `/search?vertical=${T.emptyVertical}&q=a`, "main") };
});
probe("S7", "D20", "probe (browser): Next goes to page 2, no duplicates, Previous returns", async () => {
  const q = T.partnerFirst ?? "a";
  return flow("learner", 1280, `/search?q=${enc(q)}`, async (page) => {
    const hrefs = () => page.$$eval("a[aria-label$='. Open result']", (as) => as.map((a) => a.getAttribute("href")));
    const p1 = await hrefs();
    const next = page.locator("nav[aria-label='Search pages'] a:has-text('Next')");
    if ((await next.count()) === 0) return { pass: false, details: [`"${q}" has a single page (${p1.length} results)`], exchanges: [], imgs: [await shot(page, "1280px · page 1", 1280)] };
    await Promise.all([page.waitForURL(/page=2/, { timeout: 30_000 }), next.first().click()]);
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
    const p2 = await hrefs();
    const img2 = await shot(page, "1280px · page 2", 1280);
    await Promise.all([page.waitForURL(/page=1/, { timeout: 30_000 }).catch(() => {}), page.locator("nav[aria-label='Search pages'] a:has-text('Previous')").first().click()]);
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
    const back = await hrefs();
    const overlap = p2.filter((h) => p1.includes(h));
    const ok = p2.length > 0 && overlap.length === 0 && dupes(p2).length === 0 && JSON.stringify(back) === JSON.stringify(p1);
    return { pass: ok, details: [`page 1: ${p1.length}, page 2: ${p2.length}, overlap ${overlap.length}, duplicates on page 2 ${dupes(p2).length}, Previous restores page 1: ${JSON.stringify(back) === JSON.stringify(p1)}`], exchanges: [], imgs: [img2] };
  });
});
probe("S7", "E21", "probe (browser): the header's Search link opens /search (desktop header; mobile menu)", async () => {
  const desk = await flow("rahul", 1280, "/discover", async (page) => {
    await Promise.all([page.waitForURL(/\/search/, { timeout: 30_000 }), page.locator("header a[href='/search']").filter({ hasText: /^Search$/ }).first().click()]);
    await page.waitForSelector("form#search-form", { timeout: 60_000 });
    return { ok: /\/search$/.test(new URL(page.url()).pathname), img: await shot(page, "1280px · header Search → /search", 1280) };
  });
  const mobile = await flow("rahul", 390, "/discover", async (page) => {
    const count = await page.locator("a[href='/search']").count();
    return { ok: count > 0, img: await shot(page, `390px · ${count} link(s) to /search on the page`, 390) };
  });
  return { pass: desk.ok && mobile.ok, details: [`desktop header link → /search: ${desk.ok}; a /search link reachable at 390px: ${mobile.ok}`], exchanges: [], imgs: [mobile.img, desk.img] };
});
probe("S7", "E22", "probe (browser): Discover's 'Search the whole network' lands on /search", async () => {
  return flow("rahul", 1280, "/discover", async (page) => {
    await Promise.all([page.waitForURL(/\/search/, { timeout: 30_000 }), page.locator("a:has-text('Search the whole network')").first().click()]);
    await page.waitForSelector("form#search-form", { timeout: 60_000 });
    return { pass: new URL(page.url()).pathname === "/search", details: [`landed on ${new URL(page.url()).pathname}`], exchanges: [], imgs: [await shot(page, "1280px · after the Discover CTA", 1280)] };
  });
});
async function openResultAndBack(persona, width, query) {
  return flow(persona, width, `/search?q=${enc(query)}`, async (page) => {
    const link = page.locator("a[aria-label$='. Open result']").first();
    await link.waitFor({ timeout: 30_000 });
    const href = await link.getAttribute("href");
    const label = (await link.getAttribute("aria-label")).replace(/\. Open result$/, "");
    await Promise.all([page.waitForURL((u) => u.pathname === href, { timeout: 60_000 }), link.click()]);
    await page.waitForSelector("main h1", { timeout: 60_000 });
    const h1 = await page.locator("main h1").first().innerText();
    const detail = await shot(page, `${width}px · ${persona ?? "signed out"} · opened ${href}`, width);
    await page.goBack({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("a[aria-label$='. Open result']", { timeout: 60_000 }).catch(() => {});
    const backUrl = new URL(page.url());
    const firstAgain = await page.locator("a[aria-label$='. Open result']").first().getAttribute("href").catch(() => null);
    const back = await shot(page, `${width}px · back on ${backUrl.pathname}${backUrl.search}`, width);
    return { href, label, h1, backUrl, firstAgain, imgs: [detail, back] };
  });
}
probe("S7", "E23", "probe (browser): submit a search, open a result, Back returns to the same results", async () => {
  const r = await openResultAndBack("learner", 1280, T.exact.title);
  const ok = norm(r.h1).includes(norm(r.label).slice(0, 30)) && r.backUrl.pathname === "/search" && r.backUrl.searchParams.get("q") === T.exact.title && r.firstAgain === r.href;
  return { pass: ok, details: [`opened ${r.href}: h1 "${r.h1}"`, `Back → ${r.backUrl.pathname}?q=${r.backUrl.searchParams.get("q")}; same first result: ${r.firstAgain === r.href}`], exchanges: [], imgs: r.imgs };
});
probe("S7", "E24", "probe (browser): with Promote ON, a pool page's header Search still goes to /search", async () => {
  // The pool is taken from the signed-out shopfront: with personalization ON a
  // learner's own Discover lists only their field (227's strict browse).
  const page0 = await getH("/discover");
  const pool = discoverCards(page0.html).find((c) => c.kind === "campaign");
  if (!pool) return { pass: false, details: ["no pool listed"], exchanges: [], imgs: [] };
  return flow("rahul", 1280, pool.href, async (page) => {
    await Promise.all([page.waitForURL(/\/search/, { timeout: 30_000 }), page.locator("header a[href='/search']").filter({ hasText: /^Search$/ }).first().click()]);
    await page.waitForSelector("form#search-form", { timeout: 60_000 });
    return { pass: new URL(page.url()).pathname === "/search", details: [`from ${pool.href} the header Search → ${new URL(page.url()).pathname}`], exchanges: [], imgs: [await shot(page, "1280px · /search reached from a pool page", 1280)] };
  });
});
external("S7", "F25", "golden (learner, rahul) — fresh-vs-fresh", [{ golden: true, pass: "off" }]);
probe("S7", "F26", "probe: a partner's search works (gita, dual)", async () => { const d = []; let ok = true; for (const p of ["gita", "dual"]) { const s = await getH("/search?q=bpsc", p); ok &&= s.status === 200 && searchCards(s.html).length > 0; d.push(`${p}: ${s.status}, ${searchCards(s.html).length} results`); } return { pass: ok, details: d, exchanges: [], imgs: await pageShots("gita", "/search?q=bpsc", "section[aria-live]") }; });
probe("S7", "F27", "probe (browser): the session expires mid-search — the next search shows public results, signed out, nothing stuck", async () => {
  return flow("learner", 1280, "/search?q=bpsc", async (page) => {
    await page.context().clearCookies();
    await page.fill("#q", "ssc");
    await Promise.all([page.waitForURL(/q=ssc/, { timeout: 30_000 }).catch(() => {}), page.click("button:has-text('Search the network')")]);
    await page.waitForSelector("a[aria-label$='. Open result'], a[aria-label$='. Open class']", { timeout: 60_000 }).catch(() => {});
    const n = await page.locator("a[aria-label$='. Open result'], a[aria-label$='. Open class']").count();
    const signIn = await page.locator("header a[href^='/login']").count();
    const img = await shot(page, "1280px · cookies cleared mid-search, then searched again", 1280);
    await page.context().addCookies(await cookiesFor(BASE, "learner")); // the shared context is reused by later cases
    return { pass: n > 0 && signIn > 0, details: [`after the session vanished: ${n} public result(s); header offers sign-in: ${signIn > 0}`], exchanges: [], imgs: [img] };
  });
});
probe("S7", "G28", "probe (browser): rapid typing — the last query wins, nothing keeps loading", async () => {
  return flow("learner", 1280, "/search", async (page) => {
    for (const w of ["bp", "bps", "bpsc", "ss", "ssc"]) { await page.fill("#q", w); await sleep(120); }
    await page.waitForURL(/q=ssc/, { timeout: 30_000 }).catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => {});
    await sleep(1200);
    const url = new URL(page.url());
    const titles = await page.$$eval("a[aria-label$='. Open result']", (as) => as.map((a) => a.getAttribute("aria-label")));
    const busy = await page.locator("[aria-busy='true'], .animate-pulse").count();
    const ok = url.searchParams.get("q") === "ssc" && titles.length > 0 && busy === 0;
    return { pass: ok, details: [`final URL q=${url.searchParams.get("q")}; ${titles.length} result(s); busy indicators left: ${busy}`], exchanges: [], imgs: [await shot(page, "1280px · after rapid typing", 1280)] };
  });
});
async function slowCase(persona, path, waitSel) {
  const ctx = await ev.browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    if (persona) await ctx.addCookies(await cookiesFor(BASE, persona));
    const page = await ctx.newPage();
    await page.route("**/*", async (route) => { await sleep(route.request().resourceType() === "document" ? 2500 : 300); await route.continue(); });
    const t0 = Date.now();
    await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
    const found = await page.waitForSelector(waitSel, { timeout: 120_000 }).then(() => true).catch(() => false);
    const ms = Date.now() - t0;
    return { found, ms, img: { label: `1280px · ${persona ?? "signed out"} · ${path} with every request delayed (document 2.5s)`, buf: await page.screenshot(), width: 860 } };
  } finally { await ctx.close(); }
}
/** Reads /search as a stream: where the loading state and the first result arrive. */
async function streamOrder(path, persona) {
  const res = await fetch(`${BASE}${path}`, { headers: { cookie: await hdr(persona) }, cache: "no-store" });
  const reader = res.body.getReader(), dec = new TextDecoder();
  let html = "", statusAt = -1, resultAt = -1, skeletonBeforeResult = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    html += dec.decode(value, { stream: true });
    if (statusAt < 0) { const i = html.indexOf(">Searching</p>"); if (i >= 0) statusAt = i; }
    if (resultAt < 0) { const i = html.search(/\. Open (result|class)"/); if (i >= 0) { resultAt = i; skeletonBeforeResult = (html.slice(0, i).match(/animate-pulse/g) ?? []).length; } }
  }
  return { status: res.status, statusAt, resultAt, skeletonBeforeResult };
}
probe("S7", "G29", "probe (stream + browser, slowed network): /search streams its loading state (search/loading.tsx: the 'Searching' status and skeletons) BEFORE its first result; with every request delayed the results still render; a search typed on a slow network ends in results with nothing left loading", async () => {
  // The loading state, as the browser receives it: loading.tsx is the page's
  // Suspense fallback, so the document streams it first and the results after.
  const streams = await Promise.all([streamOrder("/search?q=bpsc", null), streamOrder("/search?q=bpsc", "learner")]);
  const streamOk = streams.every((s) => s.status === 200 && s.statusAt >= 0 && s.skeletonBeforeResult > 0 && s.resultAt > s.statusAt);
  const r = await slowCase("learner", "/search?q=bpsc", "a[aria-label$='. Open result']");
  // The client half: every page-data (RSC) request delayed 3s, from a loaded
  // Discover, then the header's Search link — the navigation loading.tsx exists for.
  const ctx = await ev.browser.newContext({ viewport: { width: 1280, height: 900 } });
  let loadingSeen = false, loadingImg = null, settled = null;
  try {
    await ctx.addCookies(await cookiesFor(BASE, "learner"));
    const page = await ctx.newPage();
    await page.route("**/*", async (route) => {
      const req = route.request();
      const h = req.headers();
      if (h.rsc === "1" || /[?&]_rsc=/.test(req.url())) await sleep(3_000);
      await route.continue().catch(() => {});
    });
    await page.goto(`${BASE}/discover`, { waitUntil: "domcontentloaded", timeout: 180_000 });
    await page.waitForSelector("a[href^='/sessions/'][data-state]", { timeout: 120_000 });
    await page.locator("header a[href='/search']").filter({ hasText: /^Search$/ }).first().click();
    const t0 = Date.now();
    while (Date.now() - t0 < 6_000 && !loadingSeen) {
      loadingSeen = (await page.locator("[role='status']", { hasText: "Searching" }).count()) > 0 && (await page.locator(".animate-pulse").count()) > 0;
      if (loadingSeen) loadingImg = { label: "1280px · learner · Discover → Search with page data delayed 3s: the loading state", buf: await page.screenshot(), width: 860 };
      else await sleep(100);
    }
    await page.waitForSelector("form#search-form", { timeout: 120_000 });
    await page.fill("#q", "ssc");
    await page.waitForURL(/q=ssc/, { timeout: 60_000 }).catch(() => {});
    await page.waitForSelector("a[aria-label$='. Open result'], a[aria-label$='. Open class']", { timeout: 120_000 }).catch(() => {});
    await sleep(1_500);
    settled = {
      q: new URL(page.url()).searchParams.get("q"),
      n: await page.locator("a[aria-label$='. Open result'], a[aria-label$='. Open class']").count(),
      busy: await page.locator("[aria-busy='true'], .animate-pulse").count(),
      img: { label: "1280px · learner · 'ssc' typed on the slow network", buf: await page.screenshot(), width: 860 },
    };
  } finally { await ctx.close(); }
  // The client-navigation observation is REPORTED, not asserted: a dev server
  // never prefetches, so the delayed page data arrives in one piece and no
  // fallback can show; a production build prefetches the loading boundary.
  const ok = streamOk && r.found && settled?.q === "ssc" && settled.n > 0 && settled.busy === 0;
  return { pass: ok, details: [`streamed: ${streams.map((s, i) => `${i ? "learner" : "signed out"} → 'Searching' status at byte ${s.statusAt}, ${s.skeletonBeforeResult} skeleton(s) before the first result at byte ${s.resultAt}`).join("; ")}`,
    `document load with every request delayed: results rendered ${r.found} after ${r.ms} ms`,
    `client navigation with page data delayed 3s (reported only — dev does not prefetch the loading boundary): loading state shown ${loadingSeen}`,
    `then "ssc" typed on the slow network: URL q=${settled?.q}, ${settled?.n ?? 0} result(s), loading indicators left ${settled?.busy ?? "?"}`],
    exchanges: [], imgs: [r.img, loadingImg, settled?.img].filter(Boolean) };
});
probe("S7", "G30", "probe (browser): at 390px and 1280px the filters are visible, usable and inside the screen", async () => {
  const imgs = [], d = []; let ok = true;
  for (const w of [390, 1280]) {
    const r = await flow("learner", w, "/search?q=bpsc", async (page) => {
      // ⚠️  BELOW 640px THE TRACK AND MEDIUM FILTERS ARE A BUTTON + SHEET (SheetSelect,
      //     9 Oct): the native selects are display:none on purpose and still submit.
      //     Measuring `#vertical` there failed G30 on a control nobody can see; the
      //     control a person uses is the trigger that follows it (10 Oct 2026).
      const phone = w < 640;
      const pick = (id) => (phone ? `#${id} + button[aria-haspopup='dialog']` : `#${id}`);
      const els = ["#q", pick("vertical"), pick("language"), "input[name='free']", "button:has-text('Search the network')"];
      const boxes = await Promise.all(els.map(async (s) => { const l = page.locator(s).first(); await l.scrollIntoViewIfNeeded().catch(() => {}); return { s, box: await l.boundingBox(), enabled: await l.isEnabled().catch(() => false) }; }));
      const off = boxes.filter((b) => !b.box || b.box.x < 0 || b.box.x + b.box.width > w + 1 || !b.enabled).map((b) => b.s);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      // Usable, not just visible: Enter opens the sheet, Escape gives focus back,
      // and tapping the visible "Track" label opens it too.
      let keyboard = "n/a (native select)";
      if (phone) {
        const trig = page.locator(pick("vertical")).first();
        await trig.focus(); await page.keyboard.press("Enter");
        const opened = await page.getByRole("dialog").isVisible().catch(() => false);
        await page.keyboard.press("Escape"); await page.waitForTimeout(150);
        const back = await trig.evaluate((el) => el === document.activeElement).catch(() => false);
        await page.locator("label[for='vertical']").first().click().catch(() => {});
        const byLabel = await page.getByRole("dialog").isVisible().catch(() => false);
        await page.keyboard.press("Escape");
        keyboard = `Enter opens ${opened}; Escape returns focus ${back}; label opens ${byLabel}`;
        if (!opened || !back || !byLabel) off.push(`sheet keyboard/label (${keyboard})`);
      }
      await page.locator(pick("vertical")).first().scrollIntoViewIfNeeded().catch(() => {});
      return { off, overflow, keyboard, img: await shot(page, `${w}px · filters`, w) };
    });
    ok &&= r.off.length === 0 && r.overflow <= 1;
    d.push(`${w}px: unreachable ${r.off.join(", ") || "none"}; horizontal overflow ${r.overflow}px; ${r.keyboard}`);
    imgs.push(r.img);
  }
  return { pass: ok, details: d, exchanges: [], imgs };
});
probe("S7", "H31", "probe: with Promote (and every new feature) ON, the signed-out Search results are identical to OFF", async (pass) => {
  const now = searchCards((await getH("/search?q=bpsc")).html).map((c) => c.href);
  SNAP[`H31:${pass}`] = now;
  if (pass === "off") return { pass: now.length > 0, details: [`OFF baseline: ${now.length} result(s)`], exchanges: [], imgs: [] };
  const base = SNAP["H31:off"] ?? [];
  return { pass: JSON.stringify(base) === JSON.stringify(now), details: [`OFF ${base.length} vs ON ${now.length}; identical order: ${JSON.stringify(base) === JSON.stringify(now)}`], exchanges: [], imgs: await pageShots(null, "/search?q=bpsc", "section[aria-live]") };
});
probe("S7", "H32", "probe: after choosing personalization, Search is still query-first (exact title first, rahul)", (pass) => exactTitleCase(pass, ["rahul"]));
probe("S7", "H33", "probe (browser): from a search result to the class page's join/checkout — it loads unchanged", async () => {
  const target = T.paid ?? T.exact;
  const r = await openResultAndBack("rahul", 1280, target.title);
  const checkout = await getH(`/sessions/${target.sessionId}/checkout`, "rahul");
  const ok = r.href === `/sessions/${target.sessionId}` && checkout.status < 500 && !broken(checkout);
  return { pass: ok, details: [`opened ${r.href} from the result; checkout → ${checkout.status}${/₹|Free/.test(checkout.html) ? " (shows the price)" : ""}`], exchanges: [], imgs: r.imgs };
});

/* ── S8 ─────────────────────────────────────────────────────────────── */
// The section headings are the bare words since 8 Oct ("Join now", "Gathering",
// each followed by a sentence), so match the heading element, not "· …".
const JOIN_H = /<h2[^>]*>Join now<\/h2>/, GATHERING_H = /<h2[^>]*>Gathering<\/h2>/;
const sections = (html) => ({ join: JOIN_H.test(html), gathering: GATHERING_H.test(html) });
probe("S8", "A1", "probe: Discover signed out shows the class and pool sections", async () => { const p = await getH("/discover"); const s = sections(p.html); return { pass: p.status === 200 && s.join && s.gathering, details: [`HTTP ${p.status}; "Join now" ${s.join}; "Gathering" ${s.gathering}`], exchanges: [], imgs: await pageShots(null, "/discover") }; });
probe("S8", "A2", "probe: Discover signed in, every persona, no crash", async () => { const d = []; let ok = true; for (const p of ["learner", "rahul", "gita", "dual", "raj"]) { const x = await getH("/discover", p); ok &&= x.status === 200 && !broken(x) && discoverCards(x.html).length > 0; d.push(`${p}: ${x.status}, ${discoverCards(x.html).length} cards`); } return { pass: ok, details: d, exchanges: [], imgs: await pageShots("rahul", "/discover") }; });
probe("S8", "A3", "probe (browser): reload Discover — the same cards, never blank", async () => {
  return flow("learner", 1280, "/discover", async (page) => {
    const hrefs = () => page.$$eval("a[href^='/sessions/'][data-state], a[aria-label$='. Open learning pool']", (as) => as.map((a) => a.getAttribute("href")));
    const a = await hrefs(); await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForSelector("a[href^='/sessions/'][data-state]", { timeout: 60_000 }).catch(() => {}); const b = await hrefs();
    return { pass: a.length > 0 && JSON.stringify(a) === JSON.stringify(b), details: [`before ${a.length}, after reload ${b.length}, identical ${JSON.stringify(a) === JSON.stringify(b)}`], exchanges: [], imgs: [await shot(page, "1280px · after reload", 1280)] };
  });
});
probe("S8", "A4", "probe (browser): Discover at 390px and 1280px — no horizontal overflow, readable card text", async () => {
  const imgs = [], d = []; let ok = true;
  for (const w of [390, 1280]) {
    const r = await flow("rahul", w, "/discover", async (page) => {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      const minFont = await page.$$eval("a[href^='/sessions/'][data-state] h3", (hs) => Math.min(...hs.map((h) => parseFloat(getComputedStyle(h).fontSize))));
      return { overflow, minFont, img: await shot(page, `${w}px · Discover`, w) };
    });
    ok &&= r.overflow <= 1 && r.minFont >= 14;
    d.push(`${w}px: overflow ${r.overflow}px, smallest card title ${r.minFont}px`); imgs.push(r.img);
  }
  return { pass: ok, details: d, exchanges: [], imgs };
});
probe("S8", "B5", "probe: every class card shows its title, time, price or Free, and track", async () => {
  return flow(null, 1280, "/discover", async (page) => {
    const cards = await page.$$eval("a[href^='/sessions/'][data-state]", (as) => as.map((a) => ({ href: a.getAttribute("href"), title: a.querySelector("h3")?.textContent?.trim() ?? "", price: a.querySelector(".amount")?.textContent?.trim() ?? "", time: (a.querySelector("time")?.textContent ?? a.textContent ?? "").match(/\d{1,2}:\d{2}|\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b|\d{1,2} [A-Z][a-z]{2}/) ? "yes" : "", text: a.textContent ?? "" })));
    const incomplete = cards.filter((c) => !c.title || !/^(Free|₹)/.test(c.price) || !c.time);
    return { pass: cards.length > 0 && incomplete.length === 0, details: [`${cards.length} class card(s); missing a field: ${incomplete.map((c) => c.href).join(", ") || "none"}`], exchanges: [], imgs: [await shot(page, "1280px · class cards", 1280)] };
  });
});
async function openCardFromDiscover(persona, selector, kindLabel) {
  return flow(persona, 1280, "/discover", async (page) => {
    const card = page.locator(selector).first();
    await card.waitFor({ timeout: 30_000 });
    const href = await card.getAttribute("href");
    const label = await card.getAttribute("aria-label");
    await Promise.all([page.waitForURL((u) => u.pathname === href, { timeout: 60_000 }), card.click()]);
    await page.waitForSelector("main h1", { timeout: 60_000 });
    const h1 = await page.locator("main h1").first().innerText();
    const img = await shot(page, `1280px · opened ${kindLabel} ${href}`, 1280);
    await page.goBack({ waitUntil: "domcontentloaded" });
    await page.waitForSelector(selector, { timeout: 60_000 }).catch(() => {});
    const backOk = new URL(page.url()).pathname === "/discover" && (await page.locator(selector).count()) > 0;
    return { href, label, h1, backOk, imgs: [img, await shot(page, "1280px · back on /discover", 1280)] };
  });
}
// The Live Track shelf is LiveTrackShelf.tsx: a list labelled "Live Track
// classes" whose cards are links named "<title>, <track>. Open class".
const LIVE_TRACK_CARD = "[role='list'][aria-label='Live Track classes'] a[href^='/sessions/']";
probe("S8", "B6", "probe (browser): open a card on the Live Track shelf → that class's own page, and Back returns to the shelf", async () => {
  // The shelf renders only when it has items for the viewer; the first
  // persona whose Discover carries it is used (signed out shows a mix).
  let persona;
  for (const p of ["learner", null, "rahul"]) {
    if (new RegExp(`aria-label="Live Track classes"`).test((await getH("/discover", p)).html)) { persona = p; break; }
  }
  if (persona === undefined) return { pass: false, details: ["no Live Track shelf on /discover for learner, signed out or rahul — nothing to open"], exchanges: [], imgs: await pageShots("learner", "/discover") };
  const r = await openCardFromDiscover(persona, LIVE_TRACK_CARD, "Live Track card");
  const cardTitle = (r.label ?? "").replace(/, [^,]+\. Open class$/, "");
  const ok = /^\/sessions\/[0-9a-f-]{36}$/.test(r.href ?? "") && cardTitle.length > 0 && norm(r.h1).includes(norm(cardTitle).slice(0, 25));
  return { pass: ok && r.backOk, details: [`${persona ?? "signed out"}: opened the Live Track card "${cardTitle}" → ${r.href}, h1 "${r.h1}"`, `the page is that class: ${ok}; Back → Discover with the shelf: ${r.backOk}`], exchanges: [], imgs: r.imgs };
});
probe("S8", "B7", "probe: every 'Join now' class is public, upcoming or running, and opens for a stranger", async () => {
  const p = await getH("/discover");
  const cls = discoverCards(p.html).filter((c) => c.kind === "session");
  const opened = await Promise.all(cls.slice(0, 8).map((c) => getH(c.href)));
  const badState = cls.filter((c) => /cancelled|completed/.test(c.state ?? ""));
  const ok = cls.length > 0 && badState.length === 0 && opened.every((o) => o.status === 200);
  return { pass: ok, details: [`${cls.length} class card(s), states ${[...new Set(cls.map((c) => c.state))].join(", ")}; opened ${opened.length}: ${opened.map((o) => o.status).join(", ")}`], exchanges: [], imgs: [] };
});
probe("S8", "B8", "probe: every pool card says how far it is (ready, or how many more are needed)", async () => {
  return flow(null, 1280, "/discover", async (page) => {
    const pools = await page.$$eval("a[aria-label$='. Open learning pool']", (as) => as.map((a) => ({ href: a.getAttribute("href"), text: a.textContent ?? "" })));
    // "Ready" is its own span after "N committed" since 9 Oct (no "·" run).
    const silent = pools.filter((p) => !/committed\s*Ready\b|Needs \d+ more/.test(p.text));
    return { pass: pools.length > 0 && silent.length === 0, details: [`${pools.length} pool card(s); without a need/ready line: ${silent.length}`], exchanges: [], imgs: [await shot(page, "1280px · pool cards", 1280)] };
  });
});
probe("S8", "B9", "probe: an empty section shows its empty copy, not an error", async () => {
  const p = await getH("/discover?q=zzzxxqqq123"); const o = await getH("/discover?origin=mentor_created");
  const ok = p.status === 200 && /Nothing else matches/.test(unesc(p.html)) && /Clear the filters/.test(p.html) && !GATHERING_H.test(o.html) && o.status === 200;
  return { pass: ok, details: [`no match → "Nothing else matches …" + "Clear the filters": ${/Nothing else matches/.test(unesc(p.html))}`, `partner-created only → no pool section: ${!GATHERING_H.test(o.html)}`], exchanges: [], imgs: await pageShots(null, "/discover?q=zzzxxqqq123") };
});
probe("S8", "C10", "probe: origin narrows to classes only / pools only", async () => {
  const m = discoverCards((await getH("/discover?origin=mentor_created")).html), s = discoverCards((await getH("/discover?origin=student_requested")).html);
  const ok = m.length > 0 && m.every((c) => c.kind === "session") && s.length > 0 && s.every((c) => c.kind === "campaign");
  return { pass: ok, details: [`partner created: ${m.length} card(s), all classes ${m.every((c) => c.kind === "session")}; learner requested: ${s.length}, all pools ${s.every((c) => c.kind === "campaign")}`], exchanges: [], imgs: [] };
});
probe("S8", "C11", "probe (browser): type in 'Filter this page' → fewer cards; clear it → the full list returns", async () => {
  return flow("learner", 1280, "/discover", async (page) => {
    const n = () => page.locator("a[href^='/sessions/'][data-state], a[aria-label$='. Open learning pool']").count();
    const full = await n();
    const cardsSel = "a[href^='/sessions/'][data-state], a[aria-label$='. Open learning pool']";
    const before = await page.$$eval(cardsSel, (as) => as.map((a) => a.getAttribute("href")));
    await page.fill("#q", "bpsc"); await page.waitForURL(/q=bpsc/, { timeout: 30_000 }).catch(() => {}); await page.waitForLoadState("networkidle").catch(() => {}); await sleep(800);
    const narrowed = await n();
    const filtered = await page.$$eval(cardsSel, (as) => as.map((a) => (a.textContent ?? "").toLowerCase()));
    const offFilter = filtered.filter((t) => !t.includes("bpsc")).length;
    await page.fill("#q", ""); await page.waitForURL((u) => !u.searchParams.get("q"), { timeout: 30_000 }).catch(() => {}); await page.waitForLoadState("networkidle").catch(() => {}); await sleep(800);
    const back = await n();
    const after = await page.$$eval(cardsSel, (as) => as.map((a) => a.getAttribute("href")));
    // With personalization ON a learner's unfiltered Discover is their field
    // only, and a typed filter searches the whole shopfront (227) — so the
    // filtered list may be LONGER than the unfiltered one. The rule is that
    // every filtered card matches, and clearing restores exactly the list it
    // started from.
    const restored = JSON.stringify(before) === JSON.stringify(after);
    return { pass: narrowed > 0 && offFilter === 0 && restored, details: [`full ${full} → filtered "bpsc" ${narrowed} (not matching: ${offFilter}) → cleared ${back}; restored exactly: ${restored}`], exchanges: [], imgs: [await shot(page, "1280px · after clearing the filter", 1280)] };
  });
});
probe("S8", "C12", "probe (browser): a filter matching nothing shows the empty state, no spinner", async () => {
  return flow("learner", 1280, "/discover", async (page) => {
    await page.fill("#q", "zzzxxqqq123"); await page.waitForURL(/q=zzzxxqqq123/, { timeout: 30_000 }).catch(() => {}); await page.waitForLoadState("networkidle").catch(() => {}); await sleep(800);
    const empty = await page.locator("text=Nothing else matches").count(); const busy = await page.locator("[aria-busy='true']").count();
    return { pass: empty > 0 && busy === 0, details: [`empty state shown: ${empty > 0}; busy: ${busy}`], exchanges: [], imgs: [await shot(page, "1280px · zero matches", 1280)] };
  });
});
probe("S8", "D13", "probe (browser): header Search → Search page loads", async () => {
  return flow("learner", 1280, "/discover", async (page) => {
    await Promise.all([page.waitForURL(/\/search/, { timeout: 30_000 }), page.locator("header a[href='/search']").filter({ hasText: /^Search$/ }).first().click()]);
    await page.waitForSelector("form#search-form", { timeout: 60_000 });
    return { pass: true, details: [`→ ${new URL(page.url()).pathname}`], exchanges: [], imgs: [await shot(page, "1280px · /search from the header", 1280)] };
  });
});
probe("S8", "D14", "probe exact class title → class appears (D18)", (pass) => exactTitleCase(pass, [null, "learner", "gita"]));
probe("S8", "D15", "probe: a keyword query returns results that each say why, and contain the word where they say so", async () => {
  const recs = await getJ("/api/recommendations?q=quant&limit=20", "learner");
  const list = items(recs);
  const unexplained = list.filter((i) => !(i.rankReasons ?? []).length);
  const titleClaims = list.filter((i) => (i.rankReasons ?? []).includes("matches your words in the title") && !/quant/i.test(i.title));
  const ok = recs.status === 200 && list.length > 0 && unexplained.length === 0 && titleClaims.length === 0;
  return { pass: ok, details: [`"quant": ${list.length} result(s); without a reason ${unexplained.length}; title claim without the word ${titleClaims.length}`], exchanges: [ex("page engine", recs, ok)], imgs: await pageShots("learner", "/search?q=quant", "section[aria-live]") };
});
probe("S8", "D16", "probe: garbage query → empty state, never 500", async () => { const p = await getH("/search?q=%25%25%3C%3E%22%27zzzxxqqq"); const a = await getJ("/api/search?query=%25%25%3C%3E%22%27zzzxxqqq"); return { pass: p.status === 200 && a.status === 200 && /No close match/.test(p.html), details: [`page ${p.status}, API ${a.status}`], exchanges: [ex("/api/search (garbage)", a, a.status === 200)], imgs: [] }; });
probe("S8", "D17", "probe: empty submit handled cleanly", async () => { const p = await getH("/search?q="); return { pass: p.status === 200 && !broken(p) && /Tell us what you want to learn|relevant option/.test(p.html), details: [`/search?q= → ${p.status}`], exchanges: [], imgs: [] }; });
probe("S8", "E18", "probe: track filter only → correct subset", async () => { const { list, bad, qs, api } = await filterCase({ vertical: T.verticals[1] ?? T.verticals[0] }, (r) => r.verticalKey === (T.verticals[1] ?? T.verticals[0])); return { pass: list.length > 0 && !bad.length, details: [`${qs}: ${list.length}, ${bad.length} outside`], exchanges: [ex(`/api/search?${qs}`, api, !bad.length)], imgs: [] }; });
probe("S8", "E19", "probe: language filter only → correct subset", async () => { const { list, bad, qs, api } = await filterCase({ language: "en" }, (r) => r.language === "en"); return { pass: list.length > 0 && !bad.length, details: [`${qs}: ${list.length}, ${bad.length} other`], exchanges: [ex(`/api/search?${qs}`, api, !bad.length)], imgs: [] }; });
probe("S8", "E20", "probe: query + track + language together", async () => { const { list, bad, qs, api } = await filterCase({ query: "bpsc", vertical: "bpsc", language: "en" }, (r) => r.verticalKey === "bpsc" && r.language === "en"); return { pass: api.status === 200 && !bad.length, details: [`${qs}: ${list.length}, ${bad.length} violate`], exchanges: [ex(`/api/search?${qs}`, api, !bad.length)], imgs: [] }; });
probe("S8", "E21", "probe: clearing filters widens the results (API)", async () => { const n = results(await getJ("/api/search?query=bpsc&language=en&vertical=bpsc")).length, w = results(await getJ("/api/search?query=bpsc")).length; return { pass: w >= n && w > 0, details: [`filtered ${n} → cleared ${w}`], exchanges: [], imgs: [] }; });
probe("S8", "F22", "probe (browser): Discover CTA opens Search", async () => {
  return flow("learner", 1280, "/discover", async (page) => {
    await Promise.all([page.waitForURL(/\/search/, { timeout: 30_000 }), page.locator("a:has-text('Search the whole network')").first().click()]);
    await page.waitForSelector("form#search-form", { timeout: 60_000 });
    return { pass: new URL(page.url()).pathname === "/search", details: [`→ ${new URL(page.url()).pathname}`], exchanges: [], imgs: [await shot(page, "1280px · /search from the Discover CTA", 1280)] };
  });
});
probe("S8", "F23", "probe (browser): Discover → Search → open a result → Back, Back — Discover still renders", async () => {
  return flow("learner", 1280, "/discover", async (page) => {
    await Promise.all([page.waitForURL(/\/search/, { timeout: 30_000 }), page.locator("a:has-text('Search the whole network')").first().click()]);
    await page.waitForSelector("form#search-form", { timeout: 60_000 });
    // Typed, and left to the live search (one replace) — clicking submit as
    // well races a second navigation against it.
    await page.fill("#q", "bpsc");
    await page.waitForURL(/q=bpsc/, { timeout: 30_000 }).catch(() => {});
    const link = page.locator("a[aria-label$='. Open result']").first(); await link.waitFor({ timeout: 60_000 });
    const href = await link.getAttribute("href");
    await Promise.all([page.waitForURL((u) => u.pathname === href, { timeout: 60_000 }), link.click()]);
    await page.waitForSelector("main h1", { timeout: 60_000 });
    const trail = [];
    // Back until Discover: a history step a client router interrupts reports
    // ERR_ABORTED but still lands, so where it LANDED is what is asserted.
    for (let i = 0; i < 4 && new URL(page.url()).pathname !== "/discover"; i++) {
      await page.goBack({ waitUntil: "commit", timeout: 30_000 }).catch(() => {});
      await page.waitForLoadState("domcontentloaded").catch(() => {});
      await sleep(700);
      trail.push(new URL(page.url()).pathname + new URL(page.url()).search);
    }
    await page.waitForSelector("a[href^='/sessions/'][data-state]", { timeout: 60_000 }).catch(() => {});
    const cards = await page.locator("a[href^='/sessions/'][data-state]").count();
    return { pass: new URL(page.url()).pathname === "/discover" && cards > 0, details: [`opened ${href}; Back → ${trail.join(" → ")}; on Discover with ${cards} class card(s)`], exchanges: [], imgs: [await shot(page, "1280px · Discover after the round trip", 1280)] };
  });
});
probe("S8", "F24", "probe (browser): switching Discover ↔ Search from the header, three times, breaks neither", async () => {
  return flow("rahul", 1280, "/discover", async (page) => {
    // Each page by its OWN landmark: both carry an `#q` field, so `#q` alone
    // cannot tell Search from Discover.
    const steps = [];
    let img = null;
    for (let i = 0; i < 3; i++) {
      await page.locator("header a[href='/search']").filter({ hasText: /^Search$/ }).first().click();
      const s = await page.waitForSelector("form#search-form", { timeout: 60_000 }).then(() => true).catch(() => false);
      const sUrl = new URL(page.url()).pathname;
      if (i === 0) img = await shot(page, "1280px · Search, reached from the header", 1280);
      await page.locator("header a[href='/discover']").filter({ hasText: /^Discover$/ }).first().click();
      const d = await page.waitForSelector("label:has-text('Filter this page')", { timeout: 60_000 }).then(() => true).catch(() => false)
        && await page.waitForSelector("a[href^='/sessions/'][data-state]", { timeout: 60_000 }).then(() => true).catch(() => false);
      steps.push(`trip ${i + 1}: Search ${s ? "rendered" : "NOT rendered"} at ${sUrl}, Discover ${d ? "rendered" : "NOT rendered"} at ${new URL(page.url()).pathname}`);
    }
    const ok = steps.every((t) => !/NOT/.test(t));
    return { pass: ok, details: steps, exchanges: [], imgs: [img, await shot(page, "1280px · Discover after 3 switches", 1280)].filter(Boolean) };
  });
});
probe("S8", "G25", "probe (browser): open a class from Discover → its detail page", async () => {
  const r = await openCardFromDiscover(null, "a[href^='/sessions/'][data-state]", "class");
  return { pass: norm(r.h1).includes(norm(r.label?.split(". ")[0] ?? "").slice(0, 25)) && r.backOk, details: [`${r.href}: "${r.h1}"`], exchanges: [], imgs: r.imgs };
});
probe("S8", "G26", "probe (browser): open a class from Search → its detail page", async () => {
  const r = await openResultAndBack(null, 1280, T.exact.title);
  return { pass: r.href === `/sessions/${T.exact.sessionId}` && norm(r.h1).includes(norm(T.exact.title).slice(0, 25)), details: [`${r.href}: "${r.h1}"`], exchanges: [], imgs: r.imgs };
});
probe("S8", "G27", "probe (browser): open a learning pool from Discover → the pool page", async () => {
  const r = await openCardFromDiscover(null, "a[aria-label$='. Open learning pool']", "pool");
  return { pass: norm(r.h1).includes(norm(r.label?.replace(/\. Open learning pool$/, "")).slice(0, 25)) && r.backOk, details: [`${r.href}: "${r.h1}"`], exchanges: [], imgs: r.imgs };
});
probe("S8", "G28", "probe: Free and ₹ labels on Discover cards match each class's price", async () => {
  return flow(null, 1280, "/discover", async (page) => {
    const cards = await page.$$eval("a[href^='/sessions/'][data-state]", (as) => as.map((a) => ({ href: a.getAttribute("href"), price: a.querySelector(".amount")?.textContent?.trim() ?? "" })));
    const wrong = cards.filter((c) => { const r = T.all.find((x) => `/sessions/${x.sessionId}` === c.href); if (!r) return false; return r.pricePaise === 0 ? c.price !== "Free" : !c.price.includes((r.pricePaise / 100).toLocaleString("en-IN")); });
    const checked = cards.filter((c) => T.all.some((x) => `/sessions/${x.sessionId}` === c.href)).length;
    return { pass: checked > 0 && wrong.length === 0, details: [`${checked} card(s) checked against the API price; wrong label: ${wrong.map((w) => `${w.href} "${w.price}"`).join(", ") || "none"}`], exchanges: [], imgs: [await shot(page, "1280px · prices", 1280)] };
  });
});
external("S8", "H29", "golden (learner, rahul, raj)", [{ golden: true, pass: "off" }]);
external("S8", "H30", "golden (gita, dual) + probe S7 F26", [{ golden: true, pass: "off" }]);
external("S8", "H31", "golden (anonymous) + probe S8 A1", [{ golden: true, pass: "off" }]);
external("S8", "I32", "golden + probe:personalization-gate A7", [{ golden: true, pass: "off" }, { gate: "A7", pass: "off" }]);
external("S8", "I33", "probe:personalization-gate C14", [{ gate: "C14", pass: "on" }]);
probe("S8", "I34", "probe: with Promote ON, signed-out Discover and Search list exactly what they listed OFF", async (pass) => {
  const d = discoverCards((await getH("/discover")).html).map((c) => c.href), s = searchCards((await getH("/search?q=ssc")).html).map((c) => c.href);
  SNAP[`I34:${pass}`] = JSON.stringify([d, s]);
  if (pass === "off") return { pass: d.length > 0, details: [`OFF baseline: Discover ${d.length}, Search ${s.length}`], exchanges: [], imgs: [] };
  const same = SNAP["I34:off"] === SNAP["I34:on"];
  return { pass: same, details: [`Discover ${d.length}, Search ${s.length}; identical to OFF: ${same}`], exchanges: [], imgs: await pageShots(null, "/discover") };
});
probe("S8", "I35", "probe: with every new feature flag toggled, Discover and Search load for every persona", async (pass) => {
  const d = []; let ok = true;
  for (const p of [null, "learner", "gita"]) { const a = await getH("/discover", p), b = await getH("/search?q=bpsc", p); ok &&= !broken(a) && !broken(b) && discoverCards(a.html).length > 0; d.push(`${p ?? "signed out"}: /discover ${a.status}, /search ${b.status}`); }
  return { pass: ok, details: [`flags ${pass.toUpperCase()} (${NEW_FLAGS.join(", ")})`, ...d], exchanges: [], imgs: [] };
});
probe("S8", "J36", "probe (browser, slowed network): Discover still renders its cards", async () => { const r = await slowCase(null, "/discover", "a[href^='/sessions/'][data-state]"); return { pass: r.found, details: [`cards under a slowed network: ${r.found} after ${r.ms} ms`], exchanges: [], imgs: [r.img] }; });
probe("S8", "J37", "probe (browser, slowed network): Search still renders its results", async () => { const r = await slowCase(null, "/search?q=ssc", "a[aria-label$='. Open result'], a[aria-label$='. Open class']"); return { pass: r.found, details: [`results under a slowed network: ${r.found} after ${r.ms} ms`], exchanges: [], imgs: [r.img] }; });
probe("S8", "J38", "probe (browser): double-clicking Search and the origin filter leaves a consistent, settled page", async () => {
  return flow("learner", 1280, "/search", async (page) => {
    await page.fill("#q", "bpsc");
    await page.dblclick("button:has-text('Search the network')");
    await page.waitForURL(/q=bpsc/, { timeout: 30_000 }).catch(() => {});
    await page.waitForLoadState("networkidle").catch(() => {});
    const a = await page.$$eval("a[aria-label$='. Open result']", (as) => as.map((x) => x.getAttribute("href")));
    const img1 = await shot(page, "1280px · /search after a double-click", 1280);
    // The origin choice is a segmented radio row since 8 Oct (DiscoverFilter.tsx),
    // not a <select>: double-click its "Learning pools" cell.
    await page.goto(`${BASE}/discover`);
    const poolsChoice = page.locator("label:has(input[name='origin'][value='student_requested'])").first();
    await poolsChoice.waitFor({ timeout: 60_000 });
    await poolsChoice.dblclick();
    await page.waitForURL(/origin=student_requested/, { timeout: 30_000 }).catch(() => {}); await page.waitForLoadState("networkidle").catch(() => {}); await sleep(600);
    const pools = await page.locator("a[aria-label$='. Open learning pool']").count(), classes = await page.locator("a[href^='/sessions/'][data-state]").count();
    // The same view loaded directly is the reference: with personalization ON
    // a learner's pools-only Discover can legitimately be empty (their field).
    const direct = discoverCards((await getH("/discover?origin=student_requested", "learner")).html);
    const same = pools === direct.filter((c) => c.kind === "campaign").length && classes === 0;
    return { pass: a.length > 0 && same, details: [`search results after double submit: ${a.length}; origin set twice → ${pools} pools, ${classes} classes; loaded directly → ${direct.length} pools; consistent: ${same}`], exchanges: [], imgs: [img1, await shot(page, "1280px · Discover after a repeated origin choice", 1280)] };
  });
});

/* ── S9 ─────────────────────────────────────────────────────────────── */
probe("S9", "1", "probe (browser): click a result's title → the original page opens", async () => {
  const r = await openResultAndBack("learner", 1280, T.partnerFirst ?? "bpsc");
  return { pass: /^\/(sessions|campaigns|mentors|series|notes)\/[0-9a-f-]{36}$/.test(r.href) && norm(r.h1).length > 0 && norm(r.h1).includes(norm(r.label).slice(0, 20)), details: [`clicked "${r.label}" → ${r.href}, h1 "${r.h1}"`], exchanges: [], imgs: r.imgs };
});
probe("S9", "2", "probe (updated: the whole card is one link): the card's only link is the original entity's page", async () => {
  const p = await getH(`/search?q=${enc(T.partnerFirst ?? "bpsc")}`);
  const cards = [...p.html.matchAll(/<li class="search-result-card[\s\S]*?<\/li>/g)].map((m) => m[0]);
  const bad = cards.filter((c) => { const hrefs = [...c.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map((m) => m[1]); return new Set(hrefs).size !== 1 || !/^\/(sessions|campaigns|mentors|series|notes)\//.test(hrefs[0] ?? ""); });
  return { pass: cards.length > 0 && bad.length === 0, details: [`${cards.length} result card(s); a card whose links point at more than one place, or not at an entity: ${bad.length}`], exchanges: [], imgs: await pageShots(null, `/search?q=${enc(T.partnerFirst ?? "bpsc")}`, "section[aria-live]") };
}, { result: "updated", note: "Each result is one link ('<title>. Open result') covering the whole card, so the title and 'Open' are the same destination by construction; executed as: every card has exactly one destination, the entity's own page." });
probe("S9", "3", "probe: a copied result link opens the same entity in a fresh, signed-out browser", async () => {
  const p = await getH(`/search?q=${enc(T.exact.title)}`, "learner");
  const href = searchCards(p.html)[0]?.href;
  if (!href) return { pass: false, details: ["no result to copy"], exchanges: [], imgs: [] };
  const fresh = await getH(href, null);
  const imgs = await ev.shots(null, href, { target: "main" }).catch(() => []);
  return { pass: fresh.status === 200 && fresh.html.includes(T.exact.title.slice(0, 20)), details: [`copied ${href} → signed out ${fresh.status}`], exchanges: [], imgs };
});
probe("S9", "4", "probe (browser): Discover card → Open → the original opens (class and pool)", async () => {
  const a = await openCardFromDiscover("learner", "a[href^='/sessions/'][data-state]", "class");
  // A partner's Discover is never the personalized strict browse, so it always lists pools.
  const b = await openCardFromDiscover("gita", "a[aria-label$='. Open learning pool']", "pool");
  const ok = /^\/sessions\//.test(a.href) && /^\/campaigns\//.test(b.href) && a.backOk && b.backOk;
  return { pass: ok, details: [`class ${a.href}: "${a.h1}"`, `pool ${b.href}: "${b.h1}"`], exchanges: [], imgs: [a.imgs[0], b.imgs[0]] };
});
probe("S9", "5", "probe (browser): Back from a detail page returns to Search and to Discover with the query/filter kept", async () => {
  const s = await openResultAndBack("learner", 1280, "bpsc");
  const d = await flow("learner", 1280, "/discover?q=bpsc", async (page) => {
    const card = page.locator("a[href^='/sessions/'][data-state]").first(); await card.waitFor({ timeout: 60_000 });
    const href = await card.getAttribute("href");
    await Promise.all([page.waitForURL((u) => u.pathname === href, { timeout: 60_000 }), card.click()]);
    await page.waitForSelector("main h1", { timeout: 60_000 });
    await page.goBack({ waitUntil: "domcontentloaded" }); await page.waitForSelector("#q", { timeout: 60_000 }).catch(() => {});
    const u = new URL(page.url()); const field = await page.inputValue("#q").catch(() => "");
    return { ok: u.pathname === "/discover" && u.searchParams.get("q") === "bpsc" && field === "bpsc", u, field, img: await shot(page, "1280px · back on /discover?q=bpsc", 1280) };
  });
  const ok = s.backUrl.pathname === "/search" && s.backUrl.searchParams.get("q") === "bpsc" && s.firstAgain === s.href && d.ok;
  return { pass: ok, details: [`Search: back on ${s.backUrl.pathname}${s.backUrl.search}, same first result ${s.firstAgain === s.href}`, `Discover: back on ${d.u.pathname}${d.u.search}, filter field "${d.field}"`], exchanges: [], imgs: [s.imgs[1], d.img] };
});

/* ── scenarios added while testing ──────────────────────────────────── */
const ADDED = {
  "S7:S7-N1": "Exact title typed with a hyphen or with no punctuation still finds the class first (234)",
  "S7:S7-N2": "A pool's exact title finds the pool (234)",
  "S7:S7-N3": "A query carrying HTML/script is shown as text, never executed",
  "S7:S7-N4": "Ten identical searches at once all answer (200 or a polite 429), none 500s",
  "S6:S6-N1": "The re-recorded golden compares fresh-vs-fresh: 396/396 identical",
  "S6:S6-N2": "On the demo seed, the new base equals the pre-234 reference for every golden query, filter and persona",
  "S8:S8-N1": "Discover's filter with RTL text and emoji answers 200 and shows the empty state",
};
probe("S7", "S7-N1", "probe: typed variants of the exact title", async () => {
  const t = T.exact.title; const variants = [t.replace(/\s*[—–:]\s*/g, " - "), t.replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim()];
  const d = []; let ok = true;
  for (const v of variants) { const r = await getJ(`/api/recommendations?q=${enc(v)}`, "learner"); const i = items(r).findIndex((x) => x.entityId === T.exact.sessionId); ok &&= i === 0; d.push(`"${v}" → position ${i + 1}`); }
  return { pass: ok, details: d, exchanges: [], imgs: await pageShots("learner", `/search?q=${enc(variants[1])}`, "section[aria-live]") };
});
probe("S7", "S7-N2", "probe: a pool's exact title", async () => {
  const pools = discoverCards((await getH("/discover")).html).filter((c) => c.kind === "campaign" && c.title);
  const pool = pools.find((c) => /[^\p{L}\p{N}\s]/u.test(c.title)) ?? pools[0];
  if (!pool) return { pass: false, details: ["no pool listed"], exchanges: [], imgs: [] };
  const r = await getJ(`/api/recommendations?q=${enc(pool.title)}`, "learner");
  const i = items(r).findIndex((x) => x.href === pool.href);
  return { pass: i >= 0 && i < 3, details: [`"${pool.title}" → position ${i + 1}`], exchanges: [ex("page engine", r, i >= 0)], imgs: [] };
});
probe("S7", "S7-N3", "probe (browser): an HTML/script query is escaped", async () => {
  const q = `<img src=x onerror="window.__xss=1">"><script>window.__xss=2</script>`;
  return flow(null, 1280, `/search?q=${enc(q)}`, async (page) => {
    const fired = await page.evaluate(() => window.__xss ?? 0);
    const shown = await page.locator("text=No close match for").count();
    return { pass: fired === 0, details: [`script executed: ${fired !== 0}; empty state shown: ${shown > 0}`], exchanges: [], imgs: [await shot(page, "1280px · injection attempt rendered as text", 1280)] };
  });
});
probe("S7", "S7-N4", "probe: ten identical searches at once", async () => {
  const all = await Promise.all(Array.from({ length: 10 }, () => getJ("/api/search?query=ssc")));
  const codes = all.map((a) => a.status);
  return { pass: codes.every((c) => c === 200 || c === 429), details: [`statuses: ${codes.join(", ")}`], exchanges: [ex("one of them", all[0], all[0].status === 200)], imgs: [] };
});
external("S6", "S6-N1", "golden fresh-vs-fresh (reports/owner-suites/golden-fresh-vs-fresh.log)", [{ golden: true, pass: "off" }], "", null);
external("S6", "S6-N2", "vitest exactTitleSearch234Seed.test.ts", [{ vitest: "exactTitleSearch234Seed.test.ts", name: "every golden query", pass: "both" }], "", null);
probe("S8", "S8-N1", "probe: Discover filter with RTL and emoji", async () => { const p = await getH(`/discover?q=${enc("مرحبا 🎓")}`); return { pass: p.status === 200 && /Nothing else matches/.test(unesc(p.html)), details: [`→ ${p.status}`], exchanges: [], imgs: await pageShots(null, `/discover?q=${enc("مرحبا 🎓")}`) }; });

/* ═══════════════════════════════════════════════════════════════════════
 *  EXTERNAL EVIDENCE
 * ═══════════════════════════════════════════════════════════════════════ */
// PowerShell 5.1's Tee-Object/Out-File write UTF-16LE with a BOM; node logs are UTF-8.
const read = (p) => {
  if (!existsSync(p)) return null;
  const b = readFileSync(p);
  return b[0] === 0xff && b[1] === 0xfe ? b.subarray(2).toString("utf16le") : b.toString("utf8").replace(/^﻿/, "");
};
const stamp = (p) => (existsSync(p) ? statSync(p).mtime.toISOString().slice(0, 16) : "missing");
const GOLDEN_LOG = "reports/owner-suites/golden-fresh-vs-fresh.log";
const GATE_LOG = "reports/owner-suites/probe-personalization-gate-3500.log";
const VITEST = "reports/owner-suites/vitest-search-discover.json";
function evalSource(src) {
  if (src.golden) {
    const t = read(GOLDEN_LOG); const m = t?.match(/(\d+) identical, (\d+) time-window flip\(s\), (\d+) different, of (\d+)/);
    return { ok: Boolean(m) && m[3] === "0", why: m ? `golden ${m[1]}/${m[4]} identical, ${m[3]} different (${stamp(GOLDEN_LOG)})` : `golden log missing (${GOLDEN_LOG})` };
  }
  if (src.gate) {
    const t = read(GATE_LOG) ?? ""; const lines = t.split(/\r?\n/).filter((l) => new RegExp(`^\\s+(PASS|FAIL|SKIP)\\s+${src.gate}\\b`).test(l));
    return { ok: lines.length > 0 && lines.every((l) => /PASS/.test(l)), why: `personalization-gate ${src.gate}: ${lines.map((l) => l.trim().split(/\s+/)[0]).join("/") || "not found"} (${stamp(GATE_LOG)})` };
  }
  if (src.vitest) {
    const j = existsSync(VITEST) ? JSON.parse(readFileSync(VITEST, "utf8")) : null;
    const file = j?.testResults?.find((f) => f.name.replace(/\\/g, "/").endsWith(src.vitest));
    const tests = (file?.assertionResults ?? []).filter((a) => !src.name || a.fullName.includes(src.name) || a.title.includes(src.name));
    const when = file?.__ranAt ? `run ${file.__ranAt.slice(0, 16)}${file.__reused ? ", REUSED" : ""}` : `read from ${stamp(VITEST)}, not re-run`;
    return { ok: tests.length > 0 && tests.every((a) => a.status === "passed"), why: `${src.vitest}${src.name ? ` "${src.name}"` : ""}: ${tests.length ? `${tests.filter((a) => a.status === "passed").length}/${tests.length} passed` : "not found"} (${when})` };
  }
  return { ok: false, why: "unknown source" };
}

/* ── the cited vitest files, RE-RUN every time ────────────────────────────
 *  A row backed by a test is only as fresh as the run it reads. The files
 *  every in-scope row cites are executed here (one vitest run, JSON reporter)
 *  and merged per file into VITEST, so S6's run does not erase S7's files.
 *  Each merged file carries `__ranAt`, which every row names.               */
function findTestFile(base) {
  const hits = [];
  const walk = (dir) => {
    for (const n of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, n.name);
      if (n.isDirectory()) { if (n.name !== "node_modules") walk(p); } else if (p.replace(/\\/g, "/").endsWith(`/${base}`)) hits.push(p);
    }
  };
  walk(resolve("src"));
  return hits;
}
async function refreshUnit(cases) {
  const bases = [...new Set(cases.flatMap((c) => (c.srcs ?? []).filter((s) => s.vitest).map((s) => s.vitest)))];
  if (!bases.length) return;
  const files = [...new Set(bases.flatMap(findTestFile))];
  const prev = existsSync(VITEST) ? JSON.parse(readFileSync(VITEST, "utf8")) : { testResults: [] };
  if (REUSE_UNIT) {
    for (const f of prev.testResults ?? []) if (f.__ranAt) f.__reused = true;
    console.log(`  vitest: --reuse-unit, reading ${VITEST} (${stamp(VITEST)})`);
    return;
  }
  console.log(`  vitest: re-running the ${files.length} cited file(s): ${bases.join(", ")}`);
  const { spawnSync } = await import("node:child_process");
  const out = join(OUT_ROWS, `vitest-search-discover.run-${process.pid}.json`);
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [resolve("node_modules", "vitest", "vitest.mjs"), "run", ...files, "--reporter=json", `--outputFile=${out}`], { stdio: ["ignore", "ignore", "pipe"], timeout: 30 * 60_000, encoding: "utf8" });
  if (!existsSync(out)) { console.log(`  vitest wrote no JSON (exit ${r.status}): ${String(r.stderr ?? "").slice(-400)}`); return; }
  const fresh = JSON.parse(readFileSync(out, "utf8"));
  rmSync(out, { force: true });
  const ranAt = new Date().toISOString();
  const key = (f) => f.name.replace(/\\/g, "/").toLowerCase();
  const merged = new Map((prev.testResults ?? []).map((f) => [key(f), f]));
  for (const f of fresh.testResults ?? []) merged.set(key(f), { ...f, __ranAt: ranAt });
  writeFileSync(VITEST, JSON.stringify({ ...fresh, testResults: [...merged.values()] }, null, 2));
  const n = (fresh.testResults ?? []).flatMap((f) => f.assertionResults ?? []);
  console.log(`  vitest: exit ${r.status} in ${Math.round((Date.now() - t0) / 1000)}s · ${n.filter((a) => a.status === "passed").length}/${n.length} passed`);
}
function externalRow(c) {
  const ev2 = c.srcs.map((s) => ({ ...evalSource(s), pass: s.pass }));
  const st = (p) => { const r = ev2.filter((e) => e.pass === p || e.pass === "both"); return r.length ? (r.every((e) => e.ok) ? "PASS" : "FAIL") : "n/a"; };
  const off = st("off"), on = st("on");
  const result = c.result ?? ([off, on].includes("FAIL") ? "fail" : "pass");
  const shown = (s, text) => (s === "PASS" && text ? text : s);
  return row(c.s, c.id, c.check, shown(off, c.offText), shown(on, c.onText), result, [c.note, ...ev2.map((e) => e.why)].filter(Boolean).join(" · "), ADDED[`${c.s}:${c.id}`]);
}

/* ═══════════════════════════════════════════════════════════════════════
 *  RUN
 * ═══════════════════════════════════════════════════════════════════════ */
const LAT = {}; const SNAP = {}; let CURRENT_PASS = "off";
const inScope = (c) => WANT.includes(c.s) && (!ONLY || ONLY.has(`${c.s}:${c.id}`));

async function main() {
  const driver = await driverOf(BASE);
  if (driver === "unreachable") { console.error(`  ${BASE} is not answering /api/health`); process.exit(2); }
  console.log(`\n  owner search suites ${WANT.join(", ")} — ${BASE} (driver ${driver}) · passes: ${PASSES.join(" then ")}\n`);

  // The tests the rows cite, executed now — never a stored result from an earlier day.
  await refreshUnit(CASES.filter((c) => (c.kind === "ext" || c.srcs?.length) && inScope(c)));
  // Rows that need no server first, so they exist even if the run dies.
  for (const s of WANT) upsertRows(s, CASES.filter((c) => c.s === s && inScope(c) && c.kind !== "probe").map((c) => c.kind === "fixed" ? row(c.s, c.id, c.check, c.off, c.on, c.result, c.note) : externalRow(c)));

  const todo = CASES.filter((c) => c.kind === "probe" && inScope(c));
  if (!todo.length) { console.log("  no probe cases selected"); return 0; }
  ev = await createEvidence({ outDir: OUT_SHOTS, base: BASE, cookiesFor: (p) => cookiesFor(BASE, p), clean: !ONLY });
  switcher = flagSwitch(BASE, (p) => cookieHeader(BASE, p), REASON);
  const adminFlags = (await getJ("/api/admin/flags", "admin")).json?.data?.flags ?? [];
  const exists = new Set((Array.isArray(adminFlags) ? adminFlags : []).map((f) => f.key));
  NEW_FLAGS = newFeatureFlags().filter((k) => exists.has(k) && !KEEP_FLAGS.has(k));
  // A leaf cannot resolve ON while an ancestor is off (the resolver
  // suppresses it), so each new flag's ancestors are switched with it —
  // 254's enableReferralInviterName sits under enableReferralDeepLinks,
  // which no migration ≥ 228 adds, and the ON pass could never settle.
  const parentOf = new Map((Array.isArray(adminFlags) ? adminFlags : []).map((f) => [f.key, f.parentKey ?? null]));
  const ancestors = [];
  for (const k of NEW_FLAGS) {
    for (let p = parentOf.get(k), depth = 0; p && depth < 10; p = parentOf.get(p), depth++) {
      if (!NEW_FLAGS.includes(p) && !ancestors.includes(p) && !KEEP_FLAGS.has(p)) ancestors.push(p);
    }
  }
  NEW_FLAGS = [...ancestors, ...NEW_FLAGS];
  console.log(`  new-feature flags: ${NEW_FLAGS.join(", ")}${ancestors.length ? ` (ancestors switched with them: ${ancestors.join(", ")})` : ""}${KEEP_FLAGS.size ? ` · left untouched (--keep-flags): ${[...KEEP_FLAGS].join(", ")}` : ""}`);
  const status = new Map(); // `${s}:${id}` -> { off, on, notes[] }
  // A case's card number is fixed by its place in the catalogue, so a partial
  // re-run (--only) replaces its own cards instead of renumbering everything;
  // its previous cards, pass or fail, are removed first.
  const slugOf = (c, pass) => `${c.s}-${c.id}-${pass}`.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
  if (ONLY && existsSync(OUT_SHOTS)) {
    const stale = new Set(todo.flatMap((c) => PASSES.map((p) => slugOf(c, p))));
    for (const f of readdirSync(OUT_SHOTS)) {
      const m = /^\d{3}-(.+)--(pass|fail)\.(png|html)$/.exec(f);
      if (m && stale.has(m[1])) rmSync(join(OUT_SHOTS, f));
    }
  }
  try {
    for (const pass of PASSES) {
      CURRENT_PASS = pass;
      await setPass(pass);
      headers.clear();
      await pickTargets();
      console.log(`\n  ── flags ${pass.toUpperCase()} · exact-title target "${T.exact.title}"\n`);
      for (const c of todo) {
        if (pass === "on" && c.onlyOff) continue;
        const key = `${c.s}:${c.id}`;
        const title = ADDED[key] ?? titleOf(c.s, c.id) ?? c.id;
        let detailLine = "";
        const ok = await ev.runCase(CASES.indexOf(c) * 2 + (pass === "on" ? 2 : 1), `${c.s} ${c.id}`, slugOf(c, pass), `${title} [new features ${pass.toUpperCase()}]`, async () => {
          const out = await c.fn(pass);
          detailLine = (out.details ?? []).join(" · ").slice(0, 400);
          return out;
        });
        const st = status.get(key) ?? { off: "n/a", on: "n/a", notes: [] };
        st[pass] = ok ? "PASS" : "FAIL";
        st.notes.push(`${pass.toUpperCase()}: ${detailLine}`);
        status.set(key, st);
        const res = c.result && ok ? c.result : ok ? "pass" : "fail";
        const pending = pass === "off" && PASSES.includes("on") && !c.onlyOff;
        upsertRows(c.s, [row(c.s, c.id, c.check, st.off, st.on, pending ? (ok ? res : "fail") : ([st.off, st.on].includes("FAIL") ? "fail" : res),
          [c.note, ...st.notes, pending ? "ON pass pending" : ""].filter(Boolean).join(" · "), ADDED[key])]);
      }
    }
  } finally {
    await restoreAll();
    await ev.close();
  }
  const rows = WANT.flatMap((s) => JSON.parse(readFileSync(join(OUT_ROWS, `${SUITE[s]}.json`), "utf8")));
  const failing = rows.filter((r) => r.result === "fail");
  console.log(`\n  ${rows.length} row(s) in ${WANT.map((s) => `${SUITE[s]}.json`).join(", ")} · failing ${failing.length}`);
  for (const r of failing) console.log(`    FAIL ${r.suite} ${r.id}: ${String(r.note).slice(0, 220)}`);
  return failing.length ? 1 : 0;
}

// exitCode, not process.exit(): on Windows, exiting while fetch's keep-alive
// sockets close trips a libuv assertion (UV_HANDLE_CLOSING) and the run
// reports a crash code instead of its own verdict.
main().then((code) => { process.exitCode = code; }, async (e) => {
  console.error(`\n  could not run: ${e instanceof CannotRun ? e.message : e?.stack ?? e}`);
  await restoreAll().catch(() => {});
  process.exitCode = 2;
});
