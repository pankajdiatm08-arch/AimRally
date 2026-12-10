/**
 * ═══════════════════════════════════════════════════════════════════════
 *  293 + 302 — AN EXTERNAL-VIDEO CLASS, AND ITS CONTINUATION MEETINGS
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  Real Postgres, the real definer functions, as a real verified mentor and
 *  a real confirmed learner. Time is moved by shifting `live_rooms.opened_at`
 *  back, the only clock the part rule reads.
 *
 *    1  293 IS UNCHANGED for a one-meeting class: one part, the part-1 link,
 *       and no next part.
 *    2  SETUP: only the lead verified mentor, only before the room opens,
 *       every link checked against part 1's provider, all or nothing; a
 *       tab hidden in the authority is refused; part 1's own link and
 *       duplicates are refused; at most five; none under a 10-minute limit.
 *    3  THE CLOCK: with a 40-minute limit, part 2 is live from minute 35 and
 *       part 3 from minute 70 — for everyone.
 *    4  ONE RELEASE PATH, SERVER-DECIDED PART: a late joiner resolves to the
 *       live part; asking for the next part is honoured only within two
 *       minutes of its start; asking for any other part gets the live one.
 *    5  PRIVACY: status carries times and counts, never a URL; no learner
 *       reads the parts table; the audit row holds hosts and a count only.
 *    6  Changing part 1's provider clears continuation links validated
 *       against the old one.
 */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const BOOT_MS = 600_000;
const TRACK = "bpsc";

type Outcome = { rows: Record<string, unknown>[]; error: null } | { rows: null; error: string };

async function run(ctx: SessionContext, text: string, params: unknown[] = []): Promise<Outcome> {
  try {
    const { rows } = await withSession(ctx, (sql) => sql.query<Record<string, unknown>>(text, params));
    return { rows, error: null };
  } catch (e) {
    return { rows: null, error: String((e as { message?: string }).message ?? e) };
  }
}

async function owner(text: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const { rows } = await withSession(service, async (sql) => {
    await sql.exec("reset role");
    return sql.query<Record<string, unknown>>(text, params);
  });
  return rows;
}

const json = (v: unknown): Record<string, unknown> =>
  (typeof v === "string" ? JSON.parse(v) : v) as Record<string, unknown>;
function value(o: Outcome): Record<string, unknown> {
  if (o.error !== null) throw new Error(`expected success, got: ${o.error}`);
  return json(o.rows[0]!.r);
}

async function person(role: "learner" | "mentor", verified = false): Promise<string> {
  const uid = randomUUID();
  await owner(`insert into auth.users (id) values ($1::uuid) on conflict (id) do nothing`, [uid]);
  await owner(`insert into public.profiles (id, full_name) values ($1::uuid, $2) on conflict (id) do nothing`,
    [uid, `302 ${role} ${uid.slice(0, 4)}`]);
  await owner(`insert into public.role_memberships (user_id, role, status) values ($1::uuid, $2, 'active')
               on conflict (user_id, role) do nothing`, [uid, role]);
  if (verified) {
    await owner(`insert into public.mentor_profiles (user_id, verified_title) values ($1::uuid, 'BPSC 2025 qualifier')
                 on conflict (user_id) do update set verified_title = coalesce(public.mentor_profiles.verified_title, excluded.verified_title)`, [uid]);
  }
  return uid;
}

const MEET1 = "https://meet.google.com/abc-defg-hij";
const MEET2 = "https://meet.google.com/klm-nopq-rst";
const MEET3 = "https://meet.google.com/uvw-xyza-bcd";

type Fixture = { mentor: string; learner: string; stranger: string; session: string };

async function externalClass(limit = 40): Promise<Fixture> {
  const mentor = await person("mentor", true);
  const learner = await person("learner");
  const stranger = await person("learner");
  const session = String((await owner(
    `insert into public.sessions (mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at,
                                  duration_minutes, timezone, floor_learners, capacity, status)
     values ($1::uuid, '302 class', $2, 0, 'video', 'en', now() + interval '10 minutes',
             120, 'Asia/Kolkata', 1, 20, 'scheduled') returning id`, [mentor, TRACK]))[0]!.id);
  await owner(`insert into public.session_participants (session_id, user_id, seat_status) values ($1::uuid, $2::uuid, 'confirmed')`,
    [session, learner]);
  value(await run(as(mentor), "select public.upsert_session_external_delivery($1::uuid, 'google_meet', $2, $3) as r",
    [session, MEET1, limit]));
  return { mentor, learner, stranger, session };
}

