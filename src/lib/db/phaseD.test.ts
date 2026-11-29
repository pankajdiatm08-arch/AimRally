/**
 * ═══════════════════════════════════════════════════════════════════════
 *  PHASE D — ONE END-TO-END JOURNEY, PLUS THE RULES THAT COST MONEY
 * ═══════════════════════════════════════════════════════════════════════
 *  Deliberately not exhaustive. It walks the whole Phase D path once
 *  against the mock driver, and then asserts only the handful of rules
 *  where being wrong is expensive rather than annoying:
 *
 *    · a certificate is issued from ATTENDANCE, never enrolment
 *    · a referral qualifies on ATTENDANCE, never signup
 *    · self-referral is impossible
 *    · an anonymous question does not carry its asker
 *    · a dormant vertical is absent from search, not ranked low
 *
 *  Each of those is a claim the product makes to somebody outside it.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { MockStore } from "./mock/store";
import { callRpc } from "./mock/rpc";

const MENTOR = "00000000-0000-0000-0000-0000000000m1";
const L1 = "00000000-0000-0000-0000-0000000000l1";
const L2 = "00000000-0000-0000-0000-0000000000l2";
const SESSION = "11111111-1111-4111-8111-00000000aaaa";

let store: MockStore;

/** A session with two enrolled learners, only one of whom turns up. */
function seed(overrides: Record<string, unknown> = {}) {
  store.rows("profiles").push(
    { id: MENTOR, full_name: "Anita Qualifier", email: "a@x.test" },
    { id: L1, full_name: "Ravi Learner", email: "r@x.test" },
    { id: L2, full_name: "Sita Learner", email: "s@x.test" }
  );
  store.rows("mentor_profiles").push({ user_id: MENTOR, verified_title: "BPSC 2024, Rank 41" });
  store.rows("verticals").push(
    { key: "bpsc", label: "BPSC", enabled: true },
    // Dormant. Nothing in search may ever reach it.
    { key: "gate", label: "GATE", enabled: false }
  );
  store.rows("sessions").push({
    id: SESSION, mentor_id: MENTOR, title: "BPSC Mains answer writing",
    description: "Structure and timing", vertical_key: "bpsc", language: "hi",
    price_paise: 0, status: "scheduled",
    scheduled_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
    duration_minutes: 90, timezone: "Asia/Kolkata",
    floor_learners: 2, capacity: 10, ...overrides,
  });
  store.rows("session_participants").push(
    { session_id: SESSION, user_id: L1, seat_status: "reserved", attended: false },
    { session_id: SESSION, user_id: L2, seat_status: "reserved", attended: false }
  );
  // Migration 028 inserts this row and SEED_DATA mirrors it. A bare
  // MockStore has neither, and its absence used to void every reward
  // silently — see the guard in qualifyReferrals.
  store.rows("referral_settings").push({
    id: 1, reward_paise: 5000, max_rewards_per_user: 10,
  });
  // ⚠️  V17 FIX: this test predates `enableSessionQuestions` — a later pass
  //     gated the previously-unconditional F38 question feature behind a
  //     flag that defaults OFF, and this fixture never seeded it, so every
  //     ask/answer call below started failing closed with FEATURE_DISABLED.
  //     The gate itself is correct (fail closed, rule 7); the fixture was
  //     just never updated to match.
  store.rows("feature_flags").push({
    key: "enableSessionQuestions", enabled: true,
    learner_enabled: null, mentor_enabled: null, anonymous_enabled: true,
  });
}

beforeEach(() => {
  store = new MockStore();
  seed();
});

