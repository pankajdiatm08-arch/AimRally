import { readFileSync } from "fs";
import { join } from "path";
import { beforeEach, describe, expect, it } from "vitest";
import { MockQuery } from "./query";
import { type RlsContext } from "./rls";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";
import { CAMPAIGN_PROTECTED_COLUMNS } from "./campaignWrites";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  265 ON THE MOCK DRIVER — the same refusals, the same codes, the same order
 * ═══════════════════════════════════════════════════════════════════════
 *  What this can show: the offline driver agrees with migration 265 about
 *  every outcome. What it cannot: RLS and triggers on real Postgres — that is
 *  `pglite/poolPartnerChoice265.test.ts`, as the real `authenticated` role.
 *
 *  ⚠️  `mentor_withdraw` IS THE CASE THAT MATTERS MOST HERE. This mirror used
 *     to write `open_to_mentors` straight onto the pool, so the community
 *     test passed on the mock while Postgres refused the same move and
 *     rolled the withdrawal back. It now goes through the transition table,
 *     and the refusal case below proves the table is really consulted.
 */
const SQL = readFileSync(
  join(process.cwd(), "supabase", "migrations",
    "265_a_pools_partner_is_chosen_by_its_creator_and_every_pool_move_is_sanctioned.sql"),
  "utf8",
);

const CREATOR = "00000000-0000-0000-0000-0000000265c1";
const MEMBER = "00000000-0000-0000-0000-0000000265c2";
const PARTNER = "00000000-0000-0000-0000-0000000265a1";
const PARTNER2 = "00000000-0000-0000-0000-0000000265a2";
const OTHER = "00000000-0000-0000-0000-0000000265a3";
const STRANGER = "00000000-0000-0000-0000-0000000265f1";
const POOL = "22222222-2222-4222-8222-000000026501";
const LATE = "22222222-2222-4222-8222-000000026502";
const GATHER = "22222222-2222-4222-8222-000000026503";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();

let store: MockStore;
const rpc = (name: string, params: Record<string, unknown>, uid: string | null, serviceRole = false) =>
  callRpc(store, name, params, uid, { serviceRole });

function setChoice(on: boolean): void {
  const flags = store.rows("feature_flags");
  const row = flags.find((f) => f.key === "enablePoolPartnerChoice");
  if (row) { row.rollout = on ? "all" : "none"; row.enabled = on; return; }
  flags.push({
    key: "enablePoolPartnerChoice", enabled: on, rollout: on ? "all" : "none",
    learner_enabled: false, mentor_enabled: false, anonymous_enabled: false,
    is_guardrail: false, is_connected: true, label: "265", description: "265",
  } satisfies Row);
}

function campaign(id: string, extra: Row = {}): Row {
  return {
    id, originator_id: CREATOR, title: "265 pool", vertical_key: "bpsc",
    description: "Our own words about it.", per_learner_paise: 10000, viability_paise: 10000,
    floor_learners: 1, status: "open_to_mentors", mentor_id: null, mentor_outline: null,
    expires_at: at(30 * DAY), created_at: at(-DAY), updated_at: at(-DAY), visibility: "public",
    origin: "learner", ...extra,
  };
}

