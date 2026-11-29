import { describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  271 — A PAID WITHDRAWAL HANDS ITS SEAT TO THE WAITLIST, AND PAYS THE
 *        SAME AS BEFORE
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  Defect 3: `/orders/[id]/withdraw` → `request_refund_for_situation`
 *  (264) released the seat and nobody on the waitlist was offered it; only
 *  `respondToChange` ever called `offerNext`. 271 offers a released seat by
 *  trigger, without redefining any money function.
 *
 *  Real Postgres, the real money function, as the learner. The refund is
 *  compared with the policy's own quote taken BEFORE the withdrawal: the
 *  hand-off must not move a paisa.
 */

const service: SessionContext = { role: "service_role", userId: null };
const BOOT_MS = 300_000;

type Sql = { query: <T = Record<string, unknown>>(q: string, p?: unknown[]) => Promise<{ rows: T[] }> };

async function become(sql: Sql, userId: string): Promise<void> {
  await sql.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
  await sql.query(
    `select set_config('request.jwt.claims', json_build_object('sub', $1::text, 'role', 'authenticated')::text, true)`,
    [userId],
  );
}

describe("271 — a paid withdrawal offers the seat to the first in line", () => {
  it("offers the released seat, holds it from an outsider, and refunds exactly the quote", async () => {
    const r = await withSession(service, async (sql) => {
      const { rows: tracks } = await sql.query<{ key: string }>(
        `select key from public.verticals where enabled and key <> 'general' order by key limit 1`);
      const track = tracks[0]!.key;
      const { rows: ids } = await sql.query<{ p: string; l: string; b: string; w: string; o: string }>(
        `select gen_random_uuid() p, gen_random_uuid() l, gen_random_uuid() b, gen_random_uuid() w, gen_random_uuid() o`);
      const { p, l, b, w, o } = ids[0]!;
      await sql.query(`insert into auth.users (id) values ($1), ($2), ($3), ($4), ($5)`, [p, l, b, w, o]);
      await sql.query(
        `insert into public.profiles (id, full_name) select u, '271 paid' from unnest($1::uuid[]) u
         on conflict (id) do update set full_name = excluded.full_name`, [[p, l, b, w, o]]);
      const { rows: s } = await sql.query<{ id: string }>(
        `insert into public.sessions
           (mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at, duration_minutes,
            timezone, floor_learners, capacity, status)
         values ($1, '271 paid full class', $2, 49900, 'video', 'en', now() + interval '10 days', 60,
            'Asia/Kolkata', 1, 2, 'scheduled')
         returning id`, [p, track]);
      const session = s[0]!.id;
      await sql.query(
        `insert into public.session_participants (session_id, user_id, seat_status)
         values ($1, $2, 'confirmed'), ($1, $3, 'confirmed')`, [session, l, b]);
      const { rows: ord } = await sql.query<{ id: string }>(
        `insert into public.payment_orders
           (session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway_payment_id, gateway,
            amount_paise, platform_fee_paise, mentor_amount_paise, status, paid_at)
         values ($1, $2, $2, $3, 'order_271_' || md5(random()::text), 'pay_271_' || md5(random()::text), 'razorpay',
            49900, 0, 49900, 'paid_held', now())
         returning id`, [session, l, p]);
      const order = ord[0]!.id;
      await sql.query(`insert into public.session_waitlist (session_id, user_id, position) values ($1, $2, 1)`, [session, w]);

      await become(sql, l);
      const { rows: q } = await sql.query<{ r: { refund_paise?: number } | string }>(
        `select public.compute_refund($1, 'learner_withdrawal') as r`, [order]);
      const quote = typeof q[0]!.r === "string" ? JSON.parse(q[0]!.r) : q[0]!.r;
      const { rows: res } = await sql.query<{ r: Record<string, unknown> | string }>(
        `select public.request_refund_for_situation($1, 'learner_withdrawal', null) as r`, [order]);
      const result = typeof res[0]!.r === "string" ? JSON.parse(res[0]!.r) : res[0]!.r;

      const { rows: entry } = await sql.query<{ status: string; hours: number }>(
        `select status, extract(epoch from (offer_expires_at - offered_at)) / 3600.0 as hours
           from public.session_waitlist where session_id = $1 and user_id = $2`, [session, w]);
      const { rows: refunds } = await sql.query<{ n: number; total: number }>(
        `select count(*)::int n, coalesce(sum(amount_paise), 0)::int total from public.refunds where order_id = $1`, [order]);

      await become(sql, o);
      await sql.query(`savepoint outsider_271`);
      let outsider = "NOT REFUSED";
      try {
        await sql.query(
          `insert into public.session_participants (session_id, user_id, seat_status) values ($1, $2, 'confirmed')`,
          [session, o]);
      } catch (e) {
        outsider = String((e as Error).message);
      }
      await sql.query(`rollback to savepoint outsider_271`);

      return { quote, result, entry: entry[0], refunds: refunds[0]!, outsider, w };
    });

    // The hand-off happened...
    expect(r.entry?.status).toBe("offered");
    expect(Number(r.entry?.hours)).toBeCloseTo(12, 1);
    // ...the seat is held without naming who for...
    expect(r.outsider).toMatch(/SESSION_FULL/);
    expect(r.outsider).not.toContain(r.w);
    // ...and the money is what the policy quoted before, once.
    const quoted = Number(r.quote.refund_paise ?? 0);
    expect(Number(r.result.amount_paise ?? 0)).toBe(quoted);
    expect(r.refunds.total).toBe(quoted);
    expect(r.refunds.n).toBe(quoted > 0 ? 1 : 0);
  }, BOOT_MS);
});
