/**
 * ═══════════════════════════════════════════════════════════════════════
 *  BACKUP AND RESTORE — the shared implementation
 * ═══════════════════════════════════════════════════════════════════════
 *  Used by scripts/backup-db.mjs, scripts/restore-db.mjs and
 *  scripts/verify-backup-restore.mjs. One copy, because a restore tested
 *  against PGlite is only evidence about the restore that ships if it is
 *  literally the same code.
 *
 *  Everything here talks to a minimal `{ query(text, params) → { rows,
 *  rowCount } }`, so it runs unchanged over the `pg` driver (Supabase) and
 *  over PGlite (in-process Postgres, for the round-trip test).
 *
 *  ─── THE FORMAT ─────────────────────────────────────────────────────────
 *
 *  One NDJSON file per table, one row per line, each line produced BY
 *  POSTGRES as `row_to_json(t)`. JavaScript never parses a row: the restore
 *  hands the same text back to `jsonb_populate_recordset`. So a bigint past
 *  2^53, a numeric(20,4), a bytea, a timestamptz with microseconds — none
 *  of them ever pass through a JS number or Date, and none of them can be
 *  rounded on the way through.
 *
 *  `manifest.json` is written LAST. A folder without one is an interrupted
 *  backup and the restore refuses it.
 */
import dns from "node:dns";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, readdirSync } from "node:fs";
import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";

export const FORMAT = "mentorpool-db-backup";
export const FORMAT_VERSION = 1;

/** Rows per cursor FETCH. Memory is bounded by this, not by the table. */
const FETCH_ROWS = 1000;
/** A restore batch closes at whichever comes first. */
const BATCH_ROWS = 500;
const BATCH_BYTES = 2 * 1024 * 1024;

/** The ledger describes the TARGET's schema, never data to copy across. */
const LEDGER = "schema_migrations";

export const q = (ident) => `"${String(ident).replaceAll('"', '""')}"`;

// ── Connection ──────────────────────────────────────────────────────────

/** `.env.local`, parsed the way scripts/migrate-pg.mjs parses it. */
export function envLocal() {
  const p = join(process.cwd(), ".env.local");
  if (!existsSync(p)) return {};
  const out = {};
  for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "").replace(/\\\$/g, "$");
  }
  return out;
}

/** Throws a message that never contains the URL — it carries the password. */
export function parsePgUrl(rawUrl) {
  if (!/^postgres(?:ql)?:\/\//i.test(rawUrl ?? "")) {
    throw new Error("Not a postgres:// connection string (value not shown).");
  }
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new Error("The connection string does not parse as a URL (value not shown).");
  }
  return {
    host: u.hostname.replace(/^\[|\]$/g, ""),
    port: Number(u.port || 5432),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: u.pathname.replace(/^\//, "") || "postgres",
  };
}

/**
 * ⚠️  THE QA DIRECT HOST IS IPv6-ONLY, and Node's getaddrinfo drops AAAA
 *     records on this machine intermittently. Same remedy as migrate-pg.mjs:
 *     resolve AAAA with c-ares, connect to the literal, keep the hostname
 *     for TLS SNI. A host with no AAAA (the pooler) is used as-is.
 */
async function route(host) {
  if (/^[\d.]+$/.test(host) || host.includes(":")) return { host, servername: undefined };
  try {
    const [v6] = await dns.promises.resolve6(host);
    if (v6) return { host: v6, servername: host };
  } catch { /* no AAAA: an ordinary IPv4 host */ }
  return { host, servername: undefined };
}

/**
 * Connect once. A refused password is NOT retried: every failed login counts
 * toward a Supabase IP ban.
 */
