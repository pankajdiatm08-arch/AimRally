/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE PERSONA MATRIX — ONE PERSON'S DATA IS NOT ANOTHER'S
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY THIS EXISTS, AND WHY IT IS NOT `visibility.test.ts`.
 *
 *      `visibility.test.ts` asks whether a specific POLICY behaves — a
 *      cancelled campaign is not public, an advisory request is scoped.
 *      This file asks the blunter question a security review asks:
 *
 *          take two ordinary users, and check that neither can reach the
 *          other's private rows, on every table where that would matter.
 *
 *      Those are different questions. The first is about one rule; the
 *      second is about the gaps BETWEEN rules — a table nobody thought to
 *      scope, which passes every policy test because it has no policy
 *      test.
 *
 *  ⚠️  EVERY DENIAL IS PAIRED WITH AN EXISTENCE PROOF.
 *
 *      "Bob sees 0 rows" is satisfied by an empty table, a typo'd id, a
 *      failed insert, or a broken harness. So each case writes the row as
 *      `service_role` (which bypasses RLS), asserts the OWNER can see it,
 *      and only then asserts the stranger cannot. Absence proves nothing
 *      against an empty set — the discipline that already caught a
 *      grant-layer false green in this repository.
 *
 *  ⚠️  WHAT THIS CANNOT DO. PGlite is single-connection, so nothing here
 *      is concurrent. It answers "may this role reach this row", not
 *      "what happens when two of them race". That gap is real and is
 *      recorded in the register rather than papered over.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";
import { PgBridgeQuery } from "./query";

const ALICE = "a1a1a1a1-aaaa-4aaa-8aaa-a1a1a1a1a1a1";
const BOB = "b1b1b1b1-bbbb-4bbb-8bbb-b1b1b1b1b1b1";
const STAFF = "c1c1c1c1-cccc-4ccc-8ccc-c1c1c1c1c1c1";

const service: SessionContext = { role: "service_role", userId: null };
const anon: SessionContext = { role: "anon", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });

const q = (table: string, ctx: SessionContext) => new PgBridgeQuery(table, async () => ctx);

/** Rows this caller can actually see. A refused read counts as zero. */
async function seen(table: string, ctx: SessionContext, col: string, val: string): Promise<number> {
  const { data, error } = await q(table, ctx).select(col).eq(col, val);
  if (error) return 0;
  return (data as unknown[]).length;
}

const BOOT_MS = 240_000;

