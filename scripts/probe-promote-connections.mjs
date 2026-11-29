#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  probe:promote-connections — F27 / F28 AND THE NEW S4-N CASES (237)
 * ═══════════════════════════════════════════════════════════════════════
 *  An organiser connects their own Telegram channel with a bot token,
 *  shares a pool there, and disconnects — through the REAL panel and the
 *  real routes — and every way it must refuse is tried: wrong owner, flag
 *  off, signed out, a malformed token, a token the platform rejects, a token
 *  revoked after connecting, a pool they do not organise, every platform
 *  that has no connector, a double click, the hourly boundary. Plus the
 *  layout cases the owner's S3 suite asks of the Promote area (320px, the
 *  mobile bottom bar, the iPhone safe area) and H35 (Search/Discover golden
 *  with Promote ON).
 *
 *  Driver-agnostic: `scripts/lib/session.mjs` signs in through mock-signin
 *  locally and through the real /login form on Supabase (QA). On QA the
 *  credential lands in Supabase Vault; locally in the AES-256-GCM files.
 *  The server must NOT have PROMOTE_TELEGRAM_LIVE=1: the dry-run transport
 *  is what makes the negative paths deterministic (docs/PROMOTE_CONNECTIONS.md).
 *
 *  ⚠️  EVERY RESPONSE IS SCANNED FOR THE TOKEN. Each API call and every
 *      response the browser receives from /api/promote is checked for the
 *      tokens this run used; one hit fails S4-N14.
 *
 *  ⚠️  IT WRITES, AND IT PUTS EVERYTHING BACK: flags through
 *      `scripts/lib/flag-switch.mjs` (rollout and audiences, restored in
 *      `finally`), the staff copy it edits, and the connections it makes.
 *
 *  usage: node scripts/probe-promote-connections.mjs [baseUrl] [--secrets-dir .channel-secrets-3700] [--server-log path]
 *  exit:  0 all passed · 1 a case failed · 2 could not run
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { createEvidence, CannotRun } from "./lib/evidence-card.mjs";
import { cookiesFor, cookieHeader, driverOf } from "./lib/session.mjs";
import { flagSwitch } from "./lib/flag-switch.mjs";