const setParts = (who: string, session: string, urls: string[]) =>
  run(as(who), "select public.set_session_external_delivery_parts($1::uuid, $2::text[]) as r", [session, urls]);
const status = (who: string, session: string) =>
  run(as(who), "select public.session_external_delivery_status($1::uuid) as r", [session]);
const resolve = (session: string, part: number | null = null) =>
  run(service, "select public.session_external_delivery_for_server($1::uuid, $2::integer) as r", [session, part]);
const openRoom = (f: Fixture) =>
  run(as(f.mentor), "select public.open_session_external_delivery($1::uuid) as r", [f.session]);
/** Pretend the room opened `minutes` ago. */
const elapse = (session: string, minutes: number) =>
  owner(`update public.live_rooms set opened_at = now() - make_interval(secs => $2::double precision * 60)
          where session_id = $1::uuid`, [session, minutes]);

beforeAll(async () => {
  await owner(`update public.verticals set enabled = true where key in ($1, 'general')`, [TRACK]);
  await owner(`update public.feature_flags set rollout = 'all' where key = 'enableExternalMeetingHandoff'`);
}, BOOT_MS);

describe("293 — a one-meeting class is unchanged", () => {
  it("has one part, resolves to the part-1 link, and offers no next part", async () => {
    const f = await externalClass();
    value(await openRoom(f));
    const s = value(await status(f.learner, f.session));
    expect(s).toMatchObject({ configured: true, opened: true, part_count: 1, current_part: 1, next_part: null, next_part_at: null });
    await elapse(f.session, 50);
    expect(value(await resolve(f.session))).toMatchObject({ join_url: MEET1, part: 1, part_count: 1 });
    expect(value(await resolve(f.session, 2))).toMatchObject({ join_url: MEET1, part: 1 });
  });
});

describe("302 — setting continuation meetings", () => {
  it("only the lead verified mentor, all checked, all or nothing", async () => {
    const f = await externalClass();
    expect((await setParts(f.learner, f.session, [MEET2])).error).toMatch(/^FORBIDDEN/);
    expect((await setParts(f.mentor, f.session, ["https://zoom.us/j/123456"])).error).toMatch(/^VALIDATION_FAILED/);
    expect((await setParts(f.mentor, f.session, [`https://meet.google.com\t@evil.example/x`])).error).toMatch(/^VALIDATION_FAILED/);
    expect((await setParts(f.mentor, f.session, [MEET1])).error).toMatch(/^VALIDATION_FAILED/);
    expect((await setParts(f.mentor, f.session, [MEET2, MEET2])).error).toMatch(/^VALIDATION_FAILED/);
    expect((await setParts(f.mentor, f.session, [MEET2, "https://evil.example/meet.google.com"])).error).toMatch(/^VALIDATION_FAILED/);
    expect((await setParts(f.mentor, f.session, Array.from({ length: 6 }, (_, i) => `https://meet.google.com/aaa-bbbb-cc${i}`))).error)
      .toMatch(/^VALIDATION_FAILED/);
    // Nothing was written by any refusal.
    expect(await owner(`select 1 from public.session_external_delivery_parts where session_id = $1::uuid`, [f.session])).toHaveLength(0);

    const s = value(await setParts(f.mentor, f.session, [MEET2, MEET3]));
    expect(s).toMatchObject({ part_count: 3, current_part: 1, next_part: 2, next_part_at: null, part_interval_minutes: 35 });
    expect(JSON.stringify(s)).not.toContain("meet.google.com/");

    const [audit] = await owner(
      `select metadata from public.audit_log where action = 'session.external_delivery_parts_set' and entity_id = $1 order by id desc limit 1`,
      [f.session]);
    expect(audit!.metadata).toMatchObject({ continuation_count: 2, hosts: ["meet.google.com", "meet.google.com"] });
    expect(JSON.stringify(audit!.metadata)).not.toContain("klm-nopq");

    // An empty list removes them.
    expect(value(await setParts(f.mentor, f.session, []))).toMatchObject({ part_count: 1, next_part: null });
  });

  it("refuses under a 10-minute limit, and once the room is open", async () => {
    const short = await externalClass(8);
    expect((await setParts(short.mentor, short.session, [MEET2])).error).toMatch(/^VALIDATION_FAILED/);

    const f = await externalClass();
    value(await openRoom(f));
    // Opening makes the class live, so the status check refuses first.
    expect((await setParts(f.mentor, f.session, [MEET2])).error).toMatch(/^(SESSION_CLOSED|CONFLICT)/);
  });

  it("a learner cannot read the continuation links table", async () => {
    const f = await externalClass();
    value(await setParts(f.mentor, f.session, [MEET2]));
    const read = await run(as(f.learner), "select join_url from public.session_external_delivery_parts");
    // Either refused outright, or RLS hides every row.
    expect(read.error !== null || read.rows!.length === 0).toBe(true);
  });

  it("changing part 1's provider clears links checked against the old one", async () => {
    const f = await externalClass();
    value(await setParts(f.mentor, f.session, [MEET2]));
    value(await run(as(f.mentor), "select public.upsert_session_external_delivery($1::uuid, 'zoom', 'https://us02web.zoom.us/j/1', 40) as r", [f.session]));
    expect(await owner(`select 1 from public.session_external_delivery_parts where session_id = $1::uuid`, [f.session])).toHaveLength(0);
  });
});

