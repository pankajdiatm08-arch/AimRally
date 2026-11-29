#!/usr/bin/env node
/**
 * DOES THE META REFUND SWITCH ACTUALLY TURN OFF EVERY KIND OF REFUND?
 *
 * The design asked for: meta off → all refund types off; meta on → each type
 * independently switchable. 160 implemented that on `flag_chain_on_for_user`,
 * which nothing calls; the product reads `feature_flags_for_current_user`,
 * which resolved each flag alone. 164 moves the chain into the reader.
 *
 * This asserts it through `/api/config` — the same payload the pages read —
 * because the previous version of this guarantee passed a unit test at the
 * wrong entry point and was still not in effect.
 *
 * WRITES flag state. Snapshot first.
 */
const BASE = process.argv[2] ?? process.env.BASE_URL ?? "http://127.0.0.1:3000";

const CHILDREN = [
  "enableNonDeliveryRefunds",
  "enableLearnerWithdrawalRefunds",
  "enablePartnerInitiatedRefunds",
  "enableInstitutionInitiatedRefunds",
  "enablePartnerRefundRuleSetting",
  "enableInstitutionRefundRuleSetting",
  "enableStoreCreditRail",
];

let bad = 0;
const check = (label, pass, detail) => {
  console.log(`  ${pass ? "PASS" : "FAIL"} ${label}${detail ? ` - ${detail}` : ""}`);
  if (!pass) bad++;
};

async function cookieFor(as) {
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ as }),
  });
  return (r.headers.getSetCookie?.() ?? []).join("; ");
}

async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const r = await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({ scope: "flag", key, enabled: on, reason: `hierarchy probe: ${key}` }),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error(`could not set ${key}: ${j.error?.code} ${j.error?.message}`);
}

/**
 * ⚠️  TWO ENDPOINTS, BECAUSE THEY ANSWER DIFFERENT QUESTIONS.
 *
 *     `/api/config` is the payload every page reads — it carries the resolved
 *     booleans and DELIBERATELY no sources. Explaining our own configuration
 *     to an anonymous caller is not something a public endpoint should do.
 *
 *     `/api/admin/flags` is staff-only and now returns the effective
 *     resolution beside the stored row, which is where `parent_off` is
 *     observable. A first run of this probe read sources off `/api/config`,
 *     got `undefined` for all seven, and reported a failure of the feature
 *     rather than of the probe.
 */
async function config(as = "learner") {
  const cookie = await cookieFor(as);
  const r = await fetch(`${BASE}/api/config`, { headers: { cookie } });
  const j = await r.json().catch(() => ({}));
  return { flags: j.data?.flags ?? {} };
}

async function adminSources() {
  const cookie = await cookieFor("admin");
  const r = await fetch(`${BASE}/api/admin/flags`, { headers: { cookie } });
  const j = await r.json().catch(() => ({}));
  const effective = j.data?.effective ?? [];
  return {
    sources: Object.fromEntries(effective.map((e) => [e.key, e.source])),
    stored: Object.fromEntries((j.data?.flags ?? []).map((f) => [f.key, f])),
  };
}

/** Poll rather than sleep: `flags.ts` caches for 5s. */
async function settle(key, expected, timeoutMs = 30_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const { flags } = await config("admin");
    if (flags[key] === expected) return true;
    await new Promise((r) => setTimeout(r, 800));
  }
  return false;
}

console.log(`\nRefund flag hierarchy - ${BASE}\n`);

// ── Switch every child ON, so the only thing that can turn them off is the parent
for (const key of CHILDREN) await setFlag(key, true);
await setFlag("enableRefunds", true);
if (!(await settle("enableStoreCreditRail", true))) {
  console.log("  SKIP  children would not settle on");
  process.exit(1);
}

console.log("Meta ON, all seven children ON:");
{
  const { flags } = await config();
  for (const key of CHILDREN) check(`${key} reads on`, flags[key] === true, `${flags[key]}`);
}

// ── The whole point ─────────────────────────────────────────────────────
await setFlag("enableRefunds", false);
if (!(await settle("enableRefunds", false))) {
  console.log("  FAIL  the meta switch would not settle off");
  process.exit(1);
}

console.log("\nMeta OFF - every child must follow, without being touched:");
{
  const { flags } = await config();
  const { sources, stored } = await adminSources();
  check("the meta switch itself is off", flags.enableRefunds === false);
  for (const key of CHILDREN) {
    check(
      `${key} is suppressed`,
      flags[key] === false,
      flags[key] === false ? `source = ${sources[key]}` : "STILL ON - the hierarchy is not in effect"
    );
  }

  // The source is what tells an admin WHICH switch to change.
  const named = CHILDREN.filter((k) => sources[k] === "parent_off").length;
  check(
    "the admin payload says a parent decided",
    named === CHILDREN.length,
    `${named}/${CHILDREN.length} report parent_off`
  );

  /**
   * ⚠️  THE CONSOLE MUST BE ABLE TO NAME THE PARENT. Without `parentKey` on
   *     the row the badge can say "suppressed" and not by what, which sends
   *     an operator hunting through 188 flags for the one that did it.
   */
  const withParent = CHILDREN.filter((k) => stored[k]?.parentKey === "enableRefunds").length;
  check(
    "each row carries its parent so the console can name it",
    withParent === CHILDREN.length,
    `${withParent}/${CHILDREN.length} carry parentKey`
  );

  // And the stored row genuinely still says on — that disagreement is the
  // whole reason the console needs the badge.
  const storedOn = CHILDREN.filter((k) => stored[k]?.enabled === true).length;
  check(
    "the stored rows are untouched",
    storedOn === CHILDREN.length,
    `${storedOn}/${CHILDREN.length} still stored as enabled - suppression must not rewrite them`
  );
}

// ── Independence: meta back on, one child off, the rest unaffected ──────
await setFlag("enableRefunds", true);
await settle("enableRefunds", true);
await setFlag("enablePartnerInitiatedRefunds", false);
await settle("enablePartnerInitiatedRefunds", false);

console.log("\nMeta ON, one child OFF - the others are independent:");
{
  const { flags } = await config();
  check("the switched-off child is off", flags.enablePartnerInitiatedRefunds === false);
  for (const key of CHILDREN.filter((k) => k !== "enablePartnerInitiatedRefunds")) {
    check(`${key} is unaffected`, flags[key] === true, `${flags[key]}`);
  }
}

// ── A parent that is on must not promote ───────────────────────────────
console.log("\nSuppression only:");
{
  const { flags } = await config();
  const { sources } = await adminSources();
  check(
    "an off child stays off under an on parent",
    flags.enablePartnerInitiatedRefunds === false && sources.enablePartnerInitiatedRefunds !== "parent_off",
    `source = ${sources.enablePartnerInitiatedRefunds}`
  );
}

console.log(`\n${bad === 0 ? "all checks passed" : `${bad} check(s) failed`}\n`);
process.exit(bad === 0 ? 0 : 1);
