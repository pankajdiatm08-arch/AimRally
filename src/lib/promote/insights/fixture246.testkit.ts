/**
 * 246 — ONE SCENARIO FOR PROMOTE INSIGHTS, SHARED BY THE TESTS AND THE DEMO.
 *
 * `src/lib/db/pglite/promoteInsights.test.ts` loads it into real Postgres and
 * into the mock; `scripts/seed-insights-demo.ts` loads it into a scratch copy
 * of mock-data/ so the real panel can be photographed with a full funnel.
 * Same rows everywhere, so the numbers the test proves are the numbers the
 * screenshots show (`EXPECTED_246`).
 *
 * One pool; seven places; a sibling pool on the same track for history; the
 * people who arrived through them — visits, joins, payments (one refunded),
 * attendance, a certificate, a later purchase, two partner applications and
 * the accepted partner.
 */
import type { MockStore } from "@/lib/db/mock/store";

export const id246 = (block: string, n: number) => `9246${block}-0000-4000-8000-${String(n).padStart(12, "0")}`;

const DAY = 86_400_000;

export type Place246 = {
  id: string; name: string; kind: string; url: string; languages: string[];
  links: boolean | null; members: number | null; activityDays: number | null; topics: string[];
};

export type Fixture246Options = {
  /** The track every pool and place is on. */
  track: string;
  /** The pool's originator. A persona's id in the demo, so it can sign in. */
  organiser: string;
  /** Every relative time is computed from this instant. */
  now: number;
};

