#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHICH DATABASE FUNCTIONS CAN THE APPLICATION ACTUALLY CALL?
 * ═══════════════════════════════════════════════════════════════════════
 *  A migration that adds a function nothing calls is not a feature. It
 *  looks like one in every count — `docs/STATUS.md` says 697 functions —
 *  and it passes `verify:migrations`, which checks structure rather than
 *  reachability.
 *
 *  This keeps happening for a specific reason worth naming: the vertical
 *  slice is DB + API + UI, and the DB half is the satisfying half to write.
 *  157 shipped `institution_request_refund` with no caller. 159 shipped
 *  `expire_lapsed_credit` with no caller. `set_institution_refund_policy`
 *  has a mock implementation and three unit tests and still cannot be
 *  reached from the product.
 *
 *  ⚠️  ONLY SEAM-CALLABLE FUNCTIONS COUNT AS "SHOULD BE REACHABLE".
 *
 *      Most of those 697 are trigger bodies, RLS predicates and internal
 *      helpers, and they are CORRECTLY uncalled from TypeScript — a
 *      predicate the application invokes itself is a predicate that has
 *      stopped being enforced. So the audit only asks about functions
 *      explicitly granted to `authenticated` or `service_role`, which is
 *      the migrations' own statement of "this is an entry point".
 *
 *  Usage: node scripts/audit-rpc-reachability.mjs [fromMigration]
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const FROM = Number(process.argv[2] ?? 151);

// ── Every function the migrations expose as an entry point ──────────────
const MIGRATIONS = "supabase/migrations";
const exposed = new Map(); // name -> { file, grants }

for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
  const n = Number(file.slice(0, 3));
  if (!Number.isFinite(n) || n < FROM) continue;
  const sql = readFileSync(join(MIGRATIONS, file), "utf8");

  // A grant is the migration saying "callers outside the database use this".
  for (const m of sql.matchAll(
    /grant\s+execute\s+on\s+function\s+public\.([a-z0-9_]+)\s*\(([^)]*)\)\s*to\s+([^;]+);/gi
  )) {
    const [, name, , to] = m;
    if (!/authenticated|service_role/i.test(to)) continue;
    if (!exposed.has(name)) exposed.set(name, { file, grants: to.trim() });
  }
}

// ── Every function the TypeScript actually calls ────────────────────────
function walk(dir, out = []) {
  let entries;
  try { entries = readdirSync(dir); } catch { return out; }
  for (const e of entries) {
    const full = join(dir, e);
    let st; try { st = statSync(full); } catch { continue; }
    if (st.isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(full)) out.push(full);
  }
  return out;
}

