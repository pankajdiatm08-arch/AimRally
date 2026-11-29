/**
 * ═══════════════════════════════════════════════════════════════════════
 *  265 ON REAL POSTGRES, AS THE ROLES THAT ACTUALLY CALL IT
 * ═══════════════════════════════════════════════════════════════════════
 *  The migration's own proof runs as its owner and switches identities by
 *  claim. These run each statement as the real `authenticated` role (or the
 *  service role), in its own transaction, as the bridge does per request:
 *
 *    1  `set_campaign_status_if` refuses a stranger and the creator's
 *       cancel; a member opens a viable pool; the service role expires one
 *    2  a client cannot PATCH a pool's status or partner, or claim a
 *       partner origin it does not hold
 *    3  nobody accepts a pool they are in; nobody accepts past the deadline
 *    4  a partner WITHDRAWING from a pool class works on Postgres — the
 *       defect the mock hid — and the pool can be taken again
 *    5  members' seats are kept for the members' window; a client cannot
 *       choose its own hold
 *    6  a replacement (the real `settle_replacement`) re-points every order
 *       that released nothing, and leaves released money alone
 *    7  the offer → choose flow, flag off and on: a non-creator cannot
 *       choose, a stranger cannot read offers, the creator chooses
 *
 *  ⚠️  WHAT THIS CANNOT SHOW: grants. The PGlite harness re-grants EXECUTE
 *     on every function after the migrations (CLAUDE.md), so a revoke is
 *     invisible here — run `npm run qa:anon-surface` against QA for those.
 *     Every refusal asserted below is a check in a function BODY or a
 *     trigger, which is exactly why it is testable here.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const BOOT_MS = 300_000;

const TRACK = "bpsc";
const OTHER = "tech";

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

function value(o: Outcome): Record<string, unknown> {
  if (o.error !== null) throw new Error(`expected success, got: ${o.error}`);
  return json(o.rows[0]!.r);
}

type People = {
  creator: string; member: string; partner: string; partner2: string;
  other: string; stranger: string; partner2Name: string; strangerName: string;
};

/**
 * Fresh people per test, so one test's commitments (030's two concurrent
 * classes) and offers never decide another's. Nothing is deleted after:
 * `audit_log` is append-only and the instance is thrown away (211).
 */
async function people(): Promise<People> {
  const p: People = {
    creator: randomUUID(), member: randomUUID(), partner: randomUUID(), partner2: randomUUID(),
    other: randomUUID(), stranger: randomUUID(),
    partner2Name: `p265-${randomUUID().slice(0, 8)}`, strangerName: `s265-${randomUUID().slice(0, 8)}`,
  };
  await withSession(service, async (sql) => {
    await sql.exec("reset role");
    const all = [p.creator, p.member, p.partner, p.partner2, p.other, p.stranger];
    for (const uid of all) {
      await sql.query(`insert into auth.users (id) values ($1::uuid) on conflict (id) do nothing`, [uid]);
      await sql.query(
        `insert into public.profiles (id, full_name) values ($1::uuid, $2)
         on conflict (id) do update set full_name = excluded.full_name`,
        [uid, `265 ${uid.slice(0, 4)}`],
      );
    }
    await sql.query(`update public.profiles set username = $2 where id = $1::uuid`, [p.partner2, p.partner2Name]);
    await sql.query(`update public.profiles set username = $2 where id = $1::uuid`, [p.stranger, p.strangerName]);
    for (const uid of [p.creator, p.member, p.stranger]) {
      await sql.query(
        `insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'learner', 'active')
         on conflict (user_id, role) do nothing`, [uid]);
    }
    for (const uid of [p.creator, p.partner, p.partner2, p.other]) {
      await sql.query(
        `insert into public.role_memberships (user_id, role, status) values ($1::uuid, 'mentor', 'active')
         on conflict (user_id, role) do nothing`, [uid]);
      await sql.query(
        `insert into public.mentor_profiles (user_id, verified_title) values ($1::uuid, '265 qualifier')
         on conflict (user_id) do nothing`, [uid]);
    }
    for (const [uid, domain] of [[p.creator, TRACK], [p.partner, TRACK], [p.partner2, TRACK], [p.other, OTHER]] as const) {
      await sql.query(
        `insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class)
         values ($1::uuid, $2, '265 qualifier', 'document')`, [uid, domain]);
    }
  });
  return p;
}

