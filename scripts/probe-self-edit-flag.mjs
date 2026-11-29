/**
 * Does `enableFullSelfEditing` gate post-acceptance campaign edits, and does
 * the per-user list behave the way 125/169 promise?
 *
 * Ravi originated campaign …0003, which is `mentor_accepted`, so editing it is
 * refused today with CAMPAIGN_CLOSED.
 */
const B = process.env.PROBE_BASE ?? "http://127.0.0.1:3100";
const CAMPAIGN = "22222222-2222-4222-8222-000000000003";
const KEY = "enableFullSelfEditing";
const CACHE_WAIT = 6500; // past the 5s flag cache

const signIn = async (as) => {
  const r = await fetch(`${B}/api/dev/mock-signin`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ as }),
  });
  return (r.headers.getSetCookie?.() ?? []).map((l) => l.split(";")[0]).join("; ");
};

const adminCookie = await signIn("admin");
const raviCookie = await signIn("learner");

const tryEdit = async (label) => {
  const res = await fetch(`${B}/api/campaigns/${CAMPAIGN}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", cookie: raviCookie },
    body: JSON.stringify({ title: `Ravi edit ${Date.now() % 100000}`, description: "probe" }),
  });
  const j = await res.json().catch(() => ({}));
  const verdict = j.ok ? "ALLOWED" : `refused (${j.error?.code ?? res.status})`;
  console.log(`    ${label.padEnd(44)} ${verdict}`);
  return j.ok === true;
};

/** `admin_set_flag_user_overrides` via POST /api/admin/flags. */
const setOverride = async (action) => {
  const r = await fetch(`${B}/api/admin/flags`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: adminCookie },
    body: JSON.stringify({
      key: KEY,
      identifiers: ["ravi"], // username — the same handle every person-picker uses
      action,
      reason: `probe the self-edit grant: ${action}`,
    }),
  });
  const j = await r.json().catch(() => ({}));
  return `${r.status} ${j.ok ? JSON.stringify(j.data) : (j.error?.code ?? "") + " " + (j.error?.message ?? "").slice(0, 70)}`;
};

const setRollout = async (rollout) => {
  const r = await fetch(`${B}/api/admin/flags`, {
    method: "PATCH",
    headers: { "content-type": "application/json", cookie: adminCookie },
    // `setFlagRolloutSchema` is `{key, rollout, reason}` — no `scope`. The
    // PATCH handler branches on `"rollout" in body`, before `audience`.
    body: JSON.stringify({ key: KEY, rollout, reason: `probe rollout ${rollout}` }),
  });
  const j = await r.json().catch(() => ({}));
  return `${r.status} ${j.ok ? "ok" : (j.error?.code ?? "") + " " + (j.error?.message ?? "").slice(0, 70)}`;
};

console.log(`\n  1. baseline — flag exists, nobody listed`);
await tryEdit("edit a mentor_accepted group");

console.log(`\n  2. add Ravi to the list (action=set_on)`);
console.log(`    ${await setOverride("set_on")}`);
await new Promise((r) => setTimeout(r, CACHE_WAIT));
await tryEdit("edit as a listed user");

console.log(`\n  3. kill switch — rollout='none' must beat the list`);
console.log(`    ${await setRollout("none")}`);
await new Promise((r) => setTimeout(r, CACHE_WAIT));
await tryEdit("edit with rollout=none");

console.log(`\n  4. back to 'listed', then exclude Ravi (action=set_off)`);
console.log(`    ${await setRollout("listed")}`);
console.log(`    ${await setOverride("set_off")}`);
await new Promise((r) => setTimeout(r, CACHE_WAIT));
await tryEdit("edit as an excluded user");

console.log(`\n  5. clear the override, leaving the list empty again`);
console.log(`    ${await setOverride("clear")}`);
await new Promise((r) => setTimeout(r, CACHE_WAIT));
await tryEdit("edit with an empty list");
