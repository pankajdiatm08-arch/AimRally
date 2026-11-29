#!/usr/bin/env node
/**
 * Can an enrolled learner in a CONFIRMED class actually post a question?
 *
 * The UI offered the composer after the page gate was fixed, but the server
 * still answered `409 SESSION_CLOSED` — the page and the RPC disagreed.
 * Migration 146 and the mock now accept `confirmed`; this checks the API
 * directly, so a stale render cannot hide the answer.
 */
const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";
const CONFIRMED = "11111111-1111-4111-8111-000000000001";
const SCHEDULED = "11111111-1111-4111-8111-000000000009";
const COMPLETED = "11111111-1111-4111-8111-000000000003";

async function cookieFor(as) {
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ as }),
  });
  return (r.headers.getSetCookie?.() ?? []).join("; ");
}

async function ask(as, sessionId, body) {
  const cookie = await cookieFor(as);
  const res = await fetch(`${BASE}/api/sessions/${sessionId}/questions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({ body }),
  });
  const j = await res.json().catch(() => ({}));
  return { status: res.status, ok: j.ok, code: j.error?.code, message: j.error?.message };
}

/**
 * ⚠️  NO DIGITS IN THE UNIQUENESS SUFFIX.
 *
 *     The first version appended `Date.now()`, and every question was
 *     refused with QUESTION_CONTENT_NOT_ALLOWED — a 13-digit run looks
 *     exactly like a phone number to the content scanner, which is the
 *     scanner working. Two of the negative cases below then "passed" for
 *     that reason rather than the one they were testing, which is worse
 *     than failing.
 *
 *     A word-based suffix keeps each body unique (the duplicate guard
 *     fingerprints on text) without tripping it.
 */
const WORDS = ["amber", "cobalt", "harbour", "lantern", "meadow", "quartz", "thistle", "walnut"];
const stamp = Array.from({ length: 3 }, () => WORDS[Math.floor(Math.random() * WORDS.length)]).join(" ");

console.log("=== positive: enrolled learner, CONFIRMED class ===");
const a = await ask("learner", CONFIRMED,
  `Which part of a 15-marker deserves the most time? (${stamp})`);
console.log(`  → ${a.status} ok=${a.ok} ${a.code ?? ""} ${a.message ?? ""}`);
console.log(a.ok ? "  PASS" : "  FAIL — still refused");

console.log("\n=== regression: SCHEDULED class must still work ===");
const b = await ask("learner", SCHEDULED, `Does this cover the basics first? (${stamp})`);
console.log(`  → ${b.status} ok=${b.ok} ${b.code ?? ""}`);

console.log("\n=== negative: a COMPLETED class must still be refused ===");
const c = await ask("learner", COMPLETED, `Can I still ask about this one? (${stamp})`);
console.log(`  → ${c.status} ok=${c.ok} ${c.code ?? ""}`);
console.log(c.ok === false ? "  PASS — a finished class stays closed" : "  FAIL — a finished class accepted a question");

console.log("\n=== negative: a stranger who is not enrolled ===");
const d = await ask("mentor3", CONFIRMED, `Asking about a class I have no seat in (${stamp})`);
console.log(`  → ${d.status} ok=${d.ok} ${d.code ?? ""}`);
console.log(d.ok === false ? "  PASS — non-participants refused" : "  FAIL — a non-participant posted");

console.log("\n=== negative: the same question twice (duplicate guard) ===");
const text = `A duplicate question asked twice in a row (${stamp})`;
await ask("learner", CONFIRMED, text);
const e = await ask("learner", CONFIRMED, text);
console.log(`  → ${e.status} ok=${e.ok} ${e.code ?? ""}`);
console.log(e.ok === false ? "  PASS — duplicate refused" : "  note — duplicate accepted");
