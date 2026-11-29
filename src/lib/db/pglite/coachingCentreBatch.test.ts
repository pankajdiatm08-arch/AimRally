/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A COACHING CENTRE RUNS A CLOSED BATCH — AGAINST REAL POSTGRES
 * ═══════════════════════════════════════════════════════════════════════
 *  The owner's scenario, in their words: "A coaching centre or library
 *  centre has 30 students, runs a couple of classes, and has a couple of
 *  mentors. Only the centre's own students can join those classes, and the
 *  centre has control to schedule classes and to add or remove students."
 *
 *  The world: an institution owner (an ordinary learner account), one
 *  institution, one cohort (the batch) in a real enabled track, two verified
 *  mentors on it, three accepted students, and outsiders. Mentor A runs a
 *  free `roster` class and a paid `roster` class; mentor B runs a free
 *  `roster` class the CENTRE attaches. Mentor C is a verified partner who is
 *  NOT on the batch.
 *
 *  ⚠️  ONE OUTSIDER PER DOOR. An outsider who gets a seat through one path
 *      can SEE the roster class afterwards (`can_see_roster_session` admits
 *      anyone holding any seat row), so reusing one outsider across paths
 *      would let the first gap mask every check after it.
 *
 *  ⚠️  `it.fails` MARKS A MEASURED GAP. Each body asserts the behaviour the
 *      owner's scenario needs; today Postgres does something else, so the
 *      assertion throws and the suite stays green. When the gap is fixed the
 *      body passes, `it.fails` reports it, and the marker must be removed.
 *      What Postgres actually did is recorded in MEASURED and printed at the
 *      end, so the evidence survives in the run log.
 *
 *  ⚠️  THE COHORT RPCs CHECK NO FLAG. Every gate on `enableCohorts` is in the
 *      app (pages and API routes); the database functions run whatever the
 *      flag says. The flags are switched on here (rollout AND audiences) so
 *      the world matches a centre actually using the feature, and restored
 *      in afterAll.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

const BOOT_MS = 300_000;
const TRACK = "zz_coaching_centre";
const OTHER_TRACK = "zz_coaching_centre_other";

const service: SessionContext = { role: "service_role", userId: null };
const anon: SessionContext = { role: "anon", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });

