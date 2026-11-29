/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A SUPABASE-SHAPED CLIENT THAT TALKS TO /api/dev/arrange
 * ═══════════════════════════════════════════════════════════════════════
 *  `tests/support/db.ts` has 27 exported helpers, all built on the Supabase
 *  query builder. On a local driver `serviceClient()` threw
 *  `supabaseUrl is required` and every scenario failed in its first step.
 *
 *  ⚠️  THIS REPLACES THE CLIENT, NOT THE HELPERS.
 *
 *      The obvious alternative — rewrite each of the twelve helpers the
 *      steps call as its own `fetch` — was rejected: it is twelve chances
 *      to change behaviour subtly, it leaves the other fifteen helpers
 *      broken, and it means the suite tests different code depending on
 *      which driver it runs against. Matching the builder's surface keeps
 *      `db.ts` byte-for-byte identical and keeps ONE code path.
 *
 *  ⚠️  ONLY THE SURFACE `db.ts` ACTUALLY USES IS IMPLEMENTED, and anything
 *      else THROWS by name rather than returning a plausible empty result.
 *      A shim that silently answers `[]` to a method it does not support
 *      turns a missing feature into a passing assertion — which is the
 *      exact failure mode this project has already hit twice (a 404 counted
 *      as "refused cleanly", and an RLS model that denied every read while
 *      its tests went green).
 *
 *  ⚠️  `auth.admin.*` IS EMULATED OVER `profiles`, and the difference is
 *      worth stating: on a real project GoTrue owns `auth.users` and the
 *      admin API creates a row there, whose trigger then creates the
 *      profile. There is no GoTrue locally, so "an auth user" is a profile
 *      row. `countAuthUsersWithEmail` therefore counts profiles — which is
 *      the right answer to "do I have exactly one login", and is not the
 *      same question.
 */
import { env } from "./env";

type Filter = { col: string; op: string; val: unknown };
type Result = { data: unknown; error: { message: string } | null };

const SECRET = process.env.E2E_ARRANGE_SECRET?.trim() ?? "";

async function call(body: unknown): Promise<{ rows: Record<string, unknown>[] }> {
  if (!SECRET) {
    throw new Error(
      "E2E_ARRANGE_SECRET is not set.\n" +
        "The offline suite arranges fixtures through /api/dev/arrange, which " +
        "refuses every request without it.\nSet the same value in .env.local " +
        "(so the app accepts it) and in your shell (so the runner sends it).",
    );
  }
  const res = await fetch(`${env.baseUrl}/api/dev/arrange`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-arrange-secret": SECRET },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.ok !== true) {
    const detail = json?.error?.code
      ? `${json.error.code}: ${json.error.message ?? ""}`
      : `HTTP ${res.status}`;
    throw new Error(`[arrange] ${detail}`);
  }
  return { rows: json.data?.rows ?? [] };
}

/**
 * Same transport, whole `data` envelope.
 *
 * `call()` narrows to `.rows` because every table op returns rows and the
 * callers only want those. `op: "createUser"` returns `{ userId }` instead,
 * and narrowing it to `rows` would silently discard the only thing it says.
 */
async function callData(body: unknown): Promise<Record<string, unknown>> {
  if (!SECRET) throw new Error("E2E_ARRANGE_SECRET is not set.");
  const res = await fetch(`${env.baseUrl}/api/dev/arrange`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-arrange-secret": SECRET },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.ok !== true) {
    const detail = json?.error?.code
      ? `${json.error.code}: ${json.error.message ?? ""}`
      : `HTTP ${res.status}`;
    throw new Error(`[arrange] ${detail}`);
  }
  return (json.data ?? {}) as Record<string, unknown>;
}

/**
 * Mirrors the fragment of the query builder `db.ts` uses: select/eq/neq/is/
 * in/ilike/gte/lte/order/limit, insert/upsert/update/delete, `maybeSingle`,
 * `single`, and being awaitable directly.
 */
class ArrangeQuery implements PromiseLike<Result> {
  private op: "select" | "insert" | "upsert" | "update" | "delete" = "select";
  private columns: string[] = [];
  private filters: Filter[] = [];
  private values: Record<string, unknown> = {};
  private conflict: string[] = [];
  private limitN = 500;
  private orderBy?: { col: string; ascending: boolean };

