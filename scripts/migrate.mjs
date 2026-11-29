#!/usr/bin/env node
/**
 * Forward-only, checksum-verified Supabase/Postgres migration runner.
 *
 * Why this uses the direct Postgres URL instead of an arbitrary `exec_sql`
 * RPC: a migration is many SQL statements and its SQL plus ledger insert must
 * succeed in one transaction. `psql` gives us ON_ERROR_STOP and a real
 * transaction boundary; a generic security-definer SQL executor does not.
 *
 * Usage:
 *   npm run migrate -- --env qa --dry-run
 *   npm run migrate -- --env qa
 *   npm run migrate -- --env prod --dry-run --confirm
 *   npm run migrate -- --env prod --confirm
 *
 * Required secrets:
 *   SUPABASE_DB_URL_QA
 *   SUPABASE_DB_URL_PROD
 *
 * Production additionally reads the QA ledger and refuses to proceed unless
 * every local migration has already been applied to QA with the same SHA-256.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const has = (name) => args.includes(`--${name}`);
const value = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const target = value("env");
const dryRun = has("dry-run");
const confirmed = has("confirm");
const operator = process.env.GITHUB_ACTOR || process.env.USER || "mentorpool-release";

function die(message) {
  console.error(`\n✗ ${message}\n`);
  process.exit(1);
}

if (!target || !["qa", "prod"].includes(target)) die("Specify --env qa or --env prod.");
if (target === "prod" && !confirmed) {
  die("Production requires --confirm. QA must be fully migrated and verified first.");
}

const suffix = target.toUpperCase();
const dbUrl = process.env[`SUPABASE_DB_URL_${suffix}`];
if (!dbUrl || !/^postgres(?:ql)?:\/\//i.test(dbUrl)) {
  die(`Set SUPABASE_DB_URL_${suffix} to the direct or pooler Postgres connection string.`);
}
const qaUrl = process.env.SUPABASE_DB_URL_QA;
if (target === "prod" && (!qaUrl || !/^postgres(?:ql)?:\/\//i.test(qaUrl))) {
  die("Production parity check requires SUPABASE_DB_URL_QA as well as SUPABASE_DB_URL_PROD.");
}

const psqlVersion = spawnSync("psql", ["--version"], { encoding: "utf8" });
if (psqlVersion.status !== 0) {
  die("`psql` is required. Install PostgreSQL client tools, then rerun the migration command.");
}

const root = process.cwd();
const migrationDir = join(root, "supabase", "migrations");
const bootstrapPath = join(root, "scripts", "bootstrap-supabase.sql");
if (!existsSync(bootstrapPath)) die("scripts/bootstrap-supabase.sql is missing.");
const files = readdirSync(migrationDir).filter((file) => file.endsWith(".sql")).sort();
if (!files.length) die("No migrations found.");

const migrations = files.map((file) => {
  const sql = readFileSync(join(migrationDir, file), "utf8");
  return {
    file,
    sql,
    checksum: createHash("sha256").update(sql).digest("hex"),
  };
});

function runPsql(url, { sql, tuples = false, quiet = false } = {}) {
  const psqlArgs = [url, "--no-psqlrc", "-X", "-v", "ON_ERROR_STOP=1"];
  if (tuples) psqlArgs.push("-A", "-t", "-F", "\t");
  if (quiet) psqlArgs.push("-q");
  const result = spawnSync("psql", psqlArgs, {
    input: sql,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, PGAPPNAME: `mentorpool-migrate-${target}`, PGCONNECT_TIMEOUT: "20" },
  });
  if (result.status !== 0) {
    const detail = String(result.stderr || result.stdout || "psql failed").trim();
    throw new Error(detail);
  }
  return String(result.stdout || "");
}

function quote(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function ensureLedger(url) {
  runPsql(url, { sql: readFileSync(bootstrapPath, "utf8"), quiet: true });
}

function readLedger(url) {
  ensureLedger(url);
  const output = runPsql(url, {
    tuples: true,
    sql: "select version, checksum_sha256 from public.schema_migrations order by version;\n",
  });
  const result = new Map();
  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [version, checksum] = line.split("\t");
    if (version) result.set(version, checksum || "");
  }
  return result;
}

function assertNoEditedMigrations(ledger, label) {
  for (const migration of migrations) {
    const applied = ledger.get(migration.file);
    if (applied && applied !== migration.checksum) {
      die(`${migration.file} was edited after it was applied to ${label}. Create a new forward migration instead.`);
    }
  }
}

function assertQaParity() {
  const ledger = readLedger(qaUrl);
  assertNoEditedMigrations(ledger, "QA");
  const missing = migrations.filter((migration) => ledger.get(migration.file) !== migration.checksum);
  if (missing.length) {
    die(`Production refused: QA is missing ${missing.length} local migration(s), starting with ${missing[0].file}.`);
  }
  console.log(`✓ QA parity: all ${migrations.length} migration checksums match.`);
}

function applyMigration(url, migration) {
  // Migrations are deliberately screened by verify:migrations for statements
  // that cannot run inside a transaction (for example CREATE INDEX CONCURRENTLY).
  const script = [
    "\\set ON_ERROR_STOP on",
    "begin;",
    `set local application_name = ${quote(`mentorpool:${migration.file}`)};`,
    migration.sql,
    `insert into public.schema_migrations(version, checksum_sha256, applied_by) values (` +
      `${quote(migration.file)}, ${quote(migration.checksum)}, ${quote(operator)});`,
    "commit;",
    "",
  ].join("\n");
  runPsql(url, { sql: script, quiet: true });
}

try {
  console.log(`\n▸ MentorPool migrations → ${target.toUpperCase()}`);
  console.log(`  ${migrations.length} local migration file(s); checksums are SHA-256.`);
  if (target === "prod") assertQaParity();

  const ledger = readLedger(dbUrl);
  assertNoEditedMigrations(ledger, target.toUpperCase());
  const pending = migrations.filter((migration) => !ledger.has(migration.file));

  if (!pending.length) {
    console.log("✓ Database is already current.\n");
    process.exit(0);
  }

  console.log(`  ${pending.length} pending migration(s):`);
  for (const migration of pending) console.log(`    · ${migration.file}`);
  if (dryRun) {
    console.log("\n✓ Dry run complete; nothing was applied.\n");
    process.exit(0);
  }

  for (const migration of pending) {
    process.stdout.write(`  → ${migration.file} ... `);
    applyMigration(dbUrl, migration);
    console.log("done");
  }
  console.log(`\n✓ ${target.toUpperCase()} is current through ${migrations.at(-1).file}.\n`);
} catch (error) {
  die(error instanceof Error ? error.message : String(error));
}
