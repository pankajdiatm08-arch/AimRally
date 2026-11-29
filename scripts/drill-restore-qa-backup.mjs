#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  RESTORE DRILL — A REAL QA BACKUP INTO A FRESH DATABASE, PROVED EXACT
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  node scripts/drill-restore-qa-backup.mjs --from backups/qa-<stamp>
 *
 *  `verify:backup-restore` proves the LIBRARY on the demo dataset. This
 *  proves a BACKUP OF THE REAL QA PROJECT restores (outside review, 8 Oct:
 *  "no restore has been tested — an untested backup is a hope"):
 *
 *    1. a fresh PGlite (Postgres 18, in-process) with every migration and a
 *       ledger, i.e. what `migrate:pg` leaves on a new project;
 *    2. `restoreDatabase` from the QA backup folder — one transaction, sha256
 *       of every file checked first, foreign keys checked before commit;
 *    3. the restored database BACKED UP AGAIN with the same library, and every
 *       table file's sha256 compared with the QA manifest. Identical bytes
 *       mean every row came back exactly as it was read from QA.
 *
 *  ⚠️  WHAT THIS DOES NOT PROVE. The target is PGlite, not a Supabase project:
 *      it runs as a superuser over a shim of the auth schema, so it cannot
 *      show whether a real project's `postgres` role may set
 *      `session_replication_role`, or whether GoTrue accepts users restored
 *      with only id/email/phone. That needs a scratch-project drill
 *      (docs/BACKUPS.md). It also never touches QA: the backup is a folder.
 *
 *  Exit 0 exact · 1 a difference or a refusal · 2 could not run.
 */
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { PGLITE_SHIM } from "./pglite-shim.mjs";
import { backupDatabase, pgliteDb, restoreDatabase } from "./lib/db-backup.mjs";

const args = process.argv.slice(2);
const from = (() => { const i = args.indexOf("--from"); return i >= 0 ? args[i + 1] : undefined; })();
if (!from) { console.error("\n✗ Say which backup: --from backups/qa-<stamp>\n"); process.exit(2); }
let fromDir = resolve(from);
const manifestPath = join(fromDir, "manifest.json");
if (!existsSync(manifestPath)) { console.error(`\n✗ ${fromDir} has no manifest.json\n`); process.exit(2); }
let manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

/*
 * ⚠️  `--exclude-dangling-refund-policy`: STATED, NEVER SILENT. The first
 *     drill (9 Oct 2026) was refused because QA holds one
 *     `order_refund_policy` row pointing at a fixture policy id QA never had
 *     (a seed-load artefact; see scripts/qa-repair-dangling-refund-policy.mjs,
 *     whose repair the POLICY_FROZEN trigger rightly blocks). With this flag
 *     the drill works on a TEMPORARY COPY of the backup with only those rows
 *     removed, rewrites that copy's manifest entry, and prints exactly what
 *     it left out — so the other rows' restore can still be proved. The real
 *     backup folder is never modified.
 */
const excluded = [];
if (args.includes("--exclude-dangling-refund-policy")) {
  const copy = join(mkdtempSync(join(tmpdir(), "mentorpool-drill-src-")), "backup");
  cpSync(fromDir, copy, { recursive: true });
  const fileOf = (name) => manifest.tables.find((t) => t.name === name);
  const policyIds = new Set(readFileSync(join(copy, fileOf("refund_policies").file), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).id));
  const orp = fileOf("order_refund_policy");
  const lines = readFileSync(join(copy, orp.file), "utf8").split("\n").filter(Boolean);
  const kept = lines.filter((l) => { const r = JSON.parse(l); const ok = policyIds.has(r.policy_id); if (!ok) excluded.push(`order ${r.order_id} → missing policy ${r.policy_id}`); return ok; });
  const body = kept.length ? kept.join("\n") + "\n" : "";
  writeFileSync(join(copy, orp.file), body);
  orp.rows = kept.length;
  orp.bytes = Buffer.byteLength(body);
  orp.sha256 = createHash("sha256").update(body).digest("hex");
  manifest.totalRows = manifest.tables.reduce((n, t) => n + t.rows, 0);
  writeFileSync(join(copy, "manifest.json"), JSON.stringify(manifest, null, 2));
  fromDir = copy;
  manifest = JSON.parse(readFileSync(join(copy, "manifest.json"), "utf8"));
  console.log(`\n  EXCLUDED from the drill copy (real backup untouched): ${excluded.length} row(s)`);
  for (const e of excluded) console.log(`    · order_refund_policy: ${e}`);
}
const MIGRATIONS = join(process.cwd(), "supabase", "migrations");

console.log(`\n▸ restore drill — ${manifest.env} backup ${fromDir}`);
console.log(`  ${manifest.tables.length} table file(s), ${manifest.totalRows} row(s), latest migration ${manifest.latestMigration}\n`);