export function fixture246({ track, organiser, now }: Fixture246Options) {
  const ago = (days: number) => new Date(now - days * DAY).toISOString();
  const U = {
    ORG: organiser,
    STRANGER: id246("0000", 2),
    PARTNER: id246("0000", 3),
    APP1: id246("0000", 4),
    APP2: id246("0000", 5),
    L1: id246("0000", 11),
    L2: id246("0000", 12),
    L3: id246("0000", 13),
    L4: id246("0000", 14),
    L5: id246("0000", 15),
    L6: id246("0000", 16),
  };
  const H = [21, 22, 23, 24].map((n) => id246("0000", n));
  const R = [31, 32, 33, 34].map((n) => id246("0000", n));
  const POOL = id246("1111", 1);
  const SIB = id246("1111", 2);
  const S_POOL = id246("2222", 1);
  const S_OTHER = id246("2222", 2);
  const P = {
    TG: id246("3333", 1),
    BIG: id246("3333", 2),
    YT: id246("3333", 3),
    DEAD: id246("3333", 4),
    NOLINK: id246("3333", 5),
    TWIN_A: id246("3333", 6),
    TWIN_B: id246("3333", 7),
  };
  const ref = (placeId: string) => `ch_${placeId}`;

  const places: Place246[] = [
    { id: P.TG, name: "BPSC Mains Telegram (Hindi)", kind: "telegram", url: "https://t.me/zz246_bpsc_mains", languages: ["hi"], links: true, members: 20_000, activityDays: 5, topics: ["bpsc", "mains", "answer_writing"] },
    { id: P.BIG, name: "All India Exam Prep", kind: "facebook_group", url: "https://www.facebook.com/groups/zz246allindia", languages: [], links: true, members: 1_000_000, activityDays: 2, topics: ["bpsc", "upsc", "ssc", "bank_po", "railway", "cuet", "jee", "neet", "gate", "ctet"] },
    { id: P.YT, name: "BPSC Answer Writing on YouTube", kind: "youtube", url: "https://www.youtube.com/@zz246answerwriting", languages: ["hi"], links: true, members: 150_000, activityDays: 1, topics: ["bpsc", "answer_writing"] },
    { id: P.DEAD, name: "Old BPSC Mains forum", kind: "forum", url: "https://forum.example.org/zz246-old", languages: ["hi"], links: true, members: 5_000, activityDays: 200, topics: ["bpsc", "mains"] },
    { id: P.NOLINK, name: "BPSC Mains Discord", kind: "discord", url: "https://discord.com/invite/zz246nolinks", languages: ["hi"], links: false, members: 8_000, activityDays: 3, topics: ["bpsc", "mains"] },
    { id: P.TWIN_A, name: "BPSC study circle A", kind: "forum", url: "https://forum.example.org/zz246-a", languages: ["hi"], links: true, members: 10_000, activityDays: 4, topics: ["bpsc"] },
    { id: P.TWIN_B, name: "BPSC study circle B", kind: "forum", url: "https://forum.example.org/zz246-b", languages: ["hi"], links: true, members: 10_000, activityDays: 4, topics: ["bpsc"] },
  ];

  const visits: { campaign: string; ref: string; visitor: string | null; at: string }[] = [
    { campaign: POOL, ref: ref(P.TG), visitor: U.L1, at: ago(12) },
    { campaign: POOL, ref: ref(P.YT), visitor: U.L2, at: ago(13) },
    { campaign: POOL, ref: ref(P.TG), visitor: U.L2, at: ago(12) },
    { campaign: POOL, ref: ref(P.TG), visitor: U.L3, at: ago(12) },
    { campaign: POOL, ref: ref(P.YT), visitor: U.L4, at: ago(12) },
    { campaign: POOL, ref: ref(P.BIG), visitor: U.L5, at: ago(12) },
    // Long before joining: outside the 30-day window, so never credited.
    { campaign: POOL, ref: ref(P.TG), visitor: U.L6, at: ago(60) },
    { campaign: POOL, ref: ref(P.BIG), visitor: null, at: ago(12) },
    { campaign: POOL, ref: ref(P.BIG), visitor: null, at: ago(12) },
    { campaign: POOL, ref: ref(P.BIG), visitor: null, at: ago(12) },
    { campaign: POOL, ref: ref(P.YT), visitor: U.PARTNER, at: ago(15) },
    { campaign: POOL, ref: ref(P.TG), visitor: U.APP1, at: ago(12) },
    { campaign: POOL, ref: ref(P.YT), visitor: U.APP2, at: ago(12) },
    // History on the sibling pool: 20 visits each, 4 joiners each.
    ...H.map((u) => ({ campaign: SIB, ref: ref(P.TWIN_A), visitor: u, at: ago(40) })),
    ...R.map((u) => ({ campaign: SIB, ref: ref(P.TWIN_B), visitor: u, at: ago(40) })),
    ...Array.from({ length: 16 }, () => ({ campaign: SIB, ref: ref(P.TWIN_A), visitor: null, at: ago(41) })),
    ...Array.from({ length: 16 }, () => ({ campaign: SIB, ref: ref(P.TWIN_B), visitor: null, at: ago(41) })),
  ];

  const members = [
    ...[U.L1, U.L2, U.L3, U.L4, U.L5, U.L6].map((user) => ({ campaign: POOL, user, at: ago(11) })),
    ...[...H, ...R].map((user) => ({ campaign: SIB, user, at: ago(39) })),
  ];

  const orders: { id: string; campaign: string | null; session: string | null; learner: string; amount: number; status: string; refunded: number; paidAt: string }[] = [
    { id: id246("4444", 1), campaign: POOL, session: null, learner: U.L1, amount: 9900, status: "paid_held", refunded: 0, paidAt: ago(11) },
    { id: id246("4444", 2), campaign: null, session: S_POOL, learner: U.L2, amount: 9900, status: "released", refunded: 0, paidAt: ago(11) },
    { id: id246("4444", 3), campaign: POOL, session: null, learner: U.L3, amount: 9900, status: "refunded", refunded: 9900, paidAt: ago(11) },
    { id: id246("4444", 4), campaign: POOL, session: null, learner: U.L4, amount: 9900, status: "paid_held", refunded: 0, paidAt: ago(11) },
    // L1 buys another class after joining: repeat value.
    { id: id246("4444", 5), campaign: null, session: S_OTHER, learner: U.L1, amount: 49900, status: "released", refunded: 0, paidAt: ago(2) },
    ...H.map((learner, i) => ({ id: id246("4444", 10 + i), campaign: SIB, session: null, learner, amount: 9900, status: "paid_held", refunded: 0, paidAt: ago(39) })),
    ...R.map((learner, i) => ({ id: id246("4444", 20 + i), campaign: SIB, session: null, learner, amount: 9900, status: "refunded", refunded: 9900, paidAt: ago(39) })),
  ];

  const submissions = [
    { id: id246("5555", 1), user: U.APP1, status: "approved", at: ago(11) },
    { id: id246("5555", 2), user: U.APP2, status: "pending", at: ago(11) },
  ];

  const people: [string, string][] = [
    [U.STRANGER, "246 stranger"], [U.PARTNER, "246 partner"],
    [U.APP1, "246 applicant one"], [U.APP2, "246 applicant two"],
    [U.L1, "246 learner one"], [U.L2, "246 learner two"], [U.L3, "246 learner three"],
    [U.L4, "246 learner four"], [U.L5, "246 learner five"], [U.L6, "246 learner six"],
    ...H.map((u, i): [string, string] => [u, `246 history kept ${i + 1}`]),
    ...R.map((u, i): [string, string] => [u, `246 history refunded ${i + 1}`]),
  ];

  const pool = {
    id: POOL, originator_id: U.ORG, title: "BPSC Mains answer writing group",
    description: "Daily answer writing for BPSC Mains, explained in Hindi.", vertical_key: track,
    per_learner_paise: 9900, viability_paise: 99000, status: "mentor_accepted", mentor_id: U.PARTNER, mentor_outline: null,
  };
  const sibling = {
    id: SIB, originator_id: U.STRANGER, title: "BPSC prelims revision group", description: "Prelims revision for BPSC.",
    vertical_key: track, per_learner_paise: 9900, viability_paise: 99000, status: "gathering_learners", mentor_id: null, mentor_outline: null,
  };

  const factsArgs = (p: Place246, over: Record<string, unknown> = {}) => ({
    p_channel_id: p.id,
    p_links_allowed: p.links,
    p_member_count: p.members,
    p_last_activity_at: p.activityDays === null ? null : ago(p.activityDays),
    p_last_verified_at: ago(1),
    p_activity_note: null,
    p_topics: p.topics,
    p_reason: "246 scenario: checked the place",
    ...over,
  });

  /**
   * Into a MockStore, exactly as the parity test proves it equal to Postgres.
   * The facts are NOT written here: callers save them through
   * `promote_admin_save_place_facts`, so the write path is exercised too.
   */
  function intoMock(store: MockStore, opts: { addPeople?: boolean } = {}) {
    if (opts.addPeople !== false) {
      for (const [uid, name] of people) {
        if (!store.rows("profiles").some((p) => p.id === uid)) {
          store.rows("profiles").push({ id: uid, full_name: name, preferred_language: "en", active_role: null });
        }
        if (!store.rows("role_memberships").some((m) => m.user_id === uid && m.role === "learner")) {
          store.rows("role_memberships").push({ user_id: uid, role: "learner", status: "active" });
        }
      }
      if (!store.rows("role_memberships").some((m) => m.user_id === U.PARTNER && m.role === "mentor")) {
        store.rows("role_memberships").push({ user_id: U.PARTNER, role: "mentor", status: "active" });
      }
    }
    store.rows("campaigns").push({ ...pool }, { ...sibling });
    store.rows("sessions").push(
      { id: S_POOL, mentor_id: U.PARTNER, campaign_id: POOL, title: "BPSC Mains answer writing (pool class)", vertical_key: track, language: "hi", scheduled_at: ago(5), status: "completed" },
      { id: S_OTHER, mentor_id: U.PARTNER, campaign_id: null, title: "BPSC Mains essay clinic", vertical_key: track, language: "hi", scheduled_at: new Date(now + 5 * DAY).toISOString(), status: "scheduled" },
    );
    for (const p of places) {
      store.rows("promotion_channels").push({
        id: p.id, name: p.name, kind: p.kind, url: p.url, vertical_tags: [track], languages: p.languages, join_mode: "open",
        sort_weight: 100, is_active: true, approved_at: ago(0), rejected_at: null, origin: "staff", post_templates: {},
        created_at: ago(30), updated_at: ago(0),
      });
    }
    const nextId = Math.max(0, ...store.rows("promotion_visits").map((v) => Number(v.id) || 0)) + 1;
    visits.forEach((v, n) => store.rows("promotion_visits").push({ id: nextId + n, campaign_id: v.campaign, channel_ref: v.ref, visitor_id: v.visitor, visited_at: v.at }));
    for (const m of members) store.rows("campaign_members").push({ campaign_id: m.campaign, user_id: m.user, joined_at: m.at, invite_depth: 0 });
    for (const o of orders) {
      store.rows("payment_orders").push({
        id: o.id, campaign_id: o.campaign, session_id: o.session, learner_id: o.learner, payer_user_id: o.learner, mentor_id: U.PARTNER,
        amount_paise: o.amount, platform_fee_paise: 0, mentor_amount_paise: o.amount, status: o.status, refunded_paise: o.refunded,
        paid_at: o.paidAt, created_at: o.paidAt, updated_at: o.paidAt,
      });
    }
    store.rows("session_participants").push(
      { session_id: S_POOL, user_id: U.L1, seat_status: "confirmed", attended: true },
      { session_id: S_POOL, user_id: U.L4, seat_status: "confirmed", attended: false },
    );
    store.rows("live_attendance").push({ session_id: S_POOL, user_id: U.L2, seconds_present: 3000, first_joined_at: ago(5), last_seen_at: ago(5) });
    store.rows("certificates").push({
      id: id246("6666", 1), session_id: S_POOL, learner_id: U.L1, code: "ZZ246CERT01", learner_name: "246 learner one",
      session_title: "BPSC Mains answer writing (pool class)", mentor_name: "246 partner", mentor_title: "246 test qualifier",
      vertical_key: track, session_date: ago(5), duration_minutes: 60, issued_at: ago(5),
    });
    for (const s of submissions) {
      store.rows("verification_submissions").push({
        id: s.id, user_id: s.user, status: s.status, created_at: s.at, updated_at: s.at, vertical_key: track,
        claimed_title: "246 applicant qualifier", exam: "BPSC", stage: "Final", service_status: "student",
      });
    }
  }

  return { U, H, R, POOL, SIB, S_POOL, S_OTHER, P, ref, ago, places, visits, members, orders, submissions, people, pool, sibling, factsArgs, intoMock };
}

/** What the scenario must produce, per place, wherever it is loaded. */
export const EXPECTED_246 = {
  tg: { visits: 5, visitors: 5, joins: 3, multiTouchJoins: 1, paid: 3, capturedPaise: 29_700, refunded: 1, refundedPaise: 9_900, healthy: 2, healthyPaise: 19_800, attended: 2, completed: 1, repeatBuyers: 1, partnersApplied: 1, partnersApproved: 1 },
  yt: { joins: 1, assists: 1, paid: 1, healthy: 1, attended: 0, partnersApplied: 1, partnersApproved: 0, partnerAccepted: true },
  big: { visits: 4, visitors: 1, joins: 1, paid: 0, healthy: 0 },
  totals: { visits: 13, joins: 5, paid: 4, healthy: 3, attended: 2, completed: 1, partnersApplied: 2, partnerAccepted: 1 },
  repeatValuePaise: 49_900,
} as const;
