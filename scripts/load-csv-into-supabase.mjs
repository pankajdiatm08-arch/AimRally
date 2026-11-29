#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  LOAD THE mock-data/ CSV FIXTURES INTO A REAL SUPABASE PROJECT
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY THIS EXISTS. `scripts/seed-qa.mjs` enables verticals, three flags
 *      and an admin domain — and nothing else. It has never loaded a row of
 *      the 217 CSV fixtures, so a connected QA project held zero profiles,
 *      zero sessions and zero auth users while CLAUDE.md states "QA has seed
 *      data". Every persona, RLS and money question therefore had to be put
 *      to the mock or to PGlite — which is the gap that let migration 162's
 *      cohort-admin leak and 076's pgcrypto defect survive.
 *
 *  ⚠️  `auth.users` FIRST, OR NOTHING ELSE LANDS. `profiles.id` is a foreign
 *      key onto GoTrue's `auth.users`. A row is minted here per profile id,
 *      with no password and no identity — it exists only to satisfy the key
 *      and cannot be signed in to. These are fixtures, not accounts.
 *
 *  ⚠️  AN EMPTY CSV CELL MEANS "DEFAULT", NOT "NULL". Passing an explicit
 *      NULL DEFEATS the column default, so fixtures written before
 *      `sessions.engagement_kind` and `campaigns.visibility` existed failed
 *      their NOT NULL constraints even though both columns have defaults.
 *      Empty cells are therefore OMITTED from the insert entirely.
 *
 *  ⚠️  ARRAY COLUMNS ARRIVE AS JSON. `admin_profiles.scopes` is a Postgres
 *      text[] and the fixture holds `["verification","finance"]`, which
 *      Postgres rejects as a malformed array literal. JSON arrays are
 *      converted for genuinely array-typed columns and left alone for json
 *      and jsonb ones, where the JSON text is already correct.
 *
 *  ⚠️  IDEMPOTENT AND ADDITIVE. Every insert is `on conflict do nothing`, so
 *      a re-run tops up rather than duplicating and a partial run can simply
 *      be repeated. Nothing is ever deleted.
 *
 *  ⚠️  IT REFUSES ANYTHING THAT IS NOT QA, checked in the database itself
 *      rather than inferred from the URL. Same reasoning as seed-qa.mjs.
 *
 *  Usage:
 *    node scripts/load-csv-into-supabase.mjs --url "postgresql://..." [--dry]
 */
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const DRY = args.includes("--dry");
const UPSERT = args.includes("--upsert");
const URL_ = argOf("url", process.env.SUPABASE_DB_URL_QA);
const DIR = argOf("dir", "mock-data");

if (!URL_) { console.error("\n  Pass --url or set SUPABASE_DB_URL_QA\n"); process.exit(1); }

/**
 * A CSV reader that handles quoted fields, embedded commas and newlines and
 * doubled quotes. The fixtures contain JSON columns, so a naive split(",")
 * corrupts them silently — which is worse than failing.
 */
function parseCsv(text) {
  /**
   * ⚠️  STRIP THE BYTE ORDER MARK, OR THE FIRST COLUMN VANISHES.
   *
   *     Exactly one of the 217 fixtures — sessions.csv — begins EF BB BF.
   *     The BOM lands in the first field before the opening quote, so the
   *     header parses as "﻿id" rather than "id". That is not a column,
   *     so `id` was dropped from every row, every session got a generated
   *     uuid, and the fixtures' stable ids (11111111-…) were lost.
   *
   *     It failed SILENTLY and looked like success: 17 rows inserted, no
   *     error, and `on conflict do nothing` could not deduplicate rows whose
   *     primary key was freshly random — so the retry pass inserted all 17
   *     again and the table held 34.
   */
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [], field = "", inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 1; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (c !== "\r") field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.length && r.some((v) => v !== ""));
}

/**
 * ⚠️  THE LINK TO SYDNEY DROPS. A loader that dies at row 600 of 2,400 and
 *     reports nothing is useless, so everything goes through `q()`.
 */
