/**
 * ═══════════════════════════════════════════════════════════════════════
 *  SUPABASE QUERY BUILDER → PARAMETERISED SQL
 * ═══════════════════════════════════════════════════════════════════════
 *  Mirrors `mock/query.ts`'s surface exactly, because that surface IS the
 *  subset of the SDK this codebase uses — it was written against the same
 *  call sites. Anything the mock does not implement, the app does not call.
 *
 *  ⚠️  EVERY VALUE IS A BOUND PARAMETER. EVERY IDENTIFIER IS VALIDATED.
 *
 *      A builder that interpolates `WHERE ${column} = ${value}` is a SQL
 *      injection hole pointed at your own database, and it breaks the
 *      moment a value contains an apostrophe — which learner names do.
 *      Table and column names cannot be parameterised in Postgres, so
 *      they are checked against a strict identifier pattern and the query
 *      is REFUSED if they fail. Refusing loudly beats emitting SQL nobody
 *      inspected.
 *
 *  ⚠️  ROWS ARE INSERTED ONE AT A TIME, ON PURPOSE.
 *
 *      A multi-row INSERT needs one column list for all rows, so a row
 *      omitting `created_at` and a row supplying it cannot share a
 *      statement without the omitted one being sent an explicit NULL —
 *      which DEFEATS `default now()` and writes a null timestamp. That is
 *      exactly the defect the mock driver has today: notifications render
 *      as 1/1/1970 because nothing applies column defaults. Per-row
 *      inserts let Postgres apply its own defaults, so this driver fixes
 *      that class of bug rather than reproducing it.
 *
 *  ⚠️  ORDER BY NULL HANDLING DIFFERS FROM POSTGREST.
 *
 *      PostgREST defaults to `nulls last` on ascending; Postgres defaults
 *      to `nulls last` on ASC and `nulls first` on DESC. They agree on ASC
 *      and disagree on DESC. No repository currently orders by a nullable
 *      column descending and depends on the position of the nulls, but if
 *      one starts to, this is where the difference lives.
 */
import type { PgRole, SessionContext } from "./instance";
import { withSession } from "./instance";

export type PgBridgeError = { message: string; code?: string };
export type QueryResult = { data: unknown; error: PgBridgeError | null; count?: number };

type Comparison = "eq" | "neq" | "is" | "gte" | "gt" | "lte" | "lt" | "in";
type Filter = { col: string; op: Comparison; val: unknown };
type Op = "select" | "insert" | "update" | "upsert" | "delete";
type Row = Record<string, unknown>;

/** `a_b`, `a_b_1`. Deliberately narrow — no dots, no quotes, no spaces. */
const IDENT = /^[a-z_][a-z0-9_]*$/;

function ident(name: string, what: string): string {
  if (!IDENT.test(name)) {
    throw new Error(`[pglite] refusing to build SQL: ${what} "${name}" is not a plain identifier`);
  }
  return name;
}

/** `"*"` or `"a, b, c"`. Nested PostgREST selects are not supported and none exist. */
function columnList(cols: string | undefined): string {
  const raw = (cols ?? "*").trim();
  if (raw === "*" || raw === "") return "*";
  if (raw.includes("(")) {
    throw new Error(
      `[pglite] refusing to build SQL: select("${raw}") uses PostgREST embedded-resource syntax, ` +
        "which is not SQL. Split it into two repository reads.",
    );
  }
  return raw
    .split(",")
    .map((c) => ident(c.trim(), "column"))
    .join(", ");
}

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  TIMESTAMPS COME BACK AS ISO STRINGS, BECAUSE THAT IS THE CONTRACT
 * ═══════════════════════════════════════════════════════════════════════
 *  PGlite decodes `timestamptz` into a JavaScript `Date`. The Supabase SDK
 *  hands back an ISO STRING, the mock driver hands back an ISO string, and
 *  every domain type in `src/lib/db/types.ts` declares these fields as
 *  `string`. So a raw `Date` satisfies the compiler — the repositories cast
 *  at the row boundary — and then breaks at runtime, far away:
 *
 *      TypeError: b.scheduledAt.localeCompare is not a function
 *
 *  Seven call sites sort on `.localeCompare` of a timestamp
 *  (`LearnerHome`, `liveTrack` ×2, `queue`, `JoinWindowPanel`,
 *  `encryptedStore`, and `credit/page` which had already been made
 *  defensive with `String(...)`). Patching each one would be chasing
 *  symptoms and would leave the next one to be found in production.
 *
 *  ⚠️  ISO-8601 IS ALSO WHY THE MOCK'S RANGE FILTERS WORK. `mock/query.ts`
 *      compares timestamps LEXICOGRAPHICALLY and says so: "Timestamps are
 *      ISO-8601, so lexicographic order is chronological order — the same
 *      property the real column relies on." Returning a `Date` here would
 *      quietly break every `gte`/`lte` on a date in code that was written
 *      against that property.
 *
 *  Only `Date` is touched. Numbers, booleans, JSON and arrays are already
 *  what the callers expect.
 */
