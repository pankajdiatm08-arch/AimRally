/**
 * Mock client factory. Exposes exactly the surface the app calls on a real
 * Supabase client: .from(), .rpc(), .auth.getUser(). "Signed in" is a plain
 * httpOnly cookie naming a seeded profile id — see MOCK_UID_COOKIE and
 * src/app/api/dev/mock-signin/route.ts, the dev-only route that sets it.
 */
import { cookies } from "next/headers";
import { BOOT_COOKIE, BOOT_ID } from "../bootId";
import { callRpc } from "./rpc";
import { MockQuery } from "./query";
import { mockStore } from "./store";
import { contextFor, SERVICE_CONTEXT } from "./rls";

export const MOCK_UID_COOKIE = "mock_uid";

async function currentUserId(): Promise<string | null> {
  const store = await cookies();
  /**
   * ⚠️  A PERSONA SESSION IS SCOPED TO THE SERVER PROCESS THAT ISSUED IT.
   *
   *     Without this, `mock_uid`'s 30-day life meant restarting the dev
   *     server left you signed in — reported as "I ran dev:pglite and self
   *     admin was already logged in" — and, worse, meant the owner login on
   *     `/demo/personas` protected OBTAINING a persona but not USING one:
   *     a cookie minted before that gate existed kept working forever.
   *
   *     See `src/lib/db/bootId.ts` for why this is a second cookie rather
   *     than a change to `mock_uid`'s format.
   */
  if (store.get(BOOT_COOKIE)?.value !== BOOT_ID) return null;
  return store.get(MOCK_UID_COOKIE)?.value ?? null;
}

/**
 * Stand-in for the request-scoped, RLS-subject client returned by db().
 *
 * ⚠️  "RLS-subject" WAS A LIE UNTIL THE THIRD ARGUMENT BELOW. `.from()`
 *     handed back a query builder with no idea who was asking, so this client
 *     and the service-role one were indistinguishable to the evaluator. That
 *     is the whole reason migration 162's bug could exist: a cohort
 *     administrator reading `payment_orders` got rows here and would get none
 *     from Postgres.
 *
 *     The thunk is resolved inside `run()`, because `cookies()` is async in
 *     Next 15 while `.from()` is synchronous — matching the real client's
 *     shape mattered more than resolving eagerly.
 */
export function createMockClient() {
  return {
    from(table: string) {
      return new MockQuery(mockStore, table, async () =>
        contextFor(mockStore, await currentUserId()));
    },
    async rpc(name: string, params?: Record<string, unknown>) {
      const uid = await currentUserId();
      return callRpc(mockStore, name, params ?? {}, uid);
    },
    auth: {
      async getUser() {
        const uid = await currentUserId();
        if (!uid) return { data: { user: null }, error: null };
        const profile = mockStore.rows("profiles").find((r) => r.id === uid);
        if (!profile) return { data: { user: null }, error: null };
        return { data: { user: { id: uid, email: (profile.email as string | null) ?? null } }, error: null };
      },
    },
  };
}

/**
 * Stand-in for the service-role client returned by dbAdmin() — no session,
 * no auth.uid().
 *
 * `rpc` is here for a reason found the hard way: without it the whole
 * scheduled sweep threw, because every sweep operation (no-show detection,
 * waitlist offer expiry) is a security-definer RPC called from
 * serviceStore(). A service-role client that can read tables but not call
 * functions is not a service-role client.
 *
 * uid is null: the service role has no session, exactly as in Postgres,
 * so an RPC that requires auth.uid() will refuse — which is correct.
 *
 * ⚠️  BUT `serviceRole: true` IS ALSO PASSED, and the two are not the same
 *     claim. In Postgres "no session" and "the service role" are distinct:
 *     `auth.uid() is null` and `auth.jwt()->>'role' = 'service_role'`. Both
 *     arrived here as `uid = null`, so every function mirroring the second
 *     check had no way to answer yes — `settle_refund_as_credit` refused the
 *     refund service outright and the whole store-credit rail quietly fell
 *     back to the gateway.
 *
 *     The marker rather than a looser `uid === null` test, because that
 *     reading would hand service powers to every signed-out visitor on the
 *     driver this project is developed against.
 */
export function createMockAdminClient() {
  return {
    from(table: string) {
      // Bypasses the policy model outright, exactly as the service role
      // bypasses RLS in Postgres — and as a table OWNER does, which is why a
      // test run as the owner proves nothing about a policy.
      return new MockQuery(mockStore, table, async () => SERVICE_CONTEXT);
    },
    async rpc(name: string, params?: Record<string, unknown>) {
      return callRpc(mockStore, name, params ?? {}, null, { serviceRole: true });
    },
  };
}