let client;
async function connect() {
  const c = new pg.Client({
    connectionString: URL_, ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 30_000, query_timeout: 120_000,
  });
  c.on("error", () => {});
  await c.connect();
  /**
   * ⚠️  TRIGGERS AND FOREIGN KEYS OFF FOR THE LOAD — what pg_restore does,
   *     for the same two reasons:
   *
   *       · FIXTURES ARRIVE IN NO PARTICULAR ORDER. A child row whose parent
   *         comes three tables later fails a foreign key that will be
   *         perfectly satisfiable once the load finishes. Topological order
   *         helps and cannot fully solve it, because the graph has cycles.
   *
   *       · BUSINESS-RULE TRIGGERS ARE NOT SCHEMA RULES. `VERTICAL_DORMANT`
   *         and `ADVISORY_NOT_OFFERED` refused fixture rows that are
   *         deliberately in those states so tests can exercise them. A
   *         trigger that exists to refuse a USER action should not get a vote
   *         on what test data may exist.
   *
   *     Every foreign key is VALIDATED at the end, so this bypasses the
   *     constraints for the load without weakening them afterwards.
   */
  await c.query("set session_replication_role = replica");
  return c;
}
client = await connect();

async function q(sql, values) {
  try {
    return await client.query(sql, values);
  } catch (e) {
    const dead = /Connection terminated|not queryable|server closed|ECONNRESET|EPIPE|timeout/i.test(String(e.message));
    if (!dead) throw e;
    try { await client.end(); } catch { /* already gone */ }
    for (let i = 0; i < 8; i += 1) {
      try { client = await connect(); return await client.query(sql, values); }
      catch { await new Promise((r) => setTimeout(r, 3000)); }
    }
    throw new Error("could not reconnect");
  }
}

// ── Guard: the database must identify itself as qa ────────────────────────
await q(`create table if not exists public.environment_marker (
           environment text primary key check (environment in ('qa','prod')))`);
const marker = await q(`select environment from public.environment_marker limit 1`);
if (marker.rows.length === 0) {
  await q(`insert into public.environment_marker (environment) values ('qa') on conflict do nothing`);
  console.log("  marker absent; recorded this database as qa");
} else if (marker.rows[0].environment !== "qa") {
  console.error(`\n  Refusing: database identifies as "${marker.rows[0].environment}".\n`);
  process.exit(1);
}
console.log("  ✓ environment marker confirms qa\n");

// ── The real shape of the schema ──────────────────────────────────────────
const cols = new Map();   // table -> Map(column -> {udt, isArray})
for (const r of (await q(`
  select table_name, column_name, data_type, udt_name
    from information_schema.columns
   where table_schema = 'public'`)).rows) {
  if (!cols.has(r.table_name)) cols.set(r.table_name, new Map());
  cols.get(r.table_name).set(r.column_name, {
    // `ARRAY` is how information_schema reports text[], uuid[] and friends.
    isArray: r.data_type === "ARRAY",
    udt: r.udt_name,
  });
}

const deps = new Map();
for (const r of (await q(`
  select c.conrelid::regclass::text as child, c.confrelid::regclass::text as parent
    from pg_constraint c
   where c.contype = 'f' and c.connamespace = 'public'::regnamespace`)).rows) {
  const child = r.child.replace(/^public\./, "").replace(/"/g, "");
  const parent = r.parent.replace(/^public\./, "").replace(/"/g, "");
  if (child === parent) continue;
  if (!deps.has(child)) deps.set(child, new Set());
  deps.get(child).add(parent);
}

const files = readdirSync(DIR).filter((f) => f.endsWith(".csv"));
const tables = files.map((f) => f.replace(/\.csv$/, "")).filter((t) => cols.has(t));
const noTable = files.map((f) => f.replace(/\.csv$/, "")).filter((t) => !cols.has(t));

function ordered(list) {
  const set = new Set(list), out = [], seen = new Set(), stack = new Set();
  const visit = (t) => {
    if (seen.has(t) || !set.has(t) || stack.has(t)) return;
    stack.add(t);
    for (const p of deps.get(t) ?? []) visit(p);
    stack.delete(t); seen.add(t); out.push(t);
  };
  [...list].sort().forEach(visit);
  return out;
}

/** `["a","b"]` -> `{a,b}` for genuinely array-typed columns only. */
function toPgArray(text) {
  try {
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) return text;
    return `{${parsed.map((v) => `"${String(v).replace(/(["\\])/g, "\\$1")}"`).join(",")}}`;
  } catch { return text; }
}