function normaliseRow(row: Record<string, unknown>): Record<string, unknown> {
  let copy: Record<string, unknown> | null = null;
  for (const [key, value] of Object.entries(row)) {
    if (value instanceof Date) {
      copy ??= { ...row };
      copy[key] = value.toISOString();
    }
  }
  return copy ?? row;
}

function normaliseRows(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.map(normaliseRow);
}

/** Postgres error objects carry `code`; surface it unchanged so callers can match 23505/42501. */
function asError(e: unknown): PgBridgeError {
  const err = e as { message?: string; code?: string; cause?: { code?: string } };
  return {
    message: err?.message ?? String(e),
    code: err?.code ?? err?.cause?.code,
  };
}

export class PgBridgeQuery implements PromiseLike<QueryResult> {
  private op: Op = "select";
  private cols?: string;
  private wantCount = false;
  private filters: Filter[] = [];
  private orderBy: { col: string; asc: boolean }[] = [];
  private limitN?: number;
  private offsetN?: number;
  private payload: Row | Row[] = {};
  private conflictCols?: string[];

  constructor(
    private table: string,
    private caller: () => Promise<SessionContext>,
  ) {}

  select(cols?: string, opts?: { count?: "exact" | "planned" | "estimated" }): this {
    if (this.op === "select") this.op = "select";
    this.cols = cols;
    if (opts?.count) this.wantCount = true;
    return this;
  }

  eq(col: string, val: unknown): this { this.filters.push({ col, op: "eq", val }); return this; }
  neq(col: string, val: unknown): this { this.filters.push({ col, op: "neq", val }); return this; }
  is(col: string, val: unknown): this { this.filters.push({ col, op: "is", val }); return this; }
  gte(col: string, val: unknown): this { this.filters.push({ col, op: "gte", val }); return this; }
  gt(col: string, val: unknown): this { this.filters.push({ col, op: "gt", val }); return this; }
  lte(col: string, val: unknown): this { this.filters.push({ col, op: "lte", val }); return this; }
  lt(col: string, val: unknown): this { this.filters.push({ col, op: "lt", val }); return this; }
  in(col: string, vals: unknown[]): this { this.filters.push({ col, op: "in", val: vals }); return this; }

  order(col: string, opts?: { ascending?: boolean }): this {
    this.orderBy.push({ col, asc: opts?.ascending !== false });
    return this;
  }

  limit(n: number): this { this.limitN = n; return this; }

  range(from: number, to: number): this {
    this.offsetN = from;
    this.limitN = to - from + 1;
    return this;
  }

  insert(row: Row | Row[]): this { this.op = "insert"; this.payload = row; return this; }
  update(patch: Row): this { this.op = "update"; this.payload = patch; return this; }

  upsert(row: Row, opts?: { onConflict?: string }): this {
    this.op = "upsert";
    this.payload = row;
    this.conflictCols = opts?.onConflict?.split(",").map((s) => s.trim());
    return this;
  }

  delete(): this { this.op = "delete"; return this; }

  /* ── SQL assembly ─────────────────────────────────────────────────── */

