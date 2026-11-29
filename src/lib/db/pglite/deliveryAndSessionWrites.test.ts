/**
 * ═══════════════════════════════════════════════════════════════════════
 *  255–258 ON REAL POSTGRES, AS THE ROLES THAT ACTUALLY CALL THEM
 * ═══════════════════════════════════════════════════════════════════════
 *  The migration proofs exercise the pure verdicts and the refusals that
 *  need no fixture. These need one: a partner writing their own rows
 *  through REST as `authenticated`, the definer RPCs that must keep
 *  working, and the triggers in between.
 *
 *    256  a partner cannot write `status` / `scheduled_at` directly, can
 *         still rename, cannot insert a class that arrives completed, and
 *         `open_live_room` (definer) still moves the class to live.
 *    258  Part 1's milestone can be marked once Part 1 began; Part 2's
 *         cannot while Part 1 runs, by RPC or by direct write; the link is
 *         frozen once the class began; a part from another class is refused.
 *    255  a payout cannot be written for a class that is not completed.
 *    257  the old sweep releases nothing, as the service role.
 *
 *  Each statement runs in its own transaction, as the bridge does per
 *  request, so a refusal cannot poison the next assertion.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

const id = (n: number) => `f2560000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/**
 * MENTOR runs the 256/258 fixtures. PUBLISHER (260) is a separate partner
 * with no classes yet, so the commitment limit (030, two to start) never
 * decides a publishing assertion: verified in `tech`, a REVOKED `ssc`
 * credential, nothing else.
 */
const U = { MENTOR: id(1), LEARNER: id(2), PUBLISHER: id(3) } as const;
const S_FUTURE = id(100);   // two days ahead
const S_PARTS = id(101);    // began 30 minutes ago: Part 1 running, Part 2 in 30 minutes
const S_NEW = id(102);      // never created — the refused insert
const C1 = id(200);
const C2 = id(201);
const D1 = id(300);         // Part 1
const D2 = id(301);         // Part 2
const D3 = id(302);         // no part named: 255's per-class rule
const D_X = id(303);        // on S_FUTURE, naming S_PARTS's part

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const BOOT_MS = 240_000;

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

const mark = (deliverableId: string) =>
  run(as(U.MENTOR), "select public.mark_milestone_complete($1::uuid) as r", [deliverableId]);

beforeAll(async () => {
  await withSession(service, async (sql) => {
    await sql.exec("reset role");
    await sql.exec("alter table public.sessions disable trigger trg_commitment_limits");
    await sql.query("update public.verticals set enabled = true where key = 'tech'");
    for (const [name, uid] of Object.entries(U)) {
      await sql.query(
        `insert into auth.users (id, email, raw_user_meta_data) values ($1::uuid, $2, jsonb_build_object('full_name', $3::text)) on conflict (id) do nothing`,
        [uid, `${uid.slice(-4)}@d256.test`, `D256 ${name}`],
      );
      await sql.query(`insert into public.profiles (id, full_name) values ($1::uuid, $2) on conflict (id) do nothing`, [uid, `D256 ${name}`]);
      await sql.query(
        `insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'learner', 'active') on conflict (user_id, role) do update set status = 'active'`,
        [uid],
      );
    }
    await sql.query("update public.verticals set enabled = true where key = 'general'");
    for (const m of [U.MENTOR, U.PUBLISHER]) {
      await sql.query(
        `insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'mentor', 'active') on conflict (user_id, role) do update set status = 'active'`,
        [m],
      );
      await sql.query(
        `insert into public.mentor_profiles (user_id, verified_title, domain, bio) values ($1::uuid, 'Analyst', 'tech', 'D256') on conflict (user_id) do nothing`,
        [m],
      );
    }
    // 260. PUBLISHER: live in `tech`, revoked in `ssc` (145).
    await sql.query(
      `insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class, revoked_at, revoked_reason)
       values ($1::uuid, 'tech', 'Analyst', 'document', null, null),
              ($1::uuid, 'ssc', 'SSC CGL qualifier', 'document', now() - interval '1 day', 'D260 proof of a revoked track')`,
      [U.PUBLISHER],
    );
    for (const [sid, title, at, duration] of [
      [S_FUTURE, "D256 future class", "now() + interval '2 days'", 60],
      [S_PARTS, "D256 two-part class", "now() - interval '30 minutes'", 120],
    ] as const) {
      await sql.query(
        `insert into public.sessions (id, mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at, duration_minutes, timezone, floor_learners, capacity, status)
         values ($1::uuid, $2::uuid, $3, 'tech', 0, 'video', 'en', ${at}, $4, 'Asia/Kolkata', 1, 10, 'scheduled')
         on conflict (id) do nothing`,
        [sid, U.MENTOR, title, duration],
      );
    }
    await sql.query(
      `insert into public.session_chapters (id, session_id, title, sort_order, price_paise, duration_minutes)
       values ($1::uuid, $3::uuid, 'Part one', 1, 0, 60), ($2::uuid, $3::uuid, 'Part two', 2, 0, 60)
       on conflict (id) do nothing`,
      [C1, C2, S_PARTS],
    );
    await sql.query(
      `insert into public.session_deliverables (id, session_id, label, sort_order, tranche, chapter_id)
       values ($1::uuid, $4::uuid, 'Part one notes', 0, 1, $5::uuid),
              ($2::uuid, $4::uuid, 'Part two notes', 1, 2, $6::uuid),
              ($3::uuid, $4::uuid, 'Whole-class plan', 2, 3, null)
       on conflict (id) do nothing`,
      [D1, D2, D3, S_PARTS, C1, C2],
    );
    await sql.exec("alter table public.sessions enable trigger trg_commitment_limits");
  });
}, BOOT_MS);