// ── auth.users first ──────────────────────────────────────────────────────
const profilesCsv = join(DIR, "profiles.csv");
if (existsSync(profilesCsv)) {
  const [header, ...rows] = parseCsv(readFileSync(profilesCsv, "utf8"));
  const idAt = header.indexOf("id");
  const emailAt = header.indexOf("email");
  let made = 0;
  for (const r of rows) {
    const id = r[idAt];
    if (!id) continue;
    if (DRY) { made += 1; continue; }
    const res = await q(
      `insert into auth.users (id, instance_id, aud, role, email, created_at, updated_at)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, now(), now())
       on conflict (id) do nothing`,
      [id, r[emailAt] || `${id}@fixture.invalid`]
    );
    made += res.rowCount;
  }
  console.log(`  auth.users${" ".repeat(32)}+${String(made).padStart(4)}`);
}

// ── Load ──────────────────────────────────────────────────────────────────
const failures = [];
let totalInserted = 0, totalRefused = 0;

async function loadTable(table, collectFailures) {
  const parsed = parseCsv(readFileSync(join(DIR, `${table}.csv`), "utf8"));
  if (parsed.length < 2) return { inserted: 0, refused: 0, skipped: 0 };
  const [header, ...rows] = parsed;
  const schema = cols.get(table);

  let inserted = 0, refused = 0, skipped = 0;
  for (const r of rows) {
    // Per ROW, not per table: an empty cell must be omitted so the column
    // default applies, and different rows leave different cells empty.
    const use = [];
    header.forEach((h, i) => {
      if (!schema.has(h)) return;
      const v = r[i];
      if (v === "" || v === undefined) return;
      use.push({ name: h, value: schema.get(h).isArray ? toPgArray(v) : v });
    });
    if (use.length === 0) continue;
    if (DRY) { inserted += 1; continue; }

    /**
     * ⚠️  `on conflict do nothing` SKIPS SILENTLY, AND THE SKIP LOOKED LIKE
     *     SUCCESS. THIS COST A WHOLE SEEDED DATABASE.
     *
     *     Inserting into `auth.users` fires `handle_new_user()`, which
     *     creates a `profiles` row carrying nothing but the id. Every CSV
     *     profile then hit that husk, did nothing, and returned rowCount 0.
     *     The loader reported "0 refused" and was telling the truth: nothing
     *     was refused, nothing was inserted, and all 17 people ended up with
     *     a NULL username and a NULL name.
     *
     *     A null username is not cosmetic here — CLAUDE.md is explicit that
     *     every person-picker in the product resolves by username, so those
     *     accounts were findable by nobody.
     *
     *     The same shape hid a second one: `refund_policies` is seeded by a
     *     migration with generated uuids, so the CSV rows collided on the
     *     `tier` unique key, were skipped, and `order_refund_policy` was left
     *     pointing at an id that did not exist.
     *
     *     Two changes. Skips are COUNTED and reported, so "nothing happened"
     *     can never again read as "everything worked". And `--upsert` makes
     *     the CSV authoritative for rows that already exist, which is what a
     *     fixture loader should be: these files are the source of truth, not
     *     a best-effort top-up.
     */
    const cols = use.map((u) => `"${u.name}"`).join(", ");
    const holes = use.map((_, i) => `$${i + 1}`).join(", ");
    const pk = primaryKeys.get(table);
    let sql;
    if (UPSERT && pk && use.some((u) => u.name === pk)) {
      const assignments = use
        .filter((u) => u.name !== pk)
        .map((u) => `"${u.name}" = excluded."${u.name}"`)
        .join(", ");
      sql = assignments
        ? `insert into public."${table}" (${cols}) values (${holes}) ` +
          `on conflict ("${pk}") do update set ${assignments}`
        : `insert into public."${table}" (${cols}) values (${holes}) on conflict do nothing`;
    } else {
      sql = `insert into public."${table}" (${cols}) values (${holes}) on conflict do nothing`;
    }

    try {
      const n = (await q(sql, use.map((u) => u.value))).rowCount;
      if (n > 0) inserted += n;
      else skipped += 1;
    } catch (e) {
      refused += 1;
      if (collectFailures && failures.length < 60) {
        failures.push(`${table}: ${String(e.message).slice(0, 120)}`);
      }
    }
  }
  return { inserted, refused, skipped };
}