beforeEach(() => {
  store = new MockStore(false, true);
  const push = (t: string, rows: Row[]) => store.rows(t).push(...rows);
  push("profiles", [
    { id: CREATOR, full_name: "Ravi Creator" }, { id: MEMBER, full_name: "Priya Member" },
    { id: PARTNER, full_name: "Anita Partner" }, { id: PARTNER2, full_name: "Dev Partner", username: "dev265" },
    { id: OTHER, full_name: "Tara Other" }, { id: STRANGER, full_name: "Sam Stranger", username: "sam265" },
  ]);
  push("role_memberships", [
    { user_id: CREATOR, role: "learner", status: "active" }, { user_id: CREATOR, role: "mentor", status: "active" },
    { user_id: MEMBER, role: "learner", status: "active" }, { user_id: STRANGER, role: "learner", status: "active" },
    { user_id: PARTNER, role: "mentor", status: "active" }, { user_id: PARTNER2, role: "mentor", status: "active" },
    { user_id: OTHER, role: "mentor", status: "active" },
  ]);
  push("mentor_profiles", [CREATOR, PARTNER, PARTNER2, OTHER].map((user_id) => ({
    user_id, verified_title: "265 qualifier", sessions_completed: 0, learners_taught: 0, abandonment_flags: 0,
  })));
  push("mentor_credentials", [
    { id: "c1", user_id: CREATOR, domain: "bpsc", verified_title: "265 qualifier", revoked_at: null },
    { id: "c2", user_id: PARTNER, domain: "bpsc", verified_title: "265 qualifier", revoked_at: null },
    { id: "c3", user_id: PARTNER2, domain: "bpsc", verified_title: "265 qualifier", revoked_at: null },
    { id: "c4", user_id: OTHER, domain: "tech", verified_title: "265 qualifier", revoked_at: null },
  ]);
  push("campaigns", [
    campaign(POOL),
    campaign(LATE, { expires_at: at(-HOUR) }),
    campaign(GATHER, { status: "gathering_learners", per_learner_paise: 0, viability_paise: 0 }),
  ]);
  push("campaign_members", [POOL, LATE, GATHER].flatMap((campaign_id) => [
    { campaign_id, user_id: CREATOR, invited_by: null, invite_depth: 0, joined_at: at(-DAY) },
    { campaign_id, user_id: MEMBER, invited_by: CREATOR, invite_depth: 1, joined_at: at(-DAY) },
  ]));
  setChoice(false);
});

const status = (id: string) => store.rows("campaigns").find((c) => c.id === id)!;

describe("265 — the protected list is the one the migration ships", () => {
  it("matches campaign_protected_columns() column for column", () => {
    const body = /function public\.campaign_protected_columns\(\)[\s\S]*?array\[([\s\S]*?)\]::text\[\]/.exec(SQL)?.[1] ?? "";
    const fromSql = [...body.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!).sort();
    expect(fromSql.length, "parsed the SQL list").toBeGreaterThan(8);
    expect([...CAMPAIGN_PROTECTED_COLUMNS].sort()).toEqual(fromSql);
  });
});

describe("265 — set_campaign_status_if checks who is asking", () => {
  it("refuses a stranger, the creator's cancel, and a signed-out request client", async () => {
    for (const to of ["mentor_accepted", "expired", "cancelled"]) {
      expect((await rpc("set_campaign_status_if",
        { p_campaign_id: POOL, p_expected_from: "open_to_mentors", p_to: to }, STRANGER)).error?.message)
        .toMatch(/^FORBIDDEN/);
    }
    expect((await rpc("set_campaign_status_if",
      { p_campaign_id: POOL, p_expected_from: "open_to_mentors", p_to: "cancelled" }, CREATOR)).error?.message)
      .toMatch(/^FORBIDDEN/);
    expect((await rpc("set_campaign_status_if",
      { p_campaign_id: GATHER, p_expected_from: "gathering_learners", p_to: "open_to_mentors" }, null)).error?.message)
      .toMatch(/^FORBIDDEN/);
    expect(status(POOL).status).toBe("open_to_mentors");
  });

  it("lets a member open their viable pool, and the service role expire a late one", async () => {
    const opened = await rpc("set_campaign_status_if",
      { p_campaign_id: GATHER, p_expected_from: "gathering_learners", p_to: "open_to_mentors" }, MEMBER);
    expect(opened.data).toBe("open_to_mentors");
    const expired = await rpc("set_campaign_status_if",
      { p_campaign_id: LATE, p_expected_from: "open_to_mentors", p_to: "expired" }, null, true);
    expect(expired.data).toBe("expired");
  });
});

describe("265 — a client cannot write a pool's state directly", () => {
  const client = (uid: string): RlsContext => ({ uid, isAdmin: false, scopes: [], serviceRole: false });
  it("refuses the creator PATCHing status and partner, and a learner claiming a partner origin", async () => {
    const patch = await new MockQuery(store, "campaigns", async () => client(CREATOR))
      .update({ status: "mentor_accepted", mentor_id: PARTNER }).eq("id", POOL);
    expect(patch.error?.message).toMatch(/^CAMPAIGN_FIELD_PROTECTED: mentor_id, status/);
    expect(status(POOL).mentor_id).toBeNull();

    const claim = await new MockQuery(store, "campaigns", async () => client(STRANGER))
      .insert({ id: "x-265", originator_id: STRANGER, title: "x", vertical_key: "bpsc", status: "gathering_learners", origin: "mentor" });
    expect(claim.error?.message).toMatch(/^CAMPAIGN_FIELD_PROTECTED: origin/);

    const partner = await new MockQuery(store, "campaigns", async () => client(PARTNER))
      .insert({ id: "y-265", originator_id: PARTNER, title: "y", vertical_key: "bpsc", status: "gathering_learners", origin: "mentor" });
    expect(partner.error).toBeNull();
  });
});

