#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  probe:campaign-demand-signals — THE OWNER'S S3 + S10 CASES FOR 235
 * ═══════════════════════════════════════════════════════════════════════
 *  Drives a running server — local (pglite/mock) OR the real QA project
 *  (supabase driver) — through the real routes and the real pool page:
 *  an organiser adds posts written in Hindi, Hinglish, Bengali, Tamil,
 *  Telugu and English, the matcher reads them through the DB vocabulary,
 *  the panel shows them, and the refusals hold (wrong topic, contact
 *  details, profile links, strangers, the flag off).
 *
 *  One evidence card per case (scripts/lib/evidence-card.mjs) in
 *    screenshots/new-features/campaign-demand-signals/NNN-<slug>--pass|fail.png
 *  and one row per case, written AS EACH CASE RUNS, to
 *    reports/owner-suites/S3-campaign-acquisition-138.json
 *    reports/owner-suites/S10-external-provenance-15.json
 *  Only this feature's cases are written (the rest belong to other agents).
 *
 *  ⚠️  IT WRITES AND PUTS THE SWITCH BACK. `enableCampaignDemandSignals` (and,
 *      for one case, `enableMobileBottomNav`) are switched through the
 *      audited admin API and restored exactly in `finally`. Pools are reused
 *      by title across runs; the vocabulary row a case adds is switched off
 *      again at the end (audited).
 *
 *  usage:  node scripts/probe-campaign-demand-signals.mjs [baseUrl] [--organiser rahul] [--other learner2]
 *  exit:   0 every case passed · 1 a case failed · 2 could not run
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { CannotRun, createEvidence } from "./lib/evidence-card.mjs";
import { cookieHeader, cookiesFor, driverOf } from "./lib/session.mjs";
import { flagSwitch } from "./lib/flag-switch.mjs";

