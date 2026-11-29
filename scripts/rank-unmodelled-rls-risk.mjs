#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHICH UNMODELLED RLS POLICIES ACTUALLY CARRY PRODUCTION RISK?
 * ═══════════════════════════════════════════════════════════════════════
 *  116 rule instances use joins or correlated subqueries the offline model
 *  cannot evaluate. That number on its own is not a risk register — most of
 *  those tables are never touched directly by application code, and a table
 *  reached only through a security-definer RPC bypasses RLS in Postgres too.
 *  Its policy could be anything and no screen would notice.
 *
 *  Risk concentrates where BOTH are true:
 *
 *    · the policy cannot be evaluated offline, so a wrong assumption about it
 *      survives every test, AND
 *    · application code reads the table DIRECTLY through the request-scoped
 *      client, so RLS actually applies at runtime
 *
 *  That intersection is the list worth reviewing. Migration 162 and 167 were
 *  both in it.
 *
 *  ⚠️  A SECURITY-DEFINER RPC IS NOT A LOOPHOLE, IT IS THE INTENDED PATTERN.
 *      Every discovery surface in this codebase is one, deliberately: RLS
 *      cannot restrict columns, so a projection is the only way to expose a
 *      learner's NAME to a partner without also exposing their email. Reading
 *      a table directly is what needs justifying, not the other way round.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { RLS_MODEL } from "../src/lib/db/mock/rlsModel.generated.ts";

// ── Which tables does application code read directly? ──────────────────

function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const full = join(dir, e);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(full) && !/\.test\./.test(full)) out.push(full);
  }
  return out;
}

/** table -> Set of files that call .from(table) */
const direct = new Map();
for (const file of walk("src")) {
  // The mock driver's own internals are not application code.
  const rel = relative(process.cwd(), file);
  if (rel.includes(`lib${join("", "")}db${join("", "")}mock`)) continue;

  const text = readFileSync(file, "utf8");
  for (const m of text.matchAll(/\.from\(\s*["'`]([a-z0-9_]+)["'`]/g)) {
    if (!direct.has(m[1])) direct.set(m[1], new Set());
    direct.get(m[1]).add(rel);
  }
}

// ── Which tables have an unmodelled predicate, and on which command? ───

function unknownReasons(node, into = []) {
  if (!node || typeof node !== "object") return into;
  if (node.t === "unknown") into.push(node.why);
  for (const child of node.args ?? []) unknownReasons(child, into);
  if (node.arg) unknownReasons(node.arg, into);
  return into;
}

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

const findings = [];
for (const [table, model] of Object.entries(RLS_MODEL)) {
  if (model.__denyAll) continue;
  for (const [cmd, policies] of Object.entries(model)) {
    if (cmd.startsWith("__")) continue;
    for (const p of policies) {
      const state = classify(p.node);
      if (state === "definite") continue;
      findings.push({
        table, cmd, policy: p.policy, state,
        why: [...new Set(unknownReasons(p.node))],
        readers: direct.get(table) ? [...direct.get(table)] : [],
      });
    }
  }
}

/**
 * The score is deliberately crude and its inputs are stated, so a reviewer can
 * disagree with the weighting instead of having to reverse-engineer it.
 */
const MONEY = /payment|payout|refund|invoice|credit|ledger|tax|charge|reconcil|order/;
const IDENTITY = /profile|identity|verification|role_membership|phone|account|recovery|payout_account/;

function score(f) {
  let s = 0;
  // Reachable at all: nothing else matters without this.
  if (f.readers.length === 0) return 0;
  s += 10;
  s += Math.min(f.readers.length, 5);
  if (f.state === "unknown") s += 6;          // nothing about it is decidable
  else s += 2;                                 // partly decidable
  if (MONEY.test(f.table)) s += 8;
  if (IDENTITY.test(f.table)) s += 6;
  // A write refused in production but permitted offline is worse than a read
  // that returns too much: the user is told the save worked.
  if (f.cmd !== "select") s += 4;
  return s;
}

const scored = findings.map((f) => ({ ...f, score: score(f) })).sort((a, b) => b.score - a.score);
const reachable = scored.filter((f) => f.score > 0);
const unreachable = scored.filter((f) => f.score === 0);

const line = (n = 78) => "-".repeat(n);

console.log(`\n${findings.length} policy instance(s) are not fully evaluable offline`);
console.log(`  ${reachable.length} on tables application code reads DIRECTLY  <-- the risk`);
console.log(`  ${unreachable.length} on tables only reached through RPCs or not at all\n`);

console.log(line());
console.log("RANKED BY PRODUCTION RISK");
console.log(line());
for (const f of reachable) {
  console.log(`\n  [${String(f.score).padStart(2)}] ${f.table}.${f.cmd}  (${f.policy})`);
  console.log(`       undecidable: ${f.state}${f.why.length ? ` — ${f.why.join(", ")}` : ""}`);
  console.log(`       read directly by ${f.readers.length} file(s):`);
  for (const r of f.readers.slice(0, 4)) console.log(`         ${r}`);
  if (f.readers.length > 4) console.log(`         (+${f.readers.length - 4} more)`);
}

console.log(`\n${line()}`);
console.log(`NOT REACHABLE FROM APPLICATION CODE — no runtime exposure: ${unreachable.length}`);
console.log(line());
const byTable = [...new Set(unreachable.map((f) => f.table))].sort();
console.log(`  ${byTable.length} table(s): ${byTable.join(", ")}`);

console.log(`\n${"=".repeat(78)}`);
console.log(
  "Score inputs: reachable(+10) · readers(+1 each, max 5) · fully undecidable(+6)\n"
  + "or partly(+2) · money table(+8) · identity table(+6) · write rather than read(+4)."
);
console.log(`${"=".repeat(78)}\n`);
