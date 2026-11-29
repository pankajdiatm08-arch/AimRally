#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  probe:field-choice — "choosing a field filters the whole landing page"
 * ═══════════════════════════════════════════════════════════════════════
 *  The scenarios of docs/acceptance-criteria/field-choice.feature (owner's
 *  reviewer, 9 Oct 2026), driven in a real browser as a SIGNED-OUT visitor
 *  at 1280 and 390. Each choice is judged by the TRACK of every class and
 *  pool linked from <main> — resolved through the public read APIs, so the
 *  probe cannot be fooled by a card's wording.
 *
 *  LOCAL ONLY (mock or pglite): it switches `enableLandingFieldChoice` on
 *  for the run and restores the exact snapshot in `finally`. Refuses a
 *  Supabase-driver server.
 *
 *  Exit 0 all pass · 1 a failure · 2 could not run.
 *  Usage: node scripts/probe-field-choice.mjs [baseUrl] [--shots <dir>]
 * ═══════════════════════════════════════════════════════════════════════
 */
import { chromium, devices } from "playwright";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const B = (process.argv.slice(2).find((a) => a.startsWith("http")) ?? process.env.BASE_URL ?? "http://127.0.0.1:4300").replace(/\/$/, "");
const SHOTS = (() => { const i = process.argv.indexOf("--shots"); return i > 0 ? process.argv[i + 1] : null; })();
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const KEY = "enableLandingFieldChoice";

const health = await fetch(`${B}/api/health`).then((r) => r.json()).catch(() => null);
const driver = health?.data?.driver;
if (driver !== "pglite" && driver !== "mock") { console.error(`\n  refused: ${B} is driver "${driver ?? "unreachable"}" — this probe flips a flag and runs locally only\n`); process.exit(2); }

