/**
 * ═══════════════════════════════════════════════════════════════════════
 *  SIMULATING ROW LEVEL SECURITY IN THE OFFLINE DRIVER
 * ═══════════════════════════════════════════════════════════════════════
 *  The mock has never had RLS, and that is not a cosmetic gap. Migration 162
 *  exists because a cohort administrator reading `payment_orders` returns
 *  rows here and would return NOTHING against real Postgres — the code
 *  compiled, every test passed, and the screen would have been empty in
 *  production. It was found by reading a policy. This is the attempt to make
 *  the driver find the next one.
 *
 *  ⚠️  RLS IS A ROW FILTER, NOT A TABLE GATE. The tempting shortcut is
 *      "is this caller allowed to touch this table" — and it would have
 *      missed 162 completely, because a cohort administrator IS
 *      authenticated. They simply are not a party to that order. So every
 *      row is evaluated on its own.
 *
 *  ⚠️  A DENIED SELECT RETURNS NO ROWS AND NO ERROR. That is precisely what
 *      makes the real bug invisible, so the simulation reproduces it exactly
 *      rather than throwing something convenient to debug. `warn` mode logs
 *      what it dropped; the data still comes back empty.
 *
 *  ⚠️  A DENIED INSERT DOES THROW. Postgres raises `new row violates
 *      row-level security policy` on INSERT, and silently affects zero rows
 *      on UPDATE and DELETE. Those are different failure modes and code
 *      handles them differently, so they are not flattened together here.
 *
 *  ⚠️  WHAT IT DOES NOT KNOW: 198 of 346 rule instances use joins or
 *      correlated subqueries and need a query planner. Those are marked
 *      `unmodelled` and are ALLOWED — counted, reported by
 *      `verify:rls-coverage`, never silently denied. Erring permissive is
 *      wrong for a security control and right for a development aid: a
 *      simulation that denied everything it did not understand would be
 *      switched off within a day, and then it would catch nothing at all.
 *
 *      So: a clean run does NOT mean the code is RLS-safe. It means nothing
 *      tripped the 148 rules that are modelled exactly.
 */
import { RLS_MODEL, type RlsNode } from "./rlsModel.generated";
import type { MockStore, Row } from "./store";

export type RlsMode = "off" | "warn" | "strict";

/**
 * `off` by default, deliberately.
 *
 * Switching it on changes what every existing query returns, and turning
 * that on silently would rewrite the meaning of 1115 passing tests without
 * anybody deciding to. It is opted into per command — see `npm run
 * dev:rls` and `npm run test:rls`.
 */
let announced = false;

export function rlsMode(): RlsMode {
  const raw = (process.env.DB_RLS_SIM ?? "off").toLowerCase();
  const mode: RlsMode = raw === "strict" || raw === "warn" ? raw : "off";

  /**
   * ⚠️  SAY ONCE, OUT LOUD, WHETHER THIS IS ON.
   *
   *     The first run of the simulation reported zero drops and I nearly
   *     wrote it up as "nothing tripped" — when in fact the env var had not
   *     reached the dev server at all and the engine was off. A security
   *     simulation that is silent when disabled and silent when clean is
   *     indistinguishable from a working one, which is the worst property a
   *     checking tool can have.
   */
  if (!announced) {
    announced = true;
    if (mode === "off") {
      // Only when something tried to read the mode, so an ordinary dev run
      // does not gain a line of noise it cannot act on.
      if (process.env.DB_RLS_SIM != null) {
        console.warn(`[rls-sim] DB_RLS_SIM="${process.env.DB_RLS_SIM}" is not recognised - simulation OFF`);
      }
    } else {
      console.warn(`[rls-sim] ACTIVE in ${mode} mode - table reads are filtered by the generated policy model`);
    }
  }

  return mode;
}

/** Who is asking, resolved once per query rather than per row. */
export type RlsContext = {
  uid: string | null;
  isAdmin: boolean;
  scopes: string[];
  /**
   * `dbAdmin()`. In Postgres the service role bypasses RLS entirely, and so
   * does a table owner — which is why a test run as the owner proves nothing
   * about a policy. Mirrored here.
   */
  serviceRole: boolean;
};