export async function connectPg(pg, rawUrl, applicationName) {
  const cfg = parsePgUrl(rawUrl);
  const r = await route(cfg.host);
  const client = new pg.Client({
    user: cfg.user,
    password: cfg.password,
    database: cfg.database,
    port: cfg.port,
    host: r.host,
    application_name: applicationName,
    connectionTimeoutMillis: 20_000,
    ssl: { rejectUnauthorized: false, ...(r.servername ? { servername: r.servername } : {}) },
  });
  try {
    await client.connect();
  } catch (e) {
    if (e.code === "28P01") throw new Error("Password refused (28P01). Not retrying: failed logins count toward an IP ban.");
    if (["ENETUNREACH", "ENOTFOUND", "ENOENT", "ETIMEDOUT", "EHOSTUNREACH"].includes(e.code)) {
      throw new Error(`Could not reach ${cfg.host}: ${e.code}. The direct host is IPv6-only; a VPN that removes the IPv6 route is the usual cause.`);
    }
    throw new Error(`Could not connect to ${cfg.host}: ${e.code ?? ""} ${e.message}`);
  }
  return {
    client,
    label: `${cfg.host}:${cfg.port}/${cfg.database} as ${cfg.user}`,
    db: {
      query: async (text, params) => {
        const res = await client.query(text, params);
        return { rows: res.rows, rowCount: res.rowCount ?? 0 };
      },
    },
  };
}

/** The same interface over PGlite, for the round-trip test. */
export function pgliteDb(pglite) {
  return {
    query: async (text, params) => {
      const res = await pglite.query(text, params);
      return { rows: res.rows, rowCount: res.affectedRows ?? 0 };
    },
  };
}

// ── Catalog ─────────────────────────────────────────────────────────────
//
// ⚠️  ROUND TRIPS ARE THE COST, NOT ROWS. QA is in Sydney and a round trip
//     from here is ~300ms. The first version asked six questions per table
//     and took 422s to back up 2,050 rows across 230 tables. So the catalog
//     is ONE query, a table that fits in one batch is ONE query, and the
//     restore asks "which tables are empty?" and "is any foreign key
//     dangling?" once each, for every table at the same time.

export const lit = (s) => `'${String(s).replaceAll("'", "''")}'`;

/** Every base table in `public`: RLS visibility, columns, primary key — one query. */
async function catalog(db) {
  const { rows } = await db.query(
    `select c.relname as name,
            c.relrowsecurity as rls,
            (select r.rolsuper or r.rolbypassrls from pg_roles r where r.rolname = current_user)
              or pg_has_role(current_user, c.relowner, 'USAGE') as sees_all_rows,
            (select json_agg(json_build_object('name', a.attname, 'generated', a.attgenerated <> '') order by a.attnum)
               from pg_attribute a
              where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped)::text as columns,
            (select json_agg(a.attname order by array_position(i.indkey::int2[], a.attnum))
               from pg_index i
               join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
              where i.indrelid = c.oid and i.indisprimary)::text as pk
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
      order by c.relname`,
  );
  return rows.map((r) => ({
    name: r.name,
    rls: r.rls === true,
    seesAllRows: r.sees_all_rows === true,
    columns: JSON.parse(r.columns ?? "[]"),
    primaryKey: JSON.parse(r.pk ?? "[]"),
  }));
}

async function latestMigration(db) {
  const { rows: exists } = await db.query(`select to_regclass('public.schema_migrations') is not null as present`);
  if (!exists[0]?.present) return { present: false, latest: null, count: 0, versions: new Set() };
  const { rows } = await db.query(`select version from public.schema_migrations order by version`);
  const versions = rows.map((r) => r.version);
  return { present: true, latest: versions.at(-1) ?? null, count: versions.length, versions: new Set(versions) };
}

// ── Backup ──────────────────────────────────────────────────────────────

/**
 * Write one query's `j` column to an NDJSON file, hashing as it goes.
 * Returns rows, bytes and sha256.
 *
 * A table that fits in one batch — nearly every table here — costs ONE
 * round trip. A larger one is re-read through a server-side cursor, so
 * memory stays bounded by FETCH_ROWS however big the table grows.
 */
