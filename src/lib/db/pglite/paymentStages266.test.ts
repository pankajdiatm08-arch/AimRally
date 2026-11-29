/**
 * ═══════════════════════════════════════════════════════════════════════
 *  266 ON REAL POSTGRES, AS THE ROLES THAT ACTUALLY CALL IT
 * ═══════════════════════════════════════════════════════════════════════
 *  Migration 266's proofs run as the migration owner. These run each call
 *  as its real caller (`authenticated` with a JWT), one transaction per
 *  statement, as the bridge does per request:
 *
 *    author      a partner adds three stages (1..3), renames, reorders,
 *                links a part of the class, is refused another class's part
 *    refused     a stranger; a partner the switch is off for
 *    table door  a client's direct insert / rename / delete of a stage is
 *                refused by 266's trigger, while a direct mark still gets
 *                258's own refusal (266 fires after it)
 *    paid        once a learner has paid: cannot remove, rename or move;
 *                can still add (numbered next)
 *    begun       once the class has begun: cannot add
 *    audited     every change wrote its payment_stage.* row
 *
 *  ⚠️  THE FLAG IS SHARED WITH EVERY OTHER FILE IN THIS WORKER'S DATABASE.
 *      `enablePaymentStageAuthoring` is put on `listed` with per-user
 *      overrides for these partners only, and restored in afterAll.
 *
 *  ⚠️  WHAT THIS CANNOT SHOW: grants (the harness re-grants EXECUTE on every
 *      function; 266's PROOF 1 asserts them at apply time and
 *      `qa:anon-surface` on QA), and concurrency (PGlite has one connection;
 *      the class-row lock is reasoned, not raced).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

const id = (n: number) => `f2660000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const U = { PARTNER: id(1), OTHER: id(2), STRANGER: id(3), LEARNER: id(4) } as const;
const S = { CLASS: id(101), OTHER: id(102) } as const;
const C = { ONE: id(201), TWO: id(202), ELSEWHERE: id(203) } as const;
const ORDER = id(301);
const DOMAIN = "stages266-test.invalid";

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const BOOT_MS = 300_000;

type Outcome = { rows: Record<string, unknown>[]; error: null } | { rows: null; error: string };

async function run(ctx: SessionContext, text: string, params: unknown[] = []): Promise<Outcome> {
  try {
    const { rows } = await withSession(ctx, (sql) => sql.query<Record<string, unknown>>(text, params));
    return { rows, error: null };
  } catch (e) {
    return { rows: null, error: String((e as { message?: string }).message ?? e) };
  }
}

/** As the superuser, for fixtures and for reading what RLS would hide. */
async function owner(text: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const { rows } = await withSession(service, async (sql) => {
    await sql.exec("reset role");
    return sql.query<Record<string, unknown>>(text, params);
  });
  return rows;
}

const json = (v: unknown): Record<string, unknown> =>
  (typeof v === "string" ? JSON.parse(v) : v) as Record<string, unknown>;

async function call(ctx: SessionContext, text: string, params: unknown[] = []) {
  const r = await run(ctx, text, params);
  return { data: r.rows ? json(r.rows[0]!.r) : null, error: r.error };
}

const add = (who: string, session: string, label: string, chapter: string | null = null) =>
  call(as(who), "select public.add_payment_stage($1::uuid, $2::text, $3::uuid, null) as r", [session, label, chapter]);
const rename = (who: string, stage: string, label: string) =>
  call(as(who), "select public.rename_payment_stage($1::uuid, $2::text, null) as r", [stage, label]);
const move = (who: string, stage: string, position: number) =>
  call(as(who), "select public.move_payment_stage($1::uuid, $2::int, null) as r", [stage, position]);
const link = (who: string, stage: string, chapter: string | null) =>
  call(as(who), "select public.link_payment_stage_part($1::uuid, $2::uuid, null) as r", [stage, chapter]);
const remove = (who: string, stage: string) =>
  call(as(who), "select public.remove_payment_stage($1::uuid, null) as r", [stage]);

const stagesOf = (session: string) =>
  owner("select id, label, tranche, sort_order, chapter_id from public.session_deliverables where session_id = $1::uuid order by tranche", [session]);

let previousRollout = "none";
const stage: Record<string, string> = {};

