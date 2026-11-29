#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  MIGRATE QA WITHOUT `psql`
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  npm run migrate:pg -- --dry-run     show what is pending, write nothing
 *  npm run migrate:pg                  apply every pending migration to QA
 *  npm run migrate:pg -- --to 230      apply pending migrations up to and
 *                                      including 230, and stop there
 *
 *  `--to` exists because a migration still being written sits in the same
 *  folder as finished ones: without it, applying the finished ones would
 *  also apply the draft — and a draft applied to QA can never be edited
 *  again (the checksum guard below refuses it).
 *
 *  `scripts/migrate.mjs` shells out to `psql`, which is not installed on the
 *  owner's Windows machine. This does the same job through the `pg` driver
 *  already in node_modules, with the same rules:
 *
 *    · forward-only, SHA-256 checksummed against `public.schema_migrations`
 *    · ONE transaction per migration with the ledger insert INSIDE it, so a
 *      migration and its ledger row succeed or fail together
 *    · refuses if an already-applied migration was edited
 *    · stops at the first failure; nothing from that migration is left behind
 *
 *  QA ONLY, ON PURPOSE. Production still goes through `migrate.mjs`, whose
 *  `--confirm` flag and QA-parity check are the guard rails that matter there.
 *  Do not extend this to prod without porting both.
 *
 *  ⚠️  APPLYING IS NOT PROVING. A migration that applies cleanly can still be
 *      unable to run (seven documented cases) and, on Supabase specifically,
 *      can leave a function callable by `anon` after a `revoke ... from
 *      public`. After applying, run `npm run qa:anon-surface`.
 *
 *  ⚠️  THE DIRECT HOST IS IPv6-ONLY. Node's `getaddrinfo` drops AAAA records
 *      on a machine without a configured IPv6 address and reports a
 *      misleading ENOTFOUND/ENOENT, so this resolves the address itself with
 *      `dns.resolve6` (c-ares, which does not do that) and connects by
 *      literal, keeping the hostname for TLS. No resolvable IPv6 route
 *      means a VPN is likely eating it - say so, and exit non-zero.
 *
 *  ⚠️  EVERY FAILED LOGIN COUNTS TOWARD A SUPABASE IP BAN. A wrong password
 *      is reported once and never retried.
 *
 *  Needs SUPABASE_DB_URL_QA (environment or .env.local).
 */
import pg from "pg";
import dns from "node:dns";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const dryRun = process.argv.includes("--dry-run");
const die = (msg, code = 1) => { console.error(`\n✗ ${msg}\n`); process.exit(code); };
const toArg = process.argv.indexOf("--to");
const upTo = toArg === -1 ? null : Number(process.argv[toArg + 1]);
if (toArg !== -1 && !Number.isInteger(upTo)) die("--to needs a migration number, e.g. --to 230", 2);