/** A pool started by `creator`, with `member` in it too. */
async function pool(p: People, opts: {
  price?: number; status?: string; expires?: string; floor?: number;
} = {}): Promise<string> {
  const price = opts.price ?? 10000;
  const rows = await owner(
    `insert into public.campaigns
       (originator_id, title, vertical_key, per_learner_paise, viability_paise,
        floor_learners, status, expires_at, description)
     values ($1::uuid, '265 bridge pool', $2, $3, $4, $5, $6, ${opts.expires ?? "now() + interval '30 days'"},
             'Our own words about it.')
     returning id`,
    [p.creator, TRACK, price, price === 0 ? 0 : price, opts.floor ?? 1, opts.status ?? "open_to_mentors"],
  );
  const id = String(rows[0]!.id);
  await owner(
    `insert into public.campaign_members (campaign_id, user_id, invite_depth)
     values ($1::uuid, $2::uuid, 0), ($1::uuid, $3::uuid, 1)`,
    [id, p.creator, p.member],
  );
  return id;
}

const accept = (who: string, campaignId: string, outline = "Part 1 diagnosis, part 2 drills, part 3 a mock.") =>
  run(as(who), "select public.mentor_accept_campaign($1::uuid, $2) as r", [campaignId, outline]);

const confirm = (who: string, campaignId: string, inDays = 7) =>
  run(as(who),
    `select public.confirm_campaign_session($1::uuid, now() + make_interval(days => $2::int), 60,
                                            'Asia/Kolkata', 'video') as r`,
    [campaignId, inDays]);

async function campaignRow(id: string) {
  return (await owner(
    `select status, mentor_id, mentor_outline, expires_at from public.campaigns where id = $1::uuid`, [id],
  ))[0]!;
}

beforeAll(async () => {
  await owner(`update public.verticals set enabled = true where key in ($1, $2, 'general')`, [TRACK, OTHER]);
  // The off case is asserted, so the switch must start off.
  await owner(`update public.feature_flags set rollout = 'none' where key = 'enablePoolPartnerChoice'`);
}, BOOT_MS);

describe("265 (1) — set_campaign_status_if checks who is asking", () => {
  it("refuses a stranger every move, and the creator a cancel", async () => {
    const p = await people();
    const id = await pool(p);
    for (const to of ["mentor_accepted", "expired", "cancelled"]) {
      const r = await run(as(p.stranger),
        `select public.set_campaign_status_if($1::uuid, 'open_to_mentors', $2) as r`, [id, to]);
      expect(r.error, `stranger -> ${to}`).toMatch(/FORBIDDEN/);
    }
    const mine = await run(as(p.creator),
      `select public.set_campaign_status_if($1::uuid, 'open_to_mentors', 'cancelled') as r`, [id]);
    expect(mine.error).toMatch(/FORBIDDEN/);
    // The one that mattered most: no pool moved to "accepted" with nobody to teach it.
    expect((await campaignRow(id)).status).toBe("open_to_mentors");
  }, BOOT_MS);

  it("lets a member open their own viable pool, not a thin one, and the service role expire one", async () => {
    const p = await people();
    const viable = await pool(p, { price: 0, status: "gathering_learners" });
    const thin = await pool(p, { price: 0, status: "gathering_learners", floor: 5 });
    const late = await pool(p, { expires: "now() - interval '1 hour'" });

    const opened = await run(as(p.member),
      `select public.set_campaign_status_if($1::uuid, 'gathering_learners', 'open_to_mentors') as r`, [viable]);
    expect(opened.error).toBeNull();
    expect(String(opened.rows![0]!.r)).toBe("open_to_mentors");

    const notYet = await run(as(p.member),
      `select public.set_campaign_status_if($1::uuid, 'gathering_learners', 'open_to_mentors') as r`, [thin]);
    expect(String(notYet.rows![0]!.r)).toBe("gathering_learners");

    const expired = await run(service,
      `select public.set_campaign_status_if($1::uuid, 'open_to_mentors', 'expired') as r`, [late]);
    expect(expired.error).toBeNull();
    expect(String(expired.rows![0]!.r)).toBe("expired");
  }, BOOT_MS);
});