describe("256 — a partner cannot write a class's state over REST", () => {
  it("refuses status and scheduled_at, and changes nothing", async () => {
    const status = await run(as(U.MENTOR), "update public.sessions set status = 'live' where id = $1 returning id", [S_FUTURE]);
    expect(status.error).toMatch(/SESSION_FIELD_PROTECTED: status /);
    const clock = await run(as(U.MENTOR), "update public.sessions set scheduled_at = now() - interval '1 day' where id = $1 returning id", [S_FUTURE]);
    expect(clock.error).toMatch(/SESSION_FIELD_PROTECTED: scheduled_at /);
    const row = (await owner("select status, scheduled_at > now() as ahead from public.sessions where id = $1", [S_FUTURE]))[0];
    expect(row).toMatchObject({ status: "scheduled", ahead: true });
  }, BOOT_MS);

  it("still lets the partner rename their own class directly", async () => {
    const r = await run(as(U.MENTOR), "update public.sessions set title = 'D256 renamed' where id = $1 returning id", [S_FUTURE]);
    expect(r.error).toBeNull();
    expect(r.rows).toHaveLength(1);
  }, BOOT_MS);

  it("refuses a new class that arrives already completed", async () => {
    const r = await run(
      as(U.MENTOR),
      `insert into public.sessions (id, mentor_id, title, vertical_key, price_paise, scheduled_at, floor_learners, capacity, status, completed_at)
       values ($1::uuid, $2::uuid, 'D256 instant', 'tech', 0, now() - interval '1 hour', 1, 10, 'completed', now())`,
      [S_NEW, U.MENTOR],
    );
    expect(r.error).toMatch(/SESSION_FIELD_PROTECTED: completed_at, status /);
    expect(await owner("select 1 from public.sessions where id = $1", [S_NEW])).toHaveLength(0);
  }, BOOT_MS);

  it("does not refuse the service role", async () => {
    const r = await run(service, "update public.sessions set status = 'confirmed' where id = $1 returning id", [S_FUTURE]);
    expect(r.error).toBeNull();
    expect(r.rows).toHaveLength(1);
  }, BOOT_MS);
});

describe("258 — per part, through the RPC and through a direct write", () => {
  it("refuses Part 1 before the room was ever opened", async () => {
    expect((await mark(D1)).error).toMatch(/NO_DELIVERY_EVIDENCE: this class was never opened/);
  }, BOOT_MS);

  it("open_live_room, a definer RPC, still moves the class to live through 256's trigger", async () => {
    const r = await run(as(U.MENTOR),
      "select public.open_live_room(p_session_id => $1::uuid, p_provider => 'mock', p_room_ref => $2) as r",
      [S_PARTS, `local:${S_PARTS}`]);
    expect(r.error).toBeNull();
    expect((await owner("select status from public.sessions where id = $1", [S_PARTS]))[0]?.status).toBe("live");
  }, BOOT_MS);

  it("marks Part 1 once Part 1 has begun — audited once, by the RPC", async () => {
    const r = await mark(D1);
    expect(r.error).toBeNull();
    expect(json(r.rows?.[0]?.r).changed).toBe(true);
    const audit = await owner(
      "select action from public.audit_log where entity_type = 'session_deliverable' and entity_id = $1", [D1]);
    expect(audit.map((a) => a.action)).toEqual(["milestone.completed"]);
  }, BOOT_MS);

  it("refuses Part 2 while Part 1 runs — by RPC and by writing the row", async () => {
    expect((await mark(D2)).error).toMatch(/TOO_EARLY: this part starts at /);
    const direct = await run(as(U.MENTOR), "update public.session_deliverables set completed_at = now() where id = $1 returning id", [D2]);
    expect(direct.error).toMatch(/TOO_EARLY: this part starts at /);
    expect((await owner("select completed_at from public.session_deliverables where id = $1", [D2]))[0]?.completed_at).toBeNull();
  }, BOOT_MS);

  it("freezes the link once the class has begun — Part 2's milestone cannot be re-pointed at Part 1", async () => {
    const r = await run(as(U.MENTOR), "update public.session_deliverables set chapter_id = $2 where id = $1 returning id", [D2, C1]);
    expect(r.error).toMatch(/PART_LINK_LOCKED/);
    const unlink = await run(as(U.MENTOR), "update public.session_deliverables set chapter_id = null where id = $1 returning id", [D2]);
    expect(unlink.error).toMatch(/PART_LINK_LOCKED/);
  }, BOOT_MS);

  it("keeps 255's per-class rule for a milestone that names no part", async () => {
    expect((await mark(D3)).error).toBeNull();
  }, BOOT_MS);

  it("refuses a milestone naming another class's part", async () => {
    await expect(owner(
      `insert into public.session_deliverables (id, session_id, label, tranche, chapter_id) values ($1::uuid, $2::uuid, 'Borrowed part', 1, $3::uuid)`,
      [D_X, S_FUTURE, C1],
    )).rejects.toThrow(/PART_NOT_IN_CLASS/);
  }, BOOT_MS);
});