describe("persona matrix: private rows stay private", () => {
  beforeAll(async () => {
    await withSession(service, async (sql) => {
      for (const [id, email, name] of [
        [ALICE, "alice.matrix@example.test", "Alice Matrix"],
        [BOB, "bob.matrix@example.test", "Bob Matrix"],
        [STAFF, "staff.matrix@example.test", "Staff Matrix"],
      ]) {
        await sql.query(
          `insert into auth.users (id, email, raw_user_meta_data)
           values ($1::uuid, $2::text, jsonb_build_object('full_name', $3::text))
           on conflict (id) do nothing`,
          [id, email, name],
        );
      }

      /*
       * ⚠️  SEED A DENY-ALL TABLE, OR THE DENIAL PROVES NOTHING.
       *
       *     This instance runs the MIGRATIONS ONLY — no CSV seed — so
       *     `phone_signin_challenges` and friends start empty. The first
       *     run of this file failed on exactly that: "every deny-all table
       *     is empty … the denial test cannot fail, so it is not
       *     evidence." Which is the guard working.
       *
       *     `phone_signin_challenges` is the right one to write: it has no
       *     foreign keys, so seeding it cannot fail for unrelated reasons,
       *     and it is the most sensitive of the set — a readable row here
       *     is a readable one-time code.
       */
      await sql.query(
        `insert into public.phone_signin_challenges (phone, code_hash, expires_at)
         values ($1::text, $2::text, now() + interval '10 minutes')`,
        ["+910000000000", "not-a-real-hash"],
      );
    });
  }, BOOT_MS);

  /*
   * A profile is the most basic case and the one most likely to be widened
   * by accident, because so many features want to read "the other person".
   * `profiles_self_read` is deliberately narrow — public mentor data goes
   * through the `get_public_mentor` projection instead (012), precisely
   * because RLS cannot hide email and phone while showing a name.
   */
  it("a learner cannot read another learner's profile row", async () => {
    const mine = await seen("profiles", as(ALICE), "id", ALICE);
    const theirs = await seen("profiles", as(BOB), "id", ALICE);
    const staff = await seen("profiles", service, "id", ALICE);

    expect(staff, "the row must exist, or the denial below proves nothing").toBe(1);
    expect(mine, "Alice must be able to read her own profile").toBe(1);
    expect(theirs, "Bob must not be able to read Alice's profile row").toBe(0);
  }, BOOT_MS);

  it("an anonymous visitor cannot read any profile row", async () => {
    const staff = await seen("profiles", service, "id", ALICE);
    expect(staff).toBe(1);
    expect(await seen("profiles", anon, "id", ALICE)).toBe(0);
  }, BOOT_MS);

  /*
   * Money is the table where a leak is worst and where "it is only a read"
   * is least true: an order row carries what somebody paid and for what.
   */
  it("a learner cannot read another learner's payment order", async () => {
    /*
     * Written here rather than fished out of the seed: this instance has
     * no CSV data, and a test that silently skips when it finds nothing is
     * the vacuous pass this whole file exists to avoid. `session_id` is
     * nullable, so an order needs only the two profiles.
     */
    const orderId = await withSession(service, async (sql) => {
      const { rows } = await sql.query<{ id: string }>(
        /*
         * `payer_user_id` is NOT NULL since 024 — a learner's seat can be
         * paid for by somebody else, so "who owes" and "who paid" are
         * separate columns. Here they are the same person.
         */
        `insert into public.payment_orders
           (learner_id, payer_user_id, mentor_id,
            amount_paise, platform_fee_paise, mentor_amount_paise, gateway_order_id)
         -- payment_split_balances requires fee + mentor = amount, exactly,
         -- in integer paise. 12990 + 116910 = 129900. The constraint caught
         -- an unbalanced split on the first attempt, which is the schema
         -- doing precisely what rule 1 exists for.
         values ($1::uuid, $1::uuid, $2::uuid, 129900, 12990, 116910, $3::text)
         returning id`,
        [ALICE, STAFF, `order_matrix_${Date.now()}`],
      );
      return rows[0]!.id;
    });

    expect(await seen("payment_orders", service, "id", orderId),
      "the order must exist, or the denial below is meaningless").toBe(1);
    expect(await seen("payment_orders", as(ALICE), "id", orderId),
      "Alice bought it — she must be able to see her own order").toBe(1);
    expect(await seen("payment_orders", as(BOB), "id", orderId),
      "Bob must not be able to read Alice's order").toBe(0);
    expect(await seen("payment_orders", anon, "id", orderId),
      "an anonymous visitor must not read anybody's order").toBe(0);
  }, BOOT_MS);

  /*
   * The tables `rlsOnlyTables.test.ts` documents as deny-all. That file
   * asserts the LIST; this asserts the CONSEQUENCE — that a signed-in
   * ordinary user really does get nothing from them directly.
   */
  it("deny-all tables really do deny an ordinary signed-in user", async () => {
    const denyAll = [
      "phone_signin_challenges",
      "campaign_waiting_questions",
      "partner_availability_queue",
      "session_scratchpads",
      "external_evidence",
    ];
    for (const table of denyAll) {
      const { data, error } = await q(table, as(ALICE)).select("*");
      const rows = error ? 0 : (data as unknown[]).length;
      expect(rows, `${table} returned rows to an ordinary user — it is documented as RPC-only`).toBe(0);
    }
  }, BOOT_MS);

  /*
   * Non-vacuity for the block above: service_role must SEE rows in at
   * least one of those tables, or "0 rows for Alice" is just an empty
   * database and the whole case is theatre.
   */
  it("at least one deny-all table actually holds rows, so the denial means something", async () => {
    const counts = await withSession(service, async (sql) => {
      const out: Record<string, number> = {};
      for (const t of ["campaign_waiting_questions", "external_evidence", "session_scratchpads", "phone_signin_challenges"]) {
        const { rows } = await sql.query<{ n: string }>(`select count(*)::text as n from public.${t}`);
        out[t] = Number(rows[0]?.n ?? 0);
      }
      return out;
    });
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    expect(
      total,
      `every deny-all table is empty (${JSON.stringify(counts)}) — the denial test above cannot fail, ` +
      `so it is not evidence. Seed one of these before trusting it.`,
    ).toBeGreaterThan(0);
  }, BOOT_MS);

  /*
   * Privilege, not just data: an ordinary user must not be able to run a
   * staff-only routine. `is_admin()` is the gate; this proves the gate is
   * reached rather than assumed.
   */
  it("an ordinary user cannot execute an admin-only RPC", async () => {
    const refused = await withSession(as(ALICE), async (sql) => {
      try {
        await sql.query(`select public.is_admin()`);
        const { rows } = await sql.query<{ ok: boolean }>(`select public.is_admin() as ok`);
        return rows[0]?.ok === false;
      } catch {
        return true; // refused outright is also a pass
      }
    });
    expect(refused, "is_admin() answered true for an ordinary learner").toBe(true);
  }, BOOT_MS);
});