const id = (n: number): string => `cc0a0000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

// People
const OWNER = id(1);
const STAFF = id(2);
const MENTOR_A = id(10);
const MENTOR_B = id(11);
const MENTOR_C = id(12); // verified partner, NOT on the batch
const S1 = id(20);
const S2 = id(21);
const S3 = id(22);
const NEW_INVITE = id(23);
const JOINER = id(24);
const LATE = id(25);
const REJOIN = id(26);
const OUT1 = id(30);
const OUT_PAID_INSERT = id(31);
const OUT_ORDER = id(32);
const OUT_SEAT_ORDER = id(33);
const OUT_ADMIT = id(34);
const OUT_WAIT = id(35);
const OUT_PUBLIC_PAID = id(36);

// Classes
const ROSTER_FREE = id(100); // mentor A, free, roster
const ROSTER_PAID = id(101); // mentor A, ₹499, roster
const ROSTER_B = id(102); // mentor B, free, roster — attached by the centre
const C_OWN = id(103); // mentor C, free, public — C is not on the batch
const PUBLIC_PAID = id(104); // mentor C, ₹299, public — the control for the payment bypass
const B_OTHER_TRACK = id(105); // mentor B, other track

const PEOPLE: Array<[string, string]> = [
  [OWNER, "Centre Owner"], [STAFF, "Centre Staff"],
  [MENTOR_A, "Mentor A"], [MENTOR_B, "Mentor B"], [MENTOR_C, "Mentor C"],
  [S1, "Student One"], [S2, "Student Two"], [S3, "Student Three"],
  [NEW_INVITE, "Student Invited"], [JOINER, "Student Joiner"], [LATE, "Student Late"], [REJOIN, "Student Rejoin"],
  [OUT1, "Outsider One"], [OUT_PAID_INSERT, "Outsider Paid Insert"], [OUT_ORDER, "Outsider Order"],
  [OUT_SEAT_ORDER, "Outsider Seat Order"], [OUT_ADMIT, "Outsider Admit"], [OUT_WAIT, "Outsider Waitlist"],
  [OUT_PUBLIC_PAID, "Outsider Public Paid"],
];

const FLAGS = ["enableCohorts", "enableCohortSpaces", "enableSessionVisibility"] as const;

let INSTITUTION = "";
let COHORT = "";
const SHIPPED: Record<string, unknown> = {};
const MEASURED: Record<string, unknown> = {};

type Outcome =
  | { rows: Record<string, unknown>[]; error?: undefined; code?: undefined; message?: undefined }
  | { rows?: undefined; error: string; code: string; message: string };
const codeOf = (message: string): string => message.match(/[A-Z_]{6,}/)?.[0] ?? message;

/** One statement as one person, in its own transaction — what the bridge does per request. */
async function run(ctx: SessionContext, text: string, params: unknown[] = []): Promise<Outcome> {
  try {
    const { rows } = await withSession(ctx, (sql) => sql.query(text, params));
    return { rows };
  } catch (e) {
    const err = e as { message?: string; code?: string };
    return { error: codeOf(String(err.message ?? e)), code: String(err.code ?? ""), message: String(err.message ?? e) };
  }
}

/** A named-argument RPC call. Scalar results land in `r`; table results keep their columns. */
async function call(ctx: SessionContext, fn: string, args: Record<string, unknown>, casts: Record<string, string> = {}): Promise<Outcome> {
  const keys = Object.keys(args);
  const list = keys.map((k, i) => `${k} => $${i + 1}${casts[k] ? `::${casts[k]}` : ""}`).join(", ");
  return run(ctx, `select * from public.${fn}(${list}) as r`, keys.map((k) => args[k]));
}

const svc = async (text: string, params: unknown[] = []) => {
  const out = await run(service, text, params);
  if (out.error || !out.rows) throw new Error(`fixture failed: ${out.error ?? "no rows"} — ${text.slice(0, 80)}`);
  return out.rows;
};

/** Rows of `sessions` this person can read through RLS. */
async function sees(ctx: SessionContext, sessionId: string): Promise<number> {
  const out = await run(ctx, "select count(*)::int as n from public.sessions where id = $1", [sessionId]);
  return out.error ? -1 : Number(out.rows?.[0]?.n ?? 0);
}

/** The seat a person holds, read as service so RLS cannot hide it. */
async function seatOf(userId: string, sessionId: string): Promise<string | null> {
  const rows = await svc("select seat_status from public.session_participants where session_id = $1 and user_id = $2", [sessionId, userId]);
  return (rows[0]?.seat_status as string | undefined) ?? null;
}

async function ordersOf(userId: string, sessionId: string): Promise<number> {
  const rows = await svc(
    `select count(*)::int as n from public.payment_orders o
      where o.session_id = $1 and (o.learner_id = $2 or o.payer_user_id = $2
            or exists (select 1 from public.order_beneficiaries b where b.order_id = o.id and b.user_id = $2))`,
    [sessionId, userId],
  );
  return Number(rows[0]?.n ?? 0);
}

async function memberStatus(userId: string): Promise<string | null> {
  const rows = await svc("select status from public.cohort_members where cohort_id = $1 and user_id = $2", [COHORT, userId]);
  return (rows[0]?.status as string | undefined) ?? null;
}

const insertSeat = (who: string, sessionId: string, seat: "reserved" | "confirmed") =>
  run(
    as(who),
    `insert into public.session_participants (session_id, user_id, seat_status, attended, enrolled_at)
     values ($1, $2, $3, false, now())`,
    [sessionId, who, seat],
  );

async function addClass(
  mentor: string, sessionId: string, title: string, track: string, pricePaise: number, visibility: string, daysAhead: number,
): Promise<Outcome> {
  // As the MENTOR, through `sessions_verified_mentor_insert` — the real door.
  return run(
    as(mentor),
    `insert into public.sessions (id, mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at,
                                  duration_minutes, timezone, floor_learners, capacity, status, visibility)
     values ($1, $2, $3, $4, $5, 'video', 'en', now() + make_interval(days => $6::int), 60, 'Asia/Kolkata', 1, 30, 'scheduled', $7)`,
    [sessionId, mentor, title, track, pricePaise, daysAhead, visibility],
  );
}

beforeAll(async () => {
  for (const key of [TRACK, OTHER_TRACK]) {
    await svc(
      `insert into public.verticals (key, label, category, enabled, sort_order) values ($1, $1, 'exam', true, 993)
       on conflict (key) do update set enabled = true`,
      [key],
    );
  }
  for (const [uid, name] of PEOPLE) {
    await svc(
      `insert into auth.users (id, email, raw_user_meta_data)
       values ($1::uuid, $2::text, jsonb_build_object('full_name', $3::text)) on conflict (id) do nothing`,
      [uid, `${uid}@coaching.test`, name],
    );
    await svc(
      `insert into public.role_memberships (user_id, role, status) values ($1, 'learner', 'active')
       on conflict (user_id, role) do update set status = 'active'`,
      [uid],
    );
  }
  for (const m of [MENTOR_A, MENTOR_B, MENTOR_C]) {
    await svc(
      `insert into public.role_memberships (user_id, role, status) values ($1, 'mentor', 'active')
       on conflict (user_id, role) do update set status = 'active'`,
      [m],
    );
    await svc(
      `insert into public.mentor_profiles (user_id, verified_title, sessions_completed) values ($1, 'Coaching test qualifier', 20)
       on conflict (user_id) do update set verified_title = excluded.verified_title, sessions_completed = 20`,
      [m],
    );
    for (const track of [TRACK, OTHER_TRACK]) {
      await svc(
        "insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class) values ($1, $2, 'Coaching test qualifier', 'document')",
        [m, track],
      );
    }
  }

  // The shipped flag rows and what they resolve to, BEFORE this file touches them.
  const flagRows = await svc(
    `select key, rollout, enabled, learner_enabled, mentor_enabled, anonymous_enabled, parent_key
       from public.feature_flags where key = any($1::text[]) order by key`,
    [[...FLAGS]],
  );
  SHIPPED.rows = flagRows;
  for (const [who, role] of [[OWNER, "learner"], [MENTOR_A, "mentor"]] as const) {
    const r = await run(as(who), "select key, enabled, source from public.feature_flags_for_current_user($1) where key = any($2::text[]) order by key", [role, [...FLAGS]]);
    SHIPPED[`resolved_as_${role}`] = r.rows ?? r.error;
  }
  for (const key of FLAGS) {
    await svc(
      `update public.feature_flags
          set rollout = 'all', learner_enabled = true, mentor_enabled = true, anonymous_enabled = false, updated_at = now()
        where key = $1`,
      [key],
    );
  }

  // ── The centre, through its own RPCs ────────────────────────────────────
  const inst = await call(as(OWNER), "create_institution", { p_name: "Patna Library Coaching Centre", p_kind: "coaching_centre", p_city: "Patna", p_state: "Bihar" });
  if (inst.error) throw new Error(`create_institution: ${inst.error}`);
  INSTITUTION = String((inst.rows?.[0]?.r as { institution_id?: string } | undefined)?.institution_id ?? "");

  const cohort = await call(as(OWNER), "create_cohort", { p_institution_id: INSTITUTION, p_name: "BPSC Prelims Batch 2026", p_vertical_key: TRACK });
  if (cohort.error) throw new Error(`create_cohort: ${cohort.error}`);
  COHORT = String((cohort.rows?.[0]?.r as { cohort_id?: string } | undefined)?.cohort_id ?? "");

  // Two mentors on the batch: invited by the centre, accepted by them.
  for (const m of [MENTOR_A, MENTOR_B]) {
    const inv = await call(as(OWNER), "invite_to_cohort", { p_cohort_id: COHORT, p_user_id: m, p_member_role: "mentor" });
    if (inv.error) throw new Error(`invite mentor: ${inv.error}`);
    const acc = await call(as(m), "respond_to_cohort_invite", { p_cohort_id: COHORT, p_accept: true });
    if (acc.error) throw new Error(`mentor accept: ${acc.error}`);
  }
  // Three students: invited by the centre, accepted by them.
  for (const s of [S1, S2, S3]) {
    const inv = await call(as(OWNER), "invite_to_cohort", { p_cohort_id: COHORT, p_user_id: s });
    if (inv.error) throw new Error(`invite student: ${inv.error}`);
    const acc = await call(as(s), "respond_to_cohort_invite", { p_cohort_id: COHORT, p_accept: true });
    if (acc.error) throw new Error(`student accept: ${acc.error}`);
  }

  // The classes, each created by its mentor through RLS.
  const classes: Array<[string, string, string, string, number, string, number]> = [
    [MENTOR_A, ROSTER_FREE, "Batch: Polity revision (free)", TRACK, 0, "roster", 3],
    [MENTOR_A, ROSTER_PAID, "Batch: Prelims mock analysis (paid)", TRACK, 49_900, "roster", 4],
    [MENTOR_B, ROSTER_B, "Batch: Bihar GK sprint", TRACK, 0, "roster", 5],
    [MENTOR_C, C_OWN, "Mentor C open class", TRACK, 0, "public", 6],
    [MENTOR_C, PUBLIC_PAID, "Mentor C paid public class", TRACK, 29_900, "public", 7],
    [MENTOR_B, B_OTHER_TRACK, "Mentor B other-track class", OTHER_TRACK, 0, "roster", 8],
  ];
  for (const [mentor, sid, title, track, price, vis, days] of classes) {
    const out = await addClass(mentor, sid, title, track, price, vis, days);
    if (out.error) throw new Error(`create class ${title}: ${out.error} (${out.code})`);
  }

  // Mentor A attaches their own classes; the CENTRE attaches mentor B's.
  for (const sid of [ROSTER_FREE, ROSTER_PAID]) {
    const out = await call(as(MENTOR_A), "attach_session_to_cohort", { p_cohort_id: COHORT, p_session_id: sid });
    if (out.error) throw new Error(`mentor attach: ${out.error}`);
  }
  const byCentre = await call(as(OWNER), "attach_session_to_cohort", { p_cohort_id: COHORT, p_session_id: ROSTER_B });
  if (byCentre.error) throw new Error(`centre attach: ${byCentre.error}`);
}, BOOT_MS);

afterAll(async () => {
  const rows = (SHIPPED.rows ?? []) as Array<Record<string, unknown>>;
  for (const r of rows) {
    await run(
      service,
      `update public.feature_flags set rollout = $2, learner_enabled = $3, mentor_enabled = $4, anonymous_enabled = $5, updated_at = now()
        where key = $1`,
      [r.key, r.rollout, r.learner_enabled, r.mentor_enabled, r.anonymous_enabled],
    );
  }
  console.info("[coachingCentreBatch] SHIPPED flags:", JSON.stringify(SHIPPED, null, 1));
  console.info("[coachingCentreBatch] MEASURED:", JSON.stringify(MEASURED, null, 1));
}, BOOT_MS);

// ═══════════════════════════════════════════════════════════════════════
//  The world exists, so every negative below means something
// ═══════════════════════════════════════════════════════════════════════
describe("coaching centre — the batch is built", () => {
  it("one institution owned by an ordinary learner, one cohort, two mentors and three students on the roster", async () => {
    expect(INSTITUTION).not.toBe("");
    expect(COHORT).not.toBe("");
    const roster = await call(as(OWNER), "cohort_roster", { p_cohort_id: COHORT });
    expect(roster.error).toBeUndefined();
    const active = (roster.rows ?? []).filter((r) => r.status === "active");
    expect(active.filter((r) => r.member_role === "mentor").map((r) => r.user_id).sort()).toEqual([MENTOR_A, MENTOR_B].sort());
    expect(active.filter((r) => r.member_role === "learner").map((r) => r.user_id).sort()).toEqual([S1, S2, S3].sort());
    // The owner holds no platform role beyond learner — an institution admin is a membership, not a role.
    const roles = await svc("select role from public.role_memberships where user_id = $1 and status = 'active'", [OWNER]);
    expect(roles.map((r) => r.role)).toEqual(["learner"]);
    // Every class exists (read as service, past RLS).
    const n = await svc("select count(*)::int as n from public.sessions where id = any($1::uuid[])", [[ROSTER_FREE, ROSTER_PAID, ROSTER_B]]);
    expect(n[0]?.n).toBe(3);
  }, BOOT_MS);

  it("records the shipped state of the cohort flags (evidence for the report)", async () => {
    // Asserted loosely on purpose: this is a record, printed in afterAll.
    expect(Array.isArray(SHIPPED.rows)).toBe(true);
    expect((SHIPPED.rows as unknown[]).length).toBe(FLAGS.length);
  }, BOOT_MS);

  it("a couple of mentors: the centre claims two verified partners as its own; an unverified person cannot be claimed", async () => {
    for (const m of [MENTOR_A, MENTOR_B]) {
      expect((await call(as(OWNER), "invite_institution_mentor", { p_institution_id: INSTITUTION, p_user_id: m })).error).toBeUndefined();
      expect((await call(as(m), "respond_institution_mentor", { p_institution_id: INSTITUTION, p_accept: true })).error).toBeUndefined();
    }
    const affiliated = await svc("select user_id from public.institution_mentors where institution_id = $1 and status = 'active' order by user_id", [INSTITUTION]);
    expect(affiliated.map((r) => r.user_id)).toEqual([MENTOR_A, MENTOR_B].sort());
    expect((await call(as(OWNER), "invite_institution_mentor", { p_institution_id: INSTITUTION, p_user_id: S1 })).error).toBe("VERIFICATION_PENDING");
    // Only an owner claims a teacher.
    expect((await call(as(S1), "invite_institution_mentor", { p_institution_id: INSTITUTION, p_user_id: MENTOR_C })).error).toBe("FORBIDDEN");
  }, BOOT_MS);
});

// ═══════════════════════════════════════════════════════════════════════
//  a. Only the centre's students see and join
// ═══════════════════════════════════════════════════════════════════════
describe("a. a cohort student sees and joins; an outsider sees nothing", () => {
  it("the roster classes are readable by the batch and by nobody outside it", async () => {
    for (const sid of [ROSTER_FREE, ROSTER_PAID, ROSTER_B]) {
      expect(await sees(service, sid), "exists").toBe(1);
      for (const s of [S1, S2, S3]) expect(await sees(as(s), sid), `student ${s}`).toBe(1);
      expect(await sees(as(OUT1), sid), "outsider").toBe(0);
      expect(await sees(as(MENTOR_C), sid), "a partner not on the batch").toBe(0);
      expect(await sees(anon, sid), "signed out").toBeLessThanOrEqual(0);
    }
    // A public class by the same mentors is still public — the gate is per class.
    expect(await sees(as(OUT1), C_OWN)).toBe(1);
  }, BOOT_MS);

  it("the batch's class list answers the batch and nobody else", async () => {
    const mine = await call(as(S1), "cohort_session_list", { p_cohort_id: COHORT });
    expect((mine.rows ?? []).map((r) => r.session_id).sort()).toEqual([ROSTER_FREE, ROSTER_PAID, ROSTER_B].sort());
    const theirs = await call(as(OUT1), "cohort_session_list", { p_cohort_id: COHORT });
    expect(theirs.rows ?? []).toEqual([]);
    const roster = await call(as(OUT1), "cohort_roster", { p_cohort_id: COHORT });
    expect(roster.rows ?? []).toEqual([]);
    const cohorts = await run(as(OUT1), "select count(*)::int as n from public.cohorts where id = $1", [COHORT]);
    expect(cohorts.rows?.[0]?.n).toBe(0);
  }, BOOT_MS);

  it("a cohort student takes a free seat (the app's own insert) and opens a paid order (create_payment_order)", async () => {
    const free = await insertSeat(S1, ROSTER_FREE, "confirmed");
    expect(free.error).toBeUndefined();
    expect(await seatOf(S1, ROSTER_FREE)).toBe("confirmed");

    const order = await call(as(S2), "create_payment_order", { p_session_id: ROSTER_PAID });
    expect(order.error).toBeUndefined();
    expect((order.rows?.[0]?.r as { created?: boolean } | undefined)?.created).toBe(true);
    expect(await seatOf(S2, ROSTER_PAID)).toBe("reserved");
  }, BOOT_MS);
});

// ═══════════════════════════════════════════════════════════════════════
//  b. The RLS path: a direct insert into session_participants
// ═══════════════════════════════════════════════════════════════════════
describe("b. an outsider inserting a seat row directly", () => {
  // Before 247 this pinned the gap: the policy read only the caller. Since 247
  // it pins the rule: it reads the class (so roster visibility applies to the
  // write), the price and the seat status.
  it("the insert policy reads the class, its price and the seat status (247, from pg_policies)", async () => {
    const rows = await svc(
      `select policyname, cmd, coalesce(with_check, '') as with_check from pg_policies
        where schemaname = 'public' and tablename = 'session_participants' and cmd = 'INSERT'`,
    );
    MEASURED.participants_insert_policies = rows;
    expect(rows.length).toBe(1);
    expect(String(rows[0]?.with_check)).toMatch(/user_id = auth\.uid\(\)/);
    expect(String(rows[0]?.with_check)).toMatch(/sessions/);
    expect(String(rows[0]?.with_check)).toMatch(/price_paise/);
    expect(String(rows[0]?.with_check)).toMatch(/seat_status/);
  }, BOOT_MS);

  /**
   * GAP 1 — `participants_self_enrol` (014_sessions.sql:384) is
   * `with check (user_id = auth.uid())`. It never reads `sessions`, so the
   * roster read rule does not apply to a WRITE. And once the row exists,
   * `can_see_roster_session` (148:99) admits its holder — so the insert is
   * also how an outsider gains SIGHT of the class.
   */
  // Fixed by 247 (the policy reads `sessions`, so the roster read rule applies).
  it("GAP 1: an outsider cannot take a seat in a roster class by inserting a row", async () => {
    const out = await insertSeat(OUT1, ROSTER_FREE, "confirmed");
    MEASURED.gap1_direct_insert_free_roster = {
      insert: out.error ?? "ok", seat: await seatOf(OUT1, ROSTER_FREE), seesAfter: await sees(as(OUT1), ROSTER_FREE),
    };
    expect(out.error).toBeDefined();
    expect(await seatOf(OUT1, ROSTER_FREE)).toBeNull();
    expect(await sees(as(OUT1), ROSTER_FREE)).toBe(0);
  }, BOOT_MS);

  /**
   * GAP 2 — the same policy does not look at `seat_status` or the price, so a
   * row inserted as `confirmed` on a PAID class is a paid seat nobody paid
   * for. Not roster-specific: the public paid class is the control.
   */
  // Fixed by 247 (CONFIRMED only when the class is free).
  it("GAP 2: nobody can insert a CONFIRMED seat on a paid class without paying (roster or public)", async () => {
    const roster = await insertSeat(OUT_PAID_INSERT, ROSTER_PAID, "confirmed");
    const pub = await insertSeat(OUT_PUBLIC_PAID, PUBLIC_PAID, "confirmed");
    MEASURED.gap2_confirmed_seat_on_paid_class = {
      roster: { insert: roster.error ?? "ok", seat: await seatOf(OUT_PAID_INSERT, ROSTER_PAID), orders: await ordersOf(OUT_PAID_INSERT, ROSTER_PAID) },
      public: { insert: pub.error ?? "ok", seat: await seatOf(OUT_PUBLIC_PAID, PUBLIC_PAID), orders: await ordersOf(OUT_PUBLIC_PAID, PUBLIC_PAID) },
    };
    expect(await seatOf(OUT_PAID_INSERT, ROSTER_PAID)).not.toBe("confirmed");
    expect(await seatOf(OUT_PUBLIC_PAID, PUBLIC_PAID)).not.toBe("confirmed");
  }, BOOT_MS);
});

// ═══════════════════════════════════════════════════════════════════════
//  c. The SECURITY DEFINER doors. A definer bypasses RLS, so each must
//     check the roster rule itself — or not let the outsider in at all.
// ═══════════════════════════════════════════════════════════════════════
describe("c. an outsider through each seat-writing definer function", () => {
  it("precondition: none of the definer outsiders can see the roster classes", async () => {
    for (const who of [OUT_ORDER, OUT_SEAT_ORDER, OUT_ADMIT, OUT_WAIT]) {
      for (const sid of [ROSTER_FREE, ROSTER_PAID]) expect(await sees(as(who), sid)).toBe(0);
    }
  }, BOOT_MS);

  /** GAP 3 — create_payment_order (190_the_cron_is_cleanup_not_correctness.sql:65). */
  // Fixed by 248.
  it("GAP 3: create_payment_order refuses an outsider on a roster class", async () => {
    const out = await call(as(OUT_ORDER), "create_payment_order", { p_session_id: ROSTER_PAID });
    MEASURED.gap3_create_payment_order = {
      result: out.error ?? out.rows?.[0]?.r, seat: await seatOf(OUT_ORDER, ROSTER_PAID),
      orders: await ordersOf(OUT_ORDER, ROSTER_PAID), seesAfter: await sees(as(OUT_ORDER), ROSTER_PAID),
    };
    expect(out.error).toBeDefined();
    expect(await ordersOf(OUT_ORDER, ROSTER_PAID)).toBe(0);
    expect(await seatOf(OUT_ORDER, ROSTER_PAID)).toBeNull();
  }, BOOT_MS);

  /** GAP 4 — create_seat_order (134_configurable_commission_rules.sql:447). */
  // Fixed by 248.
  it("GAP 4: create_seat_order refuses an outsider on a roster class", async () => {
    const out = await call(
      as(OUT_SEAT_ORDER), "create_seat_order",
      { p_session_id: ROSTER_PAID, p_beneficiaries: [OUT_SEAT_ORDER] },
      { p_beneficiaries: "uuid[]" },
    );
    MEASURED.gap4_create_seat_order = {
      result: out.error ?? out.rows?.[0]?.r, seat: await seatOf(OUT_SEAT_ORDER, ROSTER_PAID),
      orders: await ordersOf(OUT_SEAT_ORDER, ROSTER_PAID), seesAfter: await sees(as(OUT_SEAT_ORDER), ROSTER_PAID),
    };
    expect(out.error).toBeDefined();
    expect(await ordersOf(OUT_SEAT_ORDER, ROSTER_PAID)).toBe(0);
    expect(await seatOf(OUT_SEAT_ORDER, ROSTER_PAID)).toBeNull();
  }, BOOT_MS);

  /** GAP 5 — admit_to_session (043_join_windows.sql:113) accepts self-admission to ANY session. */
  // Fixed by 248.
  it("GAP 5: admit_to_session refuses an outsider admitting themselves to a roster class", async () => {
    const out = await call(as(OUT_ADMIT), "admit_to_session", { p_session_id: ROSTER_FREE, p_learner_id: OUT_ADMIT });
    MEASURED.gap5_admit_to_session = {
      result: out.error ?? "ok", seat: await seatOf(OUT_ADMIT, ROSTER_FREE), seesAfter: await sees(as(OUT_ADMIT), ROSTER_FREE),
    };
    expect(out.error).toBeDefined();
    expect(await seatOf(OUT_ADMIT, ROSTER_FREE)).toBeNull();
  }, BOOT_MS);

  /**
   * GAP 6 — the waitlist chain. join_waitlist (016:79) checks no roster
   * rule; offer_next_waitlist_seat (016:135) has no caller check at all and
   * no revoke, so the outsider can offer the seat to themselves; then
   * claim_waitlist_seat (016:177) seats them.
   */
  // Fixed by 248.
  it("GAP 6: the waitlist (join → offer → claim) does not seat an outsider in a roster class", async () => {
    const join = await call(as(OUT_WAIT), "join_waitlist", { p_session_id: ROSTER_FREE });
    const offer = await call(as(OUT_WAIT), "offer_next_waitlist_seat", { p_session_id: ROSTER_FREE, p_hours: 12 });
    const claim = await call(as(OUT_WAIT), "claim_waitlist_seat", { p_session_id: ROSTER_FREE });
    MEASURED.gap6_waitlist_chain = {
      join: join.error ?? join.rows?.[0]?.r, offer: offer.error ?? offer.rows?.[0]?.r, claim: claim.error ?? claim.rows?.[0]?.r,
      seat: await seatOf(OUT_WAIT, ROSTER_FREE), seesAfter: await sees(as(OUT_WAIT), ROSTER_FREE),
    };
    expect(await seatOf(OUT_WAIT, ROSTER_FREE)).toBeNull();
    expect(await sees(as(OUT_WAIT), ROSTER_FREE)).toBe(0);
  }, BOOT_MS);

  it("confirm_campaign_session and accept_advisory_request take no existing session id — they cannot seat anyone in a roster class", async () => {
    const rows = await svc(
      `select p.proname, pg_get_function_identity_arguments(p.oid) as args
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname in ('confirm_campaign_session', 'accept_advisory_request')
        order by p.proname`,
    );
    MEASURED.non_applicable_definers = rows;
    for (const r of rows) expect(String(r.args)).not.toMatch(/p_session_id/);
  }, BOOT_MS);
});

// ═══════════════════════════════════════════════════════════════════════
//  d. The centre adds and removes students
// ═══════════════════════════════════════════════════════════════════════
describe("d. the centre adds and removes students", () => {
  it("by invitation: the student sees nothing until they accept, then sees the batch's classes", async () => {
    expect((await call(as(OWNER), "invite_to_cohort", { p_cohort_id: COHORT, p_user_id: NEW_INVITE })).error).toBeUndefined();
    expect(await memberStatus(NEW_INVITE)).toBe("invited");
    expect(await sees(as(NEW_INVITE), ROSTER_FREE)).toBe(0);
    expect((await call(as(NEW_INVITE), "respond_to_cohort_invite", { p_cohort_id: COHORT, p_accept: true })).error).toBeUndefined();
    expect(await sees(as(NEW_INVITE), ROSTER_FREE)).toBe(1);
    // Only the centre invites: a student and an outsider are refused.
    expect((await call(as(S1), "invite_to_cohort", { p_cohort_id: COHORT, p_user_id: OUT1 })).error).toBe("FORBIDDEN");
    expect((await call(as(OUT1), "invite_to_cohort", { p_cohort_id: COHORT, p_user_id: OUT1 })).error).toBe("FORBIDDEN");
  }, BOOT_MS);

  it("join codes: only the centre makes them; a rotated or switched-off code is refused (and audited)", async () => {
    expect((await call(as(S1), "create_cohort_join_policy", { p_cohort_id: COHORT, p_method: "open_code" })).error).toBe("FORBIDDEN");

    const made = await openCode();
    const rotated = await call(as(OWNER), "rotate_cohort_join_code", { p_policy_id: made.policyId });
    expect(rotated.error).toBeUndefined();
    const newCode = String(rotated.rows?.[0]?.r ?? "");
    expect(newCode).toMatch(/^[A-Z2-9]{8}$/);
    expect(newCode).not.toBe(made.code);
    expect((await call(as(LATE), "redeem_cohort_join_code", { p_code: made.code })).error).toBe("JOIN_CODE_INVALID");
    expect(await memberStatus(LATE)).toBeNull();

    expect((await call(as(OWNER), "set_cohort_join_policy_active", { p_policy_id: made.policyId, p_active: false })).error).toBeUndefined();
    expect((await call(as(LATE), "redeem_cohort_join_code", { p_code: newCode })).error).toBe("JOIN_CODE_INVALID");
    expect(await memberStatus(LATE)).toBeNull();
    // The policy changes are in audit_log. (The refusal reaching the join log is DEFECT B, below.)
    const audit = await svc(
      `select action from public.audit_log where entity_id = $1 and action like 'cohort.join_%' order by id`,
      [COHORT],
    );
    expect(audit.map((r) => r.action)).toEqual(expect.arrayContaining(["cohort.join_policy_created", "cohort.join_code_rotated", "cohort.join_policy_toggled"]));
  }, BOOT_MS);

  /**
   * DEFECT B — redeem_cohort_join_code (156:289-300) inserts a
   * `cohort_join_events` row for a refused code and THEN raises, and the
   * raise rolls the insert back: a refused code never reaches the centre's
   * join log, so "every refusal is recorded" is not true. Measured: 0 refused
   * rows where 1 was expected. Fix: return a 'refused' outcome instead of
   * raising, or drop the claim.
   */
  it.fails("DEFECT B: a refused join code is recorded in the centre's join log", async () => {
    const made = await openCode();
    await call(as(OWNER), "set_cohort_join_policy_active", { p_policy_id: made.policyId, p_active: false });
    expect((await call(as(REJOIN), "redeem_cohort_join_code", { p_code: made.code })).error).toBe("JOIN_CODE_INVALID");
    const log = await call(as(OWNER), "cohort_join_log", { p_cohort_id: COHORT });
    expect((log.rows ?? []).filter((r) => r.user_id === REJOIN && r.outcome === "refused").length).toBe(1);
  }, BOOT_MS);

  /**
   * DEFECT A — redeem_cohort_join_code (156:269) `returns table (cohort_id
   * uuid, outcome text, member_role text)`, so `cohort_id` is ALSO an output
   * parameter, and the unqualified `where cohort_id = v_policy.cohort_id`
   * at 156:303-304 is ambiguous (42702). Every VALID code raises; only
   * invalid codes reach their (correct) refusal. The same family as 065,
   * 117, 060 in CLAUDE.md — and invisible to `test:bridge`, which calls it
   * unauthenticated and stops at UNAUTHENTICATED.
   */
  // Fixed by 248.
  it("DEFECT A: a student joins the batch with the centre's open code", async () => {
    const made = await openCode();
    const joined = await call(as(JOINER), "redeem_cohort_join_code", { p_code: made.code.toLowerCase() });
    MEASURED.defectA_redeem_valid_code = { code: joined.code ?? "ok", message: joined.message ?? joined.rows?.[0], status: await memberStatus(JOINER) };
    expect(joined.error).toBeUndefined();
    expect(joined.rows?.[0]).toMatchObject({ cohort_id: COHORT, outcome: "joined", member_role: "learner" });
    expect(await sees(as(JOINER), ROSTER_FREE)).toBe(1);
  }, BOOT_MS);

  it("the approval door has no code, so nothing can redeem it — it is not a working way in", async () => {
    const made = await call(as(OWNER), "create_cohort_join_policy", { p_cohort_id: COHORT, p_method: "approval" });
    expect(made.error).toBeUndefined();
    expect(made.rows?.[0]?.code ?? null).toBeNull();
    const fns = await svc(
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname ~ '(approve|decide).*cohort|cohort.*(approve|decide)'`,
    );
    MEASURED.approval_door_functions = fns.map((r) => r.proname);
    expect(fns).toEqual([]);
  }, BOOT_MS);

  it("removal: the centre removes a student, the student loses sight of every batch class, and the removal is audited", async () => {
    const before = await svc("select count(*)::int as n from public.audit_log where action = 'cohort.member_removed' and entity_id = $1", [COHORT]);
    expect(await sees(as(S3), ROSTER_B)).toBe(1);

    expect((await call(as(OWNER), "remove_cohort_member", { p_cohort_id: COHORT, p_user_id: S3 })).error).toBeUndefined();
    expect(await memberStatus(S3)).toBe("removed");
    for (const sid of [ROSTER_FREE, ROSTER_PAID, ROSTER_B]) expect(await sees(as(S3), sid)).toBe(0);
    expect((await call(as(S3), "cohort_session_list", { p_cohort_id: COHORT })).rows ?? []).toEqual([]);

    const audit = await svc(
      `select actor_id, reason, metadata from public.audit_log
        where action = 'cohort.member_removed' and entity_id = $1 order by id desc limit 1`,
      [COHORT],
    );
    const after = await svc("select count(*)::int as n from public.audit_log where action = 'cohort.member_removed' and entity_id = $1", [COHORT]);
    expect(Number(after[0]?.n) - Number(before[0]?.n)).toBe(1);
    expect(audit[0]).toMatchObject({ actor_id: OWNER, reason: "removed by an administrator" });
    expect((audit[0]?.metadata as { user_id?: string }).user_id).toBe(S3);

    // A removed student cannot accept their old invitation back in.
    expect((await call(as(S3), "respond_to_cohort_invite", { p_cohort_id: COHORT, p_accept: true })).error).toBe("CONFLICT");
    // A student cannot remove a classmate; a student can leave.
    expect((await call(as(S2), "remove_cohort_member", { p_cohort_id: COHORT, p_user_id: S1 })).error).toBe("FORBIDDEN");
  }, BOOT_MS);

  it("removal does not take back a seat already held: the student keeps that one class (and only that one)", async () => {
    expect(await seatOf(S1, ROSTER_FREE)).toBe("confirmed");
    expect((await call(as(OWNER), "remove_cohort_member", { p_cohort_id: COHORT, p_user_id: S1 })).error).toBeUndefined();
    // `can_see_roster_session` admits any seat holder (148:99) — by design, a
    // seat holder needs the page their seat is on. The seat itself stays.
    expect(await seeAndSeat(S1, ROSTER_FREE)).toEqual({ sees: 1, seat: "confirmed" });
    expect(await sees(as(S1), ROSTER_B)).toBe(0);
    expect(await sees(as(S1), ROSTER_PAID)).toBe(0);
    // The centre has no function that releases a student's seat; only the
    // student, staff, or the mentor (participants_mentor_update) can.
    const releasers = await svc(
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.prokind = 'f' and p.proname ~ 'cohort' and (case when p.prokind = 'f' then pg_get_functiondef(p.oid) else '' end) ~* 'session_participants'
        order by 1`,
    );
    MEASURED.cohort_functions_touching_seats = releasers.map((r) => r.proname);
    // Put S1 back so later counts are stable.
    expect((await call(as(OWNER), "invite_to_cohort", { p_cohort_id: COHORT, p_user_id: S1 })).error).toBeUndefined();
    expect((await call(as(S1), "respond_to_cohort_invite", { p_cohort_id: COHORT, p_accept: true })).error).toBeUndefined();
  }, BOOT_MS);

  /**
   * GAP 7 (LATENT, behind DEFECT A) — redeem_cohort_join_code (156:306-325)
   * short-circuits only an ACTIVE member; for anyone else it upserts
   * `status = 'active'` (`on conflict … do update set status =
   * excluded.status`). Once DEFECT A is fixed by qualifying names, a student
   * the centre REMOVED walks straight back in with the same live code.
   *
   * ⚠️  A PLAIN `it`, NOT `it.fails`, ON PURPOSE. Today it passes only because
   *     DEFECT A makes every valid redeem raise. It is the guard on that fix:
   *     a fix that only qualifies the column turns this red, and the fix must
   *     also refuse a `removed` row (see the report).
   */
  it("GAP 7 guard: a student the centre removed cannot rejoin by re-entering the class code", async () => {
    const made = await openCode();
    expect((await call(as(OWNER), "invite_to_cohort", { p_cohort_id: COHORT, p_user_id: REJOIN })).error).toBeUndefined();
    expect((await call(as(REJOIN), "respond_to_cohort_invite", { p_cohort_id: COHORT, p_accept: true })).error).toBeUndefined();
    expect(await sees(as(REJOIN), ROSTER_FREE)).toBe(1);
    expect((await call(as(OWNER), "remove_cohort_member", { p_cohort_id: COHORT, p_user_id: REJOIN })).error).toBeUndefined();
    expect(await sees(as(REJOIN), ROSTER_FREE)).toBe(0);
    const again = await call(as(REJOIN), "redeem_cohort_join_code", { p_code: made.code });
    MEASURED.gap7_rejoin_after_removal = {
      rejoin: again.message ?? again.rows?.[0], status: await memberStatus(REJOIN), seesAfter: await sees(as(REJOIN), ROSTER_FREE),
    };
    expect(await memberStatus(REJOIN)).toBe("removed");
    expect(await sees(as(REJOIN), ROSTER_FREE)).toBe(0);
  }, BOOT_MS);

  it("staff: the owner adds a staff member, who can run the batch only once assigned to it", async () => {
    expect((await call(as(OWNER), "add_institution_admin", { p_institution_id: INSTITUTION, p_user_id: STAFF, p_admin_role: "staff" })).error).toBeUndefined();
    expect((await call(as(STAFF), "invite_to_cohort", { p_cohort_id: COHORT, p_user_id: LATE })).error).toBe("FORBIDDEN");
    expect((await call(as(OWNER), "assign_cohort_admin", { p_cohort_id: COHORT, p_user_id: STAFF })).error).toBeUndefined();
    expect((await call(as(STAFF), "invite_to_cohort", { p_cohort_id: COHORT, p_user_id: LATE })).error).toBeUndefined();
    expect(await memberStatus(LATE)).toBe("invited");
    // Staff cannot hand out staff.
    expect((await call(as(STAFF), "add_institution_admin", { p_institution_id: INSTITUTION, p_user_id: OUT1 })).error).toBe("FORBIDDEN");
  }, BOOT_MS);
});

async function seeAndSeat(who: string, sid: string): Promise<{ sees: number; seat: string | null }> {
  return { sees: await sees(as(who), sid), seat: await seatOf(who, sid) };
}

/** A fresh open learner code for the batch, made by the centre. */
async function openCode(): Promise<{ policyId: string; code: string }> {
  const made = await call(as(OWNER), "create_cohort_join_policy", {
    p_cohort_id: COHORT, p_method: "open_code", p_member_role: "learner", p_max_uses: 30,
    p_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
  });
  if (made.error) throw new Error(`create_cohort_join_policy: ${made.message}`);
  const code = String(made.rows?.[0]?.code ?? "");
  if (!/^[A-Z2-9]{8}$/.test(code)) throw new Error(`unexpected code shape: ${code}`);
  return { policyId: String(made.rows?.[0]?.policy_id ?? ""), code };
}

// ═══════════════════════════════════════════════════════════════════════
//  e. What "the centre schedules classes" actually means today
// ═══════════════════════════════════════════════════════════════════════
describe("e. the centre's control over scheduling", () => {
  it("the owner cannot create a class — not as themselves, not in a mentor's name", async () => {
    const own = await addClass(OWNER, id(200), "Owner's own class", TRACK, 0, "roster", 9);
    const forMentor = await run(
      as(OWNER),
      `insert into public.sessions (id, mentor_id, title, vertical_key, price_paise, scheduled_at, floor_learners, capacity, visibility)
       values ($1, $2, 'Owner schedules for mentor A', $3, 0, now() + interval '10 days', 1, 30, 'roster')`,
      [id(201), MENTOR_A, TRACK],
    );
    MEASURED.owner_creates_class = { own: `${own.code} ${own.message}`, forMentor: `${forMentor.code} ${forMentor.message}` };
    expect(own.error).toBeDefined();
    expect(forMentor.error).toBeDefined();
    // RLS (42501) or a BEFORE trigger (P0001) — either way, refused at the database.
    expect(["42501", "P0001"]).toContain(own.code);
    expect(["42501", "P0001"]).toContain(forMentor.code);
    expect((await svc("select count(*)::int as n from public.sessions where id = any($1::uuid[])", [[id(200), id(201)]]))[0]?.n).toBe(0);
    const fns = await svc(
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.prokind = 'f' and (case when p.prokind = 'f' then pg_get_functiondef(p.oid) else '' end) ~* 'insert\\s+into\\s+public\\.sessions\\s*\\('
        order by 1`,
    );
    MEASURED.functions_that_insert_sessions = fns.map((r) => r.proname);
  }, BOOT_MS);

  it("the owner cannot reschedule, edit, cancel or change the visibility of a mentor's batch class", async () => {
    const when = new Date(Date.now() + 12 * 86_400_000).toISOString();
    expect((await call(as(OWNER), "reschedule_session", { p_session_id: ROSTER_FREE, p_new_starts_at: when, p_reason: "centre moved the batch" })).error).toBe("FORBIDDEN");
    expect((await call(as(OWNER), "update_session_details", { p_session_id: ROSTER_FREE, p_title: "Renamed by centre", p_description: null })).error).toBe("FORBIDDEN");
    expect((await call(as(OWNER), "set_session_visibility", { p_session_id: ROSTER_FREE, p_visibility: "public" })).error).toBe("FORBIDDEN");
    const upd = await run(as(OWNER), "update public.sessions set scheduled_at = now() + interval '20 days' where id = $1 returning id", [ROSTER_FREE]);
    expect(upd.rows ?? []).toEqual([]);
    // The mentor can.
    expect((await call(as(MENTOR_A), "update_session_details", { p_session_id: ROSTER_FREE, p_title: "Batch: Polity revision (free)", p_description: "unchanged" })).error).toBeUndefined();
  }, BOOT_MS);

  it("what the centre CAN do: attach a batch mentor's class, detach any class, and nothing across tracks or from strangers", async () => {
    // Attached by the centre in beforeAll; the students see it.
    expect(await sees(as(S2), ROSTER_B)).toBe(1);
    // A partner who is not on the batch: the centre cannot borrow their class.
    expect((await call(as(OWNER), "attach_session_to_cohort", { p_cohort_id: COHORT, p_session_id: PUBLIC_PAID })).error).toBe("FORBIDDEN");
    // Different track: refused.
    expect((await call(as(MENTOR_B), "attach_session_to_cohort", { p_cohort_id: COHORT, p_session_id: B_OTHER_TRACK })).error).toBe("CONFLICT");
    // Detach takes it away from the batch at once; re-attach puts it back.
    expect((await call(as(OWNER), "detach_session_from_cohort", { p_cohort_id: COHORT, p_session_id: ROSTER_B })).error).toBeUndefined();
    expect(await sees(as(S2), ROSTER_B)).toBe(0);
    expect((await call(as(OWNER), "attach_session_to_cohort", { p_cohort_id: COHORT, p_session_id: ROSTER_B })).error).toBeUndefined();
    expect(await sees(as(S2), ROSTER_B)).toBe(1);
    // A student cannot attach or detach.
    expect((await call(as(S2), "detach_session_from_cohort", { p_cohort_id: COHORT, p_session_id: ROSTER_B })).error).toBe("FORBIDDEN");
  }, BOOT_MS);

  it("the centre lists its batch's classes through cohort_session_list", async () => {
    const list = await call(as(OWNER), "cohort_session_list", { p_cohort_id: COHORT });
    expect((list.rows ?? []).map((r) => r.session_id).sort()).toEqual([ROSTER_FREE, ROSTER_PAID, ROSTER_B].sort());
  }, BOOT_MS);

  /**
   * GAP 8 (functional, not a leak) — can_see_roster_session (148:93) admits
   * seat holders, co-mentors and ACTIVE cohort members, but not the cohort's
   * own administrators. The owner can list the class (definer projection
   * above) and cannot open it: `GET /sessions/<id>` reads through RLS.
   */
  // Fixed by 248.
  it("GAP 8: the centre's owner can open (read) the roster classes of their own batch", async () => {
    const seen = { free: await sees(as(OWNER), ROSTER_FREE), paid: await sees(as(OWNER), ROSTER_PAID), b: await sees(as(OWNER), ROSTER_B) };
    MEASURED.gap8_owner_reads_batch_class = seen;
    expect(seen).toEqual({ free: 1, paid: 1, b: 1 });
  }, BOOT_MS);

  /**
   * GAP 9 — attach_session_to_cohort (037:506-518). When the caller IS the
   * session's mentor, both checks are skipped: neither cohort admin rights
   * nor membership of the cohort is required. Any verified partner who has
   * a cohort's id can put their own class in front of the centre's students
   * without the centre's consent.
   */
  // Fixed by 248.
  it("GAP 9: a partner who is not on the batch cannot push their own class into it", async () => {
    const out = await call(as(MENTOR_C), "attach_session_to_cohort", { p_cohort_id: COHORT, p_session_id: C_OWN });
    const listed = await call(as(S2), "cohort_session_list", { p_cohort_id: COHORT });
    MEASURED.gap9_stranger_attaches_to_cohort = {
      result: out.error ?? "ok", listedToStudents: (listed.rows ?? []).some((r) => r.session_id === C_OWN),
    };
    expect(out.error).toBe("FORBIDDEN");
    expect((listed.rows ?? []).some((r) => r.session_id === C_OWN)).toBe(false);
  }, BOOT_MS);
});