const argv = process.argv.slice(2);
const opt = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
const BASE = (argv.find((a, i) => /^https?:\/\//.test(a) && !argv[i - 1]?.startsWith("--")) ?? process.env.BASE_URL ?? "http://127.0.0.1:3600").replace(/\/$/, "");
const ORG = opt("--organiser") ?? "rahul";
const OTHER = opt("--other") ?? "learner2";
const ADMIN = "admin";
const FLAG = "enableCampaignDemandSignals";
const RUN = Date.now().toString(36);
const RID = RUN.slice(-6);
const OUT = resolve("screenshots", "new-features", "campaign-demand-signals");
const ROWS = {
  S3: { suite: "S3-campaign-acquisition-138", file: resolve("reports", "owner-suites", "S3-campaign-acquisition-138.json") },
  S10: { suite: "S10-external-provenance-15", file: resolve("reports", "owner-suites", "S10-external-provenance-15.json") },
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── the catalogue and the rows ──────────────────────────────────────── */
const catalogue = JSON.parse(readFileSync(resolve("tests", "owner-cases", "cases.json"), "utf8"));
const titleOf = (suite, id) => catalogue.find((c) => c.suite === suite && String(c.id) === String(id))?.title ?? `${suite} ${id}`;

function writeRow(key, id, row) {
  const { suite, file } = ROWS[key];
  mkdirSync(dirname(file), { recursive: true });
  const rows = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
  const next = rows.filter((r) => String(r.id) !== String(id));
  next.push({ suite, id: String(id), title: titleOf(suite, id), ...row });
  next.sort((a, b) => String(a.id).localeCompare(String(b.id), undefined, { numeric: true }));
  writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
}

let OFF_STATUS = "not yet checked";
const FLAG_OFF_NOTE = () => OFF_STATUS;

/* ── unit and pglite results, executed here so every row names a run ── */
function vitestResults(files) {
  const out = join(tmpdir(), `demand-probe-vitest-${process.pid}.json`);
  const r = spawnSync(process.platform === "win32" ? "npx.cmd" : "npx", ["vitest", "run", ...files, "--reporter=json", `--outputFile=${out}`], {
    stdio: "ignore", shell: process.platform === "win32", timeout: 900_000,
  });
  const map = new Map();
  if (existsSync(out)) {
    const json = JSON.parse(readFileSync(out, "utf8"));
    for (const f of json.testResults ?? []) for (const t of f.assertionResults ?? []) map.set(t.fullName ?? t.title, t.status);
  }
  return { map, exit: r.status };
}
function unit(results, ...ids) {
  const hits = [...results.map.entries()].filter(([name]) => ids.some((id) => new RegExp(`\\b${id}\\b`).test(name)));
  return { ok: hits.length > 0 && hits.every(([, s]) => s === "passed"), names: hits.map(([n, s]) => `${s === "passed" ? "✓" : "✗"} ${n}`) };
}

async function main() {
  const driver = await driverOf(BASE);
  if (driver === "unreachable") throw new CannotRun(`nothing answers at ${BASE}/api/health`);
  console.log(`\n  probe:campaign-demand-signals · ${BASE} · driver=${driver} · organiser=${ORG} · run ${RUN}\n`);
  const LOCAL = driver !== "supabase";

  const ev = await createEvidence({ outDir: OUT, base: BASE, cookiesFor: (p) => cookiesFor(BASE, p), runId: RUN });
  const sw = flagSwitch(BASE, (p) => cookieHeader(BASE, p), "probe:campaign-demand-signals");
  const restore = async () => {
    const keys = await sw.restore().catch((e) => { console.error(`  !! restore failed: ${e.message}`); return []; });
    if (keys.length) console.log(`  restored: ${keys.join(", ")}`);
  };
  process.on("SIGINT", async () => { await restore(); process.exit(130); });

  let n = 0;
  const cleanups = [];
  try {
    /* ── unit + pglite, once ── */
    console.log("  running the unit and pglite suites (once)…");
    // leadopsOwnerCases: S3 #127's LeadOps half (a removed source keeps its leads and evidence).
    const tests = vitestResults(["src/lib/demandSignals/demandSignals.test.ts", "src/lib/db/pglite/demandSignals.test.ts", "src/lib/db/pglite/leadopsOwnerCases.test.ts"]);
    console.log(`  vitest exit ${tests.exit} · ${tests.map.size} tests read`);

    /* ── pools, reused by title ── */
    const config = (await ev.api("GET", "/api/config", ORG)).json?.data ?? {};
    const live = new Set((config.verticals ?? []).map((v) => v.key));
    const track = (k, fallback = "bpsc") => (live.has(k) ? k : live.has(fallback) ? fallback : [...live][0]);
    const mine = (await ev.api("GET", "/api/campaigns?scope=mine", ORG)).json?.data?.campaigns ?? [];
    const theirs = (await ev.api("GET", "/api/campaigns?scope=mine", OTHER)).json?.data?.campaigns ?? [];
    async function ensurePool(persona, title, verticalKey, list) {
      const found = list.find((c) => c.title === title && ["gathering_learners", "open_to_mentors"].includes(c.status));
      if (found) return found;
      const r = await ev.api("POST", "/api/campaigns", persona, {
        title, verticalKey, description: "A probe pool for the demand-signals checklist. Safe to ignore.",
        perLearnerPaise: 9900, viabilityPaise: 990000, floorLearners: 50, expiresInDays: 60,
      });
      if (r.json?.ok !== true) throw new CannotRun(`could not create "${title}" as ${persona}: ${r.status} ${JSON.stringify(r.json?.error ?? r.json).slice(0, 200)}`);
      return r.json.data.campaign;
    }
    const P = {};
    const defs = {
      bpsc: ["Demand probe · BPSC mains answer writing and interview", track("bpsc")],
      py: ["Demand probe · Python interview prep, weekend", track("fde", "general")],
      hiOnly: ["Demand probe · BPSC interview practice, Hindi only", track("bpsc")],
      hiPref: ["Demand probe · BPSC interview practice, Hindi preferred", track("bpsc")],
      hiTitle: ["Demand probe · बीपीएससी मुख्य परीक्षा उत्तर लेखन अभ्यास", track("bpsc")],
      jee: ["Demand probe · Weekend JEE Physics rotational motion, Hindi/English, ₹500", track("general")],
      mentor: ["Demand probe · Need Python/Django mentor for weekend interview prep", track("fde", "general")],
      upsc: ["Demand probe · UPSC Geography optional, Hindi preferred, online, evenings", track("general")],
      springSw: ["Demand probe · Spring mentor needed", track("fde", "general")],
      springGen: ["Demand probe · Spring mentor needed, any track", track("general")],
      adv: ["Demand probe · Advanced Python, not beginner", track("fde", "general")],
      tnpsc: ["Demand probe · TNPSC weekend coaching", track("general")],
    };
    for (const [k, [title, v]] of Object.entries(defs)) P[k] = await ensurePool(ORG, title, v, mine);
    P.other = await ensurePool(OTHER, "Demand probe · another organiser's BPSC pool", track("bpsc"), theirs);
    const page = (k) => `/campaigns/${P[k].id}`;
    const board = (k, persona = ORG) => ev.api("GET", `/api/campaigns/${P[k].id}/demand-signals`, persona);
    const add = (k, body, persona = ORG) => ev.api("POST", `/api/campaigns/${P[k].id}/demand-signals`, persona, body);
    const url = (sub, i) => `https://www.reddit.com/r/${sub}/comments/${RID}${String(i).padStart(2, "0")}/`;
    const cardSel = (id) => `[data-testid="demand-signal"][data-id="${id}"]`;
    const panelShots = (k, target = '[data-testid="demand-panel"]', o = {}) => ev.shots(ORG, page(k), { target, waitFor: '[data-testid="demand-panel"]', ...o });

    /* ═══ OFF · the flag off changes nothing ═══ */
    await sw.set(FLAG, false);
    await settle(ev, ORG, false);
    await ev.runCase(++n, "OFF", "flag-off-nothing-changes", "With the flag off the pool page and the API are exactly as before", async () => {
      const r = await board("bpsc");
      const imgs = await ev.shots(ORG, page("bpsc"), { target: "main" });
      const { page: pg } = await ev.openPage(ORG, 1280, page("bpsc"));
      const panel = await pg.locator('[data-testid="demand-panel"]').count();
      await pg.close();
      const pass = r.status === 403 && r.json?.error?.code === "FEATURE_DISABLED" && panel === 0;
      OFF_STATUS = pass ? "pass — flag off: no panel on the pool page; the API answers 403 FEATURE_DISABLED (case OFF)" : "FAIL — see case OFF";
      return { pass, details: [`board API: ${r.status} ${r.json?.error?.code}`, `panel on the page: ${panel}`], exchanges: [ev.exchange("board, flag off", r, pass)], imgs };
    });

    await sw.set(FLAG, true);
    await settle(ev, ORG, true);

    const ids = {};
    /** Add a post and run one case on it. */
    async function postCase(key, id, slug, title, k, body, expect, more = {}) {
      const ok = await ev.runCase(++n, `${key}-${id}`, slug, title, async () => {
        const r = await add(k, body);
        const s = r.json?.data?.signal;
        if (s) ids[`${key}-${id}`] = s.id;
        const verdict = expect(r, s);
        const imgs = s ? await panelShots(k, cardSel(s.id)) : await panelShots(k, '[data-testid="demand-panel"]', { reuse: true });
        return { pass: verdict.pass, details: verdict.details, exchanges: [ev.exchange("add the post", r, verdict.pass)], imgs };
      });
      writeRow(key, id, { check: `probe:campaign-demand-signals#${key}-${id}${more.unit ? `; ${more.unit}` : ""}`, statusOff: FLAG_OFF_NOTE(), statusOn: ok ? "pass" : "fail", result: more.result ?? (ok ? "pass" : "fail"), note: more.note ?? "" });
      return ok;
    }
    const terms = (s) => (s?.matchedTerms ?? []).map((t) => t.concept);

    /* ═══ A · a pool's own words (S3 #1–#8) ═══ */
    async function poolCase(id, slug, k, wants, unitIds, extra = () => ({ pass: true, details: [] })) {
      const ok = await ev.runCase(++n, `S3-${id}`, slug, titleOf(ROWS.S3.suite, id), async () => {
        const r = await board(k);
        const on = (r.json?.data?.matchedOn ?? []).map((c) => c.key);
        const missing = wants.filter((w) => !on.includes(w));
        const u = unit(tests, ...unitIds);
        const x = extra(r);
        const imgs = await panelShots(k, '[data-testid="demand-matched-on"]');
        const pass = r.status === 200 && missing.length === 0 && u.ok && x.pass;
        return { pass, details: [`pool "${P[k].title}" matched on: ${on.join(", ") || "nothing"}`, ...(missing.length ? [`missing: ${missing.join(", ")}`] : []), ...u.names, ...x.details], exchanges: [ev.exchange("board", r, pass)], imgs };
      });
      writeRow("S3", id, { check: `probe:campaign-demand-signals#S3-${id}; vitest:src/lib/demandSignals/demandSignals.test.ts::S3-${id}`, statusOff: FLAG_OFF_NOTE(), statusOn: ok ? "pass" : "fail", result: ok ? "pass" : "fail", note: "The pool's title, description, outline and track are read through the DB vocabulary; extracted values are asserted in the unit test, the concepts on the live board." });
    }
    await poolCase(1, "jee-physics-weekend-500", "jee", ["jee", "physics", "rotational_motion"], ["S3-1"]);
    await poolCase(2, "mentor-recruitment", "mentor", ["python", "django", "interview"], ["S3-2"]);
    await poolCase(3, "mixed-requirements", "upsc", ["upsc", "geography", "optional_subject"], ["S3-3"], (r) => {
      const rule = r.json?.data?.poolLanguageRule;
      return { pass: rule?.code === "hi" && rule?.strength === "preferred", details: [`language rule: ${JSON.stringify(rule)}`] };
    });
    await poolCase(4, "spring-in-a-software-track", "springSw", live.has("fde") ? ["spring_boot"] : [], ["S3-4"], () => ({ pass: true, details: [live.has("fde") ? "software track: resolved to Spring Boot" : "no software track live here: the unit test carries the case"] }));
    await postCase("S3", 5, "typo-tolerance", titleOf(ROWS.S3.suite, 5), "py", { url: url("learnpython", 5), text: "pyhton intervw mentor wekend" }, (r, s) => ({
      pass: r.status === 201 && ["python", "interview"].every((c) => terms(s).includes(c)),
      details: [`matched: ${terms(s).join(", ")}`, `corrections: ${JSON.stringify(s?.scoreParts?.corrections ?? [])}`],
    }), { unit: "vitest::S3-5" });
    await postCase("S3", 6, "negative-level-constraint", titleOf(ROWS.S3.suite, 6), "adv", { url: url("learnpython", 6), text: "Need a Python mentor, I am a total beginner, basics please" }, (r, s) => ({
      pass: r.status === 201 && (s?.scoreParts?.level ?? 0) < 0,
      details: [`score ${s?.score}`, `level part ${s?.scoreParts?.level}`, `reasons: ${(s?.scoreParts?.reasons ?? []).join(" · ")}`],
    }), { unit: "vitest::S3-6" });
    await postCase("S3", 7, "hindi-only-caps-english", titleOf(ROWS.S3.suite, 7), "hiOnly", { url: url("bpsc", 7), text: "Need BPSC interview practice partner urgently, looking for a mentor" }, (r, s) => ({
      pass: r.status === 201 && s?.score <= 30,
      details: [`English post in a Hindi-only pool: score ${s?.score} (cap 30)`, `reasons: ${(s?.scoreParts?.reasons ?? []).join(" · ")}`],
    }), { unit: "vitest::S3-7" });
    await postCase("S3", 8, "hindi-preferred-boosts", titleOf(ROWS.S3.suite, 8), "hiPref", { url: url("bpsc", 8), text: "BPSC interview ke liye mentor chahiye, hindi me samjhao" }, (r, s) => ({
      pass: r.status === 201 && (s?.scoreParts?.language ?? 0) > 0,
      details: [`Hinglish post in a Hindi-preferred pool: language part +${s?.scoreParts?.language}`, `score ${s?.score}`],
    }), { unit: "vitest::S3-8" });

    /* ═══ B · multilingual posts (S3 #9–#18) ═══ */
    await postCase("S3", 9, "hinglish", titleOf(ROWS.S3.suite, 9), "jee", { url: url("jee", 9), text: "JEE rotation samajh nahi aa raha, weekend teacher chahiye" }, (r, s) => ({
      pass: r.status === 201 && s?.language === "hi-Latn" && s?.intent === "seeking" && ["jee", "physics", "rotational_motion"].every((c) => terms(s).includes(c)),
      details: [`language ${s?.language}, intent ${s?.intent}`, `matched: ${terms(s).join(", ")}`, `reasons: ${(s?.scoreParts?.reasons ?? []).join(" · ")}`],
    }), { unit: "vitest::S3-9" });
    await postCase("S3", 10, "hindi-devanagari", titleOf(ROWS.S3.suite, 10), "py", { url: url("learnpython", 10), text: "मुझे पाइथन इंटरव्यू की तैयारी के लिए मेंटर चाहिए" }, (r, s) => ({
      pass: r.status === 201 && s?.language === "hi" && terms(s).includes("python"),
      details: [`language ${s?.language}`, `matched: ${(s?.matchedTerms ?? []).map((t) => `${t.term}→${t.label}`).join(", ")}`],
    }), { unit: "vitest::S3-10" });
    await postCase("S3", 11, "bengali-mixed", titleOf(ROWS.S3.suite, 11), "py", { url: url("learnpython", 11), text: "আমি Python interview preparation-এর জন্য mentor খুঁজছি" }, (r, s) => ({
      pass: r.status === 201 && s?.language === "bn" && s?.intent === "seeking",
      details: [`language ${s?.language}, intent ${s?.intent}`],
    }), { unit: "vitest::S3-11" });
    await postCase("S3", 12, "tamil-learner", titleOf(ROWS.S3.suite, 12), "py", { url: url("learnpython", 12), text: "எனக்கு பைதான் இன்டர்வியூ தயாரிப்புக்கு ஒரு வழிகாட்டி தேவை" }, (r, s) => ({
      pass: r.status === 201 && s?.language === "ta" && terms(s).includes("python"),
      details: [`language ${s?.language}`, `matched: ${(s?.matchedTerms ?? []).map((t) => `${t.term}→${t.label}`).join(", ")}`],
    }), { unit: "vitest::S3-12" });
    await postCase("S3", 13, "telugu-mentor", titleOf(ROWS.S3.suite, 13), "py", { url: url("learnpython", 13), text: "నేను వారాంతాల్లో పైథాన్ ఇంటర్వ్యూ ప్రిపరేషన్ నేర్పిస్తాను" }, (r, s) => ({
      pass: r.status === 201 && s?.language === "te" && s?.intent === "offering",
      details: [`language ${s?.language}, intent ${s?.intent} (a potential mentor)`],
    }), { unit: "vitest::S3-13" });
    await postCase("S3", 14, "written-vs-taught-language", titleOf(ROWS.S3.suite, 14), "py", { url: url("learnpython", 14), text: "Python interview hai but Hindi me explanation chahiye" }, (r, s) => ({
      pass: r.status === 201 && s?.language === "hi-Latn" && s?.requestedLanguage === "hi",
      details: [`written in ${s?.language}; asks to be taught in ${s?.requestedLanguage} — two columns`],
    }), { unit: "vitest::S3-14" });
    await postCase("S3", 15, "english-pool-hindi-post", titleOf(ROWS.S3.suite, 15), "bpsc", { url: url("bpsc", 15), text: "बीपीएससी मुख्य परीक्षा के उत्तर लेखन के लिए मेंटर चाहिए" }, (r, s) => ({
      pass: r.status === 201 && ["bpsc", "mains", "answer_writing"].every((c) => terms(s).includes(c)),
      details: [`matched: ${(s?.matchedTerms ?? []).map((t) => `${t.term}→${t.label}`).join(", ")}`],
    }), { unit: "vitest::S3-15" });
    await postCase("S3", 16, "hindi-pool-english-post", titleOf(ROWS.S3.suite, 16), "hiTitle", { url: url("bpsc", 16), text: "Looking for BPSC mains answer writing practice" }, (r, s) => ({
      pass: r.status === 201 && ["bpsc", "mains", "answer_writing"].every((c) => terms(s).includes(c)),
      details: [`pool titled in Hindi; English post matched: ${terms(s).join(", ")}`],
    }), { unit: "vitest::S3-16" });
    const verbatim = "बीपीएससी इंटरव्यू की तैयारी के लिए कोई मेंटर चाहिए, शनिवार रविवार को";
    const p17 = await ev.runCase(++n, "S3-17", "original-kept-verbatim", titleOf(ROWS.S3.suite, 17), async () => {
      const r = await add("bpsc", { url: url("bpsc", 17), text: verbatim });
      const s = r.json?.data?.signal;
      if (s) ids.verbatim = s.id;
      const { page: pg } = await ev.openPage(ORG, 1280, page("bpsc"), { waitFor: s ? cardSel(s.id) : "main" });
      const shown = s ? await pg.locator(`${cardSel(s.id)} [data-testid="demand-excerpt"]`).innerText().catch(() => "") : "";
      const translate = await pg.locator('[data-testid="demand-panel"] >> text=/translat/i').count();
      await pg.close();
      const imgs = s ? await panelShots("bpsc", cardSel(s.id)) : [];
      const pass = r.status === 201 && s?.excerpt === verbatim && shown.trim() === verbatim && translate === 0;
      return { pass, details: [`stored excerpt equals the post: ${s?.excerpt === verbatim}`, `shown excerpt equals the post: ${shown.trim() === verbatim}`, `translation controls: ${translate}`], exchanges: [ev.exchange("add", r, pass)], imgs };
    });
    writeRow("S3", 17, { check: "probe:campaign-demand-signals#S3-17; vitest::S3-17", statusOff: FLAG_OFF_NOTE(), statusOn: p17 ? "pass" : "fail", result: p17 ? "updated" : "fail", note: "UPDATED to the compliant equivalent: there is no machine translation (free-to-operate rule), so the original post is stored and shown verbatim in its own script, and the matcher's reading is shown separately and labelled as ours. Executed: passes." });
    await postCase("S3", 18, "short-post-uncertain", titleOf(ROWS.S3.suite, 18), "bpsc", { url: url("bpsc", 18), text: "BPSC mains? interview?" }, (r, s) => ({
      pass: r.status === 201 && (s?.language === "und" || s?.languageConfidence === "low"),
      details: [`language ${s?.language}, confidence ${s?.languageConfidence} — shown as "Language uncertain"`],
    }), { unit: "vitest::S3-18" });

    /* ═══ C · wrong domain (S3 #24) ═══ */
    const p24 = await ev.runCase(++n, "S3-24", "wrong-domain-refused", titleOf(ROWS.S3.suite, 24), async () => {
      const r = await add("py", { url: url("upsc", 24), text: "Most upvoted UPSC prelims strategy thread — anyone suggest a mentor? 5k likes" });
      const pass = r.status === 422 && r.json?.error?.code === "NOT_RELEVANT";
      const imgs = await panelShots("py", '[data-testid="demand-panel"]', { reuse: true });
      return { pass, details: [`${r.status} ${r.json?.error?.code}: ${r.json?.error?.message}`, "popularity is not an input anywhere"], exchanges: [ev.exchange("add an off-topic popular post", r, pass)], imgs };
    });
    writeRow("S3", 24, { check: "probe:campaign-demand-signals#S3-24; vitest::S3-24", statusOff: FLAG_OFF_NOTE(), statusOn: p24 ? "pass" : "fail", result: p24 ? "pass" : "fail", note: "A post whose exam/subject shares no family with the pool's is refused as NOT_RELEVANT, not stored with a low score." });

    /* ═══ S3-N1 · a new vocabulary row at runtime ═══ */
    const tamil = "டிஎன்பிஎஸ்சி தேர்வுக்கு ஒரு வழிகாட்டி தேவை";
    const pN1 = await ev.runCase(++n, "S3-N1", "runtime-vocabulary", "A new Tamil exam name added by staff at runtime is matched with no code change", async () => {
      const before = await add("tnpsc", { url: url("tnpsc", 90), text: tamil });
      const saved = await ev.api("POST", "/api/admin/demand-signals/vocabulary", ADMIN, {
        type: "term", id: null, conceptKey: "state_psc", term: "டிஎன்பிஎஸ்சி", languageCode: "ta", active: true, reason: "probe: Tamil spelling of TNPSC",
      });
      const termId = saved.json?.data?.saved?.id ?? (await findTerm(ev, "டிஎன்பிஎஸ்சி"))?.id;
      if (termId) cleanups.push(() => ev.api("POST", "/api/admin/demand-signals/vocabulary", ADMIN, { type: "term", id: termId, conceptKey: "state_psc", term: "டிஎன்பிஎஸ்சி", languageCode: "ta", active: false, reason: "probe cleanup" }));
      let after = null;
      for (let i = 0; i < 14; i++) {
        after = await add("tnpsc", { url: url("tnpsc", 91 + i), text: tamil });
        if (after.status === 201) break;
        await sleep(5_000); // other server processes pick a staff edit up within the 60s cache
      }
      const s = after?.json?.data?.signal;
      const imgs = s ? await panelShots("tnpsc", cardSel(s.id)) : [];
      const pass = before.status === 422 && before.json?.error?.code === "NOT_RELEVANT" && (saved.status === 200 || saved.json?.error?.code === "CONFLICT") && after?.status === 201 && terms(s).includes("state_psc");
      return { pass, details: [`before the row: ${before.status} ${before.json?.error?.code}`, `staff added the row: ${saved.status}`, `after: ${after?.status}, matched ${(s?.matchedTerms ?? []).map((t) => `${t.term}→${t.label}`).join(", ")}`], exchanges: [ev.exchange("before", before, before.status === 422), ev.exchange("staff add term", saved, saved.status === 200), ev.exchange("after", after, after?.status === 201)], imgs };
    });
    writeRow("S3", "N1", { check: "probe:campaign-demand-signals#S3-N1; vitest::S3-N1", statusOff: FLAG_OFF_NOTE(), statusOn: pN1 ? "pass" : "fail", result: pN1 ? "pass" : "fail", note: "Added scenario: the vocabulary is data — a staff edit (audited) changes matching at runtime; the row is switched off again at the end of the run." });

    /* ═══ D · connectors, credentials, partial runs (S3 #44, #127) ═══ */
    const connectors = (await board("bpsc")).json?.data?.connectors ?? [];
    const hasFake = connectors.some((c) => c.key === "fake");
    const SECRET = `probe-secret-${RUN}`;
    /* A NORMAL USER and every connector surface. Three kinds of connector
     * credential exist: this feature's (used once, never stored), Promote's
     * channel tokens (237, held in the secret store, referenced by
     * secret_ref) and LeadOps sources (a secret's NAME, secret_ref, behind
     * the /sales door). A signed-in learner and the organiser — neither is
     * staff — must get none of them, nor a reference to one. */
    const SECRET_SHAPE = /secret_?ref|"credentials?"\s*:\s*\{|(vault|aesgcm):[0-9a-f-]{36}/i;
    async function normalUserSurfaces(secret) {
      const out = [];
      for (const who of [OTHER, ORG]) {
        for (const path of ["/api/sales/sources", "/api/sales/leads", "/api/sales/runs"]) {
          const r = await ev.api("GET", path, who);
          const body = JSON.stringify(r.json ?? r.text ?? "");
          out.push({ who, path, status: r.status, ok: [401, 403, 404].includes(r.status) && !SECRET_SHAPE.test(body) && !body.includes(secret) });
        }
        const conn = await ev.api("GET", "/api/promote/connections", who);
        const cb = JSON.stringify(conn.json ?? "");
        out.push({ who, path: "/api/promote/connections", status: conn.status, ok: conn.status < 500 && !SECRET_SHAPE.test(cb) && !cb.includes(secret) });
      }
      // The other user, on the organiser's own pool: the board and the connector door.
      const theirBoard = await ev.api("GET", `/api/campaigns/${P.bpsc.id}/demand-signals`, OTHER);
      out.push({ who: OTHER, path: "organiser's demand board", status: theirBoard.status, ok: [401, 403, 404].includes(theirBoard.status) && !JSON.stringify(theirBoard.json ?? "").includes(secret) });
      const theirRun = await ev.api("POST", `/api/campaigns/${P.bpsc.id}/demand-signals/connector`, OTHER, { provider: "fake", credentials: { token: `${secret}-other` }, sources: ["bpsc"], query: "" });
      out.push({ who: OTHER, path: "a connector run on the organiser's pool", status: theirRun.status, ok: [401, 403, 404].includes(theirRun.status) });
      return out;
    }
    const p44 = await ev.runCase(++n, "S3-44", "credential-never-stored", titleOf(ROWS.S3.suite, 44), async () => {
      let runPart = { pass: true, details: ["LOCAL-ONLY: the fake provider is registered only on local drivers or with DEMAND_SIGNALS_FAKE_CONNECTOR=1; no live API is called anywhere — the run half is carried by the unit test"], exchanges: [], imgs: [] };
      if (hasFake) {
        const r = await ev.api("POST", `/api/campaigns/${P.bpsc.id}/demand-signals/connector`, ORG, { provider: "fake", credentials: { token: SECRET }, sources: ["bpsc", "down-probe"], query: "" });
        const b = await board("bpsc");
        const leaked = JSON.stringify(r.json ?? {}).includes(SECRET) || JSON.stringify(b.json ?? {}).includes(SECRET);
        runPart = { pass: r.status === 200 && r.json?.data?.run?.status === "partial" && !leaked, details: [`run status ${r.json?.data?.run?.status} (one source down)`, `the credential appears in a response: ${leaked}`], exchanges: [ev.exchange("connector run", r, !leaked)], imgs: await panelShots("bpsc", '[data-testid="demand-connector"]') };
      }
      const surfaces = await normalUserSurfaces(SECRET);
      const bad = surfaces.filter((s) => !s.ok);
      const pass = runPart.pass && bad.length === 0 && unit(tests, "S3-44").ok;
      return { pass, details: [...runPart.details,
        `normal users (${OTHER}, and ${ORG} who organises but is not staff) on ${surfaces.length} connector surface(s): refused or secret-free on all: ${bad.length === 0}${bad.length ? ` — NOT: ${bad.map((s) => `${s.who} ${s.path} → ${s.status}`).join("; ")}` : ""}`,
        surfaces.map((s) => `${s.who} ${s.path} ${s.status}`).join(" · "), ...unit(tests, "S3-44").names], exchanges: runPart.exchanges, imgs: runPart.imgs };
    });
    writeRow("S3", 44, { check: "probe:campaign-demand-signals#S3-44; vitest::S3-44", statusOff: FLAG_OFF_NOTE(), statusOn: p44 ? "pass" : "fail", result: p44 ? "pass" : "fail", note: `${hasFake ? "The organiser's credential is used for one call and never stored, logged or returned; no column can hold one (asserted in 235)." : "The run half is LOCAL-ONLY (the fake provider is not registered here); the unit test carries it."} A normal user and a non-staff organiser get no LeadOps source (the /sales routes refuse them: 401/404), no Promote channel token or secret reference, and neither the organiser's demand board nor its connector door.` });
    const p127 = await ev.runCase(++n, "S3-127", "evidence-survives-source-removal", titleOf(ROWS.S3.suite, 127), async () => {
      const b = await board("bpsc");
      const fromConnector = (b.json?.data?.board?.signals ?? []).filter((s) => s.entryMethod === "connector");
      const u = unit(tests, "S3-127");
      const imgs = await panelShots("bpsc", '[data-testid="demand-signals"]', { reuse: true });
      const pass = u.ok && (!hasFake || fromConnector.length > 0);
      return { pass, details: [`signals brought in by a connector on the board: ${fromConnector.length}`, "the board reads stored rows only — it never consults the connector registry", ...u.names], exchanges: [ev.exchange("board", b, pass)], imgs };
    });
    writeRow("S3", 127, { check: "probe:campaign-demand-signals#S3-127; vitest::S3-127", statusOff: FLAG_OFF_NOTE(), statusOn: p127 ? "pass" : "fail", result: p127 ? "pass" : "fail", note: "Removing a connector from the registry leaves its stored signals, labels and import history intact (demand signals); removing a LeadOps source leaves the lead it found and its evidence — the post, its URL, when it was seen — intact (leadopsOwnerCases.test.ts, real Postgres)." });

    /* ═══ E · status, calibration, opt-out, removed original (S3 #101, S10 P8) ═══ */
    const p101 = await ev.runCase(++n, "S3-101", "calibration-by-band", titleOf(ROWS.S3.suite, 101), async () => {
      const target = ids["S3-15"];
      const r = target ? await ev.api("PATCH", `/api/campaigns/${P.bpsc.id}/demand-signals/${target}`, ORG, { status: "joined" }) : null;
      const b = await board("bpsc");
      const cal = b.json?.data?.board?.calibration ?? [];
      const imgs = await panelShots("bpsc", '[data-testid="demand-calibration"]');
      const pass = r?.status === 200 && cal.some((c) => c.joined > 0);
      return { pass, details: [`calibration: ${JSON.stringify(cal)}`], exchanges: [ev.exchange("mark joined", r ?? { method: "PATCH", path: "-", status: 0 }, r?.status === 200), ev.exchange("board", b, pass)], imgs };
    });
    writeRow("S3", 101, { check: "probe:campaign-demand-signals#S3-101", statusOff: FLAG_OFF_NOTE(), statusOn: p101 ? "pass" : "fail", result: p101 ? "pass" : "fail", note: "Each score band is measured against what the organiser recorded (contacted / joined / dismissed), on the board and in the staff list. Self-reported outcomes, not payments." });
    const pP8 = await ev.runCase(++n, "S10-P8", "original-removed-no-live-link", titleOf(ROWS.S10.suite, "P8"), async () => {
      const target = ids["S3-16"];
      const r = target ? await ev.api("PATCH", `/api/campaigns/${P.hiTitle.id}/demand-signals/${target}`, ORG, { sourceStatus: "removed" }) : null;
      const { page: pg } = await ev.openPage(ORG, 1280, page("hiTitle"), { waitFor: target ? cardSel(target) : "main" });
      const links = target ? await pg.locator(`${cardSel(target)} [data-testid="demand-view-original"]`).count() : -1;
      const label = target ? await pg.locator(`${cardSel(target)} [data-testid="demand-original-removed"]`).count() : 0;
      await pg.close();
      const imgs = target ? await panelShots("hiTitle", cardSel(target)) : [];
      const pass = r?.status === 200 && links === 0 && label === 1;
      return { pass, details: [`View original links left: ${links}`, `"Original no longer available" shown: ${label === 1}`], exchanges: [ev.exchange("report the original removed", r ?? { method: "PATCH", path: "-", status: 0 }, pass)], imgs };
    });
    writeRow("S10", "P8", { check: "probe:campaign-demand-signals#S10-P8", statusOff: FLAG_OFF_NOTE(), statusOn: pP8 ? "pass" : "fail", result: pP8 ? "pass" : "fail", note: "A person reports the original removed (the platform never fetches it); the card then says so with the last-seen date and offers no link." });

    /* ═══ F · View original (S10 P2, P3, P7, P14) ═══ */
    const pP2 = await ev.runCase(++n, "S10-P2", "view-original-exact-source", titleOf(ROWS.S10.suite, "P2"), async () => {
      const id = ids.verbatim;
      const { page: pg } = await ev.openPage(ORG, 1280, page("bpsc"), { waitFor: cardSel(id) });
      const link = pg.locator(`${cardSel(id)} [data-testid="demand-view-original"]`);
      const href = await link.getAttribute("href");
      const rel = (await link.getAttribute("rel")) ?? "";
      const target = await link.getAttribute("target");
      const text = await link.innerText();
      await pg.context().route("**/*reddit.com/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<p>stub of the original</p>" }));
      const [popup] = await Promise.all([pg.waitForEvent("popup", { timeout: 15_000 }).catch(() => null), link.click()]);
      const opened = popup ? popup.url() : null;
      const opener = popup ? await popup.evaluate(() => window.opener === null).catch(() => true) : null;
      if (popup) await popup.close();
      await pg.close();
      const r = await board("bpsc");
      const stored = (r.json?.data?.board?.signals ?? []).find((s) => s.id === id)?.sourceUrl;
      const imgs = await panelShots("bpsc", cardSel(id));
      const pass = href === stored && opened === stored && target === "_blank" && ["noopener", "noreferrer", "nofollow"].every((x) => rel.includes(x)) && /View original/.test(text) && /reddit\.com/.test(text) && opener !== false;
      return { pass, details: [`href ${href}`, `opened ${opened}`, `rel "${rel}" target ${target}`, `label "${text}"`, `window.opener is null in the new tab: ${opener}`], exchanges: [ev.exchange("board", r, pass)], imgs };
    });
    writeRow("S10", "P2", { check: "probe:campaign-demand-signals#S10-P2", statusOff: FLAG_OFF_NOTE(), statusOn: pP2 ? "pass" : "fail", result: pP2 ? "pass" : "fail", note: "The button reads \"View original\" with the hostname, opens the stored canonical post address in a new tab with rel noopener noreferrer nofollow." });
    const pP3 = await ev.runCase(++n, "S10-P3", "profile-links-refused", titleOf(ROWS.S10.suite, "P3"), async () => {
      const tries = ["https://www.reddit.com/user/somebody/", "https://www.linkedin.com/in/somebody/", "https://wa.me/919876543210", "https://www.youtube.com/@somecreator"];
      const res = [];
      for (const u of tries) res.push(await add("bpsc", { url: u, text: "Need a BPSC interview mentor" }));
      const pass = res.every((r) => r.status === 422 && r.json?.error?.code === "PROFILE_LINK_NOT_ALLOWED");
      return { pass, details: res.map((r, i) => `${tries[i]} → ${r.status} ${r.json?.error?.code}`), exchanges: [ev.exchange("add a profile link", res[0], pass)], imgs: await panelShots("bpsc", '[data-testid="demand-add"]', { reuse: true }) };
    });
    writeRow("S10", "P3", { check: "probe:campaign-demand-signals#S10-P3; vitest::links", statusOff: FLAG_OFF_NOTE(), statusOn: pP3 ? "pass" : "fail", result: pP3 ? "updated" : "fail", note: "UPDATED: a poster's profile URL is personal data under DPDP and is never stored, so the compliant case is that a profile link is REFUSED (and X/LinkedIn post links are stored without the handle). Executed: passes." });
    const pP7 = await ev.runCase(++n, "S10-P7", "original-beside-our-reading", titleOf(ROWS.S10.suite, "P7"), async () => {
      const id = ids.verbatim;
      const { page: pg } = await ev.openPage(ORG, 1280, page("bpsc"), { waitFor: cardSel(id) });
      const shown = (await pg.locator(`${cardSel(id)} [data-testid="demand-excerpt"]`).innerText()).trim();
      const label = await pg.locator(`${cardSel(id)} >> text=Why it matched (our reading, not the post)`).count();
      const lang = await pg.locator(`${cardSel(id)} [data-testid="demand-excerpt"]`).getAttribute("lang");
      await pg.close();
      const pass = shown === verbatim && label === 1 && lang === "hi";
      return { pass, details: [`original shown verbatim: ${shown === verbatim}`, `our reading labelled as ours: ${label === 1}`, `excerpt lang="${lang}"`], imgs: await panelShots("bpsc", cardSel(id)) };
    });
    writeRow("S10", "P7", { check: "probe:campaign-demand-signals#S10-P7", statusOff: FLAG_OFF_NOTE(), statusOn: pP7 ? "pass" : "fail", result: pP7 ? "updated" : "fail", note: "UPDATED: no AI summary is stored; the original is always shown verbatim and the matcher's reading (and any AI reasons, labelled 'AI:') sit beside it, never in place of it. Executed: passes." });
    const pP14 = await ev.runCase(++n, "S10-P14", "view-original-records-nothing", titleOf(ROWS.S10.suite, "P14"), async () => {
      const id = ids.verbatim;
      const { page: pg } = await ev.openPage(ORG, 1280, page("bpsc"), { waitFor: cardSel(id) });
      await pg.context().route("**/*reddit.com/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<p>stub</p>" }));
      const ours = [];
      pg.on("request", (req) => { if (req.url().startsWith(BASE)) ours.push(req.url()); });
      const [popup] = await Promise.all([pg.waitForEvent("popup", { timeout: 15_000 }).catch(() => null), pg.locator(`${cardSel(id)} [data-testid="demand-view-original"]`).click()]);
      await pg.waitForTimeout(1500);
      if (popup) await popup.close();
      await pg.close();
      const pass = ours.length === 0;
      return { pass, details: [`requests to this platform caused by the click: ${ours.length}`, "no beacon, no source_opened event, no interest written — learner recommendations cannot move"], imgs: await panelShots("bpsc", cardSel(id), { reuse: true }) };
    });
    writeRow("S10", "P14", { check: "probe:campaign-demand-signals#S10-P14", statusOff: FLAG_OFF_NOTE(), statusOn: pP14 ? "pass" : "fail", result: pP14 ? "pass" : "fail", note: "View original is a plain link: clicking it sends nothing to the platform, so it cannot touch anybody's recommendation interests or be mistaken for a conversion." });

    /* ═══ G · privacy, AI, outreach (S3 #108, #112) ═══ */
    const p108 = await ev.runCase(++n, "S3-108", "nothing-personal-reaches-ai", titleOf(ROWS.S3.suite, 108), async () => {
      const r = await add("bpsc", { url: url("bpsc", 108), text: "My name is Ravi Kumar, need a BPSC interview mentor, call 98765 43210 or ravi.k@gmail.com" });
      const s = r.json?.data?.signal;
      const clean = s && !/98765|ravi/i.test(s.excerpt);
      const u = unit(tests, "S3-108");
      const pass = r.status === 201 && clean && u.ok;
      return { pass, details: [`stored excerpt: "${s?.excerpt}"`, `removed: ${(r.json?.data?.removed ?? []).join(", ")}`, ...u.names], exchanges: [ev.exchange("add a post with contact details", r, pass)], imgs: s ? await panelShots("bpsc", cardSel(s.id)) : [] };
    });
    writeRow("S3", 108, { check: "probe:campaign-demand-signals#S3-108; vitest::S3-108", statusOff: FLAG_OFF_NOTE(), statusOn: p108 ? "pass" : "fail", result: p108 ? "pass" : "fail", note: "Names, numbers, emails and handles are stripped before storage AND before any AI call; the AI path is proven with a fake provider that records every prompt." });
    const p112 = await ev.runCase(++n, "S3-112", "no-bulk-outreach", titleOf(ROWS.S3.suite, 112), async () => {
      const { page: pg } = await ev.openPage(ORG, 1280, page("bpsc"), { waitFor: '[data-testid="demand-panel"]' });
      const text = await pg.locator('[data-testid="demand-panel"]').innerText();
      await pg.close();
      const forbidden = /message (all|everyone)|bulk|send to all|blast|import (members|contacts)|export contacts|scrape/i.test(text);
      const big = ["url,text", ...Array.from({ length: 205 }, (_, i) => `${url("bulk", i)},Need a BPSC mentor ${i}`)].join("\n");
      const imp = await ev.api("POST", "/api/admin/demand-signals/import", ADMIN, { campaignId: P.bpsc.id, format: "csv", content: big });
      const capped = imp.status === 200 && (imp.json?.data?.run?.received ?? 999) <= 200 && (imp.json?.data?.problems ?? []).some((p) => /first 200/.test(p));
      const pass = !forbidden && capped;
      return { pass, details: [`bulk-messaging controls on the panel: ${forbidden}`, `import of 205 rows read ${imp.json?.data?.run?.received}: ${(imp.json?.data?.problems ?? []).join(" ")}`], exchanges: [ev.exchange("staff import over the cap", imp, capped)], imgs: await panelShots("bpsc", '[data-testid="demand-panel"]', { reuse: true }) };
    });
    writeRow("S3", 112, { check: "probe:campaign-demand-signals#S3-112", statusOff: FLAG_OFF_NOTE(), statusOn: p112 ? "pass" : "fail", result: p112 ? "pass" : "fail", note: "The platform cannot message anybody; there is no bulk control, and an import reads at most 200 posts (20 imports a day per pool)." });

    /* ═══ H · layout (S3 #129, #130, #131, #134) ═══ */
    const longText = `${"எனக்கு பைதான் இன்டர்வியூ தயாரிப்புக்கு ஒரு வழிகாட்டி தேவை ".repeat(9)}`;
    const p130 = await ev.runCase(++n, "S3-130", "long-multilingual-wraps", titleOf(ROWS.S3.suite, 130), async () => {
      const r = await add("py", { url: url("learnpython", 130), text: longText });
      const s = r.json?.data?.signal;
      const results = [];
      for (const w of [390, 1280]) {
        const { page: pg } = await ev.openPage(ORG, w, page("py"), { waitFor: s ? cardSel(s.id) : "main" });
        results.push(await pg.evaluate((sel) => { const el = document.querySelector(sel); return el ? el.scrollWidth <= el.clientWidth + 1 : false; }, s ? cardSel(s.id) : "main"));
        await pg.close();
      }
      const pass = r.status === 201 && results.every(Boolean) && (s?.excerpt?.length ?? 0) <= 500;
      return { pass, details: [`excerpt length ${s?.excerpt?.length}`, `no horizontal overflow at 390/1280: ${results.join("/")}`], exchanges: [ev.exchange("add a long Tamil post", r, pass)], imgs: s ? await panelShots("py", cardSel(s.id)) : [] };
    });
    writeRow("S3", 130, { check: "probe:campaign-demand-signals#S3-130", statusOff: FLAG_OFF_NOTE(), statusOn: p130 ? "pass" : "fail", result: p130 ? "pass" : "fail", note: "A 500-character Tamil post wraps inside its card at 390 and 1280; the original stays readable." });
    const p129 = await ev.runCase(++n, "S3-129", "cards-fit-320", titleOf(ROWS.S3.suite, 129), async () => {
      const { page: pg } = await ev.openPage(ORG, 320, page("py"), { waitFor: '[data-testid="demand-panel"]' });
      const fit = await pg.evaluate(() => [...document.querySelectorAll('[data-testid="demand-signal"]')].every((el) => el.getBoundingClientRect().right <= window.innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1));
      const pageFits = await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
      const shot = await pg.locator('[data-testid="demand-signals"]').first().screenshot({ animations: "disabled" }).catch(() => null);
      await pg.close();
      const pass = fit && pageFits;
      return { pass, details: [`every card inside 320px: ${fit}`, `page has no horizontal scroll: ${pageFits}`], imgs: shot ? [{ label: "320px · organiser", buf: shot, width: 320 }] : [] };
    });
    writeRow("S3", 129, { check: "probe:campaign-demand-signals#S3-129", statusOff: FLAG_OFF_NOTE(), statusOn: p129 ? "pass" : "fail", result: p129 ? "pass" : "fail", note: "Demand cards at 320px: no card or page overflow." });
    await sw.set("enableMobileBottomNav", true);
    await sleep(6_500);
    const p131 = await ev.runCase(++n, "S3-131", "actions-not-under-bottom-bar", titleOf(ROWS.S3.suite, 131), async () => {
      const { page: pg } = await ev.openPage(ORG, 390, page("py"), { waitFor: '[data-testid="demand-panel"]' });
      const btn = pg.locator('[data-testid="demand-add"] button[type="submit"]');
      await btn.scrollIntoViewIfNeeded();
      const reachable = await btn.evaluate((el) => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return el === hit || el.contains(hit); });
      const shot = await pg.screenshot({ animations: "disabled" });
      await pg.close();
      return { pass: reachable, details: [`with the mobile bottom bar on, the last action scrolled into view is not covered: ${reachable}`], imgs: [{ label: "390px · bottom bar on", buf: shot, width: 390 }] };
    });
    writeRow("S3", 131, { check: "probe:campaign-demand-signals#S3-131", statusOff: FLAG_OFF_NOTE(), statusOn: p131 ? "pass" : "fail", result: p131 ? "pass" : "fail", note: "Checked with enableMobileBottomNav switched on for the run and restored after." });
    const p134 = await ev.runCase(++n, "S3-134", "no-translation-original-visible", titleOf(ROWS.S3.suite, 134), async () => {
      const id = ids.verbatim;
      const { page: pg } = await ev.openPage(ORG, 390, page("bpsc"), { waitFor: cardSel(id) });
      const shown = (await pg.locator(`${cardSel(id)} [data-testid="demand-excerpt"]`).innerText()).trim();
      const toggles = await pg.locator('[data-testid="demand-panel"] >> text=/translat/i').count();
      await pg.close();
      const pass = shown === verbatim && toggles === 0;
      return { pass, details: [`original visible verbatim: ${shown === verbatim}`, `translation toggles: ${toggles}`], imgs: await panelShots("bpsc", cardSel(id), { reuse: true }) };
    });
    writeRow("S3", 134, { check: "probe:campaign-demand-signals#S3-134", statusOff: FLAG_OFF_NOTE(), statusOn: p134 ? "pass" : "fail", result: p134 ? "updated" : "fail", note: "UPDATED: there is no translation (free-to-operate rule), so there is no toggle — the original is always visible in its own script. Executed: passes." });

    /* ═══ I · refusals: strangers and signed out ═══ */
    await ev.runCase(++n, "NEG", "stranger-and-signed-out-refused", "A stranger and a signed-out visitor are refused; the stranger sees no panel", async () => {
      const stranger = await ev.api("GET", `/api/campaigns/${P.bpsc.id}/demand-signals`, OTHER);
      const anon = await ev.api("GET", `/api/campaigns/${P.bpsc.id}/demand-signals`, null);
      const write = await ev.api("POST", `/api/campaigns/${P.bpsc.id}/demand-signals`, OTHER, { url: url("bpsc", 99), text: "Need BPSC mentor" });
      const imgs = await ev.shots(OTHER, page("bpsc"), { target: "main" });
      const pass = stranger.status === 403 && anon.status === 401 && write.status === 403;
      return { pass, details: [`stranger read ${stranger.status}`, `signed out ${anon.status}`, `stranger write ${write.status}`], exchanges: [ev.exchange("stranger", stranger, stranger.status === 403), ev.exchange("signed out", anon, anon.status === 401)], imgs };
    });
  } finally {
    for (const fn of cleanups) await fn().catch(() => {});
    await restore();
    const { passed, failed } = await ev.close();
    console.log(`\n  ${passed} passed · ${failed} failed · cards in ${OUT}`);
    process.exitCode = failed > 0 ? 1 : 0;
  }
}

async function settle(ev, persona, expected) {
  const start = Date.now();
  while (Date.now() - start < 45_000) {
    const r = await ev.api("GET", "/api/config", persona);
    if (r.json?.data?.flags?.[FLAG] === expected) break;
    await sleep(700);
  }
  await sleep(6_000);
}

async function findTerm(ev, term) {
  const r = await ev.api("GET", "/api/admin/demand-signals/vocabulary", ADMIN);
  return (r.json?.data?.terms ?? []).find((t) => t.term === term) ?? null;
}

main().catch((e) => {
  console.error(e instanceof CannotRun ? `  CANNOT RUN: ${e.message}` : e);
  process.exitCode = 2;
});