describe("265 (2) — a client cannot write a pool's state directly", () => {
  it("refuses the creator PATCHing status and partner onto the row", async () => {
    const p = await people();
    const id = await pool(p);
    const r = await run(as(p.creator),
      `update public.campaigns set status = 'mentor_accepted', mentor_id = $2::uuid where id = $1::uuid returning id`,
      [id, p.partner]);
    expect(r.error).toMatch(/CAMPAIGN_FIELD_PROTECTED/);
    expect((await campaignRow(id)).mentor_id).toBeNull();
  }, BOOT_MS);

  it("refuses a learner claiming a partner origin, and accepts it from a partner", async () => {
    const p = await people();
    const insert = (who: string) => run(as(who),
      `insert into public.campaigns (originator_id, title, vertical_key, per_learner_paise, viability_paise, expires_at, origin)
       values ($1::uuid, '265 origin pool', $2, 0, 0, now() + interval '30 days', 'mentor') returning origin`,
      [who, TRACK]);
    expect((await insert(p.stranger)).error).toMatch(/CAMPAIGN_FIELD_PROTECTED: .*origin/);
    const partner = await insert(p.partner);
    expect(partner.error).toBeNull();
    expect(partner.rows![0]!.origin).toBe("mentor");
  }, BOOT_MS);
});

describe("265 (3) — who may accept, and until when", () => {
  it("refuses the creator accepting their own pool with OWN_POOL", async () => {
    const p = await people();
    const id = await pool(p);
    expect((await accept(p.creator, id)).error).toMatch(/OWN_POOL/);
  }, BOOT_MS);

  it("refuses accepting a pool past its deadline with POOL_DEADLINE_PASSED", async () => {
    const p = await people();
    const late = await pool(p, { expires: "now() - interval '1 hour'" });
    expect((await accept(p.partner, late)).error).toMatch(/POOL_DEADLINE_PASSED/);
  }, BOOT_MS);

  it("with the switch OFF, offering is refused and accepting works as before", async () => {
    const p = await people();
    const id = await pool(p);
    const offer = await run(as(p.partner),
      "select public.offer_to_teach_pool($1::uuid, 'an offer while it is off') as r", [id]);
    expect(offer.error).toMatch(/FEATURE_DISABLED/);
    const accepted = value(await accept(p.partner, id));
    expect(accepted.mentor_id).toBe(p.partner);
  }, BOOT_MS);
});

describe("265 (4) — a partner withdraws from a pool class, on Postgres", () => {
  it("cancels the class, reopens the pool with time to be taken, and lets it be scheduled again", async () => {
    const p = await people();
    const id = await pool(p, { expires: "now() + interval '1 day'" });
    value(await accept(p.partner, id));
    const first = String(value(await confirm(p.partner, id, 7)).session_id);

    // The defect: before 265 this raised CONFLICT from 168's trigger and
    // rolled the cancellation and the refunds back with it.
    const withdrawn = await run(as(p.partner),
      "select public.mentor_withdraw($1::uuid, 'a family emergency') as r", [first]);
    expect(withdrawn.error).toBeNull();
    expect(value(withdrawn).pool_reopened).toBe(true);

    const row = await campaignRow(id);
    expect(row.status).toBe("open_to_mentors");
    expect(row.mentor_id).toBeNull();
    expect(row.mentor_outline).toBeNull();
    expect(new Date(String(row.expires_at)).getTime()).toBeGreaterThan(Date.now() + 13 * 86_400_000);
    expect((await owner(`select status from public.sessions where id = $1::uuid`, [first]))[0]!.status).toBe("cancelled");

    // Taken and scheduled again — the withdrawn class no longer blocks it.
    value(await accept(p.partner2, id));
    const second = String(value(await confirm(p.partner2, id, 21)).session_id);
    expect(second).not.toBe(first);
  }, BOOT_MS);
});

