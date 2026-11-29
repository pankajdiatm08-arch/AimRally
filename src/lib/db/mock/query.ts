/**
 * Chainable query builder over MockStore, covering exactly the subset of
 * the supabase-js query API this codebase actually calls: select/eq/order/
 * range/single/maybeSingle, insert/update/upsert/delete, and being
 * awaitable directly (a "thenable") for call sites that never chain
 * .single()/.maybeSingle() at all.
 *
 * db()/dbAdmin() cast this to the real SupabaseClient's inferred return
 * type at the single point they hand it back (see ../client.ts) — every
 * caller elsewhere keeps type-checking against the real Supabase types,
 * unaware the runtime object underneath is this mock. Only the runtime
 * shape needs to match what callers destructure ({ data, error, count }).
 */
import type { MockStore, Row } from "./store";
import { TABLE_SCHEMAS } from "./store";
import {
  applyRls, insertRefused, logRlsDrop, rlsMode, SERVICE_CONTEXT, type RlsContext,
} from "./rls";
import {
  sessionFieldProtected, sessionInsertProtected, sessionProtectedChanges, trackWriteRefusal,
} from "./sessionWrites";
import { campaignFieldProtected, campaignInsertProtected, campaignProtectedChanges } from "./campaignWrites";

/**
 * ⚠️  POSTGRES APPLIES COLUMN DEFAULTS AND THIS DRIVER DID NOT.
 *
 *     144 tables declare `created_at timestamptz not null default now()`.
 *     Nothing here honoured that, so any row inserted at runtime — rather
 *     than seeded with an explicit value — got `undefined`, persisted to
 *     CSV as an empty field, and came back as null. `new Date(null)` is
 *     the Unix epoch, so every notification created while using the app
 *     rendered "1/1/1970, 5:30:00 AM" in the bell and on /notifications.
 *
 *     Found by taking a screenshot, not by reading code. It had reached
 *     nine CSVs including payment_orders and refunds, where a null
 *     creation time is worse than cosmetic: reconciliation, dispute
 *     windows and any "oldest first" sweep order by it.
 *
 *     `DB_DRIVER=pglite` never had this bug, because real Postgres applies
 *     its own defaults. This brings the mock into line rather than leaving
 *     the two drivers disagreeing about what a row looks like.
 */
const DEFAULTED_TIMESTAMPS = ["created_at", "updated_at"] as const;

function applyColumnDefaults(table: string, row: Row): void {
  const schema = TABLE_SCHEMAS[table as keyof typeof TABLE_SCHEMAS];
  if (!schema) return;
  const now = new Date().toISOString();
  for (const name of DEFAULTED_TIMESTAMPS) {
    if (row[name] === undefined && schema.some((c) => c.name === name)) {
      row[name] = now;
    }
  }
}

export type MockError = { message: string; code?: string };
export type QueryResult = { data: unknown; error: MockError | null; count?: number };

type Comparison = "eq" | "neq" | "is" | "gte" | "gt" | "lte" | "lt" | "in";
type Filter = { col: string; op: Comparison; val: unknown };
type Op = "select" | "insert" | "update" | "upsert" | "delete";

// The real unique constraints worth enforcing here, because application
// code depends on the violation rather than merely avoiding it:
//   · notification_log — the constraint IS the idempotency guarantee
//   · campaign_members — a double-click must not double the pot
const UNIQUE_CONSTRAINTS: Partial<Record<string, string[]>> = {
  notification_log: ["user_id", "event_type", "entity_id"],
  campaign_members: ["campaign_id", "user_id"],
  campaign_invites: ["token"],
  mentor_profile_links: ["user_id", "url"],
  session_participants: ["session_id", "user_id"],
  session_ratings: ["session_id", "rater_id"],
  session_waitlist: ["session_id", "user_id"],
  user_blocks: ["blocker_id", "blocked_id"],
  policy_acceptances: ["user_id", "policy_kind", "version"],
  learning_circle_interests: ["requester_id", "recipient_id"],
};