beforeAll(async () => {
  await withSession(service, async (sql) => {
    await sql.exec("reset role");

    const { rows: tracks } = await sql.query<{ key: string }>(
      `select key from public.verticals where enabled and key <> 'general' order by key limit 1`,
    );
    const track = tracks[0]?.key;
    if (!track) throw new Error("no enabled track to hang a class from");

    for (const [name, uid] of Object.entries(U)) {
      await sql.query(
        `insert into auth.users (id, email, raw_user_meta_data)
         values ($1::uuid, $2, jsonb_build_object('full_name', $3::text)) on conflict (id) do nothing`,
        [uid, `${name.toLowerCase()}@${DOMAIN}`, `S266 ${name}`],
      );
      await sql.query(`insert into public.profiles (id, full_name) values ($1::uuid, $2) on conflict (id) do nothing`,
        [uid, `S266 ${name}`]);
    }
    for (const uid of [U.STRANGER, U.LEARNER]) {
      await sql.query(
        `insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'learner', 'active')
         on conflict (user_id, role) do update set status = 'active'`, [uid]);
    }
    for (const uid of [U.PARTNER, U.OTHER]) {
      await sql.query(
        `insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'mentor', 'active')
         on conflict (user_id, role) do update set status = 'active'`, [uid]);
      await sql.query(`insert into public.mentor_profiles (user_id, verified_title) values ($1, 'S266 qualifier')
                       on conflict (user_id) do nothing`, [uid]);
      await sql.query(
        `insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class)
         values ($1, $2, 'S266 qualifier', 'document')`, [uid, track]);
    }

    await sql.query(
      `insert into public.sessions
         (id, mentor_id, title, vertical_key, price_paise, mode, language,
          scheduled_at, duration_minutes, timezone, floor_learners, capacity, status)
       values ($1::uuid, $3::uuid, 'S266 class with stages', $5, 100000, 'video', 'en', now() + interval '5 days', 120, 'Asia/Kolkata', 1, 10, 'scheduled'),
              ($2::uuid, $4::uuid, 'S266 other class',       $5, 100000, 'video', 'en', now() + interval '6 days',  60, 'Asia/Kolkata', 1, 10, 'scheduled')`,
      [S.CLASS, S.OTHER, U.PARTNER, U.OTHER, track],
    );
    await sql.query(
      `insert into public.session_chapters (id, session_id, title, sort_order, price_paise, duration_minutes) values
         ($1::uuid, $4::uuid, 'S266 part one', 1, 50000, 60),
         ($2::uuid, $4::uuid, 'S266 part two', 2, 50000, 60),
         ($3::uuid, $5::uuid, 'S266 other part', 1, 100000, 60)`,
      [C.ONE, C.TWO, C.ELSEWHERE, S.CLASS, S.OTHER],
    );
    await sql.query(
      `insert into public.session_participants (session_id, user_id, seat_status) values ($1::uuid, $2::uuid, 'confirmed')`,
      [S.CLASS, U.LEARNER],
    );

    // The switch for these people only: on for the partner and the
    // stranger (so the stranger meets FORBIDDEN, not the switch), off for
    // the other partner.
    const { rows: flag } = await sql.query<{ rollout: string }>(
      `select rollout from public.feature_flags where key = 'enablePaymentStageAuthoring'`,
    );
    if (!flag[0]) throw new Error("migration 266 did not create enablePaymentStageAuthoring");
    previousRollout = flag[0].rollout;
    await sql.query(`update public.feature_flags set rollout = 'listed' where key = 'enablePaymentStageAuthoring'`);
    for (const uid of [U.PARTNER, U.STRANGER]) {
      await sql.query(
        `insert into public.feature_flag_user_overrides (flag_key, user_id, enabled, reason, updated_by)
         values ('enablePaymentStageAuthoring', $1::uuid, true, '266 pglite test', $2::uuid)
         on conflict (flag_key, user_id) do update set enabled = excluded.enabled`,
        [uid, U.PARTNER],
      );
    }
  });
}, BOOT_MS);

afterAll(async () => {
  await owner(`update public.feature_flags set rollout = $1 where key = 'enablePaymentStageAuthoring'`, [previousRollout]);
}, BOOT_MS);

