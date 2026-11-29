#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  probe:promote-insights — S3-campaign-acquisition-138, the 14 Promote
 *  insight cases (30 32 34 35 37 38 94 95 115–120), through the REAL app
 * ═══════════════════════════════════════════════════════════════════════
 *  Every case is asked of the running server twice: with
 *  `enablePromoteInsights` OFF (the route must refuse FEATURE_DISABLED and
 *  the pool page must not render the panel) and ON (the route's numbers and
 *  the panel the organiser actually sees). One evidence card per case —
 *  API exchanges plus the real panel at 390px and 1280px.
 *
 *  ⚠️  IT NEEDS THE 246 SCENARIO ON THE SERVER. A funnel with payments, a
 *      refund, attendance, a certificate, a repeat buyer and partner
 *      applications cannot be created through the app's own routes, so the
 *      server must be a mock-driver server over a scratch copy made by
 *
 *        npx tsx scripts/seed-insights-demo.ts <dir>
 *        DB_DRIVER=mock MOCK_DATA_DIR=<dir> next dev -p 3910
 *
 *      That is `fixture246.testkit.ts` — the same rows
 *      `src/lib/db/pglite/promoteInsights.test.ts` proves on real Postgres
 *      (18 tests) and proves the mock equal to, field for field. On the QA
 *      project the same function runs on real roles and grants inside a
 *      rolled-back transaction: `npm run qa:behaviour`, section F.
 *
 *      Without the scenario every case is NOT RUN (exit 2), never a pass.
 *
 *  It flips flags through `scripts/lib/flag-switch.mjs` and restores them.
 *
 *  usage:  node scripts/probe-promote-insights.mjs <baseUrl> [--organiser rahul]
 *  exit:   0 every case passed · 1 a case failed · 2 could not run
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createEvidence, CannotRun } from "./lib/evidence-card.mjs";
import { cookiesFor, cookieHeader, driverOf } from "./lib/session.mjs";
import { flagSwitch } from "./lib/flag-switch.mjs";