export const SERVICE_CONTEXT: RlsContext = {
  uid: null, isAdmin: false, scopes: [], serviceRole: true,
};

/** Build a context from the store, mirroring `is_admin()` and `has_scope()`. */
export function contextFor(store: MockStore, uid: string | null): RlsContext {
  if (!uid) return { uid: null, isAdmin: false, scopes: [], serviceRole: false };

  const isAdmin = store.rows("role_memberships").some(
    (r) => r.user_id === uid && r.role === "admin" && r.status === "active"
  );
  // `has_scope` is admin AND the named scope — a scope alone grants nothing.
  const scopes = isAdmin
    ? (() => {
      const row = store.rows("admin_profiles").find((r) => r.user_id === uid);
      const raw = row?.scopes;
      return Array.isArray(raw) ? raw.map(String)
        : typeof raw === "string" && raw.trim() !== ""
          ? raw.split(/[,;|]/).map((s) => s.trim()).filter(Boolean)
          : [];
    })()
    : [];

  return { uid, isAdmin, scopes, serviceRole: false };
}

/**
 * Three-valued: a predicate is TRUE, FALSE, or genuinely UNKNOWN.
 *
 * ⚠️  UNKNOWN IS NOT A SYNONYM FOR TRUE, AND KEEPING THEM SEPARATE IS THE
 *     WHOLE REASON FOR THE AST.
 *
 *     `public.is_admin() or exists (select ...)` used to be discarded whole,
 *     because one branch needs a query planner. But OR does not care: if
 *     `is_admin()` is TRUE the row is admitted whatever the subquery would
 *     have said, and if it is FALSE the answer really is unknown. Collapsing
 *     unknown into true loses the first case; collapsing it into false
 *     invents denials. So it is its own value, exactly as Postgres treats
 *     NULL inside a predicate.
 */
type Tri = true | false | "unknown";

function evalNode(node: RlsNode, row: Row | null, ctx: RlsContext): Tri {
  switch (node.t) {
    case "true": return true;
    case "false": return false;

    case "or": {
      // TRUE wins outright; otherwise any unknown makes the whole thing
      // unknown; only all-false is false.
      let sawUnknown = false;
      for (const arg of node.args) {
        const v = evalNode(arg, row, ctx);
        if (v === true) return true;
        if (v === "unknown") sawUnknown = true;
      }
      return sawUnknown ? "unknown" : false;
    }

    case "and": {
      // Mirror image: FALSE wins outright.
      let sawUnknown = false;
      for (const arg of node.args) {
        const v = evalNode(arg, row, ctx);
        if (v === false) return false;
        if (v === "unknown") sawUnknown = true;
      }
      return sawUnknown ? "unknown" : true;
    }

    case "not": {
      const v = evalNode(node.arg, row, ctx);
      return v === "unknown" ? "unknown" : !v;
    }

    case "isAdmin":
      return ctx.isAdmin;

    case "hasScope":
      // `has_scope` is is_admin() AND the named scope. A scope without the
      // role grants nothing, which is easy to get wrong in the other order.
      return ctx.isAdmin && ctx.scopes.includes(node.scope);

    case "colIsCaller": {
      /**
       * ⚠️  AN ANONYMOUS CALLER MATCHES NO COLUMN. Comparing `null` to a row
       *     whose owner column is also null would admit every orphaned row to
       *     somebody with no identity at all — a leak, not an edge case.
       */
      if (!ctx.uid || !row) return false;
      const v = row[node.column];
      return v != null && String(v) === ctx.uid;
    }

    case "colEquals": {
      if (!row) return "unknown";
      const v = row[node.column];
      // A column absent from the row is unknown rather than false: the mock's
      // CSV rows legitimately omit columns that Postgres would default, and
      // reading absence as a mismatch would invent denials.
      if (v === undefined) return "unknown";
      return v != null && String(v) === node.value;
    }

    case "unknown":
      return "unknown";
  }
}

export type RlsDecision = {
  /** Rows the caller may see. Same array identity when nothing was dropped. */
  allowed: Row[];
  dropped: number;
  /** True when the model could not decide and let it through. */
  unmodelled: boolean;
  reason: string;
};