describe("266 — a partner authors payment stages", () => {
  it("adds three stages numbered 1..3 in the order added", async () => {
    for (const [key, label, chapter] of [
      ["a", "Week one notes", null], ["b", "Week two notes", C.TWO], ["c", "Full mock test with feedback", null],
    ] as const) {
      const r = await add(U.PARTNER, S.CLASS, label, chapter);
      expect(r.error).toBeNull();
      stage[key] = String(r.data!.stage_id);
    }
    expect((await stagesOf(S.CLASS)).map((d) => [d.id, d.tranche, d.sort_order, d.chapter_id]))
      .toEqual([[stage.a, 1, 0, null], [stage.b, 2, 1, C.TWO], [stage.c, 3, 2, null]]);
  }, BOOT_MS);

  it("renames, reorders, links a part of the class and refuses another class's part", async () => {
    expect((await rename(U.PARTNER, stage.a!, "Week one notes and key")).error).toBeNull();
    expect((await move(U.PARTNER, stage.c!, 1)).error).toBeNull();
    expect((await stagesOf(S.CLASS)).map((d) => d.id)).toEqual([stage.c, stage.a, stage.b]);
    expect((await link(U.PARTNER, stage.a!, C.ONE)).error).toBeNull();
    expect((await link(U.PARTNER, stage.a!, C.ELSEWHERE)).error).toMatch(/PART_NOT_IN_CLASS/);
  }, BOOT_MS);

  it("refuses a stranger, and a partner the switch is off for", async () => {
    expect((await add(U.STRANGER, S.CLASS, "From a stranger")).error).toMatch(/FORBIDDEN/);
    expect((await remove(U.STRANGER, stage.a!)).error).toMatch(/FORBIDDEN/);
    expect((await add(U.OTHER, S.OTHER, "With the switch off for me")).error).toMatch(/FEATURE_DISABLED/);
    expect(await stagesOf(S.OTHER)).toHaveLength(0);
  }, BOOT_MS);

  it("refuses a client writing a stage straight into the table, and keeps 258's own refusal for a direct mark", async () => {
    const insert = await run(as(U.PARTNER),
      "insert into public.session_deliverables (session_id, label, tranche) values ($1::uuid, 'Straight into the table', 9) returning id",
      [S.CLASS]);
    expect(insert.error).toMatch(/PAYMENT_STAGE_FIELD_PROTECTED/);
    const renamed = await run(as(U.PARTNER),
      "update public.session_deliverables set label = 'Renamed in the table' where id = $1::uuid returning id", [stage.b]);
    expect(renamed.error).toMatch(/PAYMENT_STAGE_FIELD_PROTECTED/);
    const deleted = await run(as(U.PARTNER),
      "delete from public.session_deliverables where id = $1::uuid returning id", [stage.b]);
    expect(deleted.error).toMatch(/PAYMENT_STAGE_FIELD_PROTECTED/);
    // Unlinked stage on a class two days out: 255's per-class TOO_EARLY, not 266's door.
    const marked = await run(as(U.PARTNER),
      "update public.session_deliverables set completed_at = now() where id = $1::uuid returning id", [stage.c]);
    expect(marked.error).toMatch(/TOO_EARLY/);
    expect((await stagesOf(S.CLASS)).map((d) => d.label)).toEqual(["Full mock test with feedback", "Week one notes and key", "Week two notes"]);
  }, BOOT_MS);

  it("once a learner has paid: cannot remove, rename or move a stage; can still add one", async () => {
    await owner(
      `insert into public.payment_orders
         (id, session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway,
          amount_paise, platform_fee_paise, mentor_amount_paise, status, paid_at)
       values ($1::uuid, $2::uuid, $3::uuid, $3::uuid, $4::uuid, $5, 'razorpay', 100000, 0, 100000, 'paid_held', now())`,
      [ORDER, S.CLASS, U.LEARNER, U.PARTNER, `order_s266_${ORDER.slice(-3)}`],
    );
    const state = await call(as(U.PARTNER), "select public.payment_stage_authoring_state($1::uuid) as r", [S.CLASS]);
    expect(state.data!.authoring).toMatchObject({ money_held: true, can_add: true, can_restructure: false, can_link: true });

    expect((await remove(U.PARTNER, stage.b!)).error).toMatch(/PAYMENT_STAGES_LOCKED_PAID/);
    expect((await rename(U.PARTNER, stage.b!, "Renamed after payment")).error).toMatch(/PAYMENT_STAGES_LOCKED_PAID/);
    expect((await move(U.PARTNER, stage.b!, 1)).error).toMatch(/PAYMENT_STAGES_LOCKED_PAID/);
    const extra = await add(U.PARTNER, S.CLASS, "Extra revision session");
    expect(extra.error).toBeNull();
    expect((await stagesOf(S.CLASS)).map((d) => d.tranche)).toEqual([1, 2, 3, 4]);
  }, BOOT_MS);

  it("once the class has begun: cannot add a stage", async () => {
    await owner("update public.sessions set scheduled_at = now() - interval '10 minutes' where id = $1::uuid", [S.CLASS]);
    expect((await add(U.PARTNER, S.CLASS, "Added after the start")).error).toMatch(/PAYMENT_STAGES_LOCKED_BEGUN/);
    expect((await link(U.PARTNER, stage.c!, C.ONE)).error).toMatch(/PAYMENT_STAGES_LOCKED_BEGUN/);
  }, BOOT_MS);

  it("audited every change it made, and only those", async () => {
    const rows = await owner(
      `select action, count(*)::int as n from public.audit_log
        where entity_type = 'session_deliverable' and metadata->>'session_id' = $1
          and action like 'payment_stage.%'
        group by action order by action`, [S.CLASS]);
    expect(rows).toEqual([
      { action: "payment_stage.added", n: 4 },
      { action: "payment_stage.moved", n: 1 },
      { action: "payment_stage.part_linked", n: 1 },
      { action: "payment_stage.renamed", n: 1 },
    ]);
  }, BOOT_MS);
});