  constructor(private table: string) {}

  select(cols?: string): this {
    if (this.op === "select") this.op = "select";
    const raw = (cols ?? "*").trim();
    // `db.ts` passes flat lists or "*"; a nested PostgREST select would be
    // silently mangled, so it is refused rather than guessed at.
    if (raw.includes("(")) {
      throw new Error(`[arrange] nested select is not supported: select("${raw}")`);
    }
    this.columns = raw === "*" || raw === "" ? [] : raw.split(",").map((c) => c.trim());
    return this;
  }

  eq(col: string, val: unknown): this { this.filters.push({ col, op: "eq", val }); return this; }
  neq(col: string, val: unknown): this { this.filters.push({ col, op: "neq", val }); return this; }
  is(col: string, val: unknown): this { this.filters.push({ col, op: "is", val }); return this; }
  in(col: string, val: unknown[]): this { this.filters.push({ col, op: "in", val }); return this; }
  ilike(col: string, val: string): this { this.filters.push({ col, op: "ilike", val }); return this; }
  gte(col: string, val: unknown): this { this.filters.push({ col, op: "gte", val }); return this; }
  lte(col: string, val: unknown): this { this.filters.push({ col, op: "lte", val }); return this; }

  order(col: string, opts?: { ascending?: boolean }): this {
    this.orderBy = { col, ascending: opts?.ascending !== false };
    return this;
  }
  limit(n: number): this { this.limitN = n; return this; }