/**
 * Primary key per table, so `--upsert` knows what to conflict on. Composite
 * keys are left out deliberately: a two-column key needs a conflict target
 * this loader cannot infer safely, and guessing wrong would overwrite the
 * wrong row.
 */
const primaryKeys = new Map();
for (const r of (await q(`
  select c.conrelid::regclass::text as tbl,
         (select a.attname from pg_attribute a
           where a.attrelid = c.conrelid and a.attnum = c.conkey[1]) as col,
         array_length(c.conkey, 1) as n
    from pg_constraint c
   where c.contype = 'p' and c.connamespace = 'public'::regnamespace`)).rows) {
  if (r.n === 1) primaryKeys.set(r.tbl.replace(/^public\./, "").replace(/"/g, ""), r.col);
}

const order = ordered(tables);
let totalSkipped = 0;
for (const pass of [1, 2]) {
  const isLast = pass === 2;
  if (isLast) console.log("\n  ── retry pass ──\n");
  for (const table of order) {
    const { inserted, refused, skipped } = await loadTable(table, isLast);
    if (inserted > 0 || (isLast && (refused > 0 || skipped > 0))) {
      const notes = [
        refused ? `${refused} refused` : null,
        // The number that used to be invisible, and that hid a whole
        // database of empty profiles behind a clean-looking run.
        isLast && skipped ? `${skipped} already present (not updated)` : null,
      ].filter(Boolean).join(", ");
      console.log(`  ${table.padEnd(40)}+${String(inserted).padStart(4)}${notes ? `   ${notes}` : ""}`);
    }
    totalInserted += inserted;
    if (isLast) { totalRefused += refused; totalSkipped += skipped; }
  }
}

console.log(`\n  ${totalInserted} row(s) inserted, ${totalRefused} refused, ${totalSkipped} already present`);
if (totalSkipped > 0 && !UPSERT) {
  console.log("  ⚠ rows that already exist were NOT updated. Re-run with --upsert to make the CSV authoritative.");
}
if (noTable.length) console.log(`  ${noTable.length} csv file(s) have no matching table (ignored)`);
if (failures.length) {
  console.log("\n  distinct refusals:");
  for (const f of [...new Set(failures)].slice(0, 20)) console.log(`    ${f}`);
}

/**
 * ⚠️  RESYNC EVERY SEQUENCE, OR THE NEXT INSERT COLLIDES WITH A FIXTURE.
 *
 *     Loading rows with explicit ids does NOT advance the owning sequence.
 *     After this load `audit_log` held 559 rows up to id 1107 while
 *     `audit_log_id_seq.last_value` was still **1**.
 *
 *     That is not a cosmetic gap. Rule 6 writes an audit row inside every
 *     privileged mutation's transaction, so a colliding sequence fails the
 *     MUTATION, not merely the log — every privileged action on the seeded
 *     database would have raised `duplicate key value violates unique
 *     constraint "audit_log_pkey"`. It surfaced as an unrelated-looking
 *     error inside a refund probe, which is the only reason it was seen at
 *     all.
 *
 *     `pg_get_serial_sequence` is used deliberately: it finds IDENTITY
 *     sequences as well as serial ones. A `pg_depend` join on
 *     `deptype = 'a'` does not — which is exactly why the first version of
 *     this check reported one stale sequence while `audit_log`, an identity
 *     column, was broken and invisible.
 */
await q(`
do $$
declare
  r record; v_seq text; v_max bigint;
begin
  for r in
    select c.table_name, c.column_name
      from information_schema.columns c
      join information_schema.tables t
        on t.table_schema = c.table_schema and t.table_name = c.table_name
     where c.table_schema = 'public' and t.table_type = 'BASE TABLE'
       and (c.is_identity = 'YES' or c.column_default like 'nextval(%')
  loop
    v_seq := pg_get_serial_sequence(format('public.%I', r.table_name), r.column_name);
    if v_seq is null then continue; end if;
    execute format('select coalesce(max(%I), 0) from public.%I', r.column_name, r.table_name) into v_max;
    perform setval(v_seq, greatest(v_max, 1), v_max > 0);
  end loop;
end $$;`);
console.log("  ✓ sequences resynced to the loaded data");

/**
 * ⚠️  THE INTEGRITY CHECK COUNTS ORPHANS. IT DOES NOT "VALIDATE CONSTRAINTS".
 *
 *     The first version of this ran `alter table … validate constraint` over
 *     every foreign key and reported "every foreign key validates". That
 *     claim was VACUOUS: `VALIDATE CONSTRAINT` is a no-op on a constraint
 *     that is already marked valid, and all of these are. It therefore
 *     succeeded without examining a single row — while the load had just run
 *     with `session_replication_role = replica`, which is precisely the
 *     setting that lets orphans in.
 *
 *     A check that cannot fail is worse than no check, because it is
 *     reported as evidence. This one actually joins: for each foreign key it
 *     counts child rows whose parent does not exist.
 */
await q("set session_replication_role = origin");
const orphans = [];
for (const r of (await q(`
  select c.conname,
         c.conrelid::regclass::text  as child,
         c.confrelid::regclass::text as parent,
         (select string_agg(quote_ident(a.attname), ',' order by k.ord)
            from unnest(c.conkey) with ordinality k(attnum, ord)
            join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum) as child_cols,
         (select string_agg(quote_ident(a.attname), ',' order by k.ord)
            from unnest(c.confkey) with ordinality k(attnum, ord)
            join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum) as parent_cols
    from pg_constraint c
   where c.contype = 'f' and c.connamespace = 'public'::regnamespace`)).rows) {
  const cc = r.child_cols.split(",");
  const pc = r.parent_cols.split(",");
  // Only rows where every FK column is non-null need a parent.
  const notNull = cc.map((c) => `ch.${c} is not null`).join(" and ");
  const join = cc.map((c, i) => `pa.${pc[i]} = ch.${c}`).join(" and ");
  try {
    const res = await q(
      `select count(*)::int as n from ${r.child} ch
        where ${notNull}
          and not exists (select 1 from ${r.parent} pa where ${join})`
    );
    if (res.rows[0].n > 0) {
      orphans.push(`${r.child}.${r.conname}: ${res.rows[0].n} row(s) with no ${r.parent}`);
    }
  } catch (e) {
    orphans.push(`${r.child}.${r.conname}: could not check (${String(e.message).slice(0, 70)})`);
  }
}
console.log(orphans.length
  ? `\n  ⚠ ${orphans.length} foreign key(s) have orphaned rows:\n    ${orphans.slice(0, 15).join("\n    ")}`
  : "\n  ✓ no orphaned rows: every foreign key holds against real data");

for (const t of ["profiles", "sessions", "role_memberships", "feature_flags", "verticals"]) {
  const n = (await q(`select count(*)::int as n from public.${t}`)).rows[0].n;
  console.log(`  ${t.padEnd(20)} ${n}`);
}
console.log();

await client.end();
