#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  EVERY SUITE TWICE: ALL NEW FEATURES OFF, THEN ALL ON — AND THE DIFF
 * ═══════════════════════════════════════════════════════════════════════
 *  The owner's comparison: run the old and new tests with the new features
 *  (hyper-personalization, calls, Promote, connections, demand signals, the
 *  mobile bottom bar) fully OFF, then fully ON, and see what changes.
 *
 *  OFF is the shipped state. ON switches every new flag on for every
 *  audience through the audited admin API AND turns each demo learner's own
 *  personalization choice on, so personalized ranking is really in force.
 *  Then every suite in SUITES runs; logs go to reports/global-modes/<mode>/.
 *  Everything is restored exactly at the end (flags and each learner's
 *  choice), also on Ctrl-C.
 *
 *  The comparison (reports/global-modes/compare.md) lists, per suite, the
 *  pass/fail in each mode and every probe case or journey whose verdict
 *  differs — the place to look for a new feature leaking into old
 *  behaviour.
 *
 *  Usage: node scripts/run-global-modes.mjs [baseUrl] [--only journeys,probe:x] [--modes off,on]
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { flagSwitch } from "./lib/flag-switch.mjs";
import { cookieHeader } from "./lib/session.mjs";

const args = process.argv.slice(2);
const BASE = (args.find((a) => a.startsWith("http")) ?? "http://127.0.0.1:3200").replace(/\/$/, "");
const argOf = (k) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : null);
const MODES = (argOf("modes") ?? "off,on").split(",");
const ONLY = argOf("only")?.split(",") ?? null;
const OUT = join("reports", "global-modes");

const NEW_FLAGS = ["enableHyperPersonalRecommendations", "enableStrictDomainRecommendations", "enableRecommendationBehaviorSignals",
  "enableInAppCalls", "enablePromoteChannels", "enablePromoteChannelConnections", "enableCampaignDemandSignals", "enableMobileBottomNav"];
const LEARNERS = ["learner", "rahul", "gita", "raj", "learner2"];

/** Suites: a label, and the command that runs it against BASE. Probes that exist only once agents land are skipped if missing. */
const SUITES = [
  { label: "journeys", cmd: ["scripts/journey-ui.mjs", BASE] },
  { label: "golden", cmd: ["scripts/probe-search-discover-golden.mjs", BASE, "--golden", "tests/golden/search-discover.json"] },
  ...["probe-promote-channels", "probe-in-app-calls", "probe-personalization-gate", "probe-mobile-bottom-nav", "probe-owner-search-suites",
    "probe-campaign-demand-signals", "probe-promote-connections", "probe-first-time-purchase", "probe-pool-counts", "probe-paid-receipt",
    "probe-role-chip", "probe-search-by-person", "probe-visual-liveness", "probe-page-height", "probe-live-room"]
    .map((f) => ({ label: f, cmd: [`scripts/${f}.mjs`, BASE] })),
].filter((s) => existsSync(s.cmd[0])).filter((s) => !ONLY || ONLY.includes(s.label));

const admin = await cookieHeader(BASE, "admin");
const sw = flagSwitch(BASE, async () => admin, "global modes ON");
const choices = new Map();
const setChoice = async (persona, value) => {
  const cookie = await cookieHeader(BASE, persona);
  const r = await fetch(`${BASE}/api/recommendations/personalization`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ personalized: value }) });
  return r.ok;
};
async function enterOn() {
  const listed = await fetch(`${BASE}/api/admin/flags`, { headers: { cookie: admin } }).then((r) => r.json()).catch(() => ({}));
  const known = new Set((listed?.data?.flags ?? []).map((f) => f.key));
  for (const key of NEW_FLAGS.filter((k) => known.has(k))) await sw.set(key, true);
  for (const p of LEARNERS) {
    const cookie = await cookieHeader(BASE, p);
    const now = await fetch(`${BASE}/api/recommendations/personalization`, { headers: { cookie } }).then((r) => r.json()).catch(() => ({}));
    choices.set(p, now?.data?.personalized ?? null);
    await setChoice(p, true);
  }
  await new Promise((r) => setTimeout(r, 6_000));
}
async function leaveOn() {
  for (const [p, v] of choices) await setChoice(p, v).catch(() => {});
  return sw.restore().catch(() => []);
}
process.on("SIGINT", async () => { await leaveOn(); process.exit(130); });

const verdicts = {}; // mode → suite → { exit, cases: { id: pass } }
for (const mode of MODES) {
  const dir = join(OUT, mode);
  mkdirSync(dir, { recursive: true });
  if (mode === "on") await enterOn();
  try {
    verdicts[mode] = {};
    for (const s of SUITES) {
      console.log(`  [${mode}] ${s.label} …`);
      const run = spawnSync(process.execPath, s.cmd, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, env: { ...process.env, PROBE_BASE: BASE, BASE_URL: BASE, PROBE_BASE_URL: BASE } });
      const out = `${run.stdout ?? ""}\n${run.stderr ?? ""}`;
      writeFileSync(join(dir, `${s.label}.log`), out);
      const cases = {};
      for (const m of out.matchAll(/^\s*(PASS|FAIL)\s+(\S+)\s+(.{0,80})$/gm)) cases[`${m[2]} ${m[3].trim()}`.slice(0, 90)] = m[1] === "PASS";
      verdicts[mode][s.label] = { exit: run.status, cases };
      console.log(`  [${mode}] ${s.label}: exit ${run.status}, ${Object.values(cases).filter(Boolean).length} pass / ${Object.values(cases).filter((v) => !v).length} fail`);
    }
  } finally {
    if (mode === "on") console.log(`  restored: ${(await leaveOn()).join(", ")}`);
  }
}

const lines = ["# Every suite with the new features OFF and ON", "", `Server: ${BASE} · ${new Date().toISOString()}`, "", "| Suite | OFF | ON |", "|---|---|---|"];
for (const s of SUITES) {
  const f = (m) => { const v = verdicts[m]?.[s.label]; if (!v) return "—"; const c = Object.values(v.cases); return `${v.exit === 0 ? "✅" : "❌"} ${c.filter(Boolean).length} pass / ${c.filter((x) => !x).length} fail`; };
  lines.push(`| ${s.label} | ${f("off")} | ${f("on")} |`);
}
lines.push("", "## Cases whose verdict differs between OFF and ON", "");
let diffs = 0;
for (const s of SUITES) {
  const a = verdicts.off?.[s.label]?.cases ?? {}, b = verdicts.on?.[s.label]?.cases ?? {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (a[k] !== b[k] && k in a && k in b) { diffs++; lines.push(`- **${s.label}** · ${k}: OFF ${a[k] ? "PASS" : "FAIL"} → ON ${b[k] ? "PASS" : "FAIL"}`); }
  }
}
if (!diffs) lines.push("None.");
writeFileSync(join(OUT, "compare.md"), lines.join("\n") + "\n");
console.log(`\n  ${diffs} case(s) differ between modes → ${join(OUT, "compare.md")}\n`);
