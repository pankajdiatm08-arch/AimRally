/**
 * ═══════════════════════════════════════════════════════════════════════
 *  DATABASE CLIENT — PORTABILITY SEAM #1
 * ═══════════════════════════════════════════════════════════════════════
 *  This is the ONLY file in the codebase permitted to import the Supabase
 *  SDK for data access. Everything else goes through repositories.
 *
 *  Migrating to Neon / RDS / self-hosted Postgres means rewriting this
 *  file and the repositories' query bodies. No route handler, no
 *  component, and no service changes.
 *
 *  Enforced by lint rule: no-restricted-imports on "@supabase/*" outside
 *  src/lib/db, src/lib/auth, src/lib/storage.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { APP_ENV, IS_PRODUCTION } from "@/lib/config/env";
import { createMockClient, createMockAdminClient } from "./mock/client";
// Safe to import statically: pglite/instance.ts imports the WASM Postgres
// lazily inside boot(), so nothing heavy loads unless this driver is chosen.
import { createPgliteClient, createPgliteAdminClient } from "./pglite/client";

export { APP_ENV, IS_PRODUCTION };

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;

const SUPABASE_CONFIGURED = Boolean(URL && ANON && !URL.includes("YOUR"));

const EXPLICIT_DRIVER = process.env.DB_DRIVER ?? process.env.NEXT_PUBLIC_DB_DRIVER;

/**
 * ONE environment variable decides which driver the whole application uses:
 *
 *     DB_DRIVER=mock       offline, CSV-backed, zero setup
 *     DB_DRIVER=pglite     offline, REAL Postgres 18.3 in-process
 *     DB_DRIVER=supabase   real Postgres with RLS, needs a cloud project
 *
 * With none set we infer: a configured Supabase project means supabase,
 * otherwise mock — so a fresh clone runs on `npm run dev` and nothing else.
 * NEXT_PUBLIC_MOCK_DB=1 is still honoured as the older spelling of `mock`.
 *
 * ⚠️  `pglite` IS NEVER INFERRED, ONLY ASKED FOR. It applies all 168
 *     migrations on the first query, which is slow, and it serialises every
 *     request through one connection. That is the right trade for a test or
 *     a verification run and the wrong one for casual dev, so it must be
 *     chosen explicitly.
 */
export const DB_DRIVER: "mock" | "pglite" | "supabase" =
  EXPLICIT_DRIVER === "supabase" ? "supabase"
  : EXPLICIT_DRIVER === "pglite" ? "pglite"
  : EXPLICIT_DRIVER === "mock" ? "mock"
  : process.env.NEXT_PUBLIC_MOCK_DB === "1" ? "mock"
  : SUPABASE_CONFIGURED ? "supabase"
  : "mock";

/**
 * ⚠️  `pglite` IS ALSO REFUSED IN PRODUCTION, for the same reason as the
 *     mock and one more: the database lives in the server process, so every
 *     deploy, restart and autoscale event would start from an empty schema.
 */
if (DB_DRIVER === "pglite" && IS_PRODUCTION) {
  throw new Error(
    "Refusing to start: DB_DRIVER=pglite in production. The database lives in " +
    "the server process and would be empty after every restart. Set DB_DRIVER=supabase."
  );
}

/** Real Postgres, in-process. See src/lib/db/pglite/instance.ts. */
export const PGLITE_DB = DB_DRIVER === "pglite";

/**
 * Fail closed (rule 7). Losing every user on each restart is not a failure
 * mode worth leaving reachable, so production refuses to boot on the mock.
 *
 * `IS_PRODUCTION` comes from src/lib/config/env.ts, which normalises the
 * spelling. This used to compare against the literal string "production",
 * so `NEXT_PUBLIC_APP_ENV=prod` — or an unset variable — let a production
 * deploy boot on the CSV mock.
 */
if (DB_DRIVER === "mock" && IS_PRODUCTION) {
  throw new Error(
    "Refusing to start: DB_DRIVER=mock in production. Set DB_DRIVER=supabase."
  );
}

/**
 * Offline dev mode: db()/dbAdmin() hand back an in-memory mock instead of
 * throwing when no real Supabase project is configured.
 *
 * See src/lib/db/mock/ — same table/column names as the real migrations,
 * no RLS, no triggers. Fine for UI wiring; not a substitute for the
 * RLS-backed Postgres the e2e suite (tests/) already requires.
 */