describe("265 (5) — seats: the members' window, and no client-chosen holds", () => {
  it("keeps each member's seat for the window, during which the class is full to everyone else", async () => {
    const p = await people();
    const id = await pool(p);
    value(await accept(p.partner, id));
    const confirmed = value(await confirm(p.partner, id));
    const sessionId = String(confirmed.session_id);
    const hours = Number((await owner(
      `select pool_member_window_hours as h from public.reservation_settings where id = 1`))[0]!.h);
    expect(hours).toBe(48);

    const seats = await owner(
      `select seat_status, reserved_until from public.session_participants where session_id = $1::uuid`, [sessionId]);
    expect(seats).toHaveLength(2);
    for (const s of seats) {
      expect(s.seat_status).toBe("reserved");
      const until = new Date(String(s.reserved_until)).getTime();
      // Not the 15-minute checkout hold: two days, give or take the test's own runtime.
      expect(until).toBeGreaterThan(Date.now() + (hours - 1) * 3_600_000);
      expect(until).toBeLessThan(Date.now() + (hours + 1) * 3_600_000);
    }
    expect(confirmed.members_pay_by).toBeTruthy();
    const left = await owner(`select public.session_seats_left($1::uuid) as n`, [sessionId]);
    expect(Number(left[0]!.n)).toBe(0);

    // The plan the group agreed to travels with the class (defect 9).
    const description = String((await owner(
      `select description from public.sessions where id = $1::uuid`, [sessionId]))[0]!.description);
    expect(description).toContain("Our own words about it.");
    expect(description).toContain("Plan agreed with the group: Part 1 diagnosis");
  }, BOOT_MS);

  it("gives a client the checkout hold whatever deadline it sends", async () => {
    const p = await people();
    const rows = await owner(
      `insert into public.sessions (mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at,
                                    duration_minutes, timezone, floor_learners, capacity, status)
       values ($1::uuid, '265 open paid class', $2, 10000, 'video', 'en', now() + interval '5 days',
               60, 'Asia/Kolkata', 1, 5, 'scheduled') returning id`,
      [p.partner2, TRACK]);
    const sessionId = String(rows[0]!.id);
    const held = await run(as(p.stranger),
      `insert into public.session_participants (session_id, user_id, seat_status, reserved_until)
       values ($1::uuid, $2::uuid, 'reserved', now() + interval '30 days') returning reserved_until`,
      [sessionId, p.stranger]);
    expect(held.error).toBeNull();
    const until = new Date(String(held.rows![0]!.reserved_until)).getTime();
    expect(until).toBeLessThan(Date.now() + 16 * 60_000);
  }, BOOT_MS);
});

