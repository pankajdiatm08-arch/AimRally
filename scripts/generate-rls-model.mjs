#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  GENERATE THE MOCK'S RLS MODEL FROM THE MIGRATIONS — VIA THE REAL AST
 * ═══════════════════════════════════════════════════════════════════════
 *  Emits `src/lib/db/mock/rlsModel.generated.ts`.
 *
 *  Parses each migration with libpg_query — Postgres's own grammar, compiled
 *  to WebAssembly — and reads `CreatePolicyStmt` nodes directly. The first
 *  version of this script matched `using (...)` with a regular expression and
 *  could model 148 of 346 rule instances; everything with an `and` or a
 *  nested group fell through to "unmodelled" because a regex cannot tell a
 *  boolean tree from a string.
 *
 *  ⚠️  THE REAL WIN IS NOT "MORE RULES", IT IS PER-BRANCH UNCERTAINTY.
 *
 *      A policy like `public.is_admin() or exists (select ...)` was entirely
 *      unmodelled before, because one branch needs a query planner. But OR
 *      does not care: if `is_admin()` is TRUE the row is admitted whatever
 *      the subquery would have said. Keeping the tree lets the evaluator
 *      answer definitely wherever the answer is knowable and say "unknown"
 *      only for the branch that genuinely is — which is three-valued logic,
 *      and it is how Postgres itself treats NULL in a predicate.
 *
 *  ⚠️  UNKNOWN STAYS PERMISSIVE, and that is a deliberate refusal of the
 *      "fail-safe default" instinct. Denying every predicate the model cannot
 *      evaluate would empty most of the product, and a development aid that
 *      breaks the app gets switched off within a day — after which it catches
 *      nothing at all. Unknowns are counted and reported instead; the count
 *      IS the honest measure of the remaining gap.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import initParser from "pg-query-emscripten";

const DIR = "supabase/migrations";
/*
 * ⚠️  A FRESH PARSER EVERY 100 POLICIES (13 Oct 2026). pg-query-emscripten
 *     never frees a parse result, so one instance's heap only grows; after
 *     ~380 policies the 381st (280's `assessment_templates_read`, 79 ms on its
 *     own) never returned and the generator spun on one core for an hour.
 *     Each `initParser()` is a new WASM instance with a new heap.
 */
let parser = await initParser();
let parsesSinceInit = 0;

// ── Read the statements without cutting plpgsql bodies in half ──────────