async function dumpQuery(db, selectSql, path, fetchRows = FETCH_ROWS) {
  const hash = createHash("sha256");
  // Owner-only on POSIX: these files hold names, emails and phone numbers.
  // (Windows ignores the mode; the folder's ACL is what protects it there.)
  const fh = await open(path, "w", 0o600);
  let rows = 0;
  let bytes = 0;
  const write = async (batch) => {
    if (batch.length === 0) return;
    const chunk = batch.map((r) => r.j).join("\n") + "\n";
    hash.update(chunk, "utf8");
    bytes += Buffer.byteLength(chunk, "utf8");
    rows += batch.length;
    await fh.write(chunk);
  };
  try {
    const { rows: probe } = await db.query(`${selectSql} limit ${fetchRows + 1}`);
    if (probe.length <= fetchRows) {
      await write(probe);
    } else {
      await db.query(`declare backup_cursor no scroll cursor for ${selectSql}`);
      for (;;) {
        const { rows: batch } = await db.query(`fetch forward ${fetchRows} from backup_cursor`);
        await write(batch);
        if (batch.length < fetchRows) break;
      }
      await db.query("close backup_cursor");
    }
  } finally {
    await fh.close();
  }
  return { rows, bytes, sha256: hash.digest("hex") };
}

/**
 * Dump every base table in `public` (and a minimal `auth.users`, if this role
 * can read it) from ONE repeatable-read, read-only snapshot.
 *
 * `outDir` must not exist. Files are written into `<outDir>.partial` and the
 * folder is renamed only after the manifest is written, so an interrupted
 * run never looks like a backup.
 */
