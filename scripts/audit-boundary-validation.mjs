#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  DOES EVERY MUTATING ROUTE PARSE ITS BODY WITH ZOD?
 * ═══════════════════════════════════════════════════════════════════════
 *  Rule 8: validate at the boundary with Zod before touching a service. This
 *  is the static half of that check — the runtime half is
 *  `probe-input-validation.mjs`, which sends malformed payloads and watches
 *  what escapes.
 *
 *  Both are needed and neither is sufficient. A route can `safeParse` and
 *  then pass an unvalidated field through; a route can have no schema and
 *  still be safe because it reads nothing from the body. So this classifies
 *  rather than scores:
 *
 *    parsed        reads the body and runs it through a schema
 *    no body       never reads the body — nothing to validate
 *    RAW           reads the body and does NOT parse it  ← the finding
 *
 *  ⚠️  `RAW` IS NOT AUTOMATICALLY A BUG, and calling it one would make the
 *      audit noise. A route reading a single search param and passing it to a
 *      security-definer RPC that validates its own arguments is fine. But it
 *      is the list worth a human reading, and it is the only way to find the
 *      route that forgot.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const full = join(dir, e);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (e === "route.ts") out.push(full);
  }
  return out;
}

const MUTATING = /export async function (POST|PUT|PATCH|DELETE)\b/;
const READS_BODY = /req\.json\(\)|request\.json\(\)|await req\.text\(\)/;
const PARSES = /\.safeParse\(|\.parse\(/;
const READS_PARAMS = /searchParams\.get\(/;

const parsed = [];
const noBody = [];
const raw = [];

for (const file of walk("src/app/api")) {
  const src = readFileSync(file, "utf8");
  if (!MUTATING.test(src)) continue;

  const rel = relative(process.cwd(), file);
  const readsBody = READS_BODY.test(src);
  const validates = PARSES.test(src);

  /**
   * ⚠️  A HAND-ROLLED CHECK IS NOT "NO VALIDATION", and lumping the two
   *     together made the list unusable. `learning-invites/[id]/respond` does
   *     `if (typeof body.accept !== "boolean") return fail(...)` — that is
   *     validated, just not with Zod. It is a rule-8 inconsistency worth
   *     knowing about and it is NOT the same finding as a route that checks
   *     nothing, so it is reported separately.
   */
  const manual = /typeof body\.|VALIDATION_FAILED/.test(src);

  if (readsBody && validates) parsed.push(rel);
  else if (readsBody && !validates) raw.push({ rel, params: READS_PARAMS.test(src), manual });
  else noBody.push({ rel, params: READS_PARAMS.test(src) });
}

const total = parsed.length + noBody.length + raw.length;
const line = (n = 76) => "-".repeat(n);

console.log(`\n${total} mutating route handler file(s)\n`);
console.log(`  ${String(parsed.length).padStart(3)}  read the body and parse it with a schema`);
console.log(`  ${String(noBody.length).padStart(3)}  never read the body`);
console.log(`  ${String(raw.length).padStart(3)}  READ THE BODY AND DO NOT PARSE IT`);

const handRolled = raw.filter((r) => r.manual);
const unchecked = raw.filter((r) => !r.manual);

console.log(`\n${line()}`);
console.log(`NO SCHEMA AND NO VISIBLE CHECK AT ALL — read these first: ${unchecked.length}`);
console.log(line());
for (const r of unchecked) console.log(`  ${r.rel}${r.params ? "   (also reads search params)" : ""}`);
if (unchecked.length === 0) console.log("  (none)");

console.log(`\n${line()}`);
console.log(`VALIDATED BY HAND, NOT BY ZOD — a rule 8 inconsistency: ${handRolled.length}`);
console.log(line());
for (const r of handRolled) console.log(`  ${r.rel}`);
if (handRolled.length === 0) console.log("  (none)");

/**
 * A route that reads only search params has no body to parse, so it is
 * correctly in `no body` — but a param is still untrusted input, and it is
 * usually interpolated straight into a repository call. Listed separately
 * because "no body" reads like "nothing to check", and that is not the same
 * thing.
 */
const paramsOnly = noBody.filter((r) => r.params);
console.log(`\n${line()}`);
console.log(`NO BODY, BUT READS SEARCH PARAMS — untrusted too: ${paramsOnly.length}`);
console.log(line());
for (const r of paramsOnly) console.log(`  ${r.rel}`);
if (paramsOnly.length === 0) console.log("  (none)");

console.log(`\n${"=".repeat(76)}`);
console.log(
  raw.length === 0
    ? "every route that reads a body validates it"
    : `${raw.length} route(s) read a body with no schema in the file`
);
console.log(`${"=".repeat(76)}\n`);