const AUTO_ID_TABLES = new Set([
  "notification_log", "audit_log", "flag_audit", "learner_interests",
  "verification_documents",
]);

export class MockQuery implements PromiseLike<QueryResult> {
  private filters: Filter[] = [];
  private selectCols?: string;
  private wantCount = false;
  private orderCol?: string;
  private orderAsc = true;
  private rangeFrom?: number;
  private rangeTo?: number;
  private op: Op = "select";
  private payload?: Row | Row[];
  private conflictCols?: string[];

  /**
   * ⚠️  THE THIRD ARGUMENT IS WHY RLS COULD NEVER BE SIMULATED. Until it
   *     existed, `MockQuery` was `(store, table)` and had no idea WHO was
   *     asking — a request through `db()` and a request through `dbAdmin()`
   *     looked identical, so there was nothing to check a policy against.
   *
   *     A THUNK rather than a resolved context: the caller's identity comes
   *     from `cookies()`, which is async in Next 15, and the query builder is
   *     constructed synchronously by `.from()`. Resolving it lazily inside
   *     `run()` keeps the builder's shape identical to the real client's.
   *
   *     Optional and defaulting to the service role, so the several hundred
   *     existing call sites that construct a MockQuery directly (tests, the
   *     seed) keep working unchanged — they are the platform acting on its
   *     own behalf, which is what they were already doing implicitly.
   */
  constructor(
    private store: MockStore,
    private table: string,
    private caller: () => Promise<RlsContext> = async () => SERVICE_CONTEXT,
  ) {}

  select(cols?: string, opts?: { count?: "exact" | "planned" | "estimated" }): this {
    this.selectCols = cols;
    if (opts?.count) this.wantCount = true;
    return this;
  }

  eq(col: string, val: unknown): this {
    this.filters.push({ col, op: "eq", val });
    return this;
  }

  neq(col: string, val: unknown): this {
    this.filters.push({ col, op: "neq", val });
    return this;
  }

  /** Only `null` is ever passed here by this codebase. */
  is(col: string, val: unknown): this {
    this.filters.push({ col, op: "is", val });
    return this;
  }

  gte(col: string, val: unknown): this {
    this.filters.push({ col, op: "gte", val });
    return this;
  }

  gt(col: string, val: unknown): this {
    this.filters.push({ col, op: "gt", val });
    return this;
  }

  lte(col: string, val: unknown): this {
    this.filters.push({ col, op: "lte", val });
    return this;
  }

  lt(col: string, val: unknown): this {
    this.filters.push({ col, op: "lt", val });
    return this;
  }

  in(col: string, vals: readonly unknown[]): this {
    this.filters.push({ col, op: "in", val: vals });
    return this;
  }

  order(col: string, opts?: { ascending?: boolean }): this {
    this.orderCol = col;
    this.orderAsc = opts?.ascending !== false;
    return this;
  }

  range(from: number, to: number): this {
    this.rangeFrom = from;
    this.rangeTo = to;
    return this;
  }

  limit(n: number): this {
    this.rangeFrom = 0;
    this.rangeTo = n - 1;
    return this;
  }

  insert(row: Row | Row[]): this {
    this.op = "insert";
    this.payload = row;
    return this;
  }

  update(patch: Row): this {
    this.op = "update";
    this.payload = patch;
    return this;
  }

  upsert(row: Row, opts?: { onConflict?: string }): this {
    this.op = "upsert";
    this.payload = row;
    this.conflictCols = opts?.onConflict?.split(",").map((s) => s.trim());
    return this;
  }

  delete(): this {
    this.op = "delete";
    return this;
  }

