#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  BACK UP THE DATABASE — because Supabase's free tier does not
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  npm run backup:db -- --env qa
 *  npm run backup:db -- --env prod
 *  npm run backup:db -- --env qa --url-env SOME_OTHER_VAR
 *
 *  Writes backups/<env>-<timestamp>/ with one NDJSON file per public table,
 *  a minimal auth.users (id, email, phone, created_at — if readable), and a
 *  manifest.json carrying row counts, the latest applied migration and a
 *  sha256 per file. Format and guarantees: scripts/lib/db-backup.mjs.
 *  Schedule, retention and restore drills: docs/BACKUPS.md.
 *
 *  ⚠️  --env IS REQUIRED, EVEN WITH --url. A backup whose folder does not
 *      say which environment it came from is how production personal data
 *      ends up restored into QA.
 *
 *  ⚠️  READ-ONLY. One `repeatable read, read only` transaction: this cannot
 *      write to the database it is backing up, and every table comes from
 *      the same instant.
 *
 *  ⚠️  THE OUTPUT IS PERSONAL DATA. `backups/` is gitignored and excluded
 *      from release packages. Store copies encrypted, and delete them on the
 *      retention schedule in docs/BACKUPS.md.
 *
 *  The URL comes from SUPABASE_DB_URL_QA / SUPABASE_DB_URL_PROD (environment
 *  first, then .env.local), or --url-env NAME. --url works but puts the
 *  password in shell history. The password is never printed.
 */
import pg from "pg";
import { join, resolve } from "node:path";
import { backupDatabase, connectPg, envLocal } from "./lib/db-backup.mjs";

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const die = (msg, code = 1) => { console.error(`\n✗ ${msg}\n`); process.exit(code); };

const env = opt("--env");
if (env !== "qa" && env !== "prod") die("Say which database with --env qa or --env prod. There is no default.", 2);

const fileEnv = envLocal();
const fromEnv = (name) => process.env[name] ?? fileEnv[name] ?? "";
const urlVar = opt("--url-env") ?? (env === "qa" ? "SUPABASE_DB_URL_QA" : "SUPABASE_DB_URL_PROD");
const rawUrl = opt("--url") ?? fromEnv(urlVar);
if (!rawUrl) die(`No connection string: set ${urlVar} (environment or .env.local), or pass --url-env NAME.`, 2);
if (opt("--url")) console.warn("  ! --url puts the password in shell history; prefer --url-env.");

const stamp = new Date().toISOString().replace(/\.\d+Z$/, "Z").replace(/:/g, "-");
const outDir = resolve(opt("--out") ?? "backups", `${env}-${stamp}`);

let conn;
try {
  conn = await connectPg(pg, rawUrl, "mentorpool:backup-db");
} catch (e) {
  die(e.message, 2);
}

console.log(`\n▸ backup ← ${env}   ${conn.label}\n`);
const started = Date.now();
try {
  const manifest = await backupDatabase(conn.db, { outDir, env, sourceLabel: conn.label });
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  console.log(
    `\n✓ ${manifest.tables.length} table(s), ${manifest.totalRows} row(s) in ${secs}s` +
    `\n  latest migration : ${manifest.latestMigration ?? "(no ledger)"}` +
    `\n  auth.users       : ${manifest.authUsers.included ? `${manifest.authUsers.rows} row(s)` : `not included — ${manifest.authUsers.reason}`}` +
    `\n  written to       : ${outDir}` +
    `\n  manifest         : ${join(outDir, "manifest.json")}\n`,
  );
} catch (e) {
  die(`Backup failed; nothing was kept. ${e.code ? `${e.code} ` : ""}${e.message}`, 3);
} finally {
  await conn.client.end().catch(() => {});
}