export const MOCK_DB = DB_DRIVER === "mock";

/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  "IS THIS A LOCAL DRIVER?" — ASK THIS, NOT `MOCK_DB`.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️  `MOCK_DB` MEANS "the CSV mock", NOT "not production". THERE ARE THREE
 *     DRIVERS AND THIS DISTINCTION HAS NOW CAUSED SIX SEPARATE DEFECTS.
 *
 *     Every one had the same shape — `if (MOCK_DB) <local> else <Supabase>`,
 *     or `if (DB_DRIVER !== "mock") refuse` — and on `pglite`, the driver
 *     where the database is REAL and which the whole test strategy now rests
 *     on, each fell through to a Supabase path with no project behind it:
 *
 *       · phone sign-in           could not work at all on pglite
 *       · phone sign-up           answered 403 FEATURE_DISABLED
 *       · storage seam            verification upload answered 500 on every
 *                                 attempt, with no message to the user
 *       · account recovery        fell through to Supabase
 *       · recording upload        answered 404 ("No such endpoint")
 *       · /demo persona panel     silently hidden
 *
 *     The first two were fixed individually and written up as a warning —
 *     and nobody swept for the rest, so four more sat there. That is the
 *     actual lesson: a documented trap is not a fixed trap.
 *
 *     So the concept gets a name. If the question is "may I use local disk /
 *     a local cookie / a dev-only endpoint?", the answer is `LOCAL_DB`.
 *     Reach for `MOCK_DB` only when you specifically mean the CSV mock and
 *     NOT real in-process Postgres — which is rare, and worth a comment
 *     saying why.
 */
export const LOCAL_DB = MOCK_DB || PGLITE_DB;

export const DB_CONFIGURED = SUPABASE_CONFIGURED || MOCK_DB || PGLITE_DB;

/**
 * Request-scoped client. Carries the user's session, so every query is
 * subject to Row Level Security. This is what almost all code should use.
 *
 * Async because Next 15 made cookies() async. Callers must `await db()`.
 */
export async function db() {
  if (!DB_CONFIGURED) {
    throw new Error(
      "Database not configured. Copy .env.example to .env.local and set Supabase keys."
    );
  }
  if (PGLITE_DB) {
    // Same seam, same cast, real Postgres underneath.
    return createPgliteClient() as unknown as ReturnType<typeof createServerClient>;
  }
  if (MOCK_DB) {
    // Cast at this single seam boundary only: every caller elsewhere keeps
    // type-checking against the real SupabaseClient shape, unaware the
    // runtime object underneath is the offline mock.
    return createMockClient() as unknown as ReturnType<typeof createServerClient>;
  }
  const store = await cookies();
  return createServerClient(URL!, ANON!, {
    cookies: {
      get: (name: string) => store.get(name)?.value,
      set: (name: string, value: string, options: CookieOptions) => {
        try {
          store.set({ name, value, ...options });
        } catch {
          // Called from a Server Component, which cannot set cookies in
          // Next 15. `refreshSessionCookies` in the middleware does persist
          // the rotated pair — it did not exist when this comment was first
          // written, so for a long time this catch silently dropped every
          // refresh and signed people out after an hour.
        }
      },
      remove: (name: string, options: CookieOptions) => {
        try {
          store.set({ name, value: "", ...options });
        } catch {
          /* as above */
        }
      },
    },
  });
}

/**
 * Privileged client that BYPASSES Row Level Security.
 *
 * Use only where a trusted server-side operation genuinely needs it, and
 * never in response to unvalidated user input. Every call site should be
 * obvious and few: bootstrap/background jobs and server-validated provider
 * integration state that must not be browser-writable.
 */
export function dbAdmin(): SupabaseClient {
  // Driver first: an explicit DB_DRIVER=mock must win even on a machine that
  // happens to have a service-role key lying around in the environment.
  if (PGLITE_DB) {
    return createPgliteAdminClient() as unknown as SupabaseClient;
  }
  if (MOCK_DB) {
    // Same single-seam cast as db() above.
    return createMockAdminClient() as unknown as SupabaseClient;
  }
  if (!SERVICE) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set.");
  return createClient(URL!, SERVICE, { auth: { persistSession: false } });
}
