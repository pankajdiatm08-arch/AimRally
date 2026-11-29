#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  DOES A BACKUP ACTUALLY RESTORE? — proved on real Postgres, offline
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  npm run verify:backup-restore        (runs under tsx; needs mock-data/)
 *
 *  A backup nobody has restored is a hope, not a backup. This takes the
 *  demo dataset in PGlite (Postgres 18, in-process — every migration, the
 *  CSV fixtures), backs it up with scripts/lib/db-backup.mjs, restores it
 *  into a SECOND, freshly migrated PGlite with the same library, and
 *  compares every table row for row (an md5 over each table's sorted
 *  `row_to_json`), every sequence, and auth.users.
 *
 *  It also proves the refusals: a tampered file, a non-empty target, and a
 *  dry run that must leave the target untouched — and the "target is newer
 *  than the backup" path, where a seed row only the target has must survive.
 *
 *  ⚠️  WHAT THIS DOES NOT PROVE. PGlite runs as a superuser over a shim of
 *      Supabase's auth schema. Against a real Supabase project, two things
 *      remain unproven until a scratch-project drill (docs/BACKUPS.md):
 *      whether the `postgres` role may `set session_replication_role`
 *      (Supabase's own restore guide does it, but it was not run here), and
 *      whether GoTrue accepts users restored with only id/email/phone.
 *
 *  ⚠️  THE SOURCE IS REPAIRED FIRST, AND THAT IS STATED, NOT HIDDEN. The
 *      CSV fixtures are loaded with foreign keys off, so the demo dataset
 *      has profiles with no auth.users row and some dangling references. A
 *      real Supabase database cannot (its FKs are enforced). The restore
 *      refuses dangling references — correctly — so this inserts the missing
 *      auth users and deletes the dangling rows in the in-memory SOURCE
 *      before backing it up, and prints how many.
 */
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { PGLITE_SHIM } from "./pglite-shim.mjs";
import {
  RestoreRefused, backupDatabase, foreignKeyOrphans, migrationSeededTables, pgliteDb, q, restoreDatabase,
} from "./lib/db-backup.mjs";

const MIGRATIONS = join(process.cwd(), "supabase", "migrations");
const failures = [];
const check = (ok, label, detail = "") => {
  console.log(`  ${ok ? "✓" : "✗"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(label);
};
const quiet = () => {};

/** What `migrate-pg.mjs` leaves behind: the ledger, one row per file. */
async function writeLedger(db) {
  await db.exec(readFileSync(join(process.cwd(), "scripts", "bootstrap-supabase.sql"), "utf8"));
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
    const sum = createHash("sha256").update(readFileSync(join(MIGRATIONS, file), "utf8")).digest("hex");
    await db.query(
      "insert into public.schema_migrations (version, checksum_sha256, applied_by) values ($1, $2, 'verify-backup-restore') on conflict do nothing",
      [file, sum],
    );
  }
}

async function freshMigrated() {
  const db = await PGlite.create({ extensions: { pgcrypto, pg_trgm } });
  await db.exec("create schema if not exists extensions; create extension if not exists pgcrypto; create extension if not exists pg_trgm;");
  await db.exec(PGLITE_SHIM);
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
    try {
      await db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
    } catch (e) {
      throw new Error(`Migration ${file} failed on the target: ${e.message}`);
    }
  }
  await writeLedger(db);
  return db;
}

async function tableFingerprints(db) {
  const { rows } = await db.query(
    `select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r','p') and c.relname <> 'schema_migrations' order by 1`,
  );
  const out = new Map();
  for (const { name } of rows) {
    const { rows: [r] } = await db.query(
      `select count(*)::int as n,
              coalesce(md5(string_agg(row_to_json(t)::text, E'\\n' order by row_to_json(t)::text)), '') as h
         from public.${q(name)} t`,
    );
    out.set(name, `${r.n}:${r.h}`);
  }
  const { rows: [a] } = await db.query(
    `select count(*)::int as n,
            coalesce(md5(string_agg(json_build_array(id, email, phone, created_at)::text, E'\\n' order by id)), '') as h
       from auth.users`,
  );
  out.set("auth.users(id,email,phone,created_at)", `${a.n}:${a.h}`);
  const { rows: seqs } = await db.query(
    `select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'S' order by 1`,
  );
  for (const { name } of seqs) {
    const { rows: [s] } = await db.query(`select last_value::text as v, is_called from public.${q(name)}`);
    out.set(`sequence ${name}`, `${s.v}:${s.is_called}`);
  }
  return out;
}

function diff(a, b, { ignore = [] } = {}) {
  const bad = [];
  for (const [k, v] of a) {
    if (ignore.includes(k)) continue;
    if (b.get(k) !== v) bad.push(`${k}: source ${v.split(":")[0]} vs target ${(b.get(k) ?? "absent").split(":")[0]}`);
  }
  return bad;
}

async function expectRefusal(label, run, pattern) {
  try {
    await run();
    check(false, label, "it went through");
  } catch (e) {
    check(e instanceof RestoreRefused && pattern.test(e.message), label, e.message.slice(0, 140));
  }
}

const t0 = Date.now();
console.log("\n▸ booting the SOURCE: every migration + the CSV demo dataset (PGlite)…");
process.env.PGLITE_SEED_CSV = "1";
process.env.MOCK_DATA_DIR = "mock-data";
const { pglite } = await import("../src/lib/db/pglite/instance.ts");
const source = await pglite();
await writeLedger(source);

console.log("▸ booting the TARGET: every migration, nothing else…");
const target = await freshMigrated();
const srcDb = pgliteDb(source);
const tgtDb = pgliteDb(target);
console.log(`  (${((Date.now() - t0) / 1000).toFixed(0)}s)\n`);

// ── 1. Would a freshly migrated target be read as "in use"? ───────────
const seeded = migrationSeededTables(MIGRATIONS);
const { rows: tgtTables } = await target.query(
  `select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r','p') and c.relname <> 'schema_migrations'`,
);
const nonEmptyFresh = [];
for (const { name } of tgtTables) {
  const { rows: [r] } = await target.query(`select exists (select 1 from public.${q(name)}) as x`);
  if (r.x) nonEmptyFresh.push(name);
}
const unexplained = nonEmptyFresh.filter((t) => !seeded.has(t));
check(
  unexplained.length === 0,
  `every table a fresh migration fills is recognised as migration-seeded (${nonEmptyFresh.length} non-empty)`,
  unexplained.length ? `not recognised: ${unexplained.join(", ")}` : "",
);

// ── 2. Repair the source's fixture-only inconsistencies ───────────────
await source.exec("set session_replication_role = replica");
const addedUsers = await source.query(
  `insert into auth.users (id, email) select p.id, p.email from public.profiles p
    where not exists (select 1 from auth.users u where u.id = p.id)`,
);
let deleted = 0;
for (let pass = 0; pass < 10; pass++) {
  const orphans = await foreignKeyOrphans(srcDb);
  if (!orphans.length) break;
  for (const o of orphans) {
    const notNull = o.columns.map((c) => `c.${q(c)} is not null`).join(" and ");
    const join_ = o.columns.map((c, i) => `p.${q(o.parentColumns[i])} = c.${q(c)}`).join(" and ");
    const res = await source.query(
      `delete from ${o.child} c where ${notNull} and not exists (select 1 from ${o.parent} p where ${join_})`,
    );
    deleted += res.affectedRows ?? 0;
  }
}
await source.exec("set session_replication_role = origin");
const stillOrphaned = await foreignKeyOrphans(srcDb);
console.log(`  source repaired: +${addedUsers.affectedRows ?? 0} auth user(s) for fixture profiles, ${deleted} dangling fixture row(s) removed`);
check(stillOrphaned.length === 0, "the source is foreign-key consistent before backup");

// ── 3. Back up ────────────────────────────────────────────────────────
// ⚠️  SMALL SIZES ON PURPOSE. No table in the demo data is over 1,000 rows,
//     so at the shipped sizes the cursor path and multi-batch restore would
//     never run here. 50 / 40 force both; the default-size backup below must
//     then produce byte-identical files, proving the two read paths agree.
const FETCH = 50;
const BATCH = 40;
const work = mkdtempSync(join(tmpdir(), "mentorpool-backup-verify-"));
const dir = join(work, "pglite-backup");
const manifest = await backupDatabase(srcDb, { outDir: dir, env: "qa", sourceLabel: "pglite source", log: quiet, fetchRows: FETCH });
check(manifest.tables.length > 100, `backup wrote ${manifest.tables.length} table file(s), ${manifest.totalRows} row(s)`);
const cursored = manifest.tables.filter((t) => t.rows > FETCH);
check(cursored.length > 0, `${cursored.length} table(s) went through the cursor path (> ${FETCH} rows, largest ${Math.max(...manifest.tables.map((t) => t.rows))})`);
const plain = await backupDatabase(srcDb, { outDir: join(work, "default-sizes"), env: "qa", sourceLabel: "pglite source", log: quiet });
const differing = manifest.tables.filter((t, i) => plain.tables[i]?.sha256 !== t.sha256).map((t) => t.name);
check(differing.length === 0, "cursor and single-query reads write byte-identical files", differing.join(", "));
check(manifest.authUsers.included === true, `auth.users included (${manifest.authUsers.rows ?? 0} row(s))`);
check(Boolean(manifest.latestMigration), `manifest records the latest migration (${manifest.latestMigration})`);
const before = await tableFingerprints(source);

// ── 4. Tampered file → refused before anything is touched ─────────────
const tampered = join(work, "tampered");
cpSync(dir, tampered, { recursive: true });
const victim = manifest.tables.find((t) => t.rows > 0);
appendFileSync(join(tampered, victim.file), " ");
await expectRefusal(
  "a file that does not match its sha256 is refused",
  () => restoreDatabase(tgtDb, { fromDir: tampered, migrationsDir: MIGRATIONS, batchRows: BATCH,log: quiet }),
  /sha256/,
);

// ── 5a. Triggers are off during the load, so foreign keys are checked by
//        hand. Without the auth users, every profile dangles: it must abort.
try {
  await restoreDatabase(tgtDb, { fromDir: dir, migrationsDir: MIGRATIONS, batchRows: BATCH,includeAuthUsers: false, log: quiet });
  check(false, "a restore that would leave dangling foreign keys is aborted", "it committed");
} catch (e) {
  const { rows: [left] } = await target.query("select count(*)::int as n from public.profiles");
  check(
    /Foreign keys would be broken/.test(e.message) && /auth\.users/.test(e.message) && left.n === 0,
    "a restore that would leave dangling foreign keys is aborted, and rolled back",
    e.message.slice(0, 120),
  );
}

// ── 5. Dry run: full load, then nothing committed ─────────────────────
const dry = await restoreDatabase(tgtDb, { fromDir: dir, migrationsDir: MIGRATIONS, batchRows: BATCH,dryRun: true, log: quiet });
const { rows: [afterDry] } = await target.query("select count(*)::int as n from public.profiles");
check(dry.summary.committed === false && afterDry.n === 0, `dry run loaded ${dry.summary.rows} row(s) and left the target untouched`);

// ── 6. The real restore, compared row for row ─────────────────────────
const real = await restoreDatabase(tgtDb, { fromDir: dir, migrationsDir: MIGRATIONS, batchRows: BATCH,log: quiet });
check(real.summary.committed === true, `restore committed ${real.summary.rows} row(s), ${real.summary.authUsers} auth user(s), ${real.summary.sequences} sequence(s)`);
const after = await tableFingerprints(target);
const mismatches = diff(before, after);
check(mismatches.length === 0, `every table, auth.users and every sequence match the source (${before.size} compared)`, mismatches.slice(0, 6).join("; "));

// ── 7. A target in use is refused; --force replaces ───────────────────
await expectRefusal(
  "restoring over a database in use is refused without --force",
  () => restoreDatabase(tgtDb, { fromDir: dir, migrationsDir: MIGRATIONS, batchRows: BATCH,log: quiet }),
  /not empty/,
);
await restoreDatabase(tgtDb, { fromDir: dir, migrationsDir: MIGRATIONS, batchRows: BATCH,force: true, log: quiet });
const afterForce = diff(before, await tableFingerprints(target));
check(afterForce.length === 0, "--force replaces the contents and still matches the source exactly", afterForce.slice(0, 6).join("; "));

// ── 8. Target newer than the backup: its own seed rows survive ────────
await target.query("insert into public.schema_migrations (version, checksum_sha256) values ('zzz_future.sql', 'x')");
// Triggers off, so the stand-in "newer migration seed" writes no audit row
// that would then (correctly) be replaced and muddy the comparison.
await target.exec("set session_replication_role = replica");
await target.query(
  `insert into public.feature_flags
   select (jsonb_populate_record(null::public.feature_flags, to_jsonb(f) || jsonb_build_object('key', 'zzzFutureFlag'))).*
     from public.feature_flags f limit 1`,
);
await target.exec("set session_replication_role = origin");
const ahead = await restoreDatabase(tgtDb, { fromDir: dir, migrationsDir: MIGRATIONS, batchRows: BATCH,force: true, log: quiet });
const { rows: [future] } = await target.query("select count(*)::int as n from public.feature_flags where key = 'zzzFutureFlag'");
const aheadDiff = diff(before, await tableFingerprints(target), { ignore: ["feature_flags"] });
check(
  future.n === 1 && aheadDiff.length === 0 && /upsert/.test(ahead.summary.mode),
  "a target ahead of the backup keeps its newer seed rows and matches everywhere else",
  aheadDiff.slice(0, 4).join("; "),
);

// ── 9. Target behind the backup → refused ─────────────────────────────
await target.query("delete from public.schema_migrations where version = $1", [manifest.latestMigration]);
await expectRefusal(
  "a target that has not applied the backup's latest migration is refused",
  () => restoreDatabase(tgtDb, { fromDir: dir, migrationsDir: MIGRATIONS, batchRows: BATCH,force: true, log: quiet }),
  /has not applied/,
);

rmSync(work, { recursive: true, force: true });
await source.close();
await target.close();
console.log(
  `\n${failures.length ? `✗ ${failures.length} check(s) failed` : "✓ backup → restore round-trip verified on real Postgres"} ` +
  `(${((Date.now() - t0) / 1000).toFixed(0)}s)\n`,
);
process.exit(failures.length ? 1 : 0);
