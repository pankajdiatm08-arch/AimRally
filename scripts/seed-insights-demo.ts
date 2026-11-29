/**
 * 246 — A SCRATCH COPY OF mock-data/ WITH THE PROMOTE INSIGHTS SCENARIO IN IT
 *
 * For photographing the real organiser panel with a full funnel: payments, a
 * refund, attendance, a certificate, a repeat buyer and partner applications —
 * none of which a dev server can create through its own routes. The rows are
 * `fixture246.testkit.ts`, the same scenario `promoteInsights.test.ts` proves
 * on real Postgres and proves the mock equal to.
 *
 * ⚠️  NEVER WRITES mock-data/. It copies it to <dir> and writes there only;
 *     point a mock-driver server at it with MOCK_DATA_DIR=<dir>.
 *
 *   npx tsx scripts/seed-insights-demo.ts <dir> [--organiser rahul]
 *
 * Both Promote flags are switched on IN THE COPY, for every audience, and
 * the facts are saved through `promote_admin_save_place_facts` as the staff
 * persona, so the write path (and its audit rows) are part of the demo too.
 */
import { cpSync, existsSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const argv = process.argv.slice(2);
const target = argv.find((a) => !a.startsWith("--"));
if (!target) {
  console.error("usage: npx tsx scripts/seed-insights-demo.ts <dir> [--organiser rahul]");
  process.exit(2);
}
const dir = resolve(target);
const source = resolve("mock-data");
if (dir === source) {
  console.error("✗ refusing to write into mock-data/ itself");
  process.exit(2);
}
const organiserName = argv.includes("--organiser") ? argv[argv.indexOf("--organiser") + 1] : "rahul";

async function main(): Promise<number> {
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  cpSync(source, dir, { recursive: true });
  process.env.MOCK_DATA_DIR = dir;

  // The app's own instance: importing it loads every table from MOCK_DATA_DIR.
  const { mockStore } = await import("../src/lib/db/mock/store");
  const { callRpc } = await import("../src/lib/db/mock/rpc");
  const { fixture246, EXPECTED_246 } = await import("../src/lib/promote/insights/fixture246.testkit");

  const store = mockStore;
  const organiser = store.rows("profiles").find((p) => p.username === organiserName);
  if (!organiser) {
    console.error(`✗ no persona "${organiserName}" in mock-data/profiles.csv`);
    process.exit(2);
  }
  const staff = store
    .rows("admin_profiles")
    .find((a) => {
      const scopes = Array.isArray(a.scopes) ? a.scopes.map(String) : String(a.scopes ?? "");
      return scopes.includes("platform") && store.rows("role_memberships").some((m) => m.user_id === a.user_id && m.role === "admin" && m.status === "active");
    });
  if (!staff) {
    console.error("✗ no admin with the platform scope in mock-data");
    process.exit(2);
  }

  const F = fixture246({ track: "bpsc", organiser: String(organiser.id), now: Date.now() });
  if (store.rows("campaigns").some((c) => c.id === F.POOL)) {
    console.error("✗ the scenario is already in this copy");
    process.exit(2);
  }
  F.intoMock(store);

  for (const key of ["enablePromoteChannels", "enablePromoteInsights"]) {
    const flags = store.rows("feature_flags");
    const on = { rollout: "all", enabled: true, learner_enabled: true, mentor_enabled: true, anonymous_enabled: true };
    const row = flags.find((f) => f.key === key);
    if (row) Object.assign(row, on);
    else flags.push({ key, ...on });
  }

  for (const p of F.places) {
    const out = await callRpc(store, "promote_admin_save_place_facts", F.factsArgs(p), String(staff.user_id));
    if (out.error) {
      console.error(`✗ facts for ${p.name}: ${out.error.message}`);
      process.exit(1);
    }
  }

  for (const table of [
    "profiles", "role_memberships", "campaigns", "sessions", "promotion_channels", "promotion_visits", "campaign_members",
    "payment_orders", "session_participants", "live_attendance", "certificates", "verification_submissions", "feature_flags",
  ]) {
    store.persist(table);
  }

  // Read it back through the organiser's own call: the copy must say what the test proves.
  const check = await callRpc(store, "promote_insights", { p_campaign_id: F.POOL }, String(organiser.id));
  const funnel = ((check.data as { funnel?: Array<Record<string, unknown>> } | null)?.funnel ?? []);
  const tg = funnel.find((r) => r.ref === F.ref(F.P.TG));
  const ok = !check.error && tg?.joins === EXPECTED_246.tg.joins && tg?.healthy === EXPECTED_246.tg.healthy && tg?.paid === EXPECTED_246.tg.paid;
  console.log(JSON.stringify({ dir, pool: F.POOL, organiser: organiserName, staff: staff.user_id, places: F.places.length, readBack: ok ? "matches EXPECTED_246" : check.error?.message ?? tg }));
  return ok ? 0 : 1;
}

main().then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