describe("305 — only real provider destinations may be saved", () => {
  it("refuses provider home/create pages without replacing a working class room", async () => {
    const f = await externalClass();
    const rejectedPrimary: [string, string][] = [
      ["google_meet", "https://meet.google.com/new"],
      ["google_meet", "https://meet.google.com"],
      ["zoom", "https://zoom.us/meeting/schedule"],
      ["zoom", "https://zoom.us"],
    ];
    for (const [provider, url] of rejectedPrimary) {
      expect((await run(as(f.mentor), "select public.upsert_session_external_delivery($1::uuid, $2, $3, 40) as r", [f.session, provider, url])).error)
        .toMatch(/^VALIDATION_FAILED/);
    }
    const [saved] = await owner("select join_url from public.session_external_deliveries where session_id = $1::uuid", [f.session]);
    expect(saved!.join_url).toBe(MEET1);

    expect((await setParts(f.mentor, f.session, ["https://meet.google.com/new"])).error).toMatch(/^VALIDATION_FAILED/);
    expect((await setParts(f.mentor, f.session, ["https://zoom.us/meeting/schedule"])).error).toMatch(/^VALIDATION_FAILED/);
    expect(await owner("select 1 from public.session_external_delivery_parts where session_id = $1::uuid", [f.session])).toHaveLength(0);
  });

  it("still accepts direct Meet and Zoom destinations", async () => {
    const f = await externalClass();
    expect(value(await run(as(f.mentor), "select public.upsert_session_external_delivery($1::uuid, 'zoom', $2, 40) as r", [
      f.session,
      "https://us02web.zoom.us/w/123456789",
    ]))).toMatchObject({ configured: true, provider: "zoom", host: "us02web.zoom.us" });
  });
});