const called = new Map(); // name -> Set<file>
for (const f of walk("src")) {
  const text = readFileSync(f, "utf8");
  for (const m of text.matchAll(/\.rpc\(\s*["'`]([a-z0-9_]+)["'`]/g)) {
    if (!called.has(m[1])) called.set(m[1], new Set());
    called.get(m[1]).add(relative(process.cwd(), f));
  }
}

/**
 * A repository method with no caller is the same failure one layer up, so
 * "reachable" means reachable from something a request can enter through:
 * a route handler, a page, or a service.
 */
const ENTRY = /^src[\\/](app|lib[\\/](payments|campaigns|sessions|notifications|disputes|config))/;

const unreachable = [];
const repoOnly = [];

for (const [name, meta] of exposed) {
  const callers = called.get(name);
  if (!callers || callers.size === 0) { unreachable.push({ name, ...meta }); continue; }

  /**
   * ⚠️  READ THE ENCLOSING METHOD, DO NOT GUESS IT FROM THE SQL NAME.
   *
   *     The first version camel-cased the function name and looked for that
   *     — so `resolve_refund_rail` became `resolveRefundRail`, while the
   *     repository actually exposes it as `refundRail`. Every such pair was
   *     reported as unreachable when it was wired, which makes the audit
   *     worse than useless: a list with false entries stops being read.
   */
  const methods = new Set();
  for (const file of callers) {
    const text = readFileSync(file, "utf8");
    const at = text.indexOf(`.rpc("${name}"`) >= 0
      ? text.indexOf(`.rpc("${name}"`)
      : text.indexOf(`.rpc('${name}'`);
    if (at < 0) continue;
    // The nearest method declaration above the call site.
    const before = text.slice(0, at);
    const decl = [...before.matchAll(/^\s*(?:async\s+)?([a-zA-Z][a-zA-Z0-9_]*)\s*\(/gm)].pop();
    if (decl) methods.add(decl[1]);
  }

  const reachedFrom = walk("src").filter((f) => {
    const rel = relative(process.cwd(), f);
    if (!ENTRY.test(rel)) return false;
    const text = readFileSync(f, "utf8");
    return [...methods].some((m) => new RegExp(`\\.${m}\\s*\\(`).test(text));
  });
  if (reachedFrom.length === 0) {
    repoOnly.push({ name, ...meta, method: [...methods].join(", ") || "?", callers: [...callers] });
  }
}

const line = (n = 74) => "-".repeat(n);

console.log(`\nDatabase entry points added from migration ${FROM} onward\n`);
console.log(`  ${exposed.size} function(s) granted to authenticated or service_role`);
console.log(`  ${exposed.size - unreachable.length} reached by a .rpc() call in src/\n`);

/**
 * ⚠️  "UNREACHABLE FROM TYPESCRIPT" IS NOT THE SAME AS "DEAD".
 *
 *     A trigger body, an RLS predicate or a helper another function calls is
 *     CORRECTLY absent from `src/` — a predicate the application invokes
 *     itself is a predicate that has stopped being enforced. Lumping those
 *     in with genuinely unbuilt features makes the list unactionable, which
 *     is the failure mode of every audit nobody reads.
 *
 *     So: does any OTHER migration mention the name outside this function's
 *     own definition, comment and grant? If yes it is wired inside the
 *     database, and only the remainder is a missing screen.
 */
const allSql = readdirSync(MIGRATIONS)
  .filter((f) => f.endsWith(".sql"))
  .map((f) => ({ f, text: readFileSync(join(MIGRATIONS, f), "utf8") }));

function calledFromSql(name) {
  for (const { text } of allSql) {
    for (const line of text.split("\n")) {
      if (!line.includes(name)) continue;
      const t = line.trim();
      if (t.startsWith("--") || t.startsWith("*") || t.startsWith("/*")) continue;
      if (/create\s+(or\s+replace\s+)?function/i.test(t)) continue;
      if (/^(grant|revoke)\b/i.test(t)) continue;
      if (/^comment\s+on\s+function/i.test(t)) continue;
      return true;
    }
  }
  return false;
}

const inDatabase = unreachable.filter((u) => calledFromSql(u.name));
const noCallerAtAll = unreachable.filter((u) => !calledFromSql(u.name));

console.log(line());
console.log(`WIRED INSIDE POSTGRES — trigger bodies and predicates, correctly not called from src/: ${inDatabase.length}`);
console.log(line());
for (const u of inDatabase) console.log(`  · ${u.name.padEnd(38)} ${u.file}`);
if (inDatabase.length === 0) console.log("  (none)");

console.log(`\n${line()}`);
console.log(`NO CALLER ANYWHERE — the migration is the whole feature: ${noCallerAtAll.length}`);
console.log(line());
for (const u of noCallerAtAll) console.log(`  x ${u.name.padEnd(38)} ${u.file}`);
if (noCallerAtAll.length === 0) console.log("  (none)");

console.log(`\n${line()}`);
console.log(`CALLED ONLY FROM A REPOSITORY, no route/page/service found: ${repoOnly.length}`);
console.log(line());
for (const r of repoOnly) {
  console.log(`  ? ${r.name.padEnd(38)} ${r.file}`);
  console.log(`      repository: ${r.callers.join(", ")}  (looked for ${r.method}()`);
}
if (repoOnly.length === 0) console.log("  (none)");

console.log(`\n${"=".repeat(74)}`);
console.log(
  noCallerAtAll.length === 0
    ? "every granted function has a caller"
    : `${noCallerAtAll.length} function(s) cannot be reached from the product at all`
);
console.log(`${"=".repeat(74)}\n`);

// Reporting tool, not a gate: the second list needs a human to read it.
process.exit(0);