const argv = process.argv.slice(2);
const opt = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
const BASE = (argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--")) ?? "http://127.0.0.1:3700").replace(/\/$/, "");
const SECRETS_DIR = opt("--secrets-dir");
const SERVER_LOG = opt("--server-log");
const ORGANISER = opt("--organiser") ?? "rahul";
const OTHER = opt("--other") ?? "learner";
const ADMIN = "admin";
const RUN = Date.now().toString(36);
const OUT = resolve("screenshots", "new-features", "promote-connections");
const P = "enablePromoteChannels";
const C = "enablePromoteChannelConnections";
const NAV = "enableMobileBottomNav";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── tokens: built at run time, never a literal ─────────────────────── */
const secretPart = () => randomBytes(27).toString("base64").replace(/[+/=]/g, "x").slice(0, 35);
const tokenFor = (prefix) => `${prefix}${String(Math.floor(Math.random() * 1e6)).padStart(6, "0")}:${secretPart()}`;
const tokens = [];
const mint = (prefix) => { const t = tokenFor(prefix); tokens.push(t); return t; };
const leaks = []; // { where, which }
function scan(where, text) {
  const body = String(text ?? "");
  for (const t of tokens) {
    // The secret half only when it is long enough to mean something: the
    // malformed token's "a" matched every response on 5 Oct (a probe bug).
    const half = t.split(":")[1] ?? "";
    if (body.includes(t) || (half.length >= 20 && body.includes(half))) leaks.push({ where, which: `${t.slice(0, 4)}…` });
  }
  if (/"(vault|aesgcm):[0-9a-f-]{36}"|secret_?ref/i.test(body)) leaks.push({ where, which: "secret reference" });
}

const rows = [];
const s3rows = [];
const catalogue = JSON.parse(readFileSync(resolve("tests", "owner-cases", "cases.json"), "utf8"));
const titleOf = (suite, id) => catalogue.find((c) => String(c.suite).startsWith(suite) && String(c.id) === String(id))?.title ?? null;

async function main() {
  const driver = await driverOf(BASE);
  if (driver === "unreachable") throw new CannotRun(`nothing answers ${BASE}/api/health`);
  console.log(`\n  probe:promote-connections · ${BASE} · driver=${driver} · run ${RUN}\n`);

  const ev = await createEvidence({ outDir: OUT, base: BASE, cookiesFor: (p) => cookiesFor(BASE, p), runId: RUN });
  const flags = flagSwitch(BASE, (p) => cookieHeader(BASE, p), "probe:promote-connections");
  const api = async (m, path, as, body) => { const r = await ev.api(m, path, as, body); scan(`${m} ${path}`, r.text); return r; };
  const exchange = ev.exchange;
  let copyBefore = null;

  const watch = (page) => page.on("response", async (res) => {
    if (!res.url().includes("/api/promote")) return;
    try { scan(`browser ${res.request().method()} ${new URL(res.url()).pathname}`, await res.text()); } catch { /* gone */ }
  });

  const settle = async (want) => {
    const t0 = Date.now();
    while (Date.now() - t0 < 60_000) {
      const r = await ev.api("GET", "/api/config", ORGANISER);
      const f = r.json?.data?.flags ?? {};
      if (f[P] === want && f[C] === want) { await sleep(6000); return; }
      await sleep(800);
    }
    throw new CannotRun(`the two flags never resolved ${want} for ${ORGANISER}`);
  };

  try {
    await flags.set(P, true);
    await flags.set(C, true);
    await settle(true);

    // ── pools: the organiser's (reused by title) and somebody else's ──
    const ensurePool = async (as, title) => {
      const mine = await ev.api("GET", "/api/campaigns?scope=mine", as);
      const found = (mine.json?.data?.campaigns ?? []).find((c) => c.title === title && c.status === "gathering_learners");
      if (found) return found;
      const made = await ev.api("POST", "/api/campaigns", as, {
        title, verticalKey: "bpsc", description: "A probe pool for the connections checklist. Safe to ignore.",
        perLearnerPaise: 9900, viabilityPaise: 990000, floorLearners: 50, expiresInDays: 60,
      });
      if (made.json?.ok !== true) throw new CannotRun(`could not create "${title}" as ${as}: ${made.status} ${made.text.slice(0, 200)}`);
      return made.json.data.campaign;
    };
    const pool = await ensurePool(ORGANISER, "Promote probe · BPSC pool taught in Hindi");
    const theirs = await ensurePool(OTHER, "Promote probe · another organiser's BPSC pool");
    const poolPath = `/campaigns/${pool.id}`;
    const panel = '[data-testid="promote-connections"]';
    const board = async (as = ORGANISER) => (await api("GET", `/api/promote/connections?campaignId=${pool.id}`, as)).json?.data?.board ?? null;
    const conn = (b, target) => (b?.connections ?? []).find((c) => c.target.toLowerCase() === target.toLowerCase());
    const share = (id, as = ORGANISER, key = randomUUID(), campaignId = pool.id) =>
      api("POST", `/api/promote/connections/${id}/share`, as, { campaignId, idempotencyKey: key });
    const connectApi = (target, token, label = `Probe channel ${RUN}`, platform = "telegram", as = ORGANISER) =>
      api("POST", "/api/promote/connections", as, { platform, label, target, credential: token });
    const secretFiles = () => (SECRETS_DIR && existsSync(SECRETS_DIR) ? readdirSync(SECRETS_DIR).filter((f) => f.endsWith(".json")).length : null);

    const main1 = `@pcmain${RUN}`;
    const token1 = mint("7");
    let c1 = null;

    // ═══ F27 · connect with a credential, through the real panel ═════════
    await ev.runCase(1, "F27", "connect-with-token", "Connect a Telegram channel with a bot token; it is active and the token is never shown", async () => {
      const filesBefore = secretFiles();
      const { page } = await ev.openPage(ORGANISER, 1280, poolPath, { waitFor: panel });
      watch(page);
      let domHasToken = true, fieldCleared = false, passwordField = false;
      try {
        await page.selectOption("#promote-connect-platform", "telegram");
        await page.fill("#promote-connect-label", `Probe channel ${RUN}`);
        await page.fill("#promote-connect-target", main1);
        passwordField = (await page.getAttribute("#promote-connect-credential", "type")) === "password";
        await page.fill("#promote-connect-credential", token1);
        await page.click('[data-testid="promote-connect-submit"]');
        await page.waitForSelector(`[data-testid="promote-connection"][data-target="${main1}" i]`, { timeout: 60_000 });
        fieldCleared = (await page.inputValue("#promote-connect-credential")) === "";
        const html = await page.content();
        domHasToken = html.includes(token1) || html.includes(token1.split(":")[1]);
      } finally { await page.close(); }
      const b = await board();
      c1 = conn(b, main1);
      const imgs = await ev.shots(ORGANISER, poolPath, { target: panel, waitFor: panel });
      const filesAfter = secretFiles();
      const pass = Boolean(c1) && c1.status === "active" && Boolean(c1.accountName) && !domHasToken && fieldCleared && passwordField
        && (filesBefore === null || filesAfter === filesBefore + 1);
      return {
        pass, imgs,
        details: [
          `connection ${c1?.id ?? "missing"} status=${c1?.status} posts as @${c1?.accountName}`,
          `token in the page after connecting: ${domHasToken} · field cleared: ${fieldCleared} · field type password: ${passwordField}`,
          `encrypted files in the local store: ${filesBefore} → ${filesAfter}${filesBefore === null ? " (Vault: not visible from here)" : ""}`,
        ],
        exchanges: [exchange("board after connecting (no token, no reference)", await api("GET", `/api/promote/connections?campaignId=${pool.id}`, ORGANISER), Boolean(c1))],
      };
    });

    // ═══ S4-N1 · share this pool to my Telegram channel ═════════════════
    await ev.runCase(2, "S4-N1", "share-pool-to-telegram", "Share this pool to my Telegram channel: the announcement is the data template, filled, with the tracked link", async () => {
      if (!c1) return { pass: false, details: ["no connection from F27"] };
      const card = `[data-testid="promote-connection"][data-id="${c1.id}"]`;
      const { page } = await ev.openPage(ORGANISER, 1280, poolPath, { waitFor: panel });
      watch(page);
      let shownText = "";
      const imgs = [];
      try {
        await page.click(`${card} [data-testid="promote-connection-share"]`);
        await page.waitForSelector(`${card} [data-testid="promote-connection-posted-text"]`, { timeout: 60_000 });
        shownText = await page.textContent(`${card} [data-testid="promote-connection-posted-text"]`);
        // The result is client state, so it is photographed in the page that posted.
        imgs.push({ label: `1280px · ${ORGANISER} · right after "Share this pool"`, buf: await page.locator(card).screenshot(), width: 860 });
      } finally { await page.close(); }
      const promote = await api("GET", `/api/promote/campaigns/${pool.id}?all=1`, ORGANISER);
      const mine = (promote.json?.data?.board?.myChannels ?? []).find((m) => m.ref === c1.myChannelRef);
      const { page: narrow } = await ev.openPage(ORGANISER, 390, poolPath, { waitFor: panel });
      try {
        imgs.push({ label: `390px · ${ORGANISER} · reloaded: "shared here" persists`, buf: await narrow.locator(card).screenshot(), width: 390 });
      } finally { await narrow.close(); }
      const pass = shownText.includes(pool.title) && shownText.includes(`/campaigns/${pool.id}?src=${c1.myChannelRef}`)
        && shownText.includes("₹99") && mine?.status === "posted" && Boolean(mine?.postedAt);
      return {
        pass, imgs,
        details: [`posted text: ${shownText.slice(0, 260)}`, `"Your own channels" twin ${c1.myChannelRef}: status ${mine?.status} at ${mine?.postedAt}`],
        exchanges: [exchange("Promote board: the twin is under Already posted", promote, mine?.status === "posted")],
      };
    });

    // ═══ S4-N2 · double click is one share ═══════════════════════════════
    await ev.runCase(3, "S4-N2", "double-click-one-share", "A double click, a replayed key and two racing requests each post once", async () => {
      const before = (conn(await board(), main1))?.sharesLastHour ?? 0;
      const key = randomUUID();
      const [a, b] = await Promise.all([share(c1.id, ORGANISER, key), share(c1.id, ORGANISER, key)]);
      const replay = await share(c1.id, ORGANISER, key);
      const after1 = (conn(await board(), main1))?.sharesLastHour ?? 0;
      const { page } = await ev.openPage(ORGANISER, 390, poolPath, { waitFor: panel });
      watch(page);
      try {
        await page.dblclick(`[data-testid="promote-connection"][data-id="${c1.id}"] [data-testid="promote-connection-share"]`);
        await page.waitForTimeout(4000);
      } finally { await page.close(); }
      const after2 = (conn(await board(), main1))?.sharesLastHour ?? 0;
      const sentOnce = [a, b].filter((r) => r.status === 201).length === 1 && [a, b, replay].every((r) => [200, 201].includes(r.status));
      const pass = sentOnce && after1 === before + 1 && replay.json?.data?.replayed === true && after2 === after1 + 1;
      return {
        pass,
        details: [`racing same-key requests: ${a.status} + ${b.status}; replay ${replay.status} replayed=${replay.json?.data?.replayed}`, `shares in the hour: ${before} → ${after1} (API) → ${after2} (UI double click)`],
        exchanges: [exchange("replayed key: no second post", replay, replay.json?.data?.replayed === true)],
        imgs: await ev.shots(ORGANISER, poolPath, { target: panel, waitFor: panel, reuse: false }),
      };
    });

    // ═══ S4-N3 · wrong owner ═════════════════════════════════════════════
    await ev.runCase(5, "S4-N3", "wrong-owner-refused", "Another person cannot see, share through or disconnect my connection", async () => {
      const theirBoard = await api("GET", `/api/promote/connections?campaignId=${theirs.id}`, OTHER);
      const sees = (theirBoard.json?.data?.board?.connections ?? []).some((c) => c.id === c1.id);
      const s = await share(c1.id, OTHER, randomUUID(), theirs.id);
      const d = await api("DELETE", `/api/promote/connections/${c1.id}`, OTHER);
      const still = conn(await board(), main1)?.status === "active";
      const pass = !sees && s.status === 404 && d.status === 404 && still;
      return { pass, details: [`other sees it: ${sees}`, `their share ${s.status}, their disconnect ${d.status}, still active: ${still}`],
        exchanges: [exchange("someone else shares through it", s, s.status === 404), exchange("someone else disconnects it", d, d.status === 404)],
        imgs: await ev.shots(OTHER, `/campaigns/${theirs.id}`, { target: "main", waitFor: "main" }) };
    });

    // ═══ S4-N4 · a pool you do not organise ══════════════════════════════
    await ev.runCase(6, "S4-N4", "not-your-pool", "Sharing a pool you do not organise is refused, through your own connection", async () => {
      const s = await share(c1.id, ORGANISER, randomUUID(), theirs.id);
      return { pass: s.status === 403 && s.json?.error?.code === "FORBIDDEN", details: [`${s.status} ${s.json?.error?.code}`], exchanges: [exchange("share somebody else's pool", s, s.status === 403)] };
    });

    // ═══ S4-N5 · signed out ══════════════════════════════════════════════
    await ev.runCase(7, "S4-N5", "signed-out-401", "Signed out: every connection route answers 401 and the pool page has no connections panel", async () => {
      const g = await api("GET", "/api/promote/connections", null);
      const p = await api("POST", "/api/promote/connections", null, { platform: "telegram", label: "x y", target: "@abcdef", credential: mint("7") });
      const s = await share(c1.id, null);
      const d = await api("DELETE", `/api/promote/connections/${c1.id}`, null);
      const { page } = await ev.openPage(null, 1280, poolPath, { waitFor: "h1" });
      let panels = 1;
      try { panels = await page.locator(panel).count(); } finally { await page.close(); }
      const pass = [g, p, s, d].every((r) => r.status === 401) && panels === 0;
      return { pass, details: [`statuses ${[g, p, s, d].map((r) => r.status).join(", ")}`, `panels: ${panels}`],
        exchanges: [exchange("GET signed out", g, g.status === 401), exchange("share signed out", s, s.status === 401)],
        imgs: await ev.shots(null, poolPath, { target: "main", waitFor: "h1" }) };
    });

    // ═══ S4-N6 · malformed token ═════════════════════════════════════════
    await ev.runCase(8, "S4-N6", "malformed-token", "A malformed token is refused at the boundary, not echoed, and nothing is stored", async () => {
      const bad = `${String(Math.floor(Math.random() * 1e9))}-not:a:token`;
      tokens.push(bad);
      const before = (await board())?.connections.length;
      const r = await connectApi(`@pcbad${RUN}`, bad);
      const after = (await board())?.connections.length;
      const pass = r.status === 422 && r.json?.error?.field === "credential" && !r.text.includes(bad) && before === after;
      return { pass, details: [`${r.status} ${r.json?.error?.code} field=${r.json?.error?.field}`, `connections ${before} → ${after}`], exchanges: [exchange("connect with a malformed token", r, r.status === 422)] };
    });

    // ═══ S4-N7 · the platform rejects the token ══════════════════════════
    await ev.runCase(9, "S4-N7", "token-rejected-by-platform", "A token the platform rejects is refused with an actionable message, and nothing is stored", async () => {
      const before = secretFiles();
      const r = await connectApi(`@pcrej${RUN}`, mint("4010"));
      const after = secretFiles();
      const none = !conn(await board(), `@pcrej${RUN}`);
      const pass = r.status === 422 && r.json?.error?.code === "TOKEN_REJECTED" && none && (before === null || before === after);
      return { pass, details: [`${r.status} ${r.json?.error?.code}: ${r.json?.error?.message}`, `stored: ${!none}; local files ${before} → ${after}`], exchanges: [exchange("connect with a rejected token", r, pass)] };
    });

    // ═══ S4-N8 · a token revoked after connecting ════════════════════════
    await ev.runCase(10, "S4-N8", "revoked-token", "A token revoked after connecting: the post is refused, the token is cleared, and the panel says reconnect", async () => {
      const t = `@pcrev${RUN}`;
      const made = await connectApi(t, mint("4019"));
      const id = made.json?.data?.connection?.id;
      const s1 = id ? await share(id) : null;
      const now = conn(await board(), t);
      const s2 = id ? await share(id) : null;
      const imgs = await ev.shots(ORGANISER, poolPath, { target: id ? `[data-testid="promote-connection"][data-id="${id}"]` : panel, waitFor: panel });
      const pass = made.status === 201 && s1?.status === 422 && s1?.json?.error?.code === "TOKEN_REJECTED" && now?.status === "needs_reconnect" && s2?.status === 409;
      if (id) await api("DELETE", `/api/promote/connections/${id}`, ORGANISER);
      return { pass, imgs, details: [`connect ${made.status}; first post ${s1?.status} ${s1?.json?.error?.code}; status now ${now?.status}; second post ${s2?.status}`],
        exchanges: s1 ? [exchange("post with a revoked token", s1, s1.status === 422)] : [] };
    });

    // ═══ S4-N9 · every platform without a connector ══════════════════════
    await ev.runCase(11, "S4-N9", "other-platforms-not-available", "WhatsApp Business, Facebook, Instagram, X and LinkedIn say plainly they are not available, and never fake success", async () => {
      const out = [];
      for (const platform of ["whatsapp_business", "facebook_page", "instagram", "x", "linkedin"]) {
        out.push({ platform, r: await connectApi("@pcnope", mint("7"), "Not available", platform) });
      }
      const { page } = await ev.openPage(ORGANISER, 1280, poolPath, { waitFor: panel });
      let ui = false;
      try {
        await page.selectOption("#promote-connect-platform", "whatsapp_business");
        ui = (await page.locator('[data-testid="promote-connect-unavailable"]').count()) === 1
          && (await page.locator("#promote-connect-credential").count()) === 0;
      } finally { await page.close(); }
      const imgs = await ev.shots(ORGANISER, poolPath, { target: '[data-testid="promote-connect-form"]', waitFor: panel,
        // `force`: this runs at 390px too, where the platform is a SheetSelect
        // (9 Oct) whose native <select> is hidden behind the sheet's button.
        // Setting the native value is exactly what choosing in the sheet does.
        act: async (p) => { await p.locator("#promote-connect-platform").selectOption("whatsapp_business", { force: true }); await p.waitForTimeout(400); } });
      const pass = out.every((o) => o.r.status === 422 && o.r.json?.error?.code === "PLATFORM_NOT_AVAILABLE") && ui;
      return { pass, imgs, details: [...out.map((o) => `${o.platform}: ${o.r.status} ${o.r.json?.error?.code}`), `panel shows not-available and no token field: ${ui}`],
        exchanges: [exchange("connect WhatsApp Business", out[0].r, out[0].r.status === 422)] };
    });

    // ═══ S4-N10 · long and Unicode names ═════════════════════════════════
    await ev.runCase(12, "S4-N10", "long-and-unicode-names", "A 120-character name and a Unicode name are kept and wrap; 121 characters is refused", async () => {
      const long = `Probe ${RUN} `.padEnd(120, "x");
      const uni = `हिंदी बीपीएससी समूह ✨ ${RUN}`;
      const a = await connectApi(`@pclong${RUN}`, mint("7"), long);
      const b = await connectApi(`@pcuni${RUN}`, mint("7"), uni);
      const c = await connectApi(`@pctoolong${RUN}`, mint("7"), `${long}y`);
      const bd = await board();
      const kept = conn(bd, `@pclong${RUN}`)?.label === long && conn(bd, `@pcuni${RUN}`)?.label === uni;
      const imgs = [];
      for (const width of [320, 1280]) {
        const { page } = await ev.openPage(ORGANISER, width, poolPath, { waitFor: panel });
        try {
          const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
          const el = page.locator(`[data-testid="promote-connection"][data-target="@pclong${RUN}" i]`);
          imgs.push({ label: `${width}px · ${ORGANISER} · overflow ${over}px`, buf: await el.screenshot(), width: width <= 430 ? width : 860 });
        } finally { await page.close(); }
      }
      for (const x of [a, b]) if (x.json?.data?.connection?.id) await api("DELETE", `/api/promote/connections/${x.json.data.connection.id}`, ORGANISER);
      const pass = a.status === 201 && b.status === 201 && c.status === 422 && kept;
      return { pass, imgs, details: [`120 chars ${a.status}, Unicode ${b.status}, 121 chars ${c.status}`, `kept exactly: ${kept}`] };
    });

    // ═══ S4-N11 · the hourly boundary ════════════════════════════════════
    // As OTHER, on their own pool: the organiser has spent this run's ten
    // credential checks by now (the in-process limit in front of the
    // platform), and that limit is not what this case measures.
    await ev.runCase(13, "S4-N11", "rate-limit-boundary", "A channel takes 5 posts an hour; the 6th is refused with 429", async () => {
      const t = `@pcrate${RUN}`;
      const made = await connectApi(t, mint("7"), `Probe channel ${RUN}`, "telegram", OTHER);
      const id = made.json?.data?.connection?.id;
      const statuses = [];
      for (let i = 0; i < 6 && id; i++) statuses.push((await share(id, OTHER, randomUUID(), theirs.id)).status);
      const sixth = id ? await share(id, OTHER, randomUUID(), theirs.id) : null;
      if (id) await api("DELETE", `/api/promote/connections/${id}`, OTHER);
      const pass = made.status === 201 && statuses.slice(0, 5).every((s) => s === 201) && statuses[5] === 429 && sixth?.status === 429;
      return { pass, details: [`posts: ${statuses.join(", ")} then ${sixth?.status}`], exchanges: sixth ? [exchange("the sixth post in an hour", sixth, sixth.status === 429)] : [] };
    });

    // ═══ S4-N12 · the copy is data ═══════════════════════════════════════
    await ev.runCase(14, "S4-N12", "copy-is-data", "Staff change Telegram's name in the data; the organiser's panel shows it; non-staff cannot", async () => {
      const list = await api("GET", "/api/promote/admin/connection-platforms", ADMIN);
      copyBefore = (list.json?.data?.platforms ?? []).find((x) => x.platform === "telegram") ?? null;
      if (!copyBefore) return { pass: false, details: [`staff list ${list.status}`] };
      const changed = `Telegram channel (${RUN})`;
      const put = await api("PUT", "/api/promote/admin/connection-platforms/telegram", ADMIN, {
        label: changed, description: copyBefore.description, credentialLabel: copyBefore.credentialLabel,
        targetLabel: copyBefore.targetLabel, helpText: copyBefore.helpText, shareTemplates: copyBefore.shareTemplates, reason: "probe: the copy is data",
      });
      const denied = await api("PUT", "/api/promote/admin/connection-platforms/telegram", ORGANISER, { ...copyBefore, label: "x", reason: "should not work" });
      await sleep(1500);
      const seen = (await board())?.platforms?.find((x) => x.platform === "telegram")?.label;
      const imgs = await ev.shots(ORGANISER, poolPath, { target: '[data-testid="promote-connect-form"]', waitFor: panel });
      return { pass: put.status === 200 && seen === changed && [401, 403].includes(denied.status), imgs,
        details: [`staff save ${put.status}; organiser now sees "${seen}"; organiser's own save ${denied.status}`],
        exchanges: [exchange("staff edit (audited)", put, put.status === 200), exchange("organiser tries to edit", denied, [401, 403].includes(denied.status))] };
    });
    if (copyBefore) {
      await api("PUT", "/api/promote/admin/connection-platforms/telegram", ADMIN, {
        label: copyBefore.label, description: copyBefore.description, credentialLabel: copyBefore.credentialLabel,
        targetLabel: copyBefore.targetLabel, helpText: copyBefore.helpText, shareTemplates: copyBefore.shareTemplates, reason: "probe: restore the copy",
      });
    }

    // ═══ S3 #129 · 320px, and #131 + the safe area under the bottom bar ═
    await flags.set(NAV, true);
    await sleep(6500);
    await ev.runCase(17, "S3-129", "promote-at-320px", "At 320px the Promote and connections cards fit: no horizontal scroll, no card past the edge", async () => {
      const { page } = await ev.openPage(ORGANISER, 320, poolPath, { waitFor: panel });
      let m = {};
      try {
        m = await page.evaluate(() => {
          const cards = [...document.querySelectorAll('[data-testid="promote-place"], [data-testid="promote-connection"], [data-testid="promote-panel"], [data-testid="promote-connections"]')];
          return { scroll: document.documentElement.scrollWidth, width: window.innerWidth, cards: cards.length,
            past: cards.filter((c) => c.getBoundingClientRect().right > window.innerWidth + 0.5).length };
        });
      } finally { await page.close(); }
      const imgs = [];
      for (const target of ['[data-testid="promote-panel"]', panel]) {
        const { page: pg } = await ev.openPage(ORGANISER, 320, poolPath, { waitFor: target });
        try { imgs.push({ label: `320px · ${target}`, buf: await pg.locator(target).first().screenshot(), width: 320 }); } finally { await pg.close(); }
      }
      return { pass: m.scroll <= m.width && m.past === 0 && m.cards > 2, imgs, details: [`scrollWidth ${m.scroll} / ${m.width}; ${m.cards} cards; ${m.past} past the edge`] };
    });

    await ev.runCase(18, "S3-131", "nothing-under-the-bottom-bar", "With the mobile bottom bar on, every Promote control can be scrolled clear of it (390 and 320)", async () => {
      const out = [];
      const imgs = [];
      for (const width of [390, 320]) {
        const { page } = await ev.openPage(ORGANISER, width, poolPath, { waitFor: panel });
        try {
          // ⚠️  IN DOCUMENT COORDINATES, NOT BY SCROLLING. The first version
          //     scrolled each control to the bottom edge and found all 55
          //     "under the bar" — which is where block:"end" puts anything.
          //     The real question is whether the page can scroll far enough
          //     for a control to sit ABOVE the bar: its bottom must be at
          //     most (page height - bar height).
          out.push(await page.evaluate(() => {
            const bar = document.querySelector('[data-testid="mobile-bottom-nav"]');
            const barHeight = bar ? bar.getBoundingClientRect().height : 0;
            const pageHeight = document.documentElement.scrollHeight;
            const controls = [...document.querySelectorAll('[data-testid="promote-panel"] button, [data-testid="promote-panel"] a, [data-testid="promote-connections"] button, [data-testid="promote-connections"] select, [data-testid="promote-connections"] input')]
              .filter((el) => el.offsetParent !== null);
            const hidden = controls.filter((el) => el.getBoundingClientRect().bottom + window.scrollY > pageHeight - barHeight + 0.5).length;
            const spacer = Boolean(document.querySelector('[data-testid="mobile-bottom-nav-spacer"]'));
            window.scrollTo(0, pageHeight);
            return { bar: Boolean(bar && getComputedStyle(bar).display !== "none"), barHeight, controls: controls.length, hidden, spacer };
          }));
          await page.waitForTimeout(600);
          imgs.push({ label: `${width}px · scrolled to the bottom, bar on`, buf: await page.screenshot(), width });
        } finally { await page.close(); }
      }
      const pass = out.every((o) => o.bar && o.controls > 10 && o.hidden === 0);
      return { pass, imgs, details: out.map((o, i) => `${[390, 320][i]}px: bar ${o.bar} (${o.barHeight}px, spacer ${o.spacer}), ${o.controls} controls, ${o.hidden} that can never clear it`) };
    });

    await ev.runCase(19, "S4-N15", "iphone-safe-area", "With an iPhone-sized home-indicator inset, the bar clears it and nothing sits under either", async () => {
      const ctx = await ev.browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await ctx.addCookies(await cookiesFor(BASE, ORGANISER));
      const page = await ctx.newPage();
      let method = "none", m = {};
      try {
        try {
          const cdp = await ctx.newCDPSession(page);
          await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 47, bottom: 34, left: 0, right: 0 } });
          method = "CDP Emulation.setSafeAreaInsetsOverride (top 47, bottom 34)";
        } catch { method = "CSS check only (this Chromium has no safe-area emulation)"; }
        await page.goto(`${BASE}${poolPath}`, { waitUntil: "domcontentloaded", timeout: 120_000 });
        await page.waitForSelector(panel, { timeout: 90_000 });
        m = await page.evaluate(() => {
          const bar = document.querySelector('[data-testid="mobile-bottom-nav"]');
          const cs = bar ? getComputedStyle(bar) : null;
          const br = bar?.getBoundingClientRect();
          const pageHeight = document.documentElement.scrollHeight;
          const last = [...document.querySelectorAll('[data-testid="promote-connections"] button')].pop();
          const lastDocBottom = last ? last.getBoundingClientRect().bottom + window.scrollY : 0;
          window.scrollTo(0, pageHeight);
          return { bar: Boolean(bar), padBottom: cs ? parseFloat(cs.paddingBottom) : 0, barHeight: br?.height ?? 0,
            barBottom: br?.bottom ?? 0, vh: window.innerHeight, lastDocBottom, pageHeight };
        });
        await page.waitForTimeout(600);
        const buf = await page.screenshot();
        const clears = m.lastDocBottom <= m.pageHeight - m.barHeight + 0.5;
        const pass = m.bar && clears && m.barBottom <= m.vh + 0.5 && (method.startsWith("CDP") ? m.padBottom >= 34 : true);
        return { pass, imgs: [{ label: `390x844 · ${method} · scrolled to the bottom`, buf, width: 390 }],
          details: [`method: ${method}`, `bar padding-bottom ${m.padBottom}px (the inset), height ${m.barHeight}px, ends at ${m.barBottom} of ${m.vh}`,
            `last connections control ends at ${Math.round(m.lastDocBottom)} of a ${m.pageHeight}px page: ${clears ? "can be scrolled clear of the bar" : "can NEVER clear the bar"}`] };
      } finally { await ctx.close(); }
    });
    await flags.restore(); // NAV back first; P and C are re-set below
    await flags.set(P, true);
    await flags.set(C, true);
    await settle(true);

    // ═══ F28 · disconnect clears the secret ══════════════════════════════
    await ev.runCase(4, "F28", "disconnect-clears-secret", "Disconnect: the token is deleted and the API can no longer post with it", async () => {
      if (!c1) return { pass: false, details: ["no connection from F27"] };
      const before = secretFiles();
      const d = await api("DELETE", `/api/promote/connections/${c1.id}`, ORGANISER);
      const after = secretFiles();
      const s = await share(c1.id);
      const gone = !conn(await board(), main1);
      const imgs = await ev.shots(ORGANISER, poolPath, { target: panel, waitFor: panel });
      const pass = d.status === 200 && d.json?.data?.secretDeleted === true && s.status === 409 && gone && (before === null || after === before - 1);
      return { pass, imgs, details: [`disconnect ${d.status} secretDeleted=${d.json?.data?.secretDeleted}`, `post afterwards ${s.status} ${s.json?.error?.code}`, `listed: ${!gone}; local files ${before} → ${after}`],
        exchanges: [exchange("disconnect", d, d.status === 200), exchange("post after disconnecting", s, s.status === 409)] };
    });

    // ═══ S4-N13 · flags off ══════════════════════════════════════════════
    await ev.runCase(15, "S4-N13", "flags-off", "Connections off (or Promote off): every route refuses and the panel is gone — but disconnecting still works", async () => {
      const keep = await connectApi(`@pcoff${RUN}`, mint("7"));
      const keepId = keep.json?.data?.connection?.id;
      await flags.set(C, false);
      await sleep(6500);
      const g = await api("GET", "/api/promote/connections", ORGANISER);
      const s = keepId ? await share(keepId) : null;
      const { page } = await ev.openPage(ORGANISER, 1280, poolPath, { waitFor: '[data-testid="promote-panel"]' });
      let panels = 1;
      try { panels = await page.locator(panel).count(); } finally { await page.close(); }
      const imgs = await ev.shots(ORGANISER, poolPath, { target: "main", waitFor: '[data-testid="promote-panel"]' });
      const d = keepId ? await api("DELETE", `/api/promote/connections/${keepId}`, ORGANISER) : null;
      await flags.set(C, true);
      await flags.set(P, false);
      await sleep(6500);
      const g2 = await api("GET", "/api/promote/connections", ORGANISER);
      await flags.set(P, true);
      await sleep(6500);
      const pass = g.status === 403 && s?.status === 403 && panels === 0 && d?.status === 200 && g2.status === 403;
      return { pass, imgs, details: [`child off: GET ${g.status}, share ${s?.status}, panel ${panels}, disconnect ${d?.status}`, `parent off, child on: GET ${g2.status}`],
        exchanges: [exchange("GET with connections off", g, g.status === 403), ...(d ? [exchange("disconnect with connections off", d, d.status === 200)] : [])] };
    });

    // ═══ H35 · Search / Discover unchanged with Promote ON ══════════════
    // ⚠️  ON IS COMPARED WITH OFF ON THE SAME SERVER, NOT ONLY WITH THE FILE.
    //     The golden is recorded on a fresh server; the Promote probes create
    //     BPSC pools, which then (rightly) appear in /search?q=bpsc and
    //     /discover. On 5 Oct both the ON and the OFF run showed the same 19
    //     membership differences — data this run's own probes added, not
    //     anything Promote changed. So the verdict is: switching Promote and
    //     its connections ON adds NO difference beyond what OFF already shows.
    await ev.runCase(20, "H35", "golden-with-promote-on", "Search and Discover answer the same with Promote and connections ON as with them OFF", async () => {
      const golden = (env) => {
        const r = spawnSync(process.execPath, ["scripts/probe-search-discover-golden.mjs", BASE, "--golden", "tests/golden/search-discover.json"], {
          encoding: "utf8", env: { ...process.env, ...env }, timeout: 1_200_000,
        });
        const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
        return {
          status: r.status,
          summary: out.split("\n").find((l) => /identical,/.test(l))?.trim() ?? out.slice(-300),
          diffs: [...out.matchAll(/^\s+DIFF\s+(.+)$/gm)].map((m) => m[1].trim()).sort(),
        };
      };
      const on = golden({ GOLDEN_SWITCHED_ON: `${P},${C}` });
      await flags.set(C, false);
      await flags.set(P, false);
      await sleep(6500);
      const off = golden({});
      await flags.set(P, true);
      await flags.set(C, true);
      await settle(true);
      const onlyOn = on.diffs.filter((d) => !off.diffs.includes(d));
      const pass = [0, 1].includes(on.status) && [0, 1].includes(off.status) && onlyOn.length === 0;
      return { pass, details: [`ON: ${on.summary}`, `OFF: ${off.summary}`, `differences only with Promote ON: ${onlyOn.length}${onlyOn.length ? ` — ${onlyOn.slice(0, 6).join("; ")}` : ""}`,
        `differences in both (pools this run's probes created, not Promote): ${off.diffs.length}`] };
    });

    // ═══ S4-N14 · the token never came back ═════════════════════════════
    await ev.runCase(16, "S4-N14", "token-never-returned", "No API response, browser response or server log line carried a token or its reference", async () => {
      let logHits = 0;
      if (SERVER_LOG && existsSync(SERVER_LOG)) {
        const log = readFileSync(SERVER_LOG, "utf8");
        for (const t of tokens) {
          const half = t.split(":")[1] ?? "";
          if (log.includes(t) || (half.length >= 20 && log.includes(half))) logHits++;
        }
      }
      return { pass: leaks.length === 0 && logHits === 0, details: [`${tokens.length} tokens used`, `leaks in responses: ${leaks.length} ${leaks.slice(0, 5).map((l) => `${l.where}:${l.which}`).join(" | ")}`, `server log: ${SERVER_LOG ? `${logHits} hit(s)` : "not given"}`] };
    });
  } finally {
    if (copyBefore) await api("PUT", "/api/promote/admin/connection-platforms/telegram", ADMIN, {
      label: copyBefore.label, description: copyBefore.description, credentialLabel: copyBefore.credentialLabel,
      targetLabel: copyBefore.targetLabel, helpText: copyBefore.helpText, shareTemplates: copyBefore.shareTemplates, reason: "probe: restore the copy",
    }).catch(() => null);
    // Any connection this run left (a failed case) is disconnected.
    const left = await ev.api("GET", "/api/promote/connections", ORGANISER).catch(() => null);
    for (const c of left?.json?.data?.board?.connections ?? []) if (String(c.target).includes(RUN)) await ev.api("DELETE", `/api/promote/connections/${c.id}`, ORGANISER).catch(() => null);
    const restored = await flags.restore().catch((e) => { console.error(`  ✗ COULD NOT RESTORE FLAGS: ${e.message}`); return []; });
    console.log(`  restored: ${restored.join(", ")}`);
    const summary = await ev.close();
    writeRows(summary.results);
  }
}

