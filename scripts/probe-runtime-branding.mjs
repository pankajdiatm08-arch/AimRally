/**
 * Runtime brand and theme (177), driven over HTTP against real Postgres.
 *
 * ⚠️  WHY THIS EXISTS WHEN THERE ARE ALREADY 28 UNIT TESTS.
 *
 *     The unit tests prove the validator and the CSS emitter. They cannot
 *     prove that `admin_set_branding` RUNS — plpgsql only resolves a statement
 *     when that statement executes, and `create function` never resolves
 *     identifiers. That gap has shipped five broken functions in this repo
 *     (164, 065, 117, 060, 125), and 173 was the one caught by exactly this
 *     technique: driving the admin API over HTTP as a real admin.
 *
 *     It also proves the two things no unit test can see: that the flag
 *     actually gates what RENDERS, and that a change reaches the page.
 *
 * Usage: node scripts/probe-runtime-branding.mjs   (needs a dev server)
 */
import { compiledBrand } from "./lib/compiled-brand.mjs";

// The property is "some brand name renders, never nameless". The name is read
// from the config the product uses, not restated. Runs under tsx (brand.ts is TS).
const COMPILED_NAME = (await compiledBrand()).name;

const B = process.env.BASE_URL ?? "http://localhost:3000";

let pass = 0;
let fail = 0;
const check = (label, condition, detail = "") => {
  if (condition) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`); }
};

const signIn = async (as) => {
  const r = await fetch(`${B}/api/dev/mock-signin`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ as }),
  });
  return (r.headers.getSetCookie?.() ?? []).map((l) => l.split(";")[0]).join("; ");
};

const patch = async (cookie, body) => {
  const r = await fetch(`${B}/api/admin/branding`, {
    method: "PATCH",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
};

const getBranding = async (cookie) => {
  const r = await fetch(`${B}/api/admin/branding`, { headers: { cookie } });
  return { status: r.status, json: await r.json().catch(() => null) };
};

/**
 * Toggle a flag properly. Three separate mistakes are possible here and the
 * first version of this probe made all three.
 *
 *  1. `/api/admin/flags` PATCH requires `scope`. Without it every call answered
 *     422 `{"field":"scope"}` and the probe silently toggled NOTHING, then
 *     reported the resulting state as if it had caused it.
 *  2. The switch is `rollout`, not `enabled` — `enabled` is derived by a
 *     trigger (125), so writing it is at best a no-op.
 *  3. Audiences must be opened too. Migration 178 sets `learner_enabled`,
 *     `mentor_enabled` and `anonymous_enabled` to an explicit `false` for this
 *     flag, and `false` does NOT inherit the master. A probe that sets only
 *     the master is asserting against a door it never opened — the exact trap
 *     CLAUDE.md warns about.
 */
const setFlag = async (cookie, key, on) => {
  const send = (body) => fetch(`${B}/api/admin/flags`, {
    method: "PATCH",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ ...body, key, reason: "probe-runtime-branding" }),
  }).then((r) => r.status);

  const statuses = [await send({ rollout: on ? "all" : "none" })];
  for (const audience of ["learner", "mentor", "anonymous"]) {
    statuses.push(await send({ audience, enabled: on }));
  }
  const bad = statuses.filter((s) => s !== 200);
  if (bad.length > 0) throw new Error(`flag toggle failed with ${statuses.join(",")}`);
};

const REASON = "probe: verifying runtime branding end to end";
const TEST_NAME = "ProbeBrandZeta";

const admin = await signIn("admin");
const learner = await signIn("learner");

console.log("\n1. Authorisation");
{
  const anon = await getBranding("");
  check("anonymous cannot read the console API", anon.status === 401 || anon.status === 403,
    `got ${anon.status}`);

  const asLearner = await patch(learner, { key: "brand.name", value: "Hijacked", reason: REASON });
  check("a learner cannot change the brand", asLearner.status === 401 || asLearner.status === 403,
    `got ${asLearner.status}`);

  const asAdmin = await getBranding(admin);
  check("a platform admin can read it", asAdmin.status === 200, `got ${asAdmin.status}`);
}

console.log("\n2. The function actually runs (not just applies)");
{
  const res = await patch(admin, { key: "brand.name", value: TEST_NAME, reason: REASON });
  check("admin_set_branding returns 200", res.status === 200,
    `got ${res.status} ${JSON.stringify(res.json?.error ?? {})}`);

  const read = await getBranding(admin);
  check("the value round-trips through Postgres", read.json?.data?.values?.["brand.name"] === TEST_NAME,
    JSON.stringify(read.json?.data?.values ?? {}));
}

console.log("\n3. Validation refuses what it must");
{
  const cases = [
    ["a CSS injection in a theme token", { key: "theme.primary", value: "0 0% 0%}</style><script>alert(1)</script>" }],
    ["a hex colour", { key: "theme.primary", value: "#4f46e5" }],
    ["an out-of-range channel", { key: "theme.primary", value: "999 999% 999%" }],
    ["a URL as the logo", { key: "brand.logoPath", value: "https://evil.test/logo.svg" }],
    ["a path traversal", { key: "brand.logoPath", value: "branding/../../secret.png" }],
    ["an unknown key", { key: "theme.evil", value: "0 0% 0%" }],
    ["a name over 40 characters", { key: "brand.name", value: "x".repeat(41) }],
  ];
  for (const [label, body] of cases) {
    const res = await patch(admin, { ...body, reason: REASON });
    check(`refuses ${label}`, res.status === 422, `got ${res.status}`);
  }

  const noReason = await patch(admin, { key: "brand.slogan", value: "Fine slogan", reason: "" });
  check("refuses a change with no audit reason", noReason.status === 422, `got ${noReason.status}`);
}

console.log("\n4. The flag ships OFF (regression guard for 178)");
{
  /**
   * 177 wrote `enabled = false, rollout = 'all'` and got a flag that was ON:
   * `sync_flag_rollout` derives `enabled` from `rollout` on INSERT too, so the
   * `false` was discarded. Nothing looked wrong, because the branding table
   * seeds empty — an enabled flag over zero rows still renders the compiled
   * brand. This asserts the corrected default from a fresh boot.
   */
  const res = await fetch(`${B}/api/config`);
  const json = await res.json().catch(() => null);
  check("enableRuntimeBranding is off for an anonymous visitor",
    json?.data?.flags?.enableRuntimeBranding !== true,
    `/api/config says ${json?.data?.flags?.enableRuntimeBranding}`);
}

console.log("\n5. The flag gates what RENDERS, not what is stored");
{
  /**
   * ⚠️  THE THEME VALUE IS STORED *BEFORE* THE FLAG-OFF ASSERTIONS, AND THAT
   *     ORDERING IS THE WHOLE POINT.
   *
   *     The first version of this probe checked "injects no style block" while
   *     no theme key had ever been set. There was nothing to inject, so it
   *     passed with the flag on, off, or missing entirely — it proved nothing
   *     about the gate. A suppression test needs something real to suppress.
   */
  await patch(admin, { key: "theme.primary", value: "120 50% 40%", reason: REASON });
  await setFlag(admin, "enableRuntimeBranding", false);

  const off = await fetch(`${B}/`).then((r) => r.text());
  check("with the flag OFF the page does not show the new name", !off.includes(TEST_NAME));
  check("…and shows the compiled brand instead", COMPILED_NAME.length > 0 && off.includes(COMPILED_NAME));
  check("…and suppresses a theme override that IS stored", !off.includes(":root:not(.dark)"));

  const stillStored = await getBranding(admin);
  check("…while the stored values survive the flag being off",
    stillStored.json?.data?.values?.["brand.name"] === TEST_NAME
    && stillStored.json?.data?.values?.["theme.primary"] === "120 50% 40%",
    JSON.stringify(stillStored.json?.data?.values ?? {}));

  await setFlag(admin, "enableRuntimeBranding", true);
  const on = await fetch(`${B}/`).then((r) => r.text());
  check("with the flag ON the page shows the new name", on.includes(TEST_NAME));
}

console.log("\n6. Theme tokens reach the document, scoped to light mode");
{
  const html = await fetch(`${B}/`).then((r) => r.text());
  check("the style block is present", html.includes(":root:not(.dark)"));
  check("the primary token is emitted", html.includes("--primary:120 50% 40%"));
  check("the focus ring follows it", html.includes("--ring:120 50% 40%"));
  check("it does NOT emit a bare :root, which would clobber dark mode",
    !/<style[^>]*>:root\{/.test(html));
}

console.log("\n7. Clearing falls back to the compiled default");
{
  const cleared = await patch(admin, { key: "brand.name", value: null, reason: REASON });
  check("clearing returns 200", cleared.status === 200, `got ${cleared.status}`);
  check("…and reports it as cleared", cleared.json?.data?.cleared === true);

  const read = await getBranding(admin);
  check("…the row is gone, not blanked", !("brand.name" in (read.json?.data?.values ?? {})));

  const html = await fetch(`${B}/`).then((r) => r.text());
  check("…and the page is branded again, never nameless", COMPILED_NAME.length > 0 && html.includes(COMPILED_NAME));
  check("…with the probe name gone", !html.includes(TEST_NAME));
}

console.log("\n8. Every change wrote an audit row (rule 6)");
{
  const res = await fetch(`${B}/api/admin/audit?action=branding.updated&limit=50`, { headers: { cookie: admin } });
  const json = await res.json().catch(() => null);
  const rows = json?.data?.rows ?? json?.data?.entries ?? json?.data ?? [];
  const list = Array.isArray(rows) ? rows : [];
  check("branding.updated rows exist", list.length > 0, `endpoint gave ${res.status}, ${list.length} rows`);
  check("…and carry the reason", list.some((r) => String(r.reason ?? "").includes("probe")),
    "no row carried the probe reason");
}

// Leave the environment as it was found: theme cleared, flag off.
await patch(admin, { key: "theme.primary", value: null, reason: "probe cleanup" });
await setFlag(admin, "enableRuntimeBranding", false);

console.log(`\n${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