describe("265 — accepting: own pool, deadline, and the creator's choice", () => {
  it("refuses OWN_POOL, then POOL_DEADLINE_PASSED, in the database's order", async () => {
    expect((await rpc("mentor_accept_campaign", { p_campaign_id: POOL, p_outline: "my own pool plan" }, CREATOR))
      .error?.message).toMatch(/^OWN_POOL/);
    expect((await rpc("mentor_accept_campaign", { p_campaign_id: LATE, p_outline: "a late pool plan" }, PARTNER))
      .error?.message).toMatch(/^POOL_DEADLINE_PASSED/);
  });

  it("with the switch on, a direct accept is CREATOR_CHOOSES_PARTNER and nothing moves", async () => {
    setChoice(true);
    expect((await rpc("mentor_accept_campaign", { p_campaign_id: POOL, p_outline: "first come plan" }, PARTNER))
      .error?.message).toMatch(/^CREATOR_CHOOSES_PARTNER/);
    expect(status(POOL).status).toBe("open_to_mentors");
  });
});

describe("265 — confirming: the members' window and the agreed plan", () => {
  it("keeps members' seats for 48 hours and carries the plan into the class", async () => {
    await rpc("mentor_accept_campaign", { p_campaign_id: POOL, p_outline: "Part 1 diagnosis. Part 2 drills." }, PARTNER);
    const r = await rpc("confirm_campaign_session",
      { p_campaign_id: POOL, p_scheduled_at: at(7 * DAY), p_duration_minutes: 60, p_timezone: "Asia/Kolkata" }, PARTNER);
    expect(r.error).toBeFalsy();
    const { session_id: sessionId, members_pay_by: payBy } = r.data as { session_id: string; members_pay_by: string };
    expect(Date.parse(payBy)).toBeGreaterThan(Date.now() + 47 * HOUR);
    const seats = store.rows("session_participants").filter((p) => p.session_id === sessionId);
    expect(seats).toHaveLength(2);
    for (const s of seats) {
      expect(s.seat_status).toBe("reserved");
      expect(s.reserved_until).toBe(payBy);
    }
    const session = store.rows("sessions").find((s) => s.id === sessionId)!;
    expect(String(session.description)).toContain("Our own words about it.");
    expect(String(session.description)).toContain("Plan agreed with the group: Part 1 diagnosis.");
  });
});

describe("265 — withdrawal goes through the transition table", () => {
  async function scheduled(): Promise<string> {
    await rpc("mentor_accept_campaign", { p_campaign_id: POOL, p_outline: "the withdrawal plan" }, PARTNER);
    const r = await rpc("confirm_campaign_session",
      { p_campaign_id: POOL, p_scheduled_at: at(7 * DAY), p_duration_minutes: 60, p_timezone: "Asia/Kolkata" }, PARTNER);
    return (r.data as { session_id: string }).session_id;
  }

  it("reopens the pool with at least 14 days, and a second partner can schedule it", async () => {
    status(POOL).expires_at = at(DAY);
    const first = await scheduled();
    const w = await rpc("mentor_withdraw", { p_session_id: first, p_reason: "a family emergency" }, PARTNER);
    expect(w.error).toBeFalsy();
    expect(status(POOL).status).toBe("open_to_mentors");
    expect(Date.parse(String(status(POOL).expires_at))).toBeGreaterThan(Date.now() + 13 * DAY);

    await rpc("mentor_accept_campaign", { p_campaign_id: POOL, p_outline: "a second partner's plan" }, PARTNER2);
    const again = await rpc("confirm_campaign_session",
      { p_campaign_id: POOL, p_scheduled_at: at(21 * DAY), p_duration_minutes: 60, p_timezone: "Asia/Kolkata" }, PARTNER2);
    expect(again.error, "the withdrawn class no longer blocks the pool").toBeFalsy();
  });

  it("refuses — and changes nothing — when the pool's move is not legal", async () => {
    const first = await scheduled();
    status(POOL).status = "cancelled";
    const w = await rpc("mentor_withdraw", { p_session_id: first, p_reason: "changed my mind" }, PARTNER);
    expect(w.error?.message).toMatch(/^CONFLICT: a campaign cannot move from cancelled/);
    const session = store.rows("sessions").find((s) => s.id === first)!;
    expect(session.status, "the class is put back, as Postgres rolls back").toBe("scheduled");
    expect(session.withdrawn_at ?? null).toBeNull();
  });
});