function writeRows(results) {
  const status = (r) => (r ? (r.pass ? "PASS" : "FAIL") : "n/a");
  const s4 = [];
  for (const r of results) {
    if (String(r.id).startsWith("S3-")) {
      const id = String(r.id).slice(3);
      s3rows.push({ suite: "S3-campaign-acquisition-138", id, title: titleOf("S3", id) ?? r.title,
        check: `node scripts/probe-promote-connections.mjs {base} — ${r.title}`,
        statusOff: "n/a", statusOn: status(r), result: r.pass ? "pass" : "fail",
        note: `Promote, its connections and the mobile bottom bar ON. ${r.pass ? "" : (r.details ?? []).join(" | ").slice(0, 300)}`.trim() });
      continue;
    }
    s4.push({ suite: "S4-promote-channels-36", id: r.id, title: titleOf("S4", r.id) ?? r.title,
      check: `node scripts/probe-promote-connections.mjs {base} — ${r.title}`,
      statusOff: r.id === "S4-N13" ? status(r) : "n/a", statusOn: status(r), result: r.pass ? "pass" : "fail",
      note: `${r.id.startsWith("S4-N") ? `New scenario: ${r.title}. ` : ""}OFF for every connection case = S4-N13 (both flags, both directions). ${r.pass ? "" : (r.details ?? []).join(" | ").slice(0, 300)}`.trim() });
  }
  const dir = resolve("reports", "owner-suites");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "S4-promote-channels-36-connections.json"), JSON.stringify(s4, null, 2));
  writeFileSync(join(dir, "S3-campaign-acquisition-138-promote-layout.json"), JSON.stringify(s3rows, null, 2));
  console.log(`  rows: ${s4.length} S4, ${s3rows.length} S3`);
}

let code = 0;
try {
  await main();
} catch (e) {
  console.error(`\n  BLOCKED — ${e instanceof CannotRun ? e.message : e?.stack ?? e}\n`);
  code = 2;
}
const sum = existsSync(join(OUT, "summary.json")) ? JSON.parse(readFileSync(join(OUT, "summary.json"), "utf8")) : null;
if (sum) console.log(`\n  ${sum.passed} passed, ${sum.failed} failed · evidence in ${OUT}\n`);
process.exit(code || (sum?.failed ? 1 : 0));