/** Same dollar-quote-aware splitter as verify-sql-parses.mjs. */
function statements(sql) {
  const out = [];
  let buf = "", i = 0, tag = null, inSingle = false, line = false, block = 0;
  // ⚠️  READ IN PLACE (13 Oct 2026). This used `const rest = sql.slice(i)` on
  //     every character — a copy of the remainder per step, quadratic in the
  //     file. With 280 migrations (276 alone is 30 KB) the generator ran for
  //     40+ minutes on one core; `verify:sql` had the same defect (ledger 162).
  //     `startsWith(x, i)` and a sticky regex look at position i without copying.
  const at = (s) => sql.startsWith(s, i);
  const DOLLAR = /\$[A-Za-z_][A-Za-z0-9_]*\$|\$\$/y;
  while (i < sql.length) {
    if (line) { buf += sql[i]; if (sql[i] === "\n") line = false; i++; continue; }
    if (block > 0) {
      if (at("/*")) { block++; buf += "/*"; i += 2; continue; }
      if (at("*/")) { block--; buf += "*/"; i += 2; continue; }
      buf += sql[i]; i++; continue;
    }
    if (tag) {
      if (at(tag)) { buf += tag; i += tag.length; tag = null; continue; }
      buf += sql[i]; i++; continue;
    }
    if (inSingle) {
      if (at("''")) { buf += "''"; i += 2; continue; }
      buf += sql[i]; if (sql[i] === "'") inSingle = false; i++; continue;
    }
    if (at("--")) { line = true; buf += "--"; i += 2; continue; }
    if (at("/*")) { block = 1; buf += "/*"; i += 2; continue; }
    if (sql[i] === "'") { inSingle = true; buf += "'"; i++; continue; }
    DOLLAR.lastIndex = i;
    const d = sql[i] === "$" ? DOLLAR.exec(sql) : null;
    if (d) { tag = d[0]; buf += tag; i += tag.length; continue; }
    if (sql[i] === ";") { out.push(buf.trim()); buf = ""; i++; continue; }
    buf += sql[i]; i++;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

// ── Translate one AST predicate into an evaluable tree ─────────────────

const str = (n) => n?.String?.sval ?? null;
const funcName = (fc) => (fc?.funcname ?? []).map(str).filter(Boolean).join(".");

/**
 * ⚠️  EVERY UNRECOGNISED NODE BECOMES `unknown`, NEVER `true`.
 *
 *     A node this function does not understand must not silently evaluate to
 *     "admitted" — that would make the model MORE permissive than Postgres
 *     without recording why, which is the one failure mode a security
 *     simulation cannot have. `unknown` is permissive at RUNTIME but it is
 *     counted, so the gap stays visible.
 */
function toNode(expr) {
  if (!expr || typeof expr !== "object") return { t: "unknown", why: "empty" };

  if (expr.BoolExpr) {
    const op = expr.BoolExpr.boolop;
    const args = (expr.BoolExpr.args ?? []).map(toNode);
    if (op === "OR_EXPR") return { t: "or", args };
    if (op === "AND_EXPR") return { t: "and", args };
    if (op === "NOT_EXPR") return { t: "not", arg: args[0] ?? { t: "unknown", why: "not" } };
    return { t: "unknown", why: `boolop ${op}` };
  }

  if (expr.A_Expr) {
    const a = expr.A_Expr;
    const op = (a.name ?? []).map(str).join("");
    // Only equality. `<>`, `in`, `like` and the rest fall through to unknown
    // rather than being approximated.
    if (op !== "=") return { t: "unknown", why: `operator ${op}` };

    const col = a.lexpr?.ColumnRef ? (a.lexpr.ColumnRef.fields ?? []).map(str).filter(Boolean) : null;
    const rcol = a.rexpr?.ColumnRef ? (a.rexpr.ColumnRef.fields ?? []).map(str).filter(Boolean) : null;

    // column = auth.uid()  (either way round)
    const isUid = (side) => side?.FuncCall && funcName(side.FuncCall) === "auth.uid";
    if (col && isUid(a.rexpr)) return { t: "colIsCaller", column: col[col.length - 1] };
    if (rcol && isUid(a.lexpr)) return { t: "colIsCaller", column: rcol[rcol.length - 1] };

    // column = 'literal' — newly modellable, and it is what makes an `and`
    // like `user_id = auth.uid() and status = 'pending'` exactly evaluable.
    const lit = a.rexpr?.A_Const?.sval?.sval ?? a.rexpr?.A_Const?.boolval?.boolval;
    if (col && lit !== undefined) {
      return { t: "colEquals", column: col[col.length - 1], value: String(lit) };
    }

    return { t: "unknown", why: "comparison shape" };
  }

  if (expr.FuncCall) {
    const name = funcName(expr.FuncCall);
    if (name === "public.is_admin" || name === "is_admin") return { t: "isAdmin" };
    if (name === "public.has_scope" || name === "has_scope") {
      /**
       * Two arities exist (112 added `has_scope(uid, scope)`), and the scope
       * is the LAST string argument in both. Reading position 0 would take
       * the uid in the two-argument form and model a scope called "auth".
       */
      const args = expr.FuncCall.args ?? [];
      const consts = args.map((x) => x?.A_Const?.sval?.sval).filter(Boolean);
      const scope = consts[consts.length - 1];
      return scope ? { t: "hasScope", scope } : { t: "unknown", why: "has_scope arg" };
    }
    return { t: "unknown", why: `function ${name}` };
  }

  if (expr.A_Const) {
    /**
     * ⚠️  PROTOBUF OMITS FALSE, AND READING IT AS UNKNOWN WAS DANGEROUS.
     *
     *     libpg_query encodes `true` as `boolval: { boolval: true }` and
     *     `false` as `boolval: {}` — the field is dropped because false is
     *     the default. A check for `boolval?.boolval === false` therefore
     *     never matched, so every `using (false)` / `with check (false)` fell
     *     through to `unknown`.
     *
     *     Unknown is PERMISSIVE at runtime. So the ~20 policies this codebase
     *     writes specifically to forbid direct writes — `workshop_no_direct_write`,
     *     `research_no_direct_write`, `live_provider_participants_service_only`
     *     and the rest, all of which say "go through the RPC" — were being
     *     simulated as ALLOWING those writes. The single most modellable
     *     predicate in SQL, mis-modelled in the one direction that hides a
     *     bug rather than inventing one.
     *
     *     Found by ranking the unmodelled policies by risk and noticing that
     *     a suspicious number of them were named `*_no_direct_write`.
     */
    if (Object.prototype.hasOwnProperty.call(expr.A_Const, "boolval")) {
      return expr.A_Const.boolval?.boolval === true ? { t: "true" } : { t: "false" };
    }
    if (expr.A_Const.isnull) return { t: "false" };
    return { t: "unknown", why: "constant" };
  }

  // `using (true)` sometimes parses as a bare TypeCast of a boolean.
  if (expr.TypeCast) {
    const b = expr.TypeCast.arg?.A_Const?.sval?.sval ?? expr.TypeCast.arg?.A_Const?.boolval?.boolval;
    if (b === "t" || b === true) return { t: "true" };
    if (b === "f" || b === false) return { t: "false" };
    return { t: "unknown", why: "typecast" };
  }

  if (expr.SubLink) {
    // The honest one: EXISTS over another table needs a planner and a join.
    return { t: "unknown", why: `sublink ${expr.SubLink.subLinkType}` };
  }

  if (expr.NullTest) return { t: "unknown", why: "null test" };
  if (expr.CaseExpr) return { t: "unknown", why: "case" };
  if (expr.CoalesceExpr) return { t: "unknown", why: "coalesce" };

  return { t: "unknown", why: Object.keys(expr)[0] ?? "unrecognised" };
}

// ── Walk the migrations ─────────────────────────────────────────────────

const rlsEnabled = new Set();
/** table -> policyName -> { cmd, using, check, file } */
const found = new Map();
const drops = [];
let parsed = 0, parseErrors = 0;

const TIMING = process.env.RLS_GEN_TIMING === "1";
for (const file of readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort()) {
  const sql = readFileSync(join(DIR, file), "utf8");
  const t0 = TIMING ? Date.now() : 0;
  if (TIMING) console.error(`  … ${file} (${sql.length} chars)`);

  for (const m of sql.matchAll(/alter\s+table\s+(?:public\.)?([a-z0-9_]+)\s+enable\s+row\s+level\s+security/gi)) {
    rlsEnabled.add(m[1]);
  }
  for (const m of sql.matchAll(/drop\s+policy\s+(?:if\s+exists\s+)?([a-z0-9_]+)\s+on\s+(?:public\.)?([a-z0-9_]+)/gi)) {
    drops.push({ policy: m[1], table: m[2], file });
  }

  for (const s of statements(sql)) {
    /**
     * ⚠️  STRIP LEADING COMMENTS BEFORE TESTING THE PREFIX.
     *
     *     A chunk begins where the previous `;` ended, so a policy introduced
     *     by a comment — which is most of them in this codebase — arrives as
     *     "-- ── profiles ──\ncreate policy …". Testing `/^create policy/` on
     *     that fails, and the policy is silently skipped.
     *
     *     It cost `profiles_self_read`, which made the model report NO select
     *     policy on `profiles` and therefore deny every read of it. Caught by
     *     `rls.test.ts` asserting a caller can see their own profile — the
     *     one test in that file whose expected answer is "allowed". Without
     *     it the generator would have quietly dropped an unknown share of the
     *     226 policies and the whole simulation would have been noise.
     */
    const body = s
      .replace(/^(?:\s*(?:--[^\n]*\n|\/\*[\s\S]*?\*\/))+/g, "")
      .trimStart();

    // Only feed the parser what could be a policy: parsing every statement in
    // every migration is what made the full-corpus run hang for 20 minutes.
    if (!/^create\s+policy/i.test(body)) continue;

    let r;
    if (++parsesSinceInit > 100) { parser = await initParser(); parsesSinceInit = 1; }
    if (TIMING) console.error(`      parse: ${body.slice(0, 80).replace(/\s+/g, " ")}`);
    try { r = parser.parse(`${body};`); } catch { parseErrors++; continue; }
    if (r?.error) { parseErrors++; console.warn(`  ! ${file}: ${r.error.message}`); continue; }
    parsed++;

    const stmt = r.parse_tree?.stmts?.[0]?.stmt;
    const p = stmt?.CreatePolicyStmt;
    if (!p) continue;

    const table = p.table?.relname;
    if (!table) continue;
    const cmd = (p.cmd_name ?? "all").toLowerCase();

    if (!found.has(table)) found.set(table, new Map());
    found.get(table).set(p.policy_name, {
      cmd,
      using: p.qual ? toNode(p.qual) : null,
      check: p.with_check ? toNode(p.with_check) : null,
      file,
    });
  }
  if (TIMING) console.error(`    ${Date.now() - t0} ms`);
}
if (TIMING) console.error("  loop done");

// A policy dropped in a LATER migration and never recreated is gone.
for (const d of drops) {
  const t = found.get(d.table);
  const existing = t?.get(d.policy);
  if (existing && existing.file < d.file) t.delete(d.policy);
}

// ── Assemble, counting what is knowable ────────────────────────────────

const counts = { definite: 0, partial: 0, unknown: 0 };

/** Does this tree contain an unknown anywhere? And is it unknown OVERALL? */
function classify(node) {
  if (!node) return "definite";
  if (node.t === "unknown") return "unknown";
  if (node.t === "or" || node.t === "and") {
    const kids = node.args.map(classify);
    if (kids.every((k) => k === "definite")) return "definite";
    if (kids.every((k) => k === "unknown")) return "unknown";
    return "partial";
  }
  if (node.t === "not") return classify(node.arg);
  return "definite";
}

const model = {};
for (const [table, ps] of found) {
  model[table] = {};
  for (const [name, p] of ps) {
    const cmds = p.cmd === "all" ? ["select", "insert", "update", "delete"] : [p.cmd];
    for (const cmd of cmds) {
      model[table][cmd] ??= [];
      // For SELECT/UPDATE/DELETE Postgres reads `using`; for INSERT, `with
      // check`. A policy with only one of the two applies where it applies.
      const node = cmd === "insert" ? (p.check ?? p.using) : (p.using ?? p.check);
      model[table][cmd].push({ policy: name, node: node ?? { t: "unknown", why: "no predicate" } });
      counts[classify(node)]++;
    }
  }
}
for (const t of rlsEnabled) if (!model[t]) model[t] = { __denyAll: true };

const header = `/**
 * GENERATED by scripts/generate-rls-model.mjs — do not edit by hand.
 * Run \`npm run generate:rls-model\` after changing any policy.
 *
 * Each policy's USING / WITH CHECK clause as a boolean TREE, read from
 * libpg_query's \`CreatePolicyStmt\` AST rather than matched with a regular
 * expression. Consumed by \`rls.ts\`, which evaluates it PER ROW with
 * three-valued logic — RLS is a row filter, not a table gate.
 *
 * Node kinds:
 *   or / and / not   boolean structure, exactly as Postgres parsed it
 *   colIsCaller      <column> = auth.uid()
 *   colEquals        <column> = '<literal>'
 *   isAdmin          public.is_admin()
 *   hasScope         public.has_scope('<scope>')
 *   true / false     a constant predicate
 *   unknown          needs a query planner (EXISTS, joins) or an operator
 *                    this generator does not model. Evaluates to UNKNOWN,
 *                    which is permissive at runtime and counted — never
 *                    silently treated as allowed.
 *   __denyAll        RLS on with no policy. Everything denied, which is exact.
 *
 * ${counts.definite} fully evaluable · ${counts.partial} partly · ${counts.unknown} not at all.
 * ${Object.keys(model).length} tables.
 */
export type RlsNode =
  | { t: "or"; args: RlsNode[] }
  | { t: "and"; args: RlsNode[] }
  | { t: "not"; arg: RlsNode }
  | { t: "colIsCaller"; column: string }
  | { t: "colEquals"; column: string; value: string }
  | { t: "isAdmin" }
  | { t: "hasScope"; scope: string }
  | { t: "true" }
  | { t: "false" }
  | { t: "unknown"; why: string };

export type RlsPolicy = { policy: string; node: RlsNode };

export type RlsTableModel =
  Partial<Record<"select" | "insert" | "update" | "delete", RlsPolicy[]>>
  & { __denyAll?: boolean };

export const RLS_MODEL: Record<string, RlsTableModel> = `;

writeFileSync("src/lib/db/mock/rlsModel.generated.ts", `${header}${JSON.stringify(model, null, 2)};\n`);

console.log(`parsed ${parsed} create-policy statements (${parseErrors} error(s))`);
console.log(`wrote src/lib/db/mock/rlsModel.generated.ts — ${Object.keys(model).length} tables`);
console.log(`  fully evaluable: ${counts.definite}`);
console.log(`  partly:          ${counts.partial}`);
console.log(`  not at all:      ${counts.unknown}`);