let pass = 0, fail = 0; const failures = [];
const ok = (label, cond, detail = "") => {
  if (cond) { pass++; console.log(`  ✓ ${label}${detail ? ` — ${detail}` : ""}`); }
  else { fail++; failures.push(`${label}${detail ? ` — ${detail}` : ""}`); console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`); }
};
const signIn = async (as) => { const r = await fetch(`${B}/api/dev/mock-signin`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ as }) }); return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; "); };
const admin = await signIn("admin");
const flags = async (method, body) => (await fetch(`${B}/api/admin/flags`, { method, headers: { cookie: admin, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined })).json();
const rowOf = async () => ((await flags("GET")).data?.flags ?? []).find((f) => f.key === KEY);

// Track → field, from the PUBLIC config (only enabled tracks are in it).
const config = (await (await fetch(`${B}/api/config`)).json()).data;
const CATEGORY = new Map((config?.verticals ?? []).map((v) => [v.key, v.category]));
const trackOf = new Map();
async function trackFor(kind, id) {
  const k = `${kind}:${id}`;
  if (trackOf.has(k)) return trackOf.get(k);
  const j = await (await fetch(`${B}/api/${kind === "sessions" ? "sessions" : "campaigns"}/${id}`)).json().catch(() => ({}));
  const key = kind === "sessions" ? j?.data?.session?.verticalKey : j?.data?.campaign?.verticalKey;
  trackOf.set(k, key ?? null);
  return key ?? null;
}
const ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** Every class and pool linked from <main>, with its track and field. */
async function cardsOn(page) {
  const hrefs = await page.$$eval("main a[href]", (as) => as.map((a) => a.getAttribute("href")));
  const out = [];
  for (const h of new Set(hrefs)) {
    const m = new RegExp(`^/(sessions|campaigns)/(${ID})$`).exec(h ?? "");
    if (!m) continue;
    const track = await trackFor(m[1], m[2]);
    out.push({ kind: m[1], id: m[2], track, field: CATEGORY.get(track) ?? "?" });
  }
  return out;
}
const top = async (page) => { await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(300); };
const shot = async (page, name, tag) => { if (!SHOTS) return; await top(page); await page.screenshot({ path: join(SHOTS, `${name}-${tag}.png`), fullPage: true }); };
async function choose(page, label) {
  await page.getByRole("button", { name: label, exact: true }).first().click();
  // Wait for the SERVER re-render to show this choice — not merely for a
  // cookie, which a second choice already has from the first (the cause of
  // two false failures at 390px on 9 Oct).
  await page.waitForFunction(
    (l) => (document.querySelector("[data-field-showing]")?.textContent ?? "").includes(l),
    label, { timeout: 30000 },
  ).catch(() => {});
  await page.waitForTimeout(800);
}
const heading = async (page) => (await page.locator("main section p.eyebrow").allInnerTexts()).find((t) => /coming up|Upcoming/.test(t)) ?? "";

const r0 = await rowOf();
if (!r0) { console.error("  refused: the flag does not exist — has 252 run?"); process.exit(2); }
const snap = { rollout: r0.rollout, anonymous: r0.anonymousEnabled ?? null };
console.log(`\n═══ Field choice filters the whole page — ${B} (${driver}) ═══\n  flag snapshot ${JSON.stringify(snap)}\n`);

try {
  // FLAG OFF first: nothing about the page may change.
  {
    const b = await chromium.launch(); const p = await (await b.newContext()).newPage();
    await p.goto(`${B}/`, { waitUntil: "networkidle", timeout: 180000 });
    ok("flag OFF: no question on the page", (await p.locator("[data-field-choice]").count()) === 0);
    ok("flag OFF: the list is still 'Upcoming'", /^Upcoming$/.test((await heading(p)).trim()), await heading(p));
    // A cookie left from an earlier visit must not narrow Discover while the flag is off.
    await p.context().addCookies([{ name: "mp_field", value: "cat%3Aexam", url: B }]);
    await p.goto(`${B}/discover`, { waitUntil: "networkidle", timeout: 180000 });
    ok("flag OFF: a saved field does not narrow Discover", (await p.locator("[data-field-showing]").count()) === 0);
    await b.close();
  }
  await flags("PATCH", { key: KEY, rollout: "all", reason: "probe:field-choice (on)" });
  await new Promise((r) => setTimeout(r, 6000));

  const b = await chromium.launch();
  for (const [tag, dev] of [["1280", { viewport: { width: 1280, height: 900 } }], ["390", devices["iPhone 13"]]]) {
    console.log(`\n── ${tag}px ──`);
    const fresh = async () => { const ctx = await b.newContext(dev); const p = await ctx.newPage(); const errors = []; p.on("pageerror", (e) => errors.push(String(e.message).slice(0, 120))); await p.goto(`${B}/`, { waitUntil: "networkidle", timeout: 180000 }); return { ctx, p, errors }; };

    // No choice → asked, mixed, research not offered while disabled.
    {
      const { ctx, p, errors } = await fresh();
      const opts = await p.locator('[data-field-choice] button[aria-pressed]').allInnerTexts();
      ok(`${tag} asked inline when nothing is known`, (await p.locator('[data-field-choice="asking"]').count()) === 1 && (await p.locator('[role="dialog"]').count()) === 0);
      ok(`${tag} Research is not offered while its track is off`, !opts.includes("Research"), JSON.stringify(opts));
      ok(`${tag} while asking, "Popular outcomes" is not a second chip row`, (await p.getByText("Popular outcomes:").count()) === 0);
      const cards = (await cardsOn(p)).filter((c) => c.kind === "sessions");
      const counts = cards.reduce((m, c) => m.set(c.field, (m.get(c.field) ?? 0) + 1), new Map());
      const fields = [...counts.keys()];
      ok(`${tag} no choice: classes from several fields`, fields.length >= 2, JSON.stringify(Object.fromEntries(counts)));
      await shot(p, "01-no-choice", tag);
      ok(`${tag} no page errors (no choice)`, errors.length === 0, errors.join(" | "));
      await ctx.close();
    }

    // Each field → only that field, everywhere on the page.
    for (const [label, field, forbid] of [["Government exams", "exam", []], ["Software and tech", "tech", []]]) {
      const { ctx, p, errors } = await fresh();
      await choose(p, label);
      const cards = await cardsOn(p);
      const leaks = cards.filter((c) => c.field !== field);
      ok(`${tag} "${label}": every class and pool on the page is ${field}`, cards.length > 0 && leaks.length === 0,
        leaks.length ? `leaks: ${leaks.map((l) => `${l.kind}/${l.track}`).join(", ")}` : `${cards.length} card(s)`);
      // The hero's pool, when there is one, is the field's own.
      const heroPool = await p.$$eval("main section a[href^='/campaigns/']", (as) => as.filter((a) => /pool (forming now|ready for a partner)/i.test(a.textContent ?? "")).map((a) => a.getAttribute("href")));
      ok(`${tag} "${label}": the hero pool, if any, is in the field`, heroPool.length === 0 || cards.some((c) => c.kind === "campaigns" && `/campaigns/${c.id}` === heroPool[0] && c.field === field), heroPool[0] ?? "no hero pool");
      const h = await heading(p);
      ok(`${tag} "${label}": heading names the field, never "first"`, /classes coming up/.test(h) && !/first/i.test(h), h);
      const outcomes = await p.locator('a[href^="/search?q="]').allInnerTexts();
      if (field === "exam") {
        ok(`${tag} "${label}": popular outcomes follow (no "Workplace communication", no "Practical technician skills")`,
          !outcomes.includes("Workplace communication") && !outcomes.includes("Practical technician skills"), JSON.stringify(outcomes));
        ok(`${tag} "${label}": the search example is not the SQL one`, !/SQL interview/.test(await p.locator("#home-outcome-search").getAttribute("placeholder") ?? ""));
      }
      const liveSub = await p.locator("#live-track-title").locator("xpath=following-sibling::p").first().innerText().catch(() => "");
      ok(`${tag} "${label}": Live Track is not labelled a mix`, !/a mix of upcoming classes/i.test(liveSub), liveSub.slice(0, 80));
      ok(`${tag} "${label}": "Showing only …" with Change`, (await p.locator("[data-field-showing]").count()) === 1 && (await p.getByRole("button", { name: "Change" }).count()) >= 1);
      await shot(p, `02-${field}`, tag);
      ok(`${tag} no page errors (${label})`, errors.length === 0, errors.join(" | "));
      await ctx.close();
    }

    // Narrowing → one track only; collapses to "Showing only BPSC".
    {
      const { ctx, p } = await fresh();
      await choose(p, "Government exams");
      await choose(p, "BPSC");
      const cards = await cardsOn(p);
      const leaks = cards.filter((c) => c.track !== "bpsc");
      ok(`${tag} narrowed to BPSC: only BPSC classes and pools`, cards.length > 0 && leaks.length === 0, leaks.length ? `leaks: ${leaks.map((l) => l.track).join(", ")}` : `${cards.length} card(s)`);
      ok(`${tag} narrowed to BPSC: "Showing only BPSC" + Change`, /Showing only BPSC/.test(await p.locator("[data-field-showing]").innerText().catch(() => "")));
      await shot(p, "03-bpsc", tag);
      await ctx.close();
    }

    // Thin supply and an empty field: never padded with another field.
    for (const [track, label] of [["ssc", "SSC"], ["cuet", "CUET"]]) {
      const { ctx, p } = await fresh();
      await choose(p, "Government exams");
      await choose(p, label);
      const sessions = (await cardsOn(p)).filter((c) => c.kind === "sessions");
      const leaks = sessions.filter((c) => c.track !== track);
      ok(`${tag} ${label}: no other track's class fills the space`, leaks.length === 0, `${sessions.length} class card(s)${leaks.length ? `, leaks ${leaks.map((l) => l.track)}` : ""}`);
      // An empty Live Track used to list EVERY track — the leak by the back door.
      const trackLinks = await p.$$eval("main a[href^='/search?vertical=']", (as) => as.map((a) => new URL(a.href).searchParams.get("vertical")));
      ok(`${tag} ${label}: any track links offered stay inside the choice`, trackLinks.every((k) => k === track), JSON.stringify(trackLinks));
      const upcomingCount = await p.locator("main section:has(p.eyebrow:text-matches('coming up')) a[href^='/sessions/']").count();
      if (upcomingCount === 0) ok(`${tag} ${label}: an empty field says so and offers a pool`, (await p.getByText(/are scheduled yet/).count()) >= 1 && (await p.getByRole("link", { name: /Start a learning pool/ }).count()) >= 1);
      else if (upcomingCount < 3) ok(`${tag} ${label}: thin supply offers a pool instead of padding`, (await p.locator("[data-thin-supply]").count()) === 1, `${upcomingCount} upcoming`);
      else ok(`${tag} ${label}: (enough classes; thin-supply not applicable)`, true);
      await shot(p, `04-${track}`, tag);
      await ctx.close();
    }

    // Something else → asks, filters nothing, saves nothing.
    {
      const { ctx, p } = await fresh();
      await p.getByRole("button", { name: "Something else", exact: true }).click();
      await p.waitForTimeout(600);
      ok(`${tag} Something else: a text box, search, and "Start a learning pool"`, (await p.locator("#field-choice-other").count()) === 1 && (await p.getByRole("button", { name: "Search", exact: true }).count()) >= 1 && (await p.getByRole("link", { name: "Start a learning pool" }).count()) >= 1);
      ok(`${tag} Something else: no field saved, page unfiltered`, !(await ctx.cookies()).some((c) => c.name === "mp_field" && c.value) && /^Upcoming$/.test((await heading(p)).trim()));
      await shot(p, "05-something-else", tag);
      await ctx.close();
    }

    // Change → re-filters the whole page to the new field.
    {
      const { ctx, p } = await fresh();
      await choose(p, "Government exams");
      await p.getByRole("button", { name: "Change" }).first().click();
      await p.waitForTimeout(2500);
      await choose(p, "Software and tech");
      const leaks = (await cardsOn(p)).filter((c) => c.field !== "tech");
      ok(`${tag} Change → Software and tech: no government-exam content remains`, leaks.length === 0, leaks.map((l) => l.track).join(", "));
      await shot(p, "06b-changed-to-tech", tag);
      await ctx.close();
    }

    // Discover carries the choice (9 Oct review); a typed filter wins; "Show every field" clears it.
    {
      const { ctx, p, errors } = await fresh();
      await choose(p, "Government exams");
      await p.goto(`${B}/discover`, { waitUntil: "networkidle", timeout: 180000 });
      const cards = await cardsOn(p);
      const leaks = cards.filter((c) => c.field !== "exam");
      ok(`${tag} Discover carries "Government exams": every class and pool is exam`, cards.length > 0 && leaks.length === 0,
        leaks.length ? `leaks: ${leaks.map((l) => `${l.kind}/${l.track}`).join(", ")}` : `${cards.length} card(s)`);
      ok(`${tag} Discover names the filter`, /Showing only Government exams/.test(await p.locator("[data-field-showing]").innerText().catch(() => "")));
      await shot(p, "07-discover-exam", tag);
      await p.goto(`${B}/discover?q=interview`, { waitUntil: "networkidle", timeout: 180000 });
      ok(`${tag} Discover with a typed filter is not narrowed by field`, (await p.locator("[data-field-showing]").count()) === 0);
      await p.goto(`${B}/discover`, { waitUntil: "networkidle", timeout: 180000 });
      await p.getByRole("button", { name: "Show every field" }).click();
      await p.waitForFunction(() => !document.querySelector("[data-field-showing]"), null, { timeout: 30000 }).catch(() => {});
      await p.waitForTimeout(800);
      const all = await cardsOn(p);
      ok(`${tag} "Show every field" clears the choice and widens Discover`,
        new Set(all.map((c) => c.field)).size >= 2 && !(await ctx.cookies()).some((c) => c.name === "mp_field" && c.value),
        `${all.length} card(s) across ${new Set(all.map((c) => c.field)).size} field(s)`);
      ok(`${tag} no page errors (Discover)`, errors.length === 0, errors.join(" | "));
      await ctx.close();
    }

    // A clue from a shared POOL link: weak, named, and a tap outranks it.
    {
      const ctx = await b.newContext(dev); const p = await ctx.newPage();
      await p.goto(`${B}/campaigns/22222222-2222-4222-8222-000000000001`, { waitUntil: "networkidle", timeout: 180000 });
      await p.waitForTimeout(800);
      const seen = (await ctx.cookies()).find((c) => c.name === "mp_field_seen");
      ok(`${tag} a shared pool link leaves a weak clue (≈30 days)`, Boolean(seen?.value) && seen.expires > 0 && (seen.expires - Date.now() / 1000) < 31 * 86400, seen?.value);
      await p.goto(`${B}/`, { waitUntil: "networkidle", timeout: 180000 });
      ok(`${tag} the clue is named: "from the learning pool you opened"`, /from the learning pool you opened/.test(await p.locator("[data-field-showing]").innerText().catch(() => "")));
      await shot(p, "06-from-pool-link", tag);
      await p.getByRole("button", { name: "Change" }).first().click(); await p.waitForTimeout(2500);
      await choose(p, "Software and tech");
      const chosen = (await ctx.cookies()).find((c) => c.name === "mp_field");
      ok(`${tag} a TAP outranks the clue, and lasts ≈6 months`, chosen?.value === "cat%3Atech" && (chosen.expires - Date.now() / 1000) > 170 * 86400, chosen?.value);
      await ctx.close();
    }

    // A signed-in learner never sees it.
    {
      const ctx = await b.newContext(dev); const learner = await signIn("learner");
      await ctx.addCookies(learner.split("; ").map((kv) => { const [n, ...v] = kv.split("="); return { name: n, value: v.join("="), url: B }; }));
      const p = await ctx.newPage(); await p.goto(`${B}/`, { waitUntil: "networkidle", timeout: 180000 });
      ok(`${tag} a signed-in learner is never asked`, (await p.locator("[data-field-choice]").count()) === 0);
      await ctx.close();
    }
  }
  await b.close();
} finally {
  await flags("PATCH", { key: KEY, rollout: snap.rollout, reason: "probe:field-choice (restored)" });
  const n = await rowOf();
  const now = { rollout: n.rollout, anonymous: n.anonymousEnabled ?? null };
  console.log(`\n  flag restored ${JSON.stringify(now)} ${JSON.stringify(now) === JSON.stringify(snap) ? "EXACT" : "MISMATCH"}`);
}

console.log(`\n  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed\n`);
if (failures.length) for (const f of failures) console.log(`    · ${f}`);
process.exit(fail === 0 ? 0 : 1);