describe("260 — a class is published only in a track its partner is verified in", () => {
  /** The product's own form writes exactly this row (sessions.ts:474), as the partner. */
  const publish = (classId: string, track: string, daysAhead: number) => run(
    as(U.PUBLISHER),
    `insert into public.sessions (id, mentor_id, title, vertical_key, price_paise, scheduled_at, floor_learners, capacity, status, visibility)
     values ($1::uuid, $2::uuid, $3, $4, 0, now() + make_interval(days => $5::int), 1, 10, 'scheduled', 'public') returning id`,
    [classId, U.PUBLISHER, `D260 class in ${track}`, track, daysAhead],
  );

  it("refuses a partner verified elsewhere — the reviewer's case", async () => {
    const r = await publish(id(400), "bpsc", 3);
    expect(r.error).toMatch(/NOT_VERIFIED_IN_DOMAIN: you are not verified in bpsc/);
    expect(await owner("select 1 from public.sessions where id = $1", [id(400)])).toHaveLength(0);
  }, BOOT_MS);

  it("refuses a track whose credential was revoked", async () => {
    expect((await publish(id(401), "ssc", 3)).error).toMatch(/NOT_VERIFIED_IN_DOMAIN: you are not verified in ssc/);
  }, BOOT_MS);

  it("allows the partner's own verified track, and the open `general` track", async () => {
    const own = await publish(id(402), "tech", 4);
    expect(own.error).toBeNull();
    expect(own.rows).toHaveLength(1);
    const open = await publish(id(403), "general", 8);
    expect(open.error).toBeNull();
    expect(open.rows).toHaveLength(1);
  }, BOOT_MS);

  it("refuses moving a published class into an unverified track over REST", async () => {
    const r = await run(as(U.PUBLISHER), "update public.sessions set vertical_key = 'bpsc' where id = $1 returning id", [id(402)]);
    expect(r.error).toMatch(/NOT_VERIFIED_IN_DOMAIN/);
    expect((await owner("select vertical_key from public.sessions where id = $1", [id(402)]))[0]?.vertical_key).toBe("tech");
  }, BOOT_MS);

  it("refuses a class written in another partner's name", async () => {
    const r = await run(
      as(U.MENTOR),
      `insert into public.sessions (id, mentor_id, title, vertical_key, price_paise, scheduled_at, floor_learners, capacity)
       values ($1::uuid, $2::uuid, 'D260 in someone else''s name', 'tech', 0, now() + interval '9 days', 1, 10)`,
      [id(404), U.PUBLISHER],
    );
    expect(r.error).toMatch(/FORBIDDEN: a class is published in your own name/);
  }, BOOT_MS);

  it("leaves the service role alone — which is how the seed's mismatched classes load", async () => {
    // In LEARNER's name: no credential anywhere, and no classes, so the
    // commitment limit (030) — which does apply to the service role — is
    // not what this measures.
    const r = await run(
      service,
      `insert into public.sessions (id, mentor_id, title, vertical_key, price_paise, scheduled_at, floor_learners, capacity)
       values ($1::uuid, $2::uuid, 'D260 seeded mismatch', 'bpsc', 0, now() + interval '20 days', 1, 10) returning id`,
      [id(405), U.LEARNER],
    );
    expect(r.error).toBeNull();
  }, BOOT_MS);
});

describe("255 and 257 — no money moves early, on any path", () => {
  it("a payout row cannot be written for a class that is not completed", async () => {
    await expect(owner(
      "insert into public.payouts (mentor_id, session_id, amount_paise, tranche) values ($1::uuid, $2::uuid, 100, 1)",
      [U.MENTOR, S_PARTS],
    )).rejects.toThrow(/SESSION_NOT_COMPLETED/);
  }, BOOT_MS);

  it("the 020 sweep, as the service role, releases nothing and says it is superseded", async () => {
    const r = await run(service, "select public.auto_release_undisputed_tranches() as r");
    expect(r.error).toBeNull();
    expect(json(r.rows?.[0]?.r)).toMatchObject({ released: 0, superseded: true });
  }, BOOT_MS);
});