  private where(params: unknown[]): string {
    if (this.filters.length === 0) return "";
    const parts = this.filters.map((f) => {
      const col = ident(f.col, "column");
      switch (f.op) {
        case "is":
          // `.is(col, null)` is the null test; Postgres needs IS, not `=`.
          if (f.val === null) return `${col} is null`;
          if (typeof f.val === "boolean") return `${col} is ${f.val ? "true" : "false"}`;
          params.push(f.val);
          return `${col} is not distinct from $${params.length}`;
        case "in":
          // `= any($n)` rather than `in (...)`: it takes a single bound
          // array, so an EMPTY list yields no rows instead of `in ()`,
          // which is a syntax error.
          params.push(Array.isArray(f.val) ? f.val : []);
          return `${col} = any($${params.length})`;
        case "eq":
          if (f.val === null) return `${col} is null`;
          params.push(f.val);
          return `${col} = $${params.length}`;
        case "neq":
          if (f.val === null) return `${col} is not null`;
          params.push(f.val);
          return `${col} <> $${params.length}`;
        default: {
          const sqlOp = { gte: ">=", gt: ">", lte: "<=", lt: "<" }[f.op];
          params.push(f.val);
          return `${col} ${sqlOp} $${params.length}`;
        }
      }
    });
    return ` where ${parts.join(" and ")}`;
  }

  private tail(): string {
    let out = "";
    if (this.orderBy.length) {
      out += ` order by ${this.orderBy.map((o) => `${ident(o.col, "column")} ${o.asc ? "asc" : "desc"}`).join(", ")}`;
    }
    if (this.limitN !== undefined) out += ` limit ${Number(this.limitN) | 0}`;
    if (this.offsetN !== undefined) out += ` offset ${Number(this.offsetN) | 0}`;
    return out;
  }

  /**
   * ⚠️  `public` UNLESS THE CALLER QUALIFIES IT, AND BOTH HALVES ARE STILL
   *     VALIDATED AS IDENTIFIERS.
   *
   *     Every site below used to hard-code `public.`, which is right for all
   *     210 application tables and wrong for exactly one thing that matters:
   *     `auth.users`. The dev arrangement channel has to write it to create a
   *     user the way GoTrue does — insert `auth.users`, let `handle_new_user`
   *     produce the profile, the membership and the learner row — and the
   *     Supabase SDK spells that `.schema("auth").from("users")`, which this
   *     bridge does not implement.
   *
   *     Accepting `"auth.users"` as a table name is the smaller change and
   *     keeps the guarantee in this file's header intact: the schema is
   *     checked against the same strict pattern as the table, so a dotted
   *     name buys no more SQL than an undotted one. Anything with two dots,
   *     a quote or a space is refused as before.
   */
  private relation(): string {
    const dot = this.table.indexOf(".");
    if (dot === -1) return `public.${ident(this.table, "table")}`;
    const schema = ident(this.table.slice(0, dot), "schema");
    const table = ident(this.table.slice(dot + 1), "table");
    return `${schema}.${table}`;
  }