function envLocal() {
  const p = join(process.cwd(), ".env.local");
  if (!existsSync(p)) return {};
  const out = {};
  for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "").replace(/\\\$/g, "$");
  }
  return out;
}
const rawUrl = process.env.SUPABASE_DB_URL_QA ?? envLocal().SUPABASE_DB_URL_QA ?? "";
if (!/^postgres(?:ql)?:\/\//i.test(rawUrl)) die("Set SUPABASE_DB_URL_QA to the direct Postgres connection string.", 2);

const u = new URL(rawUrl);
const config = {
  user: decodeURIComponent(u.username),
  password: decodeURIComponent(u.password),
  database: u.pathname.replace(/^\//, "") || "postgres",
  port: Number(u.port || 5432),
  connectionTimeoutMillis: 20_000,
};

/** Resolve a hostname to something connectable, preferring a literal AAAA. */
async function route(host) {
  if (/^[\d.]+$/.test(host) || host.includes(":")) return { host, servername: undefined };
  try {
    const [v6] = await dns.promises.resolve6(host);
    if (v6) return { host: v6, servername: host };
  } catch { /* no AAAA: an ordinary IPv4 host (e.g. the pooler) */ }
  return { host, servername: undefined };
}
const r = await route(u.hostname);
const client = new pg.Client({
  ...config,
  host: r.host,
  ssl: { rejectUnauthorized: false, ...(r.servername ? { servername: r.servername } : {}) },
});
try {
  await client.connect();
} catch (e) {
  if (e.code === "28P01") die("Password refused (28P01). Not retrying: failed logins count toward an IP ban.", 2);
  if (["ENETUNREACH", "ENOTFOUND", "ENOENT", "ETIMEDOUT"].includes(e.code))
    die(`Could not reach the database: ${e.code}. The direct host is IPv6-only; a VPN that removes the IPv6 route is the usual cause.`, 2);
  die(`Could not connect: ${e.code ?? ""} ${e.message}`, 2);
}

const dir = join(process.cwd(), "supabase", "migrations");
const migrations = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort().map((file) => {
  const sql = readFileSync(join(dir, file), "utf8");
  return { file, sql, checksum: createHash("sha256").update(sql).digest("hex") };
});
if (!migrations.length) die("No migrations found.");

const q = (v) => `'${String(v).replaceAll("'", "''")}'`;

try {
  await client.query(readFileSync(join(process.cwd(), "scripts", "bootstrap-supabase.sql"), "utf8"));
  const ledger = new Map((await client.query(
    "select version, checksum_sha256 from public.schema_migrations order by version")).rows.map((x) => [x.version, x.checksum_sha256]));

  const edited = migrations.filter((m) => ledger.has(m.file) && ledger.get(m.file) !== m.checksum);
  if (edited.length) {
    console.error(`\n✗ ${edited.length} migration(s) were edited after being applied to QA:`);
    for (const m of edited) console.error(`    ${m.file}`);
    die("Create a new forward migration instead.", 3);
  }

  const allPending = migrations.filter((m) => !ledger.has(m.file));
  const pending = upTo === null ? allPending : allPending.filter((m) => Number.parseInt(m.file, 10) <= upTo);
  const heldBack = allPending.length - pending.length;
  console.log(`\n▸ migrations → QA   ${migrations.length} local file(s), ${ledger.size} recorded, ${pending.length} pending` +
    (heldBack ? ` (${heldBack} after ${upTo} held back by --to)` : ""));
  if (!pending.length) { console.log("✓ QA is already current" + (heldBack ? ` through ${upTo}` : "") + ".\n"); process.exit(0); }
  for (const m of pending) console.log(`    · ${m.file}`);
  if (dryRun) { console.log("\n✓ Dry run; nothing was applied.\n"); process.exit(0); }

  console.log("");
  for (const m of pending) {
    process.stdout.write(`  → ${m.file} ... `);
    try {
      await client.query([
        "begin;",
        `set local application_name = ${q(`mentorpool:${m.file}`)};`,
        "set local statement_timeout = '10min';",
        m.sql,
        ";",
        `insert into public.schema_migrations(version, checksum_sha256, applied_by) values (${q(m.file)}, ${q(m.checksum)}, 'mentorpool-migrate-pg');`,
        "commit;",
      ].join("\n"));
      console.log("done");
    } catch (e) {
      console.log("FAILED");
      await client.query("rollback").catch(() => {});
      console.error(`\n  ${m.file} was rolled back; nothing from it is in QA.`);
      console.error(`  code    : ${e.code ?? "?"}\n  message : ${e.message}`);
      if (e.detail) console.error(`  detail  : ${e.detail}`);
      if (e.hint) console.error(`  hint    : ${e.hint}`);
      die("Stopped at the first failure.", 4);
    }
  }
  console.log(`\n✓ QA is current through ${pending.at(-1).file}${heldBack ? ` (${heldBack} later file(s) held back)` : ""}. Now run: npm run qa:anon-surface\n`);
} finally {
  await client.end().catch(() => {});
}