describe("Phase D — the whole journey once", () => {
  it("search → ask → upvote → answer → attend → certificate → referral", async () => {
    // ── F4/F12: search finds it, and says why ────────────────────────
    const found = await callRpc(store, "search_sessions", { p_query: "answer writing" }, L1);
    const results = found.data as { session_id: string; rank_reasons: string[] }[];
    expect(results).toHaveLength(1);
    expect(results[0]!.session_id).toBe(SESSION);
    // F12 is the reason rank_reasons exists. An empty array here is the
    // feature silently not working.
    expect(results[0]!.rank_reasons.length).toBeGreaterThan(0);

    // ── F38: ask, upvote, answer ─────────────────────────────────────
    const asked = await callRpc(store, "ask_question", {
      p_session_id: SESSION, p_body: "How much detail does a diagram need?",
    }, L1);
    expect(asked.error).toBeNull();
    const qid = asked.data as string;

    const voted = await callRpc(store, "vote_question", { p_question_id: qid }, L2);
    expect((voted.data as { voted: boolean }).voted).toBe(true);

    // Derived, not incremented.
    let listed = await callRpc(store, "list_questions", { p_session_id: SESSION }, L1);
    expect((listed.data as { upvotes: number }[])[0]!.upvotes).toBe(1);

    // Toggling off recounts rather than decrementing.
    await callRpc(store, "vote_question", { p_question_id: qid }, L2);
    listed = await callRpc(store, "list_questions", { p_session_id: SESSION }, L1);
    expect((listed.data as { upvotes: number }[])[0]!.upvotes).toBe(0);

    const answered = await callRpc(store, "answer_question", {
      p_question_id: qid, p_answer: "A rough sketch with labels is enough.",
    }, MENTOR);
    expect(answered.error).toBeNull();

    // ── F42: L2 was referred by L1, before either attends ────────────
    const code = await callRpc(store, "my_referral_code", {}, L1);
    const claimed = await callRpc(store, "claim_referral", { p_code: code.data }, L2);
    expect(claimed.data).toBe(true);

    // Still pending — nobody has attended anything yet.
    expect(store.rows("referrals")[0]!.status).toBe("pending");

    // ── Only L1 actually turns up ────────────────────────────────────
    const session = store.rows("sessions").find((s) => s.id === SESSION)!;
    session.status = "completed";
    store.rows("session_participants").find((p) => p.user_id === L1)!.attended = true;

    // ── F43: one certificate, for the one who attended ───────────────
    const issued = await callRpc(store, "issue_certificates", { p_session_id: SESSION }, MENTOR);
    expect((issued.data as { issued: number }).issued).toBe(1);

    const certs = store.rows("certificates");
    expect(certs).toHaveLength(1);
    expect(certs[0]!.learner_id).toBe(L1);
    // Snapshotted, not joined.
    expect(certs[0]!.mentor_title).toBe("BPSC 2024, Rank 41");

    // Verifiable by code, and it returns the claim only.
    const verified = await callRpc(store, "verify_certificate", {
      p_code: certs[0]!.code,
    }, null);
    const claim = (verified.data as Record<string, unknown>[])[0]!;
    expect(claim.learner_name).toBe("Ravi Learner");
    expect(claim).not.toHaveProperty("learner_id");

    // Re-issuing is a no-op, not a duplicate.
    const again = await callRpc(store, "issue_certificates", { p_session_id: SESSION }, MENTOR);
    expect((again.data as { issued: number }).issued).toBe(0);
    expect(store.rows("certificates")).toHaveLength(1);

    // ── F42: L2 never attended, so L1's referral must NOT qualify ────
    await callRpc(store, "qualify_referrals", { p_session_id: SESSION }, null);
    expect(store.rows("referrals")[0]!.status).toBe("pending");
    expect(store.rows("referrals")[0]!.reward_paise).toBe(0);

    // Now L2 attends. Same session is fine — the rule is attendance.
    store.rows("session_participants").find((p) => p.user_id === L2)!.attended = true;
    await callRpc(store, "qualify_referrals", { p_session_id: SESSION }, null);
    expect(store.rows("referrals")[0]!.status).toBe("qualified");
    expect(store.rows("referrals")[0]!.reward_paise).toBe(5000);
  });
});

describe("the rules that cost money if they are wrong", () => {
  it("certifies attendance, never enrolment", async () => {
    const session = store.rows("sessions").find((s) => s.id === SESSION)!;
    session.status = "completed";
    // Both enrolled, neither attended.

    const issued = await callRpc(store, "issue_certificates", { p_session_id: SESSION }, MENTOR);
    expect((issued.data as { issued: number }).issued).toBe(0);
    expect(store.rows("certificates")).toHaveLength(0);
  });

  it("refuses to certify a session that has not been completed", async () => {
    const issued = await callRpc(store, "issue_certificates", { p_session_id: SESSION }, MENTOR);
    expect(issued.error?.message).toBe("SESSION_NOT_COMPLETED");
  });

  it("cannot self-refer", async () => {
    const code = await callRpc(store, "my_referral_code", {}, L1);
    const claimed = await callRpc(store, "claim_referral", { p_code: code.data }, L1);

    expect(claimed.data).toBe(false);
    expect(store.rows("referrals")).toHaveLength(0);
  });

  it("cannot be referred twice, by anyone", async () => {
    const c1 = await callRpc(store, "my_referral_code", {}, L1);
    const c2 = await callRpc(store, "my_referral_code", {}, MENTOR);

    expect((await callRpc(store, "claim_referral", { p_code: c1.data }, L2)).data).toBe(true);
    // A second claim, by a different referrer, must not create a row.
    expect((await callRpc(store, "claim_referral", { p_code: c2.data }, L2)).data).toBe(false);
    expect(store.rows("referrals")).toHaveLength(1);
  });

  it("returns false for an unknown code rather than saying it is unknown", async () => {
    // Telling somebody their friend's code was wrong also tells an
    // attacker which codes exist.
    const claimed = await callRpc(store, "claim_referral", { p_code: "NOPE1234" }, L2);
    expect(claimed.error).toBeNull();
    expect(claimed.data).toBe(false);
  });

  it("refuses rather than voiding everything when settings are missing", async () => {
    // The bug this guards: a zero default is indistinguishable from "cap
    // reached", so a misconfiguration would have looked like normal
    // operation while paying nobody.
    store.rows("referral_settings").length = 0;

    const code = await callRpc(store, "my_referral_code", {}, L1);
    await callRpc(store, "claim_referral", { p_code: code.data }, L2);
    store.rows("sessions").find((s) => s.id === SESSION)!.status = "completed";
    store.rows("session_participants").find((p) => p.user_id === L2)!.attended = true;

    const result = await callRpc(store, "qualify_referrals", { p_session_id: SESSION }, null);
    expect(result.error).not.toBeNull();
    // Untouched, not voided.
    expect(store.rows("referrals")[0]!.status).toBe("pending");
  });

  it("caps rewards per referrer", async () => {
    store.rows("referral_settings")[0]!.max_rewards_per_user = 0;

    const code = await callRpc(store, "my_referral_code", {}, L1);
    await callRpc(store, "claim_referral", { p_code: code.data }, L2);

    store.rows("sessions").find((s) => s.id === SESSION)!.status = "completed";
    store.rows("session_participants").find((p) => p.user_id === L2)!.attended = true;

    await callRpc(store, "qualify_referrals", { p_session_id: SESSION }, null);
    expect(store.rows("referrals")[0]!.status).toBe("void");
  });
});