  private matches(row: Row): boolean {
    return this.filters.every((f) => {
      const cell = row[f.col];
      switch (f.op) {
        case "eq": return cell === f.val;
        case "neq": return cell !== f.val;
        case "is": return f.val === null ? cell === null || cell === undefined : cell === f.val;
        case "in": return Array.isArray(f.val) && f.val.includes(cell);
        // Timestamps are ISO-8601, so lexicographic order is chronological
        // order — the same property the real column relies on.
        case "gte": return cell !== null && cell !== undefined && String(cell) >= String(f.val);
        case "gt": return cell !== null && cell !== undefined && String(cell) > String(f.val);
        case "lte": return cell !== null && cell !== undefined && String(cell) <= String(f.val);
        case "lt": return cell !== null && cell !== undefined && String(cell) < String(f.val);
      }
    });
  }

  private project(row: Row): Row {
    if (!this.selectCols || this.selectCols === "*") return { ...row };
    const out: Row = {};
    for (const col of this.selectCols.split(",").map((c) => c.trim())) out[col] = row[col];
    return out;
  }

  /**
   * 256. Mirrors `trg_a_session_state_is_rpc_only`: a CLIENT write (any
   * caller but the service context) may not change a class's state, clock,
   * evidence, payee, price or visibility columns. Resolved whatever the RLS
   * mode, because the Postgres trigger does not depend on RLS either.
   * Raises, like the trigger — it is not a silent zero-row update.
   */
  private async sessionWriteRefusal(rows: Row[], ctx: RlsContext, mode: string): Promise<QueryResult | null> {
    if (this.table !== "sessions") return null;
    if (this.op !== "update" && this.op !== "insert" && this.op !== "upsert") return null;
    const who = mode === "off" ? await this.caller() : ctx;
    if (who.serviceRole) return null;

    const refuse = (cols: string[]): QueryResult | null =>
      cols.length ? { data: null, error: { message: sessionFieldProtected(cols), code: "P0001" } } : null;
    // 260, after 256 — the triggers fire in that order (trg_a_…, trg_b_…).
    const refuseTrack = (op: "insert" | "update", before: Row | null, next: Row): QueryResult | null => {
      const message = trackWriteRefusal(this.store, op, who.uid, before, next);
      return message ? { data: null, error: { message, code: "P0001" } } : null;
    };

    if (this.op === "insert") {
      const items = Array.isArray(this.payload) ? this.payload : [this.payload as Row];
      for (const item of items) {
        const refused = refuse(sessionInsertProtected(item)) ?? refuseTrack("insert", null, item);
        if (refused) return refused;
      }
      return null;
    }

    const patch = this.payload as Row;
    if (this.op === "upsert") {
      const keys = this.conflictCols ?? [];
      const existing = keys.length ? rows.find((r) => keys.every((k) => r[k] === patch[k])) : undefined;
      return existing
        ? refuse(sessionProtectedChanges(existing, patch)) ?? refuseTrack("update", existing, patch)
        : refuse(sessionInsertProtected(patch)) ?? refuseTrack("insert", null, patch);
    }

    for (const row of rows) {
      if (!this.matches(row)) continue;
      const refused = refuse(sessionProtectedChanges(row, patch)) ?? refuseTrack("update", row, patch);
      if (refused) return refused;
    }
    return null;
  }

  /**
   * 265. Mirrors `trg_a_campaign_state_is_rpc_only`, the same way the
   * method above mirrors 256: a CLIENT write may not set a pool's status,
   * partner, plan, origin, money, track, deadline or visibility.
   */
  private async campaignWriteRefusal(rows: Row[], ctx: RlsContext, mode: string): Promise<QueryResult | null> {
    if (this.table !== "campaigns") return null;
    if (this.op !== "update" && this.op !== "insert" && this.op !== "upsert") return null;
    const who = mode === "off" ? await this.caller() : ctx;
    if (who.serviceRole) return null;

    const refuse = (cols: string[]): QueryResult | null =>
      cols.length ? { data: null, error: { message: campaignFieldProtected(cols), code: "P0001" } } : null;

    if (this.op === "insert") {
      const items = Array.isArray(this.payload) ? this.payload : [this.payload as Row];
      for (const item of items) {
        const refused = refuse(campaignInsertProtected(this.store, who.uid, item));
        if (refused) return refused;
      }
      return null;
    }

    const patch = this.payload as Row;
    if (this.op === "upsert") {
      const keys = this.conflictCols ?? [];
      const existing = keys.length ? rows.find((r) => keys.every((k) => r[k] === patch[k])) : undefined;
      return existing
        ? refuse(campaignProtectedChanges(existing, patch))
        : refuse(campaignInsertProtected(this.store, who.uid, patch));
    }

    for (const row of rows) {
      if (!this.matches(row)) continue;
      const refused = refuse(campaignProtectedChanges(row, patch));
      if (refused) return refused;
    }
    return null;
  }

