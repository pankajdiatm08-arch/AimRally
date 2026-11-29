#!/usr/bin/env node
/**
 * Restore one demo session to its seeded values after exploratory testing
 * mutated it.
 *
 * ⚠️  NODE, NOT POWERSHELL. Two separate attempts to do this from a shell
 *     mangled the em-dash in "answer structure — free walkthrough": once to
 *     `â€"` and once to `â`. PowerShell's string-to-bytes path does not
 *     reliably emit UTF-8 for non-ASCII here, and a title is user-visible
 *     text. Node writes UTF-8 natively.
 *
 *     The values below are copied from `seed-demo.ts`, which is the only
 *     authority for what this fixture should say.
 */
const BASE = process.argv[2] ?? "http://127.0.0.1:3100";
const SESSION = "11111111-1111-4111-8111-000000000001";

const TITLE = "BPSC Mains answer structure — free walkthrough";
const DESCRIPTION = "How to structure a 15-marker under time pressure.";

const signIn = await fetch(`${BASE}/api/dev/mock-signin`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ as: "dual" }),
});
if (!signIn.ok) {
  console.error(`sign-in failed: ${signIn.status}`);
  process.exit(1);
}
const cookie = (signIn.headers.getSetCookie?.() ?? []).join("; ");

const patch = await fetch(`${BASE}/api/sessions/${SESSION}`, {
  method: "PATCH",
  headers: { "Content-Type": "application/json", cookie },
  body: JSON.stringify({ title: TITLE, description: DESCRIPTION }),
});
const body = await patch.json();

console.log(`PATCH ${patch.status} ok=${body.ok}`);
console.log(`title now: ${JSON.stringify(body.data?.title)}`);
console.log(`expected : ${JSON.stringify(TITLE)}`);
console.log(body.data?.title === TITLE ? "MATCH — restored" : "MISMATCH — still wrong");