describe("anonymity and the dormant-vertical gate", () => {
  it("an anonymous question carries neither name nor id", async () => {
    await callRpc(store, "ask_question", {
      p_session_id: SESSION, p_body: "I did not understand any of it.", p_anonymous: true,
    }, L1);

    const listed = await callRpc(store, "list_questions", { p_session_id: SESSION }, MENTOR);
    const q = (listed.data as Record<string, unknown>[])[0]!;

    expect(q.anonymous).toBe(true);
    expect(q.asker_name).toBeNull();
    // The id matters as much as the name: a mentor with the roster can map
    // one to the other.
    expect(q.asker_id).toBeNull();
    // The question itself is still there — that is the point.
    expect(q.body).toBe("I did not understand any of it.");
  });

  it("a non-participant cannot ask", async () => {
    const outsider = "00000000-0000-0000-0000-0000000000zz";
    const asked = await callRpc(store, "ask_question", {
      p_session_id: SESSION, p_body: "Buy cheap followers at example.com",
    }, outsider);

    expect(asked.error?.message).toBe("NOT_A_PARTICIPANT");
  });

  it("only the session's mentor can answer", async () => {
    const asked = await callRpc(store, "ask_question", {
      p_session_id: SESSION, p_body: "When do we cover essays?",
    }, L1);

    const byLearner = await callRpc(store, "answer_question", {
      p_question_id: asked.data, p_answer: "I reckon next week",
    }, L2);

    expect(byLearner.error?.message).toBe("FORBIDDEN");
  });

  it("a dormant vertical is ABSENT from search, not ranked low", async () => {
    // Same title, dormant track. Crafting the query must not reach it.
    store.rows("sessions").push({
      id: "11111111-1111-4111-8111-00000000bbbb", mentor_id: MENTOR,
      title: "BPSC Mains answer writing", vertical_key: "gate",
      price_paise: 0, status: "scheduled", language: "hi",
      scheduled_at: new Date(Date.now() + 86_400_000).toISOString(),
      duration_minutes: 60, timezone: "Asia/Kolkata", floor_learners: 1, capacity: 5,
    });

    const found = await callRpc(store, "search_sessions", { p_query: "answer writing" }, L1);
    const ids = (found.data as { session_id: string }[]).map((r) => r.session_id);

    expect(ids).toEqual([SESSION]);
    expect(ids).not.toContain("11111111-1111-4111-8111-00000000bbbb");
  });

  it("filters by language, and says so in the reasons", async () => {
    const hi = await callRpc(store, "search_sessions", { p_language: "hi" }, L1);
    expect(hi.data).toHaveLength(1);
    expect((hi.data as { rank_reasons: string[] }[])[0]!.rank_reasons)
      .toContain("runs in the language you chose");

    const bn = await callRpc(store, "search_sessions", { p_language: "bn" }, L1);
    expect(bn.data).toHaveLength(0);
  });

  it("never returns a session that has already started", async () => {
    store.rows("sessions").find((s) => s.id === SESSION)!.scheduled_at =
      new Date(Date.now() - 86_400_000).toISOString();

    const found = await callRpc(store, "search_sessions", {}, L1);
    expect(found.data).toHaveLength(0);
  });
});