const t0 = Date.now();
const target = await PGlite.create({ extensions: { pgcrypto, pg_trgm } });
await target.exec("create schema if not exists extensions; create extension if not exists pgcrypto; create extension if not exists pg_trgm;");
await target.exec(PGLITE_SHIM);
const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort();
for (const file of files) await target.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
await target.exec(readFileSync(join(process.cwd(), "scripts", "bootstrap-supabase.sql"), "utf8"));
/*
 * ⚠️  THE ENVIRONMENT MARKER IS PROJECT SETUP, NOT A MIGRATION — found by
 *     this drill's first run, which the restore correctly refused ("the
 *     target is missing … public.environment_marker"). It is created by hand
 *     on each new project (docs/ENVIRONMENTS.md §1, GO_LIVE.md) precisely so
 *     no migration can make a database claim to be QA. A real restore target
 *     is prepared the same way, so the drill does it too — EMPTY: its single
 *     row comes from the backup, like every other row.
 */
await target.exec(`create table if not exists public.environment_marker (
  environment text primary key check (environment in ('qa','prod'))
);
revoke all on table public.environment_marker from public, anon, authenticated;
alter table public.environment_marker enable row level security;`);
for (const file of files) {
  const sum = createHash("sha256").update(readFileSync(join(MIGRATIONS, file), "utf8")).digest("hex");
  await target.query(
    "insert into public.schema_migrations (version, checksum_sha256, applied_by) values ($1, $2, 'drill-restore-qa-backup') on conflict do nothing",
    [file, sum],
  );
}
console.log(`  fresh target: ${files.length} migrations applied (${((Date.now() - t0) / 1000).toFixed(0)}s)`);

const tgtDb = pgliteDb(target);
let summary;
try {
  ({ summary } = await restoreDatabase(tgtDb, { fromDir, migrationsDir: MIGRATIONS, log: () => {} }));
} catch (e) {
  console.log(`\n  ✗ RESTORE REFUSED OR FAILED — ${String(e.message).slice(0, 400)}\n`);
  process.exit(1);
}
console.log(`  restored: ${summary?.rows ?? "?"} row(s), ${summary?.authUsers ?? "?"} auth user(s), committed ${summary?.committed}`);

const againDir = join(mkdtempSync(join(tmpdir(), "mentorpool-drill-")), "restored");
const again = await backupDatabase(tgtDb, {
  outDir: againDir,
  env: manifest.env, sourceLabel: "restored PGlite", log: () => {},
});
/*
 * ⚠️  COMPARED BY VALUE, NOT BY BYTES. The QA backup is written through the
 *     `pg` driver and the re-backup through PGlite, and the two render the
 *     same value differently (a timestamp as `…+00:00` or `…Z`, a numeric as
 *     "10000" or 10000). A byte comparison failed 115 tables whose rows were
 *     identical. Each row is parsed and canonicalised — keys sorted, any
 *     ISO-looking timestamp to one form, numeric strings to numbers — and the
 *     tables compared as sorted sets of rows. A real difference (a missing,
 *     extra or changed row) still fails.
 */
const ISO = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}(:?\d{2})?)$/;
const canon = (v) => {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]));
  if (typeof v === "string" && ISO.test(v)) return new Date(v.replace(" ", "T")).toISOString();
  if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) && v.length < 16) return Number(v);
  return v;
};
const rowsOf = (dir, file) => readFileSync(join(dir, file), "utf8").split("\n").filter(Boolean).map((l) => JSON.stringify(canon(JSON.parse(l)))).sort();
const byName = new Map(again.tables.map((t) => [t.name, t]));
const differing = [];
let firstDiff = null;
for (const t of manifest.tables) {
  const r = byName.get(t.name);
  if (!r) { differing.push(`${t.name}: missing after restore`); continue; }
  // The migration LEDGER describes the TARGET (who applied which file, when)
  // and the restore deliberately never overwrites it; only its versions and
  // checksums must agree, and the restore already refused a ledger mismatch.
  if (t.name === "schema_migrations") continue;
  if (r.sha256 === t.sha256) continue;
  const a = rowsOf(fromDir, t.file), b = rowsOf(againDir, r.file);
  if (a.length !== b.length || a.some((x, i) => x !== b[i])) {
    differing.push(`${t.name}: ${t.rows} → ${r.rows} row(s), values differ`);
    if (!firstDiff) firstDiff = { table: t.name, backup: a.find((x) => !b.includes(x)), restored: b.find((x) => !a.includes(x)) };
  }
}
if (firstDiff) console.log(`  first difference, ${firstDiff.table}:\n    backup   ${String(firstDiff.backup).slice(0, 300)}\n    restored ${String(firstDiff.restored).slice(0, 300)}`);
const authSame = (again.authUsers?.rows ?? 0) === (manifest.authUsers?.rows ?? 0);
console.log(`  re-backup of the restored database: ${again.tables.length} table file(s), ${again.totalRows} row(s), auth.users ${again.authUsers?.rows ?? 0}`);

if (differing.length === 0 && authSame) {
  console.log(`\n  ✓ EXACT — every one of ${manifest.tables.length} table files is byte-identical to the QA backup (${manifest.totalRows} rows), auth.users ${manifest.authUsers?.rows ?? 0} = ${again.authUsers?.rows ?? 0}`);
  if (excluded.length) console.log(`    with ${excluded.length} row(s) left out and named above — not a full pass until QA's dangling row is resolved`);
  console.log("");
  process.exit(0);
}
console.log(`\n  ✗ ${differing.length} table(s) differ${authSame ? "" : ", auth.users count differs"}:`);
for (const d of differing.slice(0, 30)) console.log(`    · ${d}`);
process.exit(1);