  insert(values: Record<string, unknown>): this { this.op = "insert"; this.values = values; return this; }
  update(values: Record<string, unknown>): this { this.op = "update"; this.values = values; return this; }
  upsert(values: Record<string, unknown>, opts?: { onConflict?: string }): this {
    this.op = "upsert";
    this.values = values;
    this.conflict = (opts?.onConflict ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    return this;
  }
  delete(): this { this.op = "delete"; return this; }

  private payload(): unknown {
    const base = { table: this.table };
    switch (this.op) {
      case "select":
        return { ...base, op: "select", columns: this.columns, filters: this.filters, limit: this.limitN, ...(this.orderBy ? { order: this.orderBy } : {}) };
      case "insert":
        return { ...base, op: "insert", values: this.values };
      case "upsert":
        return { ...base, op: "upsert", values: this.values, onConflict: this.conflict.length ? this.conflict : ["id"] };
      case "update":
        return { ...base, op: "update", values: this.values, filters: this.filters };
      case "delete":
        return { ...base, op: "delete", filters: this.filters };
    }
  }

  private async run(): Promise<Result> {
    try {
      const { rows } = await call(this.payload());
      return { data: rows, error: null };
    } catch (e) {
      return { data: null, error: { message: (e as Error).message } };
    }
  }

  then<A = Result, B = never>(
    onfulfilled?: ((value: Result) => A | PromiseLike<A>) | null,
    onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return this.run().then(onfulfilled ?? undefined, onrejected ?? undefined);
  }

  async maybeSingle(): Promise<Result> {
    const res = await this.run();
    if (res.error) return res;
    const rows = res.data as unknown[];
    return { data: rows[0] ?? null, error: null };
  }

  async single(): Promise<Result> {
    const res = await this.run();
    if (res.error) return res;
    const rows = res.data as unknown[];
    if (rows.length !== 1) {
      return { data: null, error: { message: `expected exactly one row, got ${rows.length}` } };
    }
    return { data: rows[0], error: null };
  }
}

/** UUID v4, so a created fixture user has a real id in a uuid column. */
function uuid(): string {
  const hex = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0"));
  hex[6] = ((parseInt(hex[6]!, 16) & 0x0f) | 0x40).toString(16).padStart(2, "0");
  hex[8] = ((parseInt(hex[8]!, 16) & 0x3f) | 0x80).toString(16).padStart(2, "0");
  const s = hex.join("");
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

export function arrangeClient() {
  return {
    from(table: string) {
      return new ArrangeQuery(table);
    },
    auth: {
      admin: {
        /**
         * ⚠️  THIS MUST MIRROR `handle_new_user()` (MIGRATION 005), NOT JUST
         *     INSERT A PROFILE.
         *
         *     On a real project the admin API writes to `auth.users` and a
         *     TRIGGER creates the profile, an ACTIVE learner membership and
         *     a bare `learner_profiles` row. There is no trigger on
         *     `profiles` here, so inserting only the profile produced a user
         *     with no role — and scenarios failed with
         *
         *         no learner membership. Found: []
         *         arrangement: exactly one active learner membership
         *         switcher should be present for multi-role users
         *
         *     Three different symptoms, one missing side effect.
         *     `src/lib/auth/phoneSignIn.ts` does the same three inserts for
         *     mock sign-up and says so in its own comment; this is the same
         *     contract, kept in the same shape on purpose.
         */
        /**
         * ⚠️  SUPERSEDED — THE SERVER DECIDES HOW. Read this before putting
         *     the three inserts back.
         *
         *     The comment above is still true of `mock`, and was the reason
         *     this used to write all three rows itself. It is REFUSED by
         *     `pglite`, which has `auth.users`, the trigger AND the foreign
         *     key:
         *
         *         insert or update on table "profiles" violates foreign key
         *         constraint "profiles_id_fkey"
         *
         *     ⚠️  THE WHOLE GHERKIN BROWSER SUITE HAD BEEN PASSING ONLY
         *         BECAUSE THE MOCK HAS NO FOREIGN KEYS. Pointed at real
         *         Postgres, all 8 smoke scenarios died on their FIRST step —
         *         every one of them arranges an actor before it asserts
         *         anything.
         *
         *     This process cannot choose between the two: it does not know
         *     which driver the server booted. And a hand-written emulation of
         *     a trigger is precisely the thing that drifts from the trigger —
         *     it drifted once already, and one missing membership surfaced as
         *     the three unrelated-looking failures listed above.
         *
         *     So `op: "createUser"` decides server-side, next to the driver
         *     flag: `pglite` inserts `auth.users` and lets the REAL
         *     `handle_new_user` run; `mock` keeps the emulation.
         */
        async createUser(input: { email: string; password?: string; email_confirm?: boolean }) {
          try {
            const data = await callData({ op: "createUser", email: input.email });
            const userId = typeof data.userId === "string" ? data.userId : null;
            if (!userId) {
              return { data: { user: null }, error: { message: "createUser returned no userId" } };
            }
            return { data: { user: { id: userId, email: input.email } }, error: null };
          } catch (e) {
            // `db.ts` reads `.error.message`, so a throw has to become one.
            return { data: { user: null }, error: { message: (e as Error).message } };
          }
        },
        async deleteUser(userId: string) {
          /**
           * Delete the dependants first. On a real project
           * `on delete cascade` handles this; the arrangement channel issues
           * plain deletes, and on `mock` there are no foreign keys to
           * cascade at all — so a profile-only delete would leave orphaned
           * memberships that the NEXT scenario's "exactly one membership"
           * assertion then trips over.
           */
          for (const table of ["learner_interests", "learner_profiles", "mentor_profiles", "admin_profiles"]) {
            await new ArrangeQuery(table).delete().eq("user_id", userId);
          }
          await new ArrangeQuery("role_memberships").delete().eq("user_id", userId);
          const res = await new ArrangeQuery("profiles").delete().eq("id", userId);
          return { data: null, error: res.error };
        },
        async listUsers(_opts?: { page?: number; perPage?: number }) {
          const res = await new ArrangeQuery("profiles").select("id, email").limit(2000);
          if (res.error) return { data: { users: [] }, error: res.error };
          const users = (res.data as { id: string; email: string | null }[]).map((r) => ({
            id: r.id, email: r.email,
          }));
          return { data: { users }, error: null };
        },
      },
    },
    /**
     * Anything else is a hard failure by name. See the header: a shim that
     * quietly answers "nothing" to an unsupported call converts a gap into
     * a green test.
     */
    rpc(name: string) {
      throw new Error(`[arrange] rpc("${name}") is not available through the arrangement channel.`);
    },
    storage: {
      from() {
        throw new Error("[arrange] storage is not available through the arrangement channel.");
      },
    },
  };
}