describe("265 (6) — the payee follows the class when it changes hands", () => {
  it("re-points every order that released nothing, through the real settle_replacement", async () => {
    const p = await people();
    const id = await pool(p);
    value(await accept(p.partner, id));
    const sessionId = String(value(await confirm(p.partner, id)).session_id);

    const order = async (learner: string, status: string) => String((await owner(
      `insert into public.payment_orders
         (session_id, learner_id, payer_user_id, mentor_id, amount_paise, platform_fee_paise, mentor_amount_paise, status)
       values ($1::uuid, $2::uuid, $2::uuid, $3::uuid, 10000, 1000, 9000, $4) returning id`,
      [sessionId, learner, p.partner, status]))[0]!.id);
    const held = await order(p.creator, "paid_held");
    const partlyPaid = await order(p.member, "paid_held");
    const released = await order(p.stranger, "released");
    // Money already released on `partlyPaid`. No class attached, which 255's
    // payout trigger exempts by design (255:358-360).
    await owner(
      `insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche, status)
       values ($1::uuid, null, $2::uuid, 4500, 1, 'paid')`, [p.partner, partlyPaid]);

    // A replacement the room has accepted, then settled by the sweep's own function.
    const rep = String((await owner(
      `insert into public.session_replacements
         (session_id, original_mentor_id, status, proposed_mentor_id, proposed_at, accepted_at, expires_at, reason)
       values ($1::uuid, $2::uuid, 'accepted', $3::uuid, now(), now(), now() + interval '2 days', 'the partner fell ill')
       returning id`, [sessionId, p.partner, p.partner2]))[0]!.id);
    for (const learner of [p.creator, p.member]) {
      await owner(
        `insert into public.replacement_responses (replacement_id, learner_id, response) values ($1::uuid, $2::uuid, 'accepted')`,
        [rep, learner]);
    }
    const settled = await run(service, "select public.settle_replacement($1::uuid) as r", [sessionId]);
    expect(settled.error).toBeNull();
    expect(value(settled).outcome).toBe("handed_over");

    const payee = async (orderId: string) => String((await owner(
      `select mentor_id from public.payment_orders where id = $1::uuid`, [orderId]))[0]!.mentor_id);
    expect(await payee(held), "held, nothing released: the person teaching is paid").toBe(p.partner2);
    expect(await payee(partlyPaid), "money already released stays where it went").toBe(p.partner);
    expect(await payee(released), "a released order is history").toBe(p.partner);
    expect((await campaignRow(id)).mentor_id, "the pool names who teaches it").toBe(p.partner2);

    const audit = await owner(
      `select metadata from public.audit_log where action = 'payment_order.payee_repointed' and entity_id = $1`,
      [sessionId]);
    expect(audit).toHaveLength(1);
    expect(json(audit[0]!.metadata).orders_repointed).toEqual([held]);
  }, BOOT_MS);
});