  private async run(): Promise<QueryResult> {
    const relation = this.relation();
    const ctx = await this.caller();

    try {
      return await withSession(ctx, async (sql) => {
        if (this.op === "select") {
          const params: unknown[] = [];
          const text = `select ${columnList(this.cols)} from ${relation}${this.where(params)}${this.tail()}`;
          const { rows } = await sql.query<Row>(text, params);
          if (!this.wantCount) return { data: normaliseRows(rows), error: null };
          // A second statement, in the same transaction, without the
          // paging clauses - which is what `count: "exact"` means.
          const cparams: unknown[] = [];
          const ctext = `select count(*)::int as n from ${relation}${this.where(cparams)}`;
          const counted = await sql.query<{ n: number }>(ctext, cparams);
          return { data: normaliseRows(rows), error: null, count: counted.rows[0]?.n ?? 0 };
        }

        if (this.op === "insert") {
          const items = Array.isArray(this.payload) ? this.payload : [this.payload];
          const out: Row[] = [];
          for (const item of items) {
            const keys = Object.keys(item).filter((k) => item[k] !== undefined);
            if (keys.length === 0) {
              const { rows } = await sql.query<Row>(`insert into ${relation} default values returning *`);
              out.push(...rows);
              continue;
            }
            const params = keys.map((k) => item[k]);
            const text =
              `insert into ${relation} (${keys.map((k) => ident(k, "column")).join(", ")}) ` +
              `values (${keys.map((_, i) => `$${i + 1}`).join(", ")}) returning *`;
            const { rows } = await sql.query<Row>(text, params);
            out.push(...rows);
          }
          return { data: normaliseRows(out), error: null };
        }

        if (this.op === "upsert") {
          const item = this.payload as Row;
          const keys = Object.keys(item).filter((k) => item[k] !== undefined);
          const params = keys.map((k) => item[k]);
          const target = this.conflictCols?.length
            ? this.conflictCols.map((c) => ident(c, "column")).join(", ")
            : (await primaryKey(sql, relation)).join(", ");
          if (!target) {
            return { data: null, error: { message: `upsert on ${relation} has no conflict target and no primary key`, code: "42P10" } };
          }
          const updatable = keys.filter((k) => !target.split(", ").includes(k));
          const setClause = updatable.length
            ? updatable.map((k) => `${ident(k, "column")} = excluded.${ident(k, "column")}`).join(", ")
            : null;
          const text =
            `insert into ${relation} (${keys.map((k) => ident(k, "column")).join(", ")}) ` +
            `values (${keys.map((_, i) => `$${i + 1}`).join(", ")}) ` +
            `on conflict (${target}) ${setClause ? `do update set ${setClause}` : "do nothing"} returning *`;
          const { rows } = await sql.query<Row>(text, params);
          return { data: normaliseRows(rows), error: null };
        }

        if (this.op === "update") {
          const patch = this.payload as Row;
          const keys = Object.keys(patch).filter((k) => patch[k] !== undefined);
          if (keys.length === 0) return { data: [], error: null };
          const params: unknown[] = keys.map((k) => patch[k]);
          const set = keys.map((k, i) => `${ident(k, "column")} = $${i + 1}`).join(", ");
          const text = `update ${relation} set ${set}${this.where(params)} returning *`;
          const { rows } = await sql.query<Row>(text, params);
          return { data: normaliseRows(rows), error: null };
        }

        // delete
        const params: unknown[] = [];
        const text = `delete from ${relation}${this.where(params)} returning *`;
        const { rows } = await sql.query<Row>(text, params);
        return { data: normaliseRows(rows), error: null };
      });
    } catch (e) {
      return { data: null, error: asError(e) };
    }
  }

  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return this.run().then(onfulfilled ?? undefined, onrejected ?? undefined);
  }

  /** Exactly one row, or an error — matching PostgREST's PGRST116. */
  async single(): Promise<QueryResult> {
    const res = await this.run();
    if (res.error) return res;
    const rows = (res.data ?? []) as Row[];
    if (rows.length !== 1) {
      return { data: null, error: { message: `expected exactly one row, got ${rows.length}`, code: "PGRST116" } };
    }
    return { data: rows[0], error: null };
  }

  /** One row or null. More than one is still an error. */
  async maybeSingle(): Promise<QueryResult> {
    const res = await this.run();
    if (res.error) return res;
    const rows = (res.data ?? []) as Row[];
    if (rows.length > 1) {
      return { data: null, error: { message: `expected at most one row, got ${rows.length}`, code: "PGRST116" } };
    }
    return { data: rows[0] ?? null, error: null };
  }
}

/* ── primary keys, looked up once ──────────────────────────────────────── */

const pkCache = new Map<string, string[]>();

/**
 * Takes the ALREADY-QUALIFIED relation (`public.sessions`, `auth.users`) so
 * it agrees with `relation()` above. It used to build `'public.' || $1` from a
 * bare table name, which silently resolved the wrong relation — or none — the
 * moment a caller addressed another schema.
 */
async function primaryKey(
  sql: { query<T>(s: string, p?: unknown[]): Promise<{ rows: T[] }> },
  relation: string,
): Promise<string[]> {
  const cached = pkCache.get(relation);
  if (cached) return cached;
  const { rows } = await sql.query<{ attname: string }>(
    `select a.attname
       from pg_index i
       join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
      where i.indrelid = $1::regclass and i.indisprimary
      order by array_position(i.indkey, a.attnum)`,
    [relation],
  );
  const cols = rows.map((r) => r.attname);
  pkCache.set(relation, cols);
  return cols;
}

export type { PgRole };