describe("309 — Meet/Zoom destinations are free-class only", () => {
  it("refuses an external destination on a paid class", async () => {
    const mentor = await person("mentor", true);
    const session = String((await owner(
      `insert into public.sessions (mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at,
                                    duration_minutes, timezone, floor_learners, capacity, status)
       values ($1::uuid, 'Paid external refusal', $2, 49900, 'video', 'en', now() + interval '10 minutes',
               60, 'Asia/Kolkata', 1, 10, 'scheduled') returning id`, [mentor, TRACK]))[0]!.id);
    const result = await run(as(mentor),
      "select public.upsert_session_external_delivery($1::uuid, 'google_meet', $2, 60) as r",
      [session, MEET1]);
    expect(result.error).toMatch(/PAID_CLASS_EXTERNAL_NOT_ALLOWED/);
    expect(await owner("select 1 from public.session_external_deliveries where session_id = $1::uuid", [session])).toHaveLength(0);
  });

  it("refuses repricing after a free class has an external destination", async () => {
    const f = await externalClass();
    const result = await run(service,
      "update public.sessions set price_paise = 49900 where id = $1::uuid",
      [f.session]);
    expect(result.error).toMatch(/PAID_CLASS_EXTERNAL_NOT_ALLOWED/);
    expect((await owner("select price_paise from public.sessions where id = $1::uuid", [f.session]))[0]!.price_paise).toBe(0);
  });
});

describe("302 — the part clock and the one release path", () => {
  it("40-minute limit: part 2 from minute 35, part 3 from minute 70, for everyone", async () => {
    const f = await externalClass();
    value(await setParts(f.mentor, f.session, [MEET2, MEET3]));
    value(await openRoom(f));

    await elapse(f.session, 10);
    let s = value(await status(f.learner, f.session));
    expect(s).toMatchObject({ part_count: 3, current_part: 1, next_part: 2 });
    const at = Date.parse(String(s.next_part_at));
    expect(Math.abs(at - (Date.now() + 25 * 60_000))).toBeLessThan(90_000);
    expect(value(await resolve(f.session))).toMatchObject({ join_url: MEET1, part: 1 });

    await elapse(f.session, 36);
    s = value(await status(f.learner, f.session));
    expect(s).toMatchObject({ current_part: 2, next_part: 3 });
    // The mentor's view agrees with the learner's.
    expect(value(await status(f.mentor, f.session))).toMatchObject({ current_part: 2, next_part: 3 });

    await elapse(f.session, 71);
    expect(value(await status(f.learner, f.session))).toMatchObject({ current_part: 3, next_part: null, next_part_at: null });
  });

  it("a late joiner resolves straight to the live part", async () => {
    const f = await externalClass();
    value(await setParts(f.mentor, f.session, [MEET2]));
    value(await openRoom(f));
    await elapse(f.session, 45);
    expect(value(await resolve(f.session))).toMatchObject({ join_url: MEET2, part: 2, part_count: 2 });
  });

  it("the next part is given only within two minutes of its start; other requests get the live part", async () => {
    const f = await externalClass();
    value(await setParts(f.mentor, f.session, [MEET2, MEET3]));
    value(await openRoom(f));

    await elapse(f.session, 20);                                    // part 2 is 15 min away
    expect(value(await resolve(f.session, 2))).toMatchObject({ join_url: MEET1, part: 1 });
    expect(value(await resolve(f.session, 3))).toMatchObject({ join_url: MEET1, part: 1 });

    await elapse(f.session, 34);                                    // part 2 is 1 min away
    expect(value(await resolve(f.session, 2))).toMatchObject({ join_url: MEET2, part: 2 });
    expect(value(await resolve(f.session, 3))).toMatchObject({ join_url: MEET1, part: 1 });
    expect(value(await resolve(f.session))).toMatchObject({ join_url: MEET1, part: 1 });

    await elapse(f.session, 50);                                    // part 2 is live
    expect(value(await resolve(f.session, 1))).toMatchObject({ join_url: MEET2, part: 2 });
    expect(value(await resolve(f.session, 6))).toMatchObject({ join_url: MEET2, part: 2 });
  });

  it("status refuses a stranger, and never carries a URL", async () => {
    const f = await externalClass();
    value(await setParts(f.mentor, f.session, [MEET2]));
    value(await openRoom(f));
    expect((await status(f.stranger, f.session)).error).toMatch(/^NOT_A_PARTICIPANT/);
    expect(JSON.stringify(value(await status(f.learner, f.session)))).not.toMatch(/https?:\/\//);
  });

  it("no room open: nothing is released, whatever is asked", async () => {
    const f = await externalClass();
    value(await setParts(f.mentor, f.session, [MEET2]));
    expect((await resolve(f.session, 2)).error).toMatch(/^ROOM_NOT_OPEN/);
  });
});