  private async run(): Promise<QueryResult> {
    const rows = this.store.rows(this.table);

    /**
     * ═══════════════════════════════════════════════════════════════════
     *  RLS SIMULATION — the single choke point (see rls.ts)
     * ═══════════════════════════════════════════════════════════════════
     *  ⚠️  BEFORE THE FILTERS, NOT AFTER. Postgres applies policies as part
     *      of the scan, so a `.eq()` narrowing and a policy denial compose:
     *      a row excluded by policy is invisible to the filter, not filtered
     *      then hidden. Running the policy afterwards would give the same
     *      answer for a select and the WRONG one for a count — and
     *      `wantCount` is exactly what a "how many are there" screen reads.
     */
    const mode = rlsMode();
    const ctx = mode === "off" ? SERVICE_CONTEXT : await this.caller();
    const visible = mode === "off"
      ? rows
      : (() => {
        const decision = applyRls(this.table, this.op === "upsert" ? "insert" : this.op, rows, ctx);
        if (decision.dropped > 0) logRlsDrop(this.table, this.op, ctx, decision);
        /**
         * ⚠️  `warn` OBSERVES, `strict` ENFORCES, and the difference is the
         *     whole point of having two modes.
         *
         *     The first implementation filtered in both and only differed in
         *     whether it logged — which made `warn` a strict run with extra
         *     output, so the first denial cascaded into empty screens and you
         *     learned about one problem per run. Observe-only lets a single
         *     walk produce the complete list, and then `strict` shows which
         *     of those the code cannot survive.
         */
        return mode === "strict" ? decision.allowed : rows;
      })();

    // 256. Before any write lands — a BEFORE trigger in Postgres. Only rows
    // the caller can reach are checked, because only those would fire it.
    const protectedWrite = await this.sessionWriteRefusal(visible, ctx, mode)
      ?? await this.campaignWriteRefusal(visible, ctx, mode);
    if (protectedWrite) return protectedWrite;

    if (this.op === "select") {
      let matched = visible.filter((r) => this.matches(r));
      const count = matched.length;
      if (this.orderCol) {
        const col = this.orderCol;
        const asc = this.orderAsc;
        matched = [...matched].sort((a, b) => {
          const av = a[col] as string | number;
          const bv = b[col] as string | number;
          const cmp = av < bv ? -1 : av > bv ? 1 : 0;
          return asc ? cmp : -cmp;
        });
      }
      if (this.rangeFrom !== undefined) {
        matched = matched.slice(this.rangeFrom, (this.rangeTo ?? matched.length - 1) + 1);
      }
      const data = matched.map((r) => this.project(r));
      return this.wantCount ? { data, error: null, count } : { data, error: null };
    }

    if (this.op === "insert") {
      const items = Array.isArray(this.payload) ? this.payload : [this.payload as Row];
      const uniqueCols = UNIQUE_CONSTRAINTS[this.table];
      const inserted: Row[] = [];
      for (const item of items) {
        if (uniqueCols && rows.some((r) => uniqueCols.every((c) => r[c] === item[c]))) {
          return {
            data: null,
            error: { message: `duplicate key value violates unique constraint on ${this.table}`, code: "23505" },
          };
        }
        const row: Row = { ...item };
        if (row.id === undefined && AUTO_ID_TABLES.has(this.table)) row.id = this.store.autoId();
        applyColumnDefaults(this.table, row);

        /**
         * ⚠️  AN INSERT RAISES, IT DOES NOT SILENTLY DROP. Postgres checks
         *     the WITH CHECK expression against the NEW row and errors with
         *     `new row violates row-level security policy`. That asymmetry
         *     with SELECT is deliberate on their part and load-bearing for
         *     callers: a write that vanished silently would let a route
         *     report success over nothing written.
         */
        if (mode !== "off") {
          const refusal = insertRefused(this.table, row, ctx);
          if (refusal) {
            // Observe-only in `warn`: log it and let the write through, so one
            // walk surfaces every refusal instead of stopping at the first.
            console.warn(`[rls-sim] ${this.table}.insert would be refused: ${refusal}`);
            if (mode === "strict") {
              return { data: null, error: { message: refusal, code: "42501" } };
            }
          }
        }

        rows.push(row);
        inserted.push(this.project(row));
      }
      this.store.persist(this.table);
      return { data: inserted, error: null };
    }

    if (this.op === "update") {
      const patch = this.payload as Row;
      /**
       * ⚠️  UPDATE AND DELETE FILTER SILENTLY — zero rows affected, no error.
       *     `visible` already excludes rows the caller cannot see, so an
       *     update aimed at somebody else's row simply does nothing. This is
       *     the shape that produces "I clicked save and it said nothing and
       *     changed nothing", and reproducing it is the point.
       */
      for (const row of visible) {
        if (this.matches(row)) Object.assign(row, patch);
      }
      this.store.persist(this.table);
      return { data: null, error: null };
    }

    if (this.op === "upsert") {
      const item = this.payload as Row;
      const keys = this.conflictCols ?? [];
      /**
       * ⚠️  UPSERT IS BOTH PATHS AND NEEDS BOTH RULES. Matching an existing
       *     row is an UPDATE — invisible rows are not matched, so it silently
       *     inserts instead of updating. Not matching is an INSERT, which
       *     RAISES if the policy refuses. Treating an upsert as one or the
       *     other gets one of the two cases wrong, and the wrong one is the
       *     silent insert of a duplicate.
       */
      const existing = keys.length ? visible.find((r) => keys.every((k) => r[k] === item[k])) : undefined;
      if (existing) {
        Object.assign(existing, item);
      } else {
        if (mode !== "off") {
          const refusal = insertRefused(this.table, item, ctx);
          if (refusal) {
            console.warn(`[rls-sim] ${this.table}.upsert would be refused: ${refusal}`);
            if (mode === "strict") return { data: null, error: { message: refusal, code: "42501" } };
          }
        }
        // The insert half of an upsert needs the defaults too - it is a
        // real INSERT and Postgres would apply them here as well.
        const fresh: Row = { ...item };
        applyColumnDefaults(this.table, fresh);
        rows.push(fresh);
      }
      this.store.persist(this.table);
      return { data: null, error: null };
    }

    if (this.op === "delete") {
      // Silent, like UPDATE: a row the caller cannot see cannot be deleted,
      // and the caller is told nothing.
      const deletable = new Set(visible.filter((r) => this.matches(r)));
      const remaining = rows.filter((r) => !deletable.has(r));
      rows.length = 0;
      rows.push(...remaining);
      this.store.persist(this.table);
      return { data: null, error: null };
    }

    return { data: null, error: null };
  }

  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): PromiseLike<TResult1 | TResult2> {
    return this.run().then(onfulfilled ?? undefined, onrejected ?? undefined);
  }

  async single(): Promise<QueryResult> {
    const { data, error } = await this.run();
    if (error) return { data: null, error };
    const rows = Array.isArray(data) ? data : [];
    if (rows.length === 0) return { data: null, error: { message: "No rows found", code: "PGRST116" } };
    return { data: rows[0], error: null };
  }

  async maybeSingle(): Promise<QueryResult> {
    const { data, error } = await this.run();
    if (error) return { data: null, error };
    const rows = Array.isArray(data) ? data : [];
    return { data: rows[0] ?? null, error: null };
  }
}
