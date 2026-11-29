/**
 * Lifecycle: one browser per worker, one context per scenario, and a teardown
 * that copes with the schema's real foreign keys.
 *
 * A fresh context per scenario is what makes the cookie assertions meaningful —
 * a shared context would carry a previous scenario's session or forged cookie
 * into the next one.
 */
import {
  After,
  AfterAll,
  Before,
  BeforeAll,
  Status,
  setDefaultTimeout,
  type ITestCaseHookParameter,
} from "@cucumber/cucumber";
import { chromium, type Browser } from "@playwright/test";
import { assertNotProduction, env } from "./env";
import * as db from "./db";
import { MentorPoolWorld } from "./world";

// Supabase round-trips plus a browser: 60s is generous but not infinite.
setDefaultTimeout(60_000);

let browser: Browser | undefined;

function requireBrowser(): Browser {
  if (!browser) throw new Error("[hooks] browser was not launched");
  return browser;
}

BeforeAll(async function () {
  assertNotProduction();
  await preflight();
  browser = await chromium.launch({ headless: env.headless, slowMo: env.slowMo });
});

AfterAll(async function () {
  await browser?.close();
  browser = undefined;
});

Before(async function (this: MentorPoolWorld) {
  const context = await requireBrowser().newContext({
    baseURL: env.baseUrl,
    viewport: { width: 1280, height: 800 },
    // Pinned so steps asserting on rendered times are deterministic; the app
    // detects the browser zone during learner registration.
    timezoneId: process.env.E2E_TIMEZONE?.trim() || "Asia/Kolkata",
    locale: "en-IN",
  });
  await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
  this.attachContext(context, await context.newPage());
});

After(async function (this: MentorPoolWorld, scenario: ITestCaseHookParameter) {
  const failed = scenario.result?.status === Status.FAILED;

  if (this.hasContext) {
    if (failed) await attachFailureEvidence(this, scenario);
    await this.context.tracing.stop(
      failed ? { path: tracePath(scenario) } : undefined
    );
  }

  // Teardown runs even after a failure: leaked users and a flipped flag would
  // poison every later scenario. Its own errors are reported, never thrown —
  // a cleanup problem must not overwrite the scenario's real verdict.
  try {
    await teardown(this);
  } catch (error) {
    process.stderr.write(`[hooks] teardown error: ${describe(error)}\n`);
  }

  if (this.hasContext) await this.context.close();
});

/* ── preflight ──────────────────────────────────────────────────────── */

/**
 * Fail early and specifically. "Connection refused" on step 4 of scenario 6 is
 * a worse message than this one, delivered before the browser even launches.
 */
async function preflight(): Promise<void> {
  const healthUrl = new URL("/api/health", env.baseUrl).toString();

  let payload: { ok?: boolean; data?: { dbConfigured?: boolean } };
  try {
    const response = await fetch(healthUrl);
    payload = (await response.json()) as typeof payload;
  } catch (error) {
    throw new Error(
      `Cannot reach the app at ${env.baseUrl} (${describe(error)}).\n` +
        `Start it with \`npm run dev\` and re-run, or set E2E_BASE_URL.`
    );
  }

  if (payload.data?.dbConfigured !== true) {
    throw new Error(
      `${env.baseUrl} is running without Supabase configuration.\n` +
        `/api/health reports dbConfigured: false, so every authenticated ` +
        `scenario would fail. Set the Supabase keys in .env.local and restart.`
    );
  }

  await warmRoutes();
}

/**
 * ⚠️  COMPILE THE PAGES BEFORE THE CLOCK STARTS, OR THE FIRST SCENARIO PAYS
 *     FOR IT AND LOOKS LIKE A HANG.
 *
 *     `npm run dev` compiles a route on first request. On `pglite` that is
 *     slow enough to matter: `/admin/flags` took over 60 seconds cold and the
 *     scenario died on cucumber's own default timeout —
 *
 *         Error: function timed out, ensure the promise resolves within
 *                60000 milliseconds
 *
 *     — which says nothing about a compile, and reads as a hung page or a
 *     deadlocked query. Warm, the same page renders in **2.5 seconds** with
 *     all 14 flag rows. There was never a product defect here.
 *
 *     Deliberately best-effort: a warm request that 404s or 403s has still
 *     done its job (the module is compiled), and a route that genuinely
 *     cannot render should fail inside the scenario that cares about it, with
 *     that scenario's own message — not here, as a confusing preflight error.
 */