describe("265 — the payee follows the class when it changes hands", () => {
  it("re-points held orders with nothing released, and leaves paid-out and released ones", async () => {
    await rpc("mentor_accept_campaign", { p_campaign_id: POOL, p_outline: "the replacement plan" }, PARTNER);
    const r = await rpc("confirm_campaign_session",
      { p_campaign_id: POOL, p_scheduled_at: at(7 * DAY), p_duration_minutes: 60, p_timezone: "Asia/Kolkata" }, PARTNER);
    const sessionId = (r.data as { session_id: string }).session_id;
    store.rows("payment_orders").push(
      { id: "o-held", session_id: sessionId, learner_id: CREATOR, mentor_id: PARTNER, status: "paid_held", amount_paise: 10000, mentor_amount_paise: 9000, refunded_paise: 0 },
      { id: "o-part", session_id: sessionId, learner_id: MEMBER, mentor_id: PARTNER, status: "paid_held", amount_paise: 10000, mentor_amount_paise: 9000, refunded_paise: 0 },
      { id: "o-done", session_id: sessionId, learner_id: STRANGER, mentor_id: PARTNER, status: "released", amount_paise: 10000, mentor_amount_paise: 9000, refunded_paise: 0 },
    );
    store.rows("payouts").push({ id: "po-1", order_id: "o-part", mentor_id: PARTNER, session_id: null, amount_paise: 4500, tranche: 1, status: "paid" });
    store.rows("session_replacements").push({
      id: "rep-265", session_id: sessionId, original_mentor_id: PARTNER, status: "accepted",
      proposed_mentor_id: PARTNER2, accepted_at: at(0), expires_at: at(2 * DAY), reason: "fell ill",
    });
    store.rows("replacement_responses").push(
      { replacement_id: "rep-265", learner_id: CREATOR, response: "accepted" },
      { replacement_id: "rep-265", learner_id: MEMBER, response: "accepted" },
    );
    const settled = await rpc("settle_replacement", { p_session_id: sessionId }, null, true);
    expect((settled.data as { outcome?: string }).outcome).toBe("handed_over");

    const payee = (id: string) => store.rows("payment_orders").find((o) => o.id === id)!.mentor_id;
    expect(payee("o-held")).toBe(PARTNER2);
    expect(payee("o-part")).toBe(PARTNER);
    expect(payee("o-done")).toBe(PARTNER);
    expect(status(POOL).mentor_id).toBe(PARTNER2);
  });
});