describe("265 (7) — the creator chooses (enablePoolPartnerChoice on)", () => {
  beforeAll(async () => {
    await owner(`update public.feature_flags set rollout = 'all' where key = 'enablePoolPartnerChoice'`);
  }, BOOT_MS);
  afterAll(async () => {
    await owner(`update public.feature_flags set rollout = 'none' where key = 'enablePoolPartnerChoice'`);
  }, BOOT_MS);

  const offer = (who: string, campaignId: string, outline: string) =>
    run(as(who), "select public.offer_to_teach_pool($1::uuid, $2) as r", [campaignId, outline]);
  const countOffers = async (who: string, campaignId: string) => Number((await run(as(who),
    "select count(*)::int as n from public.campaign_partner_offers where campaign_id = $1::uuid",
    [campaignId])).rows![0]!.n);

  it("turns a direct accept into CREATOR_CHOOSES_PARTNER, and takes an offer instead", async () => {
    const p = await people();
    const id = await pool(p);
    expect((await accept(p.partner, id)).error).toMatch(/CREATOR_CHOOSES_PARTNER/);
    expect((await offer(p.other, id, "a plan for a track I do not hold")).error).toMatch(/NOT_VERIFIED_IN_DOMAIN/);
    expect((await offer(p.creator, id, "teaching my own pool")).error).toMatch(/OWN_POOL/);
    expect((await offer(p.partner, id, "short")).error).toMatch(/VALIDATION_FAILED/);
    expect(value(await offer(p.partner, id, "Week 1 basics, week 2 drills, week 3 a mock.")).offer_id).toBeTruthy();
    expect((await offer(p.partner, id, "a second live offer from me")).error).toMatch(/CONFLICT/);
  }, BOOT_MS);

  it("lets the partner and the creator read the offers, and a stranger none", async () => {
    const p = await people();
    const id = await pool(p);
    value(await offer(p.partner, id, "Week 1 basics, week 2 drills, week 3 a mock."));
    expect(await countOffers(p.stranger, id), "a stranger, by table").toBe(0);
    expect(await countOffers(p.partner2, id), "another partner, by table").toBe(0);
    expect(await countOffers(p.partner, id), "the partner who offered").toBe(1);
    expect(await countOffers(p.creator, id), "the creator").toBe(1);
    const strangerView = value(await run(as(p.stranger), "select public.pool_partner_view($1::uuid) as r", [id]));
    expect(strangerView.offers).toEqual([]);
    const creatorView = value(await run(as(p.creator), "select public.pool_partner_view($1::uuid) as r", [id]));
    expect((creatorView.offers as unknown[]).length).toBe(1);
    expect(creatorView.canChoose).toBe(true);
  }, BOOT_MS);

  it("lets only the creator choose; choosing is the accept transition and closes the rest", async () => {
    const p = await people();
    const id = await pool(p);
    const mine = String(value(await offer(p.partner, id, "Week 1 basics, week 2 drills, week 3 a mock.")).offer_id);
    const theirs = String(value(await offer(p.partner2, id, "Two parts and a review at the end.")).offer_id);

    const choose = (who: string, offerId: string) =>
      run(as(who), "select public.choose_pool_partner($1::uuid) as r", [offerId]);
    expect((await choose(p.member, mine)).error, "a member who did not start it").toMatch(/FORBIDDEN/);
    expect((await choose(p.stranger, mine)).error).toMatch(/FORBIDDEN/);

    const chosen = value(await choose(p.creator, mine));
    expect(chosen.mentor_id).toBe(p.partner);
    const row = await campaignRow(id);
    expect(row.status).toBe("mentor_accepted");
    expect(row.mentor_id).toBe(p.partner);
    expect(row.mentor_outline).toBe("Week 1 basics, week 2 drills, week 3 a mock.");
    expect((await owner(`select status from public.campaign_partner_offers where id = $1::uuid`, [theirs]))[0]!.status)
      .toBe("closed");
    expect((await choose(p.creator, theirs)).error).toMatch(/CAMPAIGN_CLOSED/);

    // And the chosen partner schedules it exactly as an accepting one would.
    expect(value(await confirm(p.partner, id)).session_id).toBeTruthy();
  }, BOOT_MS);

  it("invites by username: resolved, idempotent, and refused for someone who cannot teach it", async () => {
    const p = await people();
    const id = await pool(p);
    const invite = (who: string, name: string) =>
      run(as(who), "select public.invite_partner_to_pool($1::uuid, $2) as r", [id, name]);
    const first = value(await invite(p.creator, `@${p.partner2Name.toUpperCase()}`));
    expect(first.partner_id).toBe(p.partner2);
    expect(first.invited).toBe(true);
    expect(value(await invite(p.creator, p.partner2Name)).invited).toBe(false);
    expect((await invite(p.creator, p.strangerName)).error).toMatch(/PARTNER_NOT_ELIGIBLE/);
    expect((await invite(p.creator, `nobody-${randomUUID().slice(0, 6)}`)).error).toMatch(/NOT_FOUND/);
    expect((await invite(p.member, p.partner2Name)).error).toMatch(/FORBIDDEN/);
    // The invited partner's offer says so.
    expect(value(await offer(p.partner2, id, "An invited plan: two parts and a review.")).invited).toBe(true);
  }, BOOT_MS);

  it("closes the choice at the deadline", async () => {
    const p = await people();
    const late = await pool(p, { expires: "now() - interval '1 hour'" });
    const offerId = String((await owner(
      `insert into public.campaign_partner_offers (campaign_id, partner_id, outline)
       values ($1::uuid, $2::uuid, 'an offer made before the deadline') returning id`, [late, p.partner]))[0]!.id);
    expect((await run(as(p.creator), "select public.choose_pool_partner($1::uuid) as r", [offerId])).error)
      .toMatch(/POOL_DEADLINE_PASSED/);
  }, BOOT_MS);
});