export async function backupDatabase(db, { outDir, env, sourceLabel, log = console.log, fetchRows = FETCH_ROWS }) {
  const started = new Date();
  if (existsSync(outDir)) throw new Error(`${outDir} already exists; refusing to overwrite a backup.`);
  const work = `${outDir}.partial`;
  await mkdir(work, { recursive: true, mode: 0o700 });

  await db.query("begin");
  try {
    // ⚠️  READ ONLY, AND ONE SNAPSHOT. Read-only means a bug in this script
    //     cannot write to the database it is protecting. Repeatable read
    //     means every table is read as of the same instant, so a payment
    //     row and the order it belongs to cannot straddle a commit.
    await db.query("set transaction isolation level repeatable read, read only");
    await db.query("set local statement_timeout = '10min'");
    // Wait briefly behind DDL (a migration mid-run), then fail rather than queue.
    await db.query("set local lock_timeout = '30s'");

    const { rows: [server] } = await db.query("select current_setting('server_version') as v");
    const ledger = await latestMigration(db);
    const tables = await catalog(db);

    // ⚠️  A BACKUP THAT RLS QUIETLY FILTERED IS WORSE THAN NO BACKUP: it
    //     restores "successfully" with rows missing. So a table this role
    //     would see through a policy is a hard stop, not a warning.
    const filtered = tables.filter((t) => t.rls && !t.seesAllRows);
    if (filtered.length) {
      throw new Error(
        `This role is subject to row-level security on ${filtered.length} table(s) ` +
        `(${filtered.slice(0, 5).map((t) => t.name).join(", ")}…), so a dump would silently miss rows. ` +
        "Connect as the table owner (the postgres role on Supabase).",
      );
    }

    const manifestTables = [];
    let totalRows = 0;
    for (const t of tables) {
      const file = `public.${t.name}.ndjson`;
      // Primary-key order: a deterministic file, so two backups of an
      // unchanged table hash the same and can be diffed.
      const order = t.primaryKey.length ? ` order by ${t.primaryKey.map((c) => `t.${q(c)}`).join(", ")}` : "";
      const res = await dumpQuery(
        db,
        `select row_to_json(t)::text as j from public.${q(t.name)} t${order}`,
        join(work, file),
        fetchRows,
      );
      totalRows += res.rows;
      manifestTables.push({
        schema: "public",
        name: t.name,
        file,
        rows: res.rows,
        bytes: res.bytes,
        sha256: res.sha256,
        columns: t.columns.map((c) => c.name),
        primaryKey: t.primaryKey,
      });
      log(`  ${String(res.rows).padStart(8)}  public.${t.name}`);
    }

    // Sequences: rows with explicit ids never advance them, so a restore
    // that skipped this would collide on the first insert the app makes.
    //
    // ⚠️  READ FROM EACH SEQUENCE, NOT FROM `pg_sequences`. That view's
    //     `last_value` is NULL whenever `is_called` is false — including
    //     after `setval(seq, 1107, false)`, which is exactly what a bulk
    //     load leaves behind. Restoring that as "never used" put five
    //     sequences back to 1. Caught by verify:backup-restore, not by
    //     review. All of them are still read in ONE statement.
    const { rows: seqNames } = await db.query(
      `select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'S' order by c.relname`,
    );
    const sequences = seqNames.length === 0 ? [] : (await db.query(
      seqNames.map(({ name }) =>
        `select ${lit(name)}::text as name, last_value::text as last_value, is_called from public.${q(name)}`,
      ).join("\nunion all\n"),
    )).rows.map((s) => ({ name: s.name, lastValue: s.last_value, isCalled: s.is_called === true }));

    // ⚠️  auth.users: ONLY id, email, phone, created_at, and only if this
    //     role can read it. `profiles.id` references it, so a public-schema
    //     restore cannot satisfy its own foreign keys without these rows.
    //     Nothing else of GoTrue's is taken: no password hashes, no
    //     identities, no sessions, no MFA factors.
    let authUsers;
    await db.query("savepoint auth_users");
    try {
      const res = await dumpQuery(
        db,
        `select json_build_object('id', u.id, 'email', u.email, 'phone', u.phone, 'created_at', u.created_at)::text as j
           from auth.users u order by u.id`,
        join(work, "auth.users.ndjson"),
        fetchRows,
      );
      await db.query("release savepoint auth_users");
      authUsers = { included: true, file: "auth.users.ndjson", columns: ["id", "email", "phone", "created_at"], ...res };
      totalRows += res.rows;
      log(`  ${String(res.rows).padStart(8)}  auth.users (id, email, phone, created_at only)`);
    } catch (e) {
      await db.query("rollback to savepoint auth_users");
      await rm(join(work, "auth.users.ndjson"), { force: true });
      authUsers = { included: false, reason: `${e.code ?? ""} ${e.message}`.trim() };
      log(`  auth.users NOT included: ${authUsers.reason}`);
    }

    await db.query("commit");

    const finished = new Date();
    const manifest = {
      format: FORMAT,
      formatVersion: FORMAT_VERSION,
      env,
      source: sourceLabel,
      serverVersion: server?.v ?? null,
      snapshot: "one transaction: repeatable read, read only",
      startedAt: started.toISOString(),
      finishedAt: finished.toISOString(),
      durationMs: finished.getTime() - started.getTime(),
      latestMigration: ledger.latest,
      migrationsRecorded: ledger.count,
      totalRows,
      tables: manifestTables,
      sequences,
      authUsers,
      notIncluded: [
        "Storage objects — the files in buckets. Back those up separately.",
        "auth.* beyond users(id, email, phone, created_at): identities, sessions, MFA, password hashes.",
        "Schemas other than public and auth.users (extensions, storage, realtime, Supabase internals).",
        "Roles and grants — they come from the migrations, not from data.",
      ],
    };
    await writeFile(join(work, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", { mode: 0o600 });
    await rename(work, outDir);
    return manifest;
  } catch (e) {
    await db.query("rollback").catch(() => {});
    // A half-written backup is still personal data and is never restorable
    // (no manifest), so it is removed rather than left lying around.
    await rm(work, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
}

// ── Restore ─────────────────────────────────────────────────────────────

/**
 * The SQL a migration file EXECUTES at apply time: comments removed, and
 * dollar-quoted bodies dropped unless they belong to a `do` block. A
 * function body runs later, at call time, so an `insert` inside one seeds
 * nothing — counting it would mark `audit_log` as "seeded by a migration"
 * and the restore would then overwrite a live audit trail without asking.
 */
export function executedSql(sql) {
  const src = sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
  const open = /\$([A-Za-z_][A-Za-z0-9_]*)?\$/g;
  let out = "";
  let i = 0;
  for (;;) {
    open.lastIndex = i;
    const m = open.exec(src);
    if (!m) { out += src.slice(i); break; }
    const close = src.indexOf(m[0], m.index + m[0].length);
    if (close < 0) { out += src.slice(i); break; }
    const before = src.slice(i, m.index);
    out += before;
    if (/\bdo\s*$/i.test(before)) out += ` ${src.slice(m.index + m[0].length, close)} `;
    i = close + m[0].length;
  }
  return out;
}

/**
 * Tables a migration puts rows into when it is applied — feature flags,
 * verticals, refund policies. A freshly migrated target is EXPECTED to have
 * rows in these, so they do not count as "this database is in use".
 */
export function migrationSeededTables(migrationsDir) {
  const seeded = new Set();
  const re = /\binsert\s+into\s+(?:"?([A-Za-z_][A-Za-z0-9_]*)"?\s*\.\s*)?"?([A-Za-z_][A-Za-z0-9_]*)"?/gi;
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = executedSql(readFileSync(join(migrationsDir, file), "utf8"));
    for (const m of sql.matchAll(re)) {
      const schema = (m[1] ?? "public").toLowerCase();
      if (schema === "public") seeded.add(m[2].toLowerCase());
    }
  }
  return seeded;
}

async function sha256File(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

/** Yield `[jsonArrayText, rowCount]` batches from an NDJSON file without parsing a row. */
async function* ndjsonBatches(path, batchRows = BATCH_ROWS) {
  const rl = createInterface({ input: createReadStream(path, { encoding: "utf8" }), crlfDelay: Infinity });
  let lines = [];
  let bytes = 0;
  for await (const line of rl) {
    if (!line) continue;
    lines.push(line);
    bytes += line.length;
    if (lines.length >= batchRows || bytes >= BATCH_BYTES) {
      yield [`[${lines.join(",")}]`, lines.length];
      lines = [];
      bytes = 0;
    }
  }
  if (lines.length) yield [`[${lines.join(",")}]`, lines.length];
}

/**
 * Every foreign key in `public` that has a row pointing at nothing.
 * MATCH SIMPLE semantics: a key with any NULL column is not checked, exactly
 * as Postgres itself would not check it.
 */
export async function foreignKeyOrphans(db) {
  const { rows: fks } = await db.query(
    `select c.conname as name,
            (select format('%I.%I', ns.nspname, cl.relname) from pg_class cl
               join pg_namespace ns on ns.oid = cl.relnamespace where cl.oid = c.conrelid) as child,
            (select format('%I.%I', ns.nspname, cl.relname) from pg_class cl
               join pg_namespace ns on ns.oid = cl.relnamespace where cl.oid = c.confrelid) as parent,
            (select json_agg(a.attname order by k.o)
               from unnest(c.conkey) with ordinality k(n, o)
               join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n)::text as child_cols,
            (select json_agg(a.attname order by k.o)
               from unnest(c.confkey) with ordinality k(n, o)
               join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.n)::text as parent_cols
       from pg_constraint c
       join pg_namespace n on n.oid = c.connamespace
      where c.contype = 'f' and n.nspname = 'public'
      order by 2, 1`,
  );
  if (fks.length === 0) return [];
  const parsed = fks.map((fk) => ({ ...fk, cc: JSON.parse(fk.child_cols), pc: JSON.parse(fk.parent_cols) }));
  // Every constraint counted in ONE statement — one round trip, not one per FK.
  // `child` and `parent` come from format('%I.%I'), so they are already quoted.
  const counts = parsed.map((fk, i) => {
    const notNull = fk.cc.map((c) => `c.${q(c)} is not null`).join(" and ");
    const join_ = fk.cc.map((c, k) => `p.${q(fk.pc[k])} = c.${q(c)}`).join(" and ");
    return `select ${i} as i, count(*)::text as n from ${fk.child} c
             where ${notNull} and not exists (select 1 from ${fk.parent} p where ${join_})`;
  });
  const { rows } = await db.query(`select i, n from (${counts.join("\nunion all\n")}) x where n <> '0'`);
  return rows.map((r) => {
    const fk = parsed[Number(r.i)];
    return { constraint: fk.name, child: fk.child, parent: fk.parent, columns: fk.cc, parentColumns: fk.pc, rows: Number(r.n) };
  });
}

export class RestoreRefused extends Error {}

/**
 * Restore a backup folder into a database that already has the migrations
 * applied. ONE transaction: it all lands or none of it does.
 *
 * `dryRun` does the entire load, verifies it, and rolls back — the cheapest
 * honest answer to "would this backup restore?".
 */
export async function restoreDatabase(db, {
  fromDir,
  migrationsDir,
  force = false,
  dryRun = false,
  includeAuthUsers = true,
  log = console.log,
  // Injectable so verify:backup-restore can force multi-batch loads on a
  // dataset where no table is large enough to need them.
  batchRows = BATCH_ROWS,
}) {
  const manifestPath = join(fromDir, "manifest.json");
  if (!existsSync(manifestPath)) {
    throw new RestoreRefused(`${fromDir} has no manifest.json — not a backup, or an interrupted one.`);
  }
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  if (manifest.format !== FORMAT || manifest.formatVersion !== FORMAT_VERSION) {
    throw new RestoreRefused(`Unrecognised backup format ${manifest.format}@${manifest.formatVersion}.`);
  }

  // Integrity before anything touches the target: a truncated or edited file
  // must stop the restore here, not halfway through a table.
  const files = [...manifest.tables, ...(manifest.authUsers?.included ? [manifest.authUsers] : [])];
  for (const f of files) {
    const actual = await sha256File(join(fromDir, f.file));
    if (actual !== f.sha256) throw new RestoreRefused(`${f.file} does not match its sha256 in the manifest — corrupt or edited.`);
  }
  log(`  ✓ ${files.length} file(s) match their sha256`);

  const tables = manifest.tables.filter((t) => t.name !== LEDGER);
  const summary = { tables: 0, rows: 0, authUsers: 0, sequences: 0, mode: "", warnings: [] };

  await db.query("begin");
  try {
    await db.query("set local statement_timeout = '30min'");
    await db.query("set local lock_timeout = '30s'");

    // ── Is this target the right shape? ────────────────────────────────
    const ledger = await latestMigration(db);
    if (!ledger.present || ledger.count === 0) {
      throw new RestoreRefused("The target has no migration ledger (public.schema_migrations). Apply the migrations first.");
    }
    let targetAhead = false;
    if (!manifest.latestMigration) {
      summary.warnings.push("The backup recorded no migration ledger; schema compatibility is checked by columns only.");
    } else if (!ledger.versions.has(manifest.latestMigration)) {
      throw new RestoreRefused(
        `The backup was taken at ${manifest.latestMigration}, which the target has not applied ` +
        `(target is at ${ledger.latest}). Apply the remaining migrations to the target first.`,
      );
    } else if (ledger.latest !== manifest.latestMigration) {
      targetAhead = true;
      summary.warnings.push(
        `The target (${ledger.latest}) is newer than the backup (${manifest.latestMigration}). ` +
        "Migration-seeded tables are upserted rather than replaced, so seed rows added since are kept.",
      );
    }

    const targetTables = new Map((await catalog(db)).map((t) => [t.name, t]));
    const missing = [];
    const plan = [];
    for (const t of tables) {
      const target = targetTables.get(t.name);
      if (!target) { missing.push(`public.${t.name} (table)`); continue; }
      const present = new Map(target.columns.map((c) => [c.name, c]));
      const absent = t.columns.filter((c) => !present.has(c));
      if (absent.length) { missing.push(`public.${t.name}.${absent.join(", ")}`); continue; }
      // Generated columns are recomputed by the target, never written.
      plan.push({ ...t, targetPk: target.primaryKey, insertCols: t.columns.filter((c) => !present.get(c).generated) });
    }
    if (missing.length) {
      throw new RestoreRefused(`The target is missing what the backup holds: ${missing.slice(0, 8).join("; ")}${missing.length > 8 ? "; …" : ""}`);
    }

    // ── Is it empty? ───────────────────────────────────────────────────
    // One statement names every table that has at least one row.
    const seeded = migrationSeededTables(migrationsDir);
    const nonEmpty = plan.length === 0 ? [] : (await db.query(
      plan.map((t) => `select ${lit(t.name)}::text as name where exists (select 1 from public.${q(t.name)})`).join("\nunion all\n"),
    )).rows.map((r) => r.name);
    const restoreAuth = includeAuthUsers && manifest.authUsers?.included === true;
    let authNonEmpty = false;
    if (restoreAuth) {
      const { rows: [r] } = await db.query("select exists (select 1 from auth.users) as has_rows");
      authNonEmpty = r.has_rows === true;
    }
    const inUse = nonEmpty.filter((t) => !seeded.has(t));
    if ((inUse.length || authNonEmpty) && !force) {
      throw new RestoreRefused(
        "The target is not empty: " +
        [...inUse.map((t) => `public.${t}`), ...(authNonEmpty ? ["auth.users"] : [])].slice(0, 12).join(", ") +
        ". Those are not tables a migration seeds, so this looks like a database in use. " +
        "Re-run with --force to replace their contents (auth.users is never deleted from; existing ids are kept).",
      );
    }

    // ── Load ───────────────────────────────────────────────────────────
    /**
     * ⚠️  TRIGGERS ARE OFF FOR THIS TRANSACTION, ON PURPOSE, AND FOREIGN
     *     KEYS ARE CHECKED BY HAND INSTEAD.
     *
     *     Every row in a backup already passed every trigger once, when it
     *     was first written. Firing them again on restore is wrong in two
     *     directions:
     *       · DUPLICATED SIDE EFFECTS — `on_auth_user_created` would mint a
     *         second profile for every user, audit triggers would write an
     *         audit row per restored row, counter triggers would double
     *         counts the backup already holds.
     *       · HISTORY RE-JUDGED BY TODAY'S CLOCK — state-machine and
     *         "must be in the future" checks would reject a class that was
     *         legitimately scheduled last month, and `trg_admin_internal_only`
     *         would re-litigate admin grants that were valid when made.
     *     `session_replication_role = replica` is Postgres's switch for
     *     exactly this, and the one Supabase's own restore guide uses. It is
     *     `set local`: it ends with this transaction and touches no other
     *     session. It also suspends foreign-key enforcement (FKs are
     *     triggers internally), which makes load order irrelevant — so every
     *     foreign key in `public` is verified by `foreignKeyOrphans` before
     *     commit, and a single dangling reference aborts the whole restore.
     *     CHECK, NOT NULL and UNIQUE are not triggers and stay enforced.
     */
    await db.query("set local session_replication_role = replica");

    const upsertSeeded = (name) => targetAhead && seeded.has(name);
    const toClear = nonEmpty.filter((t) => !upsertSeeded(t));
    summary.mode = targetAhead ? "replace data tables, upsert migration-seeded tables" : "replace";
    for (const name of toClear) {
      // DELETE, not TRUNCATE: TRUNCATE refuses a table that another table
      // references unless every referencing table is in the same statement,
      // and with triggers off DELETE is just as complete.
      await db.query(`delete from public.${q(name)}`);
    }
    if (toClear.length) log(`  cleared ${toClear.length} non-empty table(s) on the target first`);

    if (restoreAuth) {
      let n = 0;
      for await (const [json] of ndjsonBatches(join(fromDir, manifest.authUsers.file), batchRows)) {
        const res = await db.query(
          `insert into auth.users (id, email, phone, created_at)
           select x.id, x.email, x.phone, x.created_at
             from jsonb_to_recordset($1::jsonb) as x(id uuid, email text, phone text, created_at timestamptz)
           on conflict (id) do nothing`,
          [json],
        );
        n += res.rowCount;
      }
      summary.authUsers = n;
      log(`  ${String(n).padStart(8)}  auth.users`);
    }

    for (const t of plan) {
      const cols = t.insertCols.map(q).join(", ");
      let conflict = "";
      if (upsertSeeded(t.name)) {
        const pk = t.targetPk;
        if (pk.length === 0) {
          await db.query(`delete from public.${q(t.name)}`);
          summary.warnings.push(`public.${t.name} has no primary key, so it was replaced rather than upserted.`);
        } else {
          const updates = t.insertCols.filter((c) => !pk.includes(c));
          conflict = updates.length
            ? ` on conflict (${pk.map(q).join(", ")}) do update set ${updates.map((c) => `${q(c)} = excluded.${q(c)}`).join(", ")}`
            : ` on conflict (${pk.map(q).join(", ")}) do nothing`;
        }
      }
      let loaded = 0;
      for await (const [json] of ndjsonBatches(join(fromDir, t.file), batchRows)) {
        // `overriding system value`: identity columns (054) keep the ids
        // they had, so every reference to them still points somewhere.
        const res = await db.query(
          `insert into public.${q(t.name)} (${cols}) overriding system value
           select ${cols} from jsonb_populate_recordset(null::public.${q(t.name)}, $1::jsonb)${conflict}`,
          [json],
        );
        loaded += res.rowCount;
      }
      if (loaded !== t.rows) {
        throw new Error(`public.${t.name}: the manifest says ${t.rows} row(s), ${loaded} were written. Nothing has been committed.`);
      }
      summary.tables += 1;
      summary.rows += loaded;
    }
    log(`  loaded ${summary.rows} row(s) into ${summary.tables} table(s)`);

    // Every sequence set in one statement; one missing on the target is a
    // warning (a later migration may have dropped it), not a failure.
    const { rows: targetSeqs } = await db.query(`select sequencename as name from pg_sequences where schemaname = 'public'`);
    const haveSeq = new Set(targetSeqs.map((s) => s.name));
    const seqs = (manifest.sequences ?? []).filter((s) => {
      if (!haveSeq.has(s.name)) summary.warnings.push(`sequence public.${s.name} is not on the target; skipped.`);
      return haveSeq.has(s.name);
    });
    if (seqs.length) {
      await db.query(
        `select ${seqs.map((_, i) => `setval($${i * 3 + 1}::regclass, $${i * 3 + 2}::bigint, $${i * 3 + 3}::boolean)`).join(", ")}`,
        seqs.flatMap((s) => [`public.${q(s.name)}`, s.lastValue, s.isCalled]),
      );
    }
    summary.sequences = seqs.length;

    const orphans = await foreignKeyOrphans(db);
    if (orphans.length) {
      const list = orphans.slice(0, 10).map((o) => `${o.constraint} (${o.rows} row(s) in ${o.child} → ${o.parent})`).join("; ");
      const authHint = orphans.some((o) => o.parent === "auth.users")
        ? " Rows referencing auth.users need the backup's auth.users file, which this run did not restore."
        : "";
      throw new Error(`Foreign keys would be broken: ${list}.${authHint} Nothing has been committed.`);
    }
    log("  ✓ every foreign key in public resolves");

    await db.query(dryRun ? "rollback" : "commit");
    summary.committed = !dryRun;
    return { manifest, summary };
  } catch (e) {
    await db.query("rollback").catch(() => {});
    throw e;
  }
}