describe("265 — offer, invite, choose (switch on)", () => {
  beforeEach(() => setChoice(true));

  it("takes offers, refuses the wrong ones, and lets only the creator choose", async () => {
    expect((await rpc("offer_to_teach_pool", { p_campaign_id: POOL, p_outline: "another track plan" }, OTHER))
      .error?.message).toMatch(/^NOT_VERIFIED_IN_DOMAIN/);
    expect((await rpc("offer_to_teach_pool", { p_campaign_id: POOL, p_outline: "teaching my own pool" }, CREATOR))
      .error?.message).toMatch(/^OWN_POOL/);
    expect((await rpc("offer_to_teach_pool", { p_campaign_id: POOL, p_outline: "short" }, PARTNER))
      .error?.message).toMatch(/^VALIDATION_FAILED/);

    const mine = (await rpc("offer_to_teach_pool",
      { p_campaign_id: POOL, p_outline: "Week 1 basics, week 2 drills." }, PARTNER)).data as { offer_id: string };
    expect((await rpc("offer_to_teach_pool", { p_campaign_id: POOL, p_outline: "a second live offer" }, PARTNER))
      .error?.message).toMatch(/^CONFLICT/);

    const invite = await rpc("invite_partner_to_pool", { p_campaign_id: POOL, p_username: "@DEV265" }, CREATOR);
    expect((invite.data as { partner_id: string; invited: boolean })).toMatchObject({ partner_id: PARTNER2, invited: true });
    expect(((await rpc("invite_partner_to_pool", { p_campaign_id: POOL, p_username: "dev265" }, CREATOR))
      .data as { invited: boolean }).invited).toBe(false);
    expect((await rpc("invite_partner_to_pool", { p_campaign_id: POOL, p_username: "sam265" }, CREATOR))
      .error?.message).toMatch(/^PARTNER_NOT_ELIGIBLE/);
    expect((await rpc("invite_partner_to_pool", { p_campaign_id: POOL, p_username: "dev265" }, MEMBER))
      .error?.message).toMatch(/^FORBIDDEN/);

    const theirs = (await rpc("offer_to_teach_pool",
      { p_campaign_id: POOL, p_outline: "An invited plan, two parts." }, PARTNER2)).data as { offer_id: string; invited: boolean };
    expect(theirs.invited).toBe(true);

    // Who sees what.
    const viewAs = async (uid: string) => (await rpc("pool_partner_view", { p_campaign_id: POOL }, uid)).data as {
      offers: unknown[]; myOffer: { id: string } | null; canChoose: boolean;
    };
    expect((await viewAs(STRANGER)).offers).toEqual([]);
    expect((await viewAs(PARTNER)).offers).toEqual([]);
    expect((await viewAs(PARTNER)).myOffer?.id).toBe(mine.offer_id);
    expect((await viewAs(CREATOR)).offers).toHaveLength(2);
    expect((await viewAs(CREATOR)).canChoose).toBe(true);

    expect((await rpc("choose_pool_partner", { p_offer_id: mine.offer_id }, MEMBER)).error?.message).toMatch(/^FORBIDDEN/);
    const chosen = await rpc("choose_pool_partner", { p_offer_id: mine.offer_id }, CREATOR);
    expect(chosen.error).toBeFalsy();
    expect(status(POOL)).toMatchObject({
      status: "mentor_accepted", mentor_id: PARTNER, mentor_outline: "Week 1 basics, week 2 drills.",
    });
    expect(store.rows("campaign_partner_offers").find((o) => o.id === theirs.offer_id)!.status).toBe("closed");
    expect((await rpc("choose_pool_partner", { p_offer_id: theirs.offer_id }, CREATOR)).error?.message)
      .toMatch(/^CAMPAIGN_CLOSED/);

    const audited = store.rows("audit_log").filter((a) => a.entity_id === POOL).map((a) => a.action);
    expect(audited).toEqual(expect.arrayContaining([
      "campaign.offer_made", "campaign.partner_invited", "campaign.partner_chosen",
    ]));
  });

  it("lets a partner withdraw their own offer, and nobody else's", async () => {
    const mine = (await rpc("offer_to_teach_pool",
      { p_campaign_id: POOL, p_outline: "Week 1 basics, week 2 drills." }, PARTNER)).data as { offer_id: string };
    expect((await rpc("withdraw_pool_offer", { p_offer_id: mine.offer_id }, PARTNER2)).error?.message).toMatch(/^FORBIDDEN/);
    expect((await rpc("withdraw_pool_offer", { p_offer_id: mine.offer_id }, PARTNER)).error).toBeFalsy();
    // One live offer per partner: withdrawing frees the slot.
    expect((await rpc("offer_to_teach_pool",
      { p_campaign_id: POOL, p_outline: "A rethought plan, three parts." }, PARTNER)).error).toBeFalsy();
  });

  it("closes the choice at the deadline, and a switch turned off refuses new offers", async () => {
    store.rows("campaign_partner_offers").push({
      id: "late-offer", campaign_id: LATE, partner_id: PARTNER, outline: "an offer made before the deadline",
      status: "open", created_at: at(-2 * HOUR), updated_at: at(-2 * HOUR), decided_at: null,
    });
    expect((await rpc("choose_pool_partner", { p_offer_id: "late-offer" }, CREATOR)).error?.message)
      .toMatch(/^POOL_DEADLINE_PASSED/);
    setChoice(false);
    expect((await rpc("offer_to_teach_pool", { p_campaign_id: POOL, p_outline: "an offer with it off" }, PARTNER))
      .error?.message).toBe("FEATURE_DISABLED");
  });
});
