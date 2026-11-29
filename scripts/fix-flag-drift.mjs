#!/usr/bin/env node
/**
 * Bring the three drifted flags in this checkout's data into line with the
 * seed's intent.
 *
 * ⚠️  SURGICAL, NOT `mock:reset`. A reset would also discard every runtime
 *     row — enrolments, orders, questions, anything created while using the
 *     app. Only three flags disagree, so only three are changed. Each goes
 *     through the real admin endpoint, so each writes an audit row exactly
 *     as an operator flipping it would.
 *
 * Usage: node scripts/fix-flag-drift.mjs [baseURL]
 */
const BASE = process.argv[2] ?? "http://127.0.0.1:3100";

/** The three from `flag-drift.mjs`: seed says ON, data says OFF. */
const KEYS = [
  "enablePhoneOtpLogin",     // the only sign-up route that works offline
  "enableSessionQuestions",  // ask the partner before and during a class
  "enablePreJoinQuestions",  // ask before committing to a seat
];

const signIn = await fetch(`${BASE}/api/dev/mock-signin`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ as: "admin" }),
});
if (!signIn.ok) {
  console.error(`admin sign-in failed: ${signIn.status}`);
  process.exit(1);
}
const cookie = (signIn.headers.getSetCookie?.() ?? []).join("; ");

for (const key of KEYS) {
  const res = await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({
      scope: "flag",
      key,
      enabled: true,
      reason: "aligning this checkout's data with the seeded default (flag drift)",
    }),
  });
  const body = await res.json().catch(() => ({}));
  console.log(`${key.padEnd(26)} → ${res.status} ok=${body.ok} ${body.error?.message ?? ""}`);
}

console.log("\nwaiting out the 30s config cache before re-checking…");
await new Promise((r) => setTimeout(r, 32_000));

const cfg = await (await fetch(`${BASE}/api/config`)).json();
console.log("\nnow resolving to (anonymous):");
for (const key of KEYS) {
  console.log(`  ${key.padEnd(26)} ${cfg.data?.flags?.[key]}`);
}
