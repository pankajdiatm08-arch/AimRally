#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  RESTORE A BACKUP INTO A FRESHLY MIGRATED DATABASE
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  npm run restore:db -- --from backups/qa-<stamp> --url-env SCRATCH_DB_URL --dry-run
 *  npm run restore:db -- --from backups/qa-<stamp> --url-env SCRATCH_DB_URL
 *
 *  The target must ALREADY have the migrations applied (`npm run migrate`
 *  or `npm run migrate:pg` against it first) — this restores data, never
 *  schema. See docs/BACKUPS.md for the full drill.
 *
 *  What it refuses, and why:
 *    · a folder with no manifest, or a file whose sha256 does not match
 *    · a target with no migration ledger, or one older than the backup
 *    · a target with rows in any table a migration does not seed, or in
 *      auth.users — that is a database in use. `--force` replaces those
 *      tables' contents (auth.users is only ever added to, never deleted).
 *    · a PRODUCTION backup into QA — production personal data does not go
 *      to a lower environment.
 *    · `--env prod` without `--confirm-prod`.
 *
 *  ONE TRANSACTION. Every row lands and every foreign key resolves, or
 *  nothing is committed. `--dry-run` does the whole load and rolls back.
 *  Why triggers are off during the load: scripts/lib/db-backup.mjs.
 *
 *  Flags: --from DIR  (--url-env NAME | --env qa|prod | --url URL)
 *         [--force] [--dry-run] [--no-auth-users] [--confirm-prod]
 */
import pg from "pg";
import { join, resolve } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { RestoreRefused, connectPg, envLocal, restoreDatabase } from "./lib/db-backup.mjs";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const die = (msg, code = 1) => { console.error(`\n✗ ${msg}\n`); process.exit(code); };

const from = opt("--from");
if (!from) die("Say which backup with --from backups/<env>-<stamp>.", 2);
const fromDir = resolve(from);
const manifestPath = join(fromDir, "manifest.json");
if (!existsSync(manifestPath)) die(`${fromDir} has no manifest.json — not a backup, or an interrupted one.`, 2);
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

const env = opt("--env");
if (env !== undefined && env !== "qa" && env !== "prod") die("--env must be qa or prod.", 2);
if (env === "prod" && !flag("--confirm-prod")) {
  die("Restoring into PRODUCTION needs --confirm-prod as well. Rehearse with --dry-run first.", 2);
}
if (env === "qa" && manifest.env === "prod") {
  die("This is a PRODUCTION backup. Production personal data is never restored into QA — use a scratch project you delete afterwards (docs/BACKUPS.md).", 2);
}

const fileEnv = envLocal();
const fromEnv = (name) => process.env[name] ?? fileEnv[name] ?? "";
const urlVar = opt("--url-env") ?? (env === "qa" ? "SUPABASE_DB_URL_QA" : env === "prod" ? "SUPABASE_DB_URL_PROD" : undefined);
const rawUrl = opt("--url") ?? (urlVar ? fromEnv(urlVar) : "");
if (!rawUrl) die("Name the target explicitly: --url-env NAME (preferred), --env qa|prod, or --url.", 2);
if (opt("--url")) console.warn("  ! --url puts the password in shell history; prefer --url-env.");

let conn;
try {
  conn = await connectPg(pg, rawUrl, "mentorpool:restore-db");
} catch (e) {
  die(e.message, 2);
}

const dryRun = flag("--dry-run");
console.log(
  `\n▸ restore${dryRun ? " (DRY RUN — rolls back)" : ""}` +
  `\n  from   : ${fromDir}` +
  `\n           ${manifest.env} backup of ${manifest.source}, taken ${manifest.finishedAt}, ${manifest.totalRows} row(s), at ${manifest.latestMigration ?? "(no ledger)"}` +
  `\n  into   : ${conn.label}\n`,
);
if (manifest.env === "prod") {
  console.warn("  ! A production backup holds real personal data. Delete the target once you are done with it.\n");
}

const started = Date.now();
try {
  const { summary } = await restoreDatabase(conn.db, {
    fromDir,
    migrationsDir: join(process.cwd(), "supabase", "migrations"),
    force: flag("--force"),
    dryRun,
    includeAuthUsers: !flag("--no-auth-users"),
  });
  for (const w of summary.warnings) console.warn(`  ! ${w}`);
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  console.log(
    `\n✓ ${summary.committed ? "Restored" : "Dry run passed — nothing committed"}: ` +
    `${summary.rows} row(s) in ${summary.tables} table(s), ${summary.authUsers} auth user(s), ` +
    `${summary.sequences} sequence(s), mode "${summary.mode}", ${secs}s\n`,
  );
} catch (e) {
  if (e instanceof RestoreRefused) die(`Refused: ${e.message}`, 3);
  die(`Restore failed and was rolled back; the target is unchanged. ${e.code ? `${e.code} ` : ""}${e.message}`, 4);
} finally {
  await conn.client.end().catch(() => {});
}