const argv = process.argv.slice(2);
const opt = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
const BASE = (argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--")) ?? process.env.BASE_URL ?? "http://127.0.0.1:3910").replace(/\/$/, "");
const ORGANISER = opt("--organiser") ?? "rahul";
const STRANGER = opt("--stranger") ?? "learner";
const ADMIN = "admin";
const SUITE = "S3-campaign-acquisition-138";
const OUT_ROWS = resolve("reports", "owner-suites", `${SUITE}.insights.json`);
const OUT = resolve("screenshots", "new-features", "promote-insights");
const RUN = Date.now().toString(36);
const PROMOTE = "enablePromoteChannels";
const INSIGHTS = "enablePromoteInsights";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// fixture246.testkit.ts — the ids are part of the scenario's contract.
const id246 = (block, n) => `9246${block}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const POOL = id246("1111", 1);
const P = { TG: id246("3333", 1), BIG: id246("3333", 2), YT: id246("3333", 3), DEAD: id246("3333", 4), NOLINK: id246("3333", 5), TWIN_A: id246("3333", 6), TWIN_B: id246("3333", 7) };
const ref = (id) => `ch_${id}`;
const PAGE = `/campaigns/${POOL}`;
const ROUTE = `/api/promote/campaigns/${POOL}/insights`;
const PANEL = '[data-testid="promote-insights"]';
const placeSel = (id) => `[data-testid="insight-place"][data-ref="${ref(id)}"]`;
const funnelSel = (id) => `[data-testid="insight-funnel"][data-ref="${ref(id)}"]`;

const catalogue = JSON.parse(readFileSync(resolve("tests", "owner-cases", "cases.json"), "utf8"));
const titleOf = (id) => catalogue.find((c) => c.suite === SUITE && String(c.id) === String(id))?.title ?? id;

const rows = [];

async function main() {
  const driver = await driverOf(BASE);
  if (driver === "unreachable") throw new CannotRun(`nothing answers ${BASE}/api/health`);
  console.log(`\n  probe:promote-insights · ${BASE} · driver=${driver} · run ${RUN}\n`);

  const ev = await createEvidence({ outDir: OUT, base: BASE, cookiesFor: (p) => cookiesFor(BASE, p), runId: RUN });
  const flags = flagSwitch(BASE, (p) => cookieHeader(BASE, p), "probe:promote-insights");

  const settle = async (want) => {
    const t0 = Date.now();
    while (Date.now() - t0 < 90_000) {
      const r = await ev.api("GET", "/api/config", ORGANISER);
      const f = r.json?.data?.flags ?? {};
      if (f[PROMOTE] === true && f[INSIGHTS] === want) { await sleep(6000); return; }
      await sleep(800);
    }
    throw new CannotRun(`${INSIGHTS} never resolved ${want} for ${ORGANISER}`);
  };

  try {
    /* ── OFF: the route refuses and the panel is absent ─────────────────── */
    await flags.set(PROMOTE, true);
    await flags.set(INSIGHTS, false);
    await settle(false);
    const offApi = await ev.api("GET", ROUTE, ORGANISER);
    const offShot = await ev.shots(ORGANISER, PAGE, { target: "main", waitFor: "main" });
    const offPage = await ev.openPage(ORGANISER, 1280, PAGE, { waitFor: "main" });
    const panelWhenOff = await offPage.page.locator(PANEL).count();
    const promoteWhenOff = await offPage.page.locator('[data-testid="promote-panel"]').count();
    await offPage.page.close();
    const offOk = offApi.status === 403 && offApi.json?.error?.code === "FEATURE_DISABLED" && panelWhenOff === 0;
    const statusOff = offOk
      ? `pass: route ${offApi.status} FEATURE_DISABLED; pool page has no insights panel (Promote panel still there: ${promoteWhenOff > 0 ? "yes" : "no"})`
      : `fail: route ${offApi.status} ${offApi.json?.error?.code ?? ""}; insights panel rendered ${panelWhenOff} time(s)`;
    console.log(`  OFF  ${statusOff}`);

    /* ── ON ─────────────────────────────────────────────────────────────── */
    await flags.set(INSIGHTS, true);
    await settle(true);
    const on = await ev.api("GET", ROUTE, ORGANISER);
    const staff = await ev.api("GET", ROUTE, ADMIN);
    const stranger = await ev.api("GET", ROUTE, STRANGER);
    const signedOut = await ev.api("GET", ROUTE, null);
    const i = on.json?.data?.insights;
    if (on.status !== 200 || !i) {
      throw new CannotRun(`the insights route answered ${on.status} for ${ORGANISER}: ${on.text.slice(0, 300)} — is the 246 scenario on this server? (scripts/seed-insights-demo.ts)`);
    }
    if (!i.places?.some((p) => p.id === P.TG)) {
      throw new CannotRun("the 246 scenario is not on this server (no place " + P.TG + "). Seed a scratch copy with scripts/seed-insights-demo.ts.");
    }
    const s = staff.json?.data?.insights;
    const placeOf = (id) => i.ranked.find((r) => r.place.id === id);
    const funnelOf = (data, id) => data?.funnel?.find((f) => f.ref === ref(id));
    const reasonsText = (r) => r.fit.reasons.map((x) => `${x.points === 0 ? "0" : x.points > 0 ? `+${x.points}` : x.points}  ${x.text}`);
    const scoreLine = (r) => `#${r.rank} ${r.place.name}: ${r.fit.score}/100${r.fit.unsuitable ? " · UNSUITABLE" : ""} (topic ${r.fit.parts.topic}, language ${r.fit.parts.language}, size ${r.fit.parts.size}, history ${r.fit.parts.history}, freshness ${r.fit.parts.freshness})`;
    const routeEx = ev.exchange("GET the organiser's insights (flag ON)", { ...on, text: on.text }, true);
    const offEx = ev.exchange("Same route with enablePromoteInsights OFF", offApi, offOk);

    const panelShot = () => ev.shots(ORGANISER, PAGE, { target: PANEL, reuse: true });
    const openReasons = (id) => ev.shots(ORGANISER, PAGE, {
      target: placeSel(id),
      waitFor: placeSel(id),
      act: async (page) => {
        await page.locator(`${placeSel(id)} summary`).first().click();
        await page.waitForTimeout(300);
      },
    });

    let n = 0;
    const kase = async (id, slug, check, body) => {
      n += 1;
      let note = "";
      const pass = await ev.runCase(n, `S3 #${id}`, slug, titleOf(id), async () => {
        const out = await body();
        note = out.note ?? (out.details ?? []).join(" · ");
        return { ...out, details: [`flag OFF — ${statusOff}`, ...(out.details ?? [])], exchanges: [...(out.exchanges ?? []), offEx] };
      });
      rows.push({
        suite: SUITE, id, title: titleOf(id), check,
        statusOff, statusOn: pass ? "pass" : "fail",
        result: pass && offOk ? "pass" : "fail",
        note: `${note}${pass && offOk ? "" : " — see screenshots/new-features/promote-insights"}`.slice(0, 1200),
      });
    };

    await kase("30", "telegram-assessed-on-topic-language-activity",
      "A Telegram place's score names its topics, language and recent activity, each with its points", async () => {
        const tg = placeOf(P.TG);
        const codes = tg.fit.reasons.map((r) => r.code);
        const pass = tg.place.kind === "telegram" && ["topic", "language", "fresh"].every((c) => codes.includes(c)) && tg.fit.parts.topic > 0 && tg.fit.parts.language === 15;
        return { pass, details: [scoreLine(tg), ...reasonsText(tg)], exchanges: [routeEx], imgs: await openReasons(P.TG) };
      });

    await kase("32", "youtube-gets-a-fit-score",
      "A YouTube place has an integer 0–100 score equal to the sum of its explained points", async () => {
        const yt = placeOf(P.YT);
        const sum = yt.fit.reasons.reduce((a, r) => a + r.points, 0);
        const pass = yt.place.kind === "youtube" && Number.isInteger(yt.fit.score) && yt.fit.score > 0 && yt.fit.score <= 100 && yt.fit.score === Math.max(0, Math.min(100, sum));
        return { pass, details: [scoreLine(yt), `reasons add up to ${sum}`, ...reasonsText(yt)], exchanges: [routeEx], imgs: await openReasons(P.YT) };
      });

    await kase("34", "inactive-place-freshness-penalty",
      "A place with no activity past the stale threshold loses the stale penalty and ranks below fresh places", async () => {
        const dead = placeOf(P.DEAD);
        const fresh = placeOf(P.NOLINK);
        const stale = dead.fit.reasons.find((r) => r.code === "stale");
        const pass = Boolean(stale) && stale.points === -i.settings.stalePenalty && fresh.fit.score - dead.fit.score === i.settings.stalePenalty
          && dead.rank > placeOf(P.TWIN_A).rank && dead.rank > placeOf(P.TWIN_B).rank;
        return { pass, details: [scoreLine(dead), `same facts but fresh: ${scoreLine(fresh)}`, `"${stale?.text}" ${stale?.points}`], exchanges: [routeEx], imgs: await openReasons(P.DEAD) };
      });

    await kase("35", "targeted-20k-beats-generic-1m",
      "A 20,000-member place about the pool's topics ranks above a 1,000,000-member general one", async () => {
        const tg = placeOf(P.TG);
        const big = placeOf(P.BIG);
        const pass = tg.place.memberCount === 20000 && big.place.memberCount === 1000000 && tg.rank < big.rank && tg.fit.parts.topic > big.fit.parts.topic;
        return { pass, details: [scoreLine(tg), scoreLine(big), "relevance (topic points) outweighs size, which is a tie-break of at most 5"], exchanges: [routeEx], imgs: await panelShot() };
      });

    await kase("37", "links-forbidden-marked-unsuitable",
      "A place whose rules forbid links is marked unsuitable for a linked share and sorts last", async () => {
        const nl = placeOf(P.NOLINK);
        const pass = nl.fit.unsuitable === true && nl.rank === i.ranked.length && nl.fit.reasons.some((r) => r.code === "links_forbidden")
          && i.ranked.filter((r) => r.fit.unsuitable).length === 1;
        // Where the rule comes from: what staff recorded on the facts page.
        const factsPage = await ev.shots(ADMIN, "/admin/promotion-channels/facts", { target: `[data-testid="place-facts"][data-channel="${P.NOLINK}"]` });
        return {
          pass,
          details: [scoreLine(nl), nl.fit.reasons.find((r) => r.code === "links_forbidden")?.text ?? "no links reason", "staff recorded 'Not allowed' on /admin/promotion-channels/facts (second pair of shots)"],
          exchanges: [routeEx], imgs: [...(await openReasons(P.NOLINK)), ...factsPage],
        };
      });

    await kase("38", "conversion-history-boosts-similar-place",
      "Healthy paid joins on a similar pool give a bounded history boost; refunded ones give none", async () => {
        const a = placeOf(P.TWIN_A);
        const b = placeOf(P.TWIN_B);
        const pass = a.place.history.healthy === 4 && b.place.history.healthy === 0 && a.fit.parts.history === i.settings.historyBoostCap
          && b.fit.parts.history === 0 && a.fit.score - b.fit.score === a.fit.parts.history;
        return {
          pass,
          details: [scoreLine(a), scoreLine(b), `A history ${JSON.stringify(a.place.history)} · B history ${JSON.stringify(b.place.history)} (B's four joiners were refunded)`],
          exchanges: [routeEx], imgs: await openReasons(P.TWIN_A),
        };
      });

    await kase("95", "best-channel-learning-from-conversions",
      "Of two otherwise identical places, the one that converted better on similar pools ranks higher on this pool", async () => {
        const a = placeOf(P.TWIN_A);
        const b = placeOf(P.TWIN_B);
        const pass = a.rank < b.rank && a.fit.score > b.fit.score;
        return { pass, details: [scoreLine(a), scoreLine(b)], exchanges: [routeEx], imgs: await panelShot() };
      });

    await kase("94", "multi-touch-path-kept",
      "Every joiner's touch path is kept and shown; a place passed through is counted as an assist", async () => {
        const multi = i.paths.find((p) => p.path.length > 1);
        const yt = funnelOf(i, P.YT);
        const pass = Boolean(multi) && multi.path[0] === ref(P.YT) && multi.credited === ref(P.TG) && yt?.assists === 1
          && i.paths.reduce((a, p) => a + p.joiners, 0) === i.totals.joins;
        return {
          pass,
          details: i.paths.map((p) => `${p.joiners} × ${p.path.map((r) => i.places.find((x) => x.ref === r)?.name ?? r).join(" → ")} (credited: ${i.places.find((x) => x.ref === p.credited)?.name})`),
          exchanges: [routeEx], imgs: await ev.shots(ORGANISER, PAGE, { target: '[data-testid="insight-paths"]', reuse: true }),
        };
      });

    const tgFunnel = funnelOf(i, P.TG);
    const funnelLine = (f) => `visits ${f.visits} · joined ${f.joins} · paid ${f.paid} (${f.capturedPaise} paise) · refunded ${f.refunded} (${f.refundedPaise} paise) · kept their place ${f.healthy} (${f.healthyPaise} paise) · attended ${f.attended} · completed ${f.completed} · bought again ${f.repeatBuyers} · partners applied ${f.partnersApplied}, verified ${f.partnersApproved}`;
    const tgShot = () => ev.shots(ORGANISER, PAGE, { target: funnelSel(P.TG), reuse: true });

    await kase("115", "join-to-payment-per-place",
      "A credited joiner's captured payment shows on the place they came through, in integer paise", async () => {
        const pass = tgFunnel.paid === 3 && tgFunnel.capturedPaise === 29700 && Number.isInteger(tgFunnel.capturedPaise) && i.totals.paid === 4;
        return { pass, details: [funnelLine(tgFunnel), `pool totals: paid ${i.totals.paid}, ${i.totals.capturedPaise} paise`], exchanges: [routeEx], imgs: await tgShot() };
      });

    await kase("116", "payment-to-attendance-per-place",
      "Attendance of credited joiners (roster or live room) is counted per place", async () => {
        const pass = tgFunnel.attended === 2 && i.totals.attended === 2;
        return { pass, details: [funnelLine(tgFunnel), "one attended on the roster, one in the live room; a booked no-show is not counted"], exchanges: [routeEx], imgs: await tgShot() };
      });

    await kase("117", "completion-per-place",
      "Completion (a certificate for the pool's class) is counted per place", async () => {
        const pass = tgFunnel.completed === 1 && i.totals.completed === 1;
        return { pass, details: [funnelLine(tgFunnel)], exchanges: [routeEx], imgs: await tgShot() };
      });

    await kase("118", "refund-not-a-healthy-conversion",
      "A refunded payer is paid but not healthy, here and in the history that boosts a place", async () => {
        const b = placeOf(P.TWIN_B);
        const pass = tgFunnel.refunded === 1 && tgFunnel.healthy === tgFunnel.paid - tgFunnel.refunded && tgFunnel.healthyPaise === 19800 && b.place.history.healthy === 0;
        return { pass, details: [funnelLine(tgFunnel), `history of a place whose joiners were all refunded: ${JSON.stringify(b.place.history)} → ${b.fit.parts.history} points`], exchanges: [routeEx], imgs: await tgShot() };
      });

    await kase("119", "repeat-customer-value",
      "Credited joiners who buy again are counted; the amount is shown to staff, withheld from the organiser below 3 people", async () => {
        const sf = funnelOf(s, P.TG);
        const pass = tgFunnel.repeatBuyers === 1 && tgFunnel.repeatValuePaise === null && tgFunnel.repeatValueWithheld === true
          && sf?.repeatBuyers === 1 && sf?.repeatValuePaise === 49900 && sf?.repeatValueWithheld === false;
        return {
          pass,
          details: [`organiser: ${tgFunnel.repeatBuyers} bought again, amount ${tgFunnel.repeatValuePaise === null ? "withheld" : tgFunnel.repeatValuePaise}`, `staff: ${sf?.repeatBuyers} bought again, ${sf?.repeatValuePaise} paise`],
          exchanges: [routeEx, ev.exchange("GET the same pool's insights as platform staff", staff, staff.status === 200)],
          imgs: await tgShot(),
        };
      });

    await kase("120", "mentor-supply-funnel",
      "Partner supply per place: applications, verified applications and the partner who accepted", async () => {
        const yt = funnelOf(i, P.YT);
        const pass = tgFunnel.partnersApplied === 1 && tgFunnel.partnersApproved === 1 && yt?.partnersApplied === 1 && yt?.partnersApproved === 0
          && yt?.partnerAccepted === true && i.totals.partnersApplied === 2;
        return {
          pass,
          details: [`Telegram: applied ${tgFunnel.partnersApplied}, verified ${tgFunnel.partnersApproved}`, `YouTube: applied ${yt?.partnersApplied}, verified ${yt?.partnersApproved}, accepted partner arrived here: ${yt?.partnerAccepted}`],
          exchanges: [routeEx],
          imgs: await ev.shots(ORGANISER, PAGE, { target: funnelSel(P.YT), reuse: true }),
        };
      });

    // Not owner cases, but the reasons the rows above can be trusted: the
    // gate holds for a stranger and a signed-out caller, and staff can edit.
    const gateOk = stranger.status === 403 && stranger.json?.error?.code === "FORBIDDEN" && signedOut.status === 401 && s?.canEditFacts === true;
    console.log(`  ${gateOk ? "PASS" : "FAIL"}  gate: stranger ${stranger.status} ${stranger.json?.error?.code ?? ""} · signed out ${signedOut.status} · staff canEditFacts ${s?.canEditFacts}`);
    if (!gateOk) for (const r of rows) { r.result = "fail"; r.note += ` · GATE FAILED: stranger ${stranger.status}, signed out ${signedOut.status}`; }

    const result = await ev.close();
    console.log(`\n  ${result.passed} passed, ${result.failed} failed · cards: ${OUT}`);
  } finally {
    await flags.restore().catch((e) => console.error(`  (could not restore flags: ${e.message})`));
  }
}

try {
  await main();
} catch (e) {
  if (e instanceof CannotRun) {
    console.error(`\n✗ NOT RUN: ${e.message}\n  This is not a pass.\n`);
    process.exit(2);
  }
  throw e;
}

mkdirSync(resolve("reports", "owner-suites"), { recursive: true });
writeFileSync(OUT_ROWS, `${JSON.stringify(rows, null, 2)}\n`);
console.log(`  ${rows.length} rows → ${OUT_ROWS}`);
process.exit(rows.length === 14 && rows.every((r) => r.result === "pass") ? 0 : 1);