async function warmRoutes(): Promise<void> {
  const paths = ["/", "/login", "/discover", "/admin/flags", "/api/me", "/api/config"];
  await Promise.all(
    paths.map((path) =>
      fetch(new URL(path, env.baseUrl).toString(), { cache: "no-store" }).catch(() => undefined),
    ),
  );

  /**
   * ⚠️  PREFLIGHT GOES OVER HTTP ON A LOCAL DRIVER, NOT THROUGH THE SDK.
   *
   *     `db.getVertical()` builds a Supabase client, which threw
   *     `supabaseUrl is required` the moment the suite was pointed at
   *     `DB_DRIVER=mock` — and it threw from a BeforeAll hook, so the whole
   *     run died before any scenario started.
   *
   *     The check itself is right and worth keeping: a suite that runs
   *     against a database with no verticals reports a wall of unexplained
   *     failures. But "is the app's schema populated" is answerable from
   *     the app's own `/api/config`, and on a local driver the test process
   *     cannot reach the database directly anyway — the mock store lives
   *     inside the SERVER process, not this one.
   *
   *     So: HTTP locally, SDK against a real project. Same assertion,
   *     reachable in both.
   */
  if (env.driver === "supabase") {
    const gate = await db.getVertical("gate");
    if (!gate) {
      throw new Error(
        "The 'gate' vertical is missing from the database.\n" +
          "Apply the migrations to this project before running the suite " +
          "(npm run verify:migrations checks them structurally first)."
      );
    }
    return;
  }

  const configRes = await fetch(`${env.baseUrl}/api/config`, { cache: "no-store" });
  const config = await configRes.json().catch(() => ({}));
  const verticals: unknown[] = config?.data?.verticals ?? [];
  if (!Array.isArray(verticals) || verticals.length === 0) {
    throw new Error(
      `${env.baseUrl}/api/config reports no verticals on DB_DRIVER=${env.driver}.\n` +
        "Every authenticated scenario would fail. Check the app booted with " +
        "its seed data (mock-data/ for `mock`, PGLITE_SEED_CSV=1 for `pglite`)."
    );
  }
}

/* ── failure evidence ───────────────────────────────────────────────── */

async function attachFailureEvidence(
  world: MentorPoolWorld,
  scenario: ITestCaseHookParameter
): Promise<void> {
  try {
    await world.attach(await world.page.screenshot({ fullPage: true }), "image/png");
    const notes = [
      `scenario: ${scenario.pickle.name}`,
      `url: ${world.page.url()}`,
      `actor: ${world.actor?.email ?? "(none)"}`,
      world.response
        ? `last response: ${world.response.status} ${JSON.stringify(world.response.body)}`
        : "last response: (none)",
      `trace: ${tracePath(scenario)}`,
    ];
    await world.attach(notes.join("\n"), "text/plain");
  } catch (error) {
    process.stderr.write(`[hooks] could not attach failure evidence: ${describe(error)}\n`);
  }
}

function tracePath(scenario: ITestCaseHookParameter): string {
  const slug = scenario.pickle.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase().slice(0, 80);
  return `test-results/traces/${slug}-${scenario.testCaseStartedId.slice(0, 8)}.zip`;
}

/* ── teardown ───────────────────────────────────────────────────────── */

/**
 * Order matters, and it is dictated by foreign keys:
 *
 *   1. verticals and flags first — restoring a flag also clears updated_by,
 *      which otherwise pins the admin actor in place.
 *   2. flag_audit rows next (no append-only trigger, so they are removable).
 *   3. admin_profiles and memberships that name a created user as granted_by.
 *   4. users last, newest first.
 *
 * audit_log.actor_id references profiles(id) with no ON DELETE clause, and
 * audit_log is append-only by trigger, so any actor that produced an audit row
 * cannot be deleted at all. Those users are reported and left behind; their
 * addresses are unique per run, so nothing collides.
 */
async function teardown(world: MentorPoolWorld): Promise<void> {
  for (const [key, enabled] of world.verticalsToRestore) {
    await db.setVerticalEnabled(key, enabled);
  }
  for (const [key, enabled] of world.flagsToRestore) {
    await db.restoreFlag(key, enabled);
  }

  const userIds = [...world.createdUserIds];
  if (userIds.length === 0) return;

  await db.deleteFlagAuditFor(userIds);
  await db.deleteAdminProfiles(userIds);
  await db.deleteMembershipsGrantedBy(userIds);

  const retained: string[] = [];
  for (const userId of [...userIds].reverse()) {
    try {
      await db.deleteAuthUser(userId);
    } catch {
      retained.push(userId);
    }
  }

  for (const domain of world.createdAdminDomains) {
    // Only removable once no retained admin still needs the allowlist entry.
    if (retained.length === 0) await db.deleteAdminEmailDomain(domain);
  }

  if (retained.length > 0) {
    process.stdout.write(
      `[teardown] retained ${retained.length} user(s) referenced by append-only ` +
        `audit rows: ${retained.join(", ")}\n`
    );
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
