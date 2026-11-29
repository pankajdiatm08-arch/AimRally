#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  PULL THE REAL RLS POLICIES OUT OF THE MIGRATIONS
 * ═══════════════════════════════════════════════════════════════════════
 *  The mock driver has no RLS, which is why a cohort administrator reading
 *  `payment_orders` returned rows offline and would return NOTHING against
 *  real Postgres. That was migration 162's whole reason for existing, and it
 *  was found by reading a policy rather than by any test.
 *
 *  This is step one of closing that: read every `create policy` in the
 *  migrations and emit what each table actually grants, so the simulation is
 *  built from the migrations rather than from memory.
 *
 *  ⚠️  LATER DEFINITIONS WIN, because that is how the migrations run. A
 *      policy dropped and recreated in migration 140 must not be modelled
 *      from its 019 version — and this codebase re-declares policies
 *      routinely (`drop policy if exists` then `create policy`).
 *
 *  Output: a shape summary on stdout, or `--json` for the raw table.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DIR = "supabase/migrations";
const asJson = process.argv.includes("--json");
const out = process.argv.find((a) => a.startsWith("--out="))?.slice(6) ?? null;

/** table -> policyName -> { cmd, using, check, file } */
const policies = new Map();
const rlsEnabled = new Set();
const dropped = [];

for (const file of readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort()) {
  const sql = readFileSync(join(DIR, file), "utf8");

  for (const m of sql.matchAll(/alter\s+table\s+(?:public\.)?([a-z0-9_]+)\s+enable\s+row\s+level\s+security/gi)) {
    rlsEnabled.add(m[1]);
  }

  // `drop policy` matters: a table can end up with FEWER policies than the
  // sum of its create statements.
  for (const m of sql.matchAll(/drop\s+policy\s+(?:if\s+exists\s+)?([a-z0-9_]+)\s+on\s+(?:public\.)?([a-z0-9_]+)/gi)) {
    dropped.push({ policy: m[1], table: m[2], file });
  }

  /**
   * ⚠️  MATCH TO THE STATEMENT'S END, NOT TO THE NEXT NEWLINE. Predicates in
   *     this codebase run to a dozen lines with nested `exists (...)`, and a
   *     line-based match would truncate them into something that looks
   *     simpler — and therefore safer — than it is.
   */
  const re = /create\s+policy\s+([a-z0-9_]+)\s+on\s+(?:public\.)?([a-z0-9_]+)([\s\S]*?);\s*(?=\n|$)/gi;
  for (const m of sql.matchAll(re)) {
    const [, name, table, body] = m;
    const cmd = body.match(/\bfor\s+(select|insert|update|delete|all)\b/i)?.[1]?.toLowerCase() ?? "all";
    const using = body.match(/\busing\s*\(([\s\S]*?)\)\s*(?:with\s+check|$)/i)?.[1]?.trim() ?? null;
    const check = body.match(/\bwith\s+check\s*\(([\s\S]*)\)\s*$/i)?.[1]?.trim() ?? null;

    if (!policies.has(table)) policies.set(table, new Map());
    // Later file wins for the same policy name.
    policies.get(table).set(name, { cmd, using, check, file });
  }
}

// Apply drops that were never followed by a recreate in a LATER file.
for (const d of dropped) {
  const t = policies.get(d.table);
  if (!t) continue;
  const existing = t.get(d.policy);
  if (existing && existing.file < d.file) t.delete(d.policy);
}

// ── Classify each predicate by shape ───────────────────────────────────

/**
 * The shapes worth modelling, in the order they are tried. Everything else
 * is `complex` and is reported rather than guessed at — a simulation that
 * pretends to understand a predicate it does not is worse than no simulation,
 * because it produces confident wrong answers.
 */
function shapeOf(expr) {
  if (expr == null) return "none";
  const e = expr.replace(/\s+/g, " ").trim().toLowerCase();

  if (e === "true") return "public";
  if (/^public\.is_admin\(\)$/.test(e)) return "admin_only";
  if (/^[a-z_]+ = auth\.uid\(\)$/.test(e)) return "own_column";
  if (/^auth\.uid\(\) = [a-z_]+$/.test(e)) return "own_column";
  if (/^[a-z_]+ = auth\.uid\(\) or public\.is_admin\(\)$/.test(e)) return "own_column_or_admin";
  // The payment_orders shape: any of several party columns, or staff.
  if (/^([a-z_]+ = auth\.uid\(\)( or )?)+or public\.is_admin\(\)$/.test(e)) return "party_columns_or_admin";
  if (/^public\.has_scope\('[a-z_]+'\)$/.test(e)) return "scope_only";
  if (/exists\s*\(/.test(e)) return "complex_exists";
  if (/auth\.uid\(\)/.test(e)) return "complex_uid";
  return "complex";
}

const rows = [];
for (const [table, ps] of policies) {
  for (const [name, p] of ps) {
    rows.push({
      table, policy: name, cmd: p.cmd,
      shape: shapeOf(p.using ?? p.check),
      columns: [...(p.using ?? p.check ?? "").matchAll(/([a-z_]+)\s*=\s*auth\.uid\(\)/g)].map((x) => x[1]),
      admin: /public\.is_admin\(\)/i.test(p.using ?? p.check ?? ""),
      scopes: [...(p.using ?? p.check ?? "").matchAll(/has_scope\('([a-z_]+)'\)/g)].map((x) => x[1]),
      using: (p.using ?? p.check ?? "").replace(/\s+/g, " ").trim(),
      file: p.file,
    });
  }
}

if (out) {
  writeFileSync(out, JSON.stringify({ rlsEnabled: [...rlsEnabled].sort(), policies: rows }, null, 2));
  console.log(`wrote ${rows.length} policies for ${policies.size} tables -> ${out}`);
} else if (asJson) {
  console.log(JSON.stringify({ rlsEnabled: [...rlsEnabled].sort(), policies: rows }, null, 2));
} else {
  const byShape = rows.reduce((acc, r) => { acc[r.shape] = (acc[r.shape] ?? 0) + 1; return acc; }, {});
  console.log(`\n${policies.size} tables with policies, ${rows.length} policies, ${rlsEnabled.size} tables with RLS on\n`);
  console.log("predicate shapes:");
  for (const [shape, n] of Object.entries(byShape).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(n).padStart(4)}  ${shape}`);
  }

  const noPolicy = [...rlsEnabled].filter((t) => !policies.has(t));
  console.log(`\n${noPolicy.length} table(s) with RLS and no policy at all (everything denied):`);
  for (const t of noPolicy) console.log(`  · ${t}`);
}