/** Every table whose access relied on an unmodelled predicate this process. */
const unmodelledSeen = new Map<string, number>();

export function unmodelledReport(): { table: string; hits: number }[] {
  return [...unmodelledSeen.entries()]
    .map(([table, hits]) => ({ table, hits }))
    .sort((a, b) => b.hits - a.hits);
}

/**
 * Apply the model. Postgres semantics: policies are OR-ed — a row is visible
 * if ANY policy admits it — and a table with RLS on and no policy denies
 * everything.
 */
export function applyRls(
  table: string,
  op: "select" | "insert" | "update" | "delete",
  rows: Row[],
  ctx: RlsContext
): RlsDecision {
  if (ctx.serviceRole) {
    return { allowed: rows, dropped: 0, unmodelled: false, reason: "service role bypasses RLS" };
  }

  const model = RLS_MODEL[table];
  // A table with no RLS at all is unrestricted, exactly as in Postgres.
  if (!model) {
    return { allowed: rows, dropped: 0, unmodelled: false, reason: "no RLS on this table" };
  }
  if (model.__denyAll) {
    return {
      allowed: [], dropped: rows.length, unmodelled: false,
      reason: "RLS enabled with no policy - everything denied",
    };
  }

  const policies = model[op];
  if (!policies || policies.length === 0) {
    /**
     * ⚠️  NO POLICY FOR THIS COMMAND MEANS DENIED, NOT ALLOWED. A table with
     *     a SELECT policy and no UPDATE policy permits nobody to update it.
     *     This is the single most counter-intuitive thing about RLS and the
     *     easiest to get backwards, so it is stated rather than implied.
     *
     *     Distinct from a table with no RLS at all, handled above — Postgres
     *     leaves a table completely open until RLS is explicitly enabled.
     */
    return {
      allowed: [], dropped: rows.length, unmodelled: false,
      reason: `no ${op} policy on ${table} - denied`,
    };
  }

  /**
   * Postgres ORs permissive policies together: a row is visible if ANY
   * policy admits it. With three values that means TRUE anywhere admits;
   * otherwise an unknown anywhere leaves the row undecided.
   */
  let sawUnknown = false;
  const allowed = rows.filter((row) => {
    let unknownHere = false;
    for (const p of policies) {
      const v = evalNode(p.node, row, ctx);
      if (v === true) return true;
      if (v === "unknown") unknownHere = true;
    }
    if (unknownHere) {
      // Undecidable: allow it through and record that the answer was a guess.
      sawUnknown = true;
      return true;
    }
    return false;
  });

  if (sawUnknown) unmodelledSeen.set(table, (unmodelledSeen.get(table) ?? 0) + 1);

  const dropped = rows.length - allowed.length;
  return {
    allowed,
    dropped,
    unmodelled: sawUnknown,
    reason: dropped === 0
      ? (sawUnknown
        ? `all rows admitted, ${table}.${op} partly undecidable`
        : "all rows admitted")
      : `${dropped} row(s) filtered by ${policies.map((p) => p.policy).join(", ")}`
        + (sawUnknown ? " (some rows undecidable and allowed)" : ""),
  };
}

/** Would an INSERT of this row be refused? Postgres RAISES here. */
export function insertRefused(table: string, row: Row, ctx: RlsContext): string | null {
  const decision = applyRls(table, "insert", [row], ctx);
  if (decision.allowed.length > 0 || decision.unmodelled) return null;
  return `new row violates row-level security policy for table "${table}"`;
}

/**
 * One line per drop, so a developer sees the cause at the moment it happens
 * rather than debugging an empty screen an hour later. `warn` mode exists
 * entirely for this — the data is still filtered, the log is the difference.
 */
export function logRlsDrop(table: string, op: string, ctx: RlsContext, decision: RlsDecision): void {
  console.warn(
    `[rls-sim] ${table}.${op}: ${decision.reason}`
    + ` (uid=${ctx.uid ?? "anonymous"}${ctx.isAdmin ? " admin" : ""}`
    + `${ctx.scopes.length ? ` scopes=${ctx.scopes.join("/")}` : ""})`
  );
}
